/** OpenRouter（1つの API キーで各社のモデルを呼べるサービス）のクライアント。SDK は使わず fetch だけ */
const BASE = process.env.KAIDOKI_OPENROUTER_URL ?? 'https://openrouter.ai/api/v1';
const TIMEOUT_MS = 20 * 60_000;

export interface ModelInfo {
  id: string;
  /** 1トークンあたりの USD */
  prompt: number;
  completion: number;
  images: boolean;
  /** 出力の上限（分からなければ null） */
  max_output: number | null;
}

export interface ChatResult {
  text: string;
  usd: number;
  input_tokens: number;
  output_tokens: number;
}

export type ContentPart = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };

/** 今使えるモデルと価格の一覧（API キーは不要） */
export async function listModels(): Promise<Map<string, ModelInfo>> {
  const res = await fetch(`${BASE}/models`, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`モデル一覧を取れない: HTTP ${res.status}`);
  const { data } = (await res.json()) as {
    data: {
      id: string;
      pricing: { prompt: string; completion: string };
      architecture?: { input_modalities?: string[] };
      top_provider?: { max_completion_tokens?: number | null };
    }[];
  };
  return new Map(
    data.map((m) => [
      m.id,
      {
        id: m.id,
        prompt: Number(m.pricing.prompt),
        completion: Number(m.pricing.completion),
        images: m.architecture?.input_modalities?.includes('image') ?? false,
        max_output: m.top_provider?.max_completion_tokens ?? null,
      },
    ]),
  );
}

/** 途中まで使って失敗したときも、かかった費用を数えられるようにする */
export class ChatError extends Error {
  /** null は不明 */
  usd: number | null;
  constructor(message: string, usd: number | null) {
    super(message);
    this.usd = usd;
  }
}

/** 数値の範囲指定は、受け付けない提供元があるので外す（範囲は受け取った後の検証で確かめる） */
const portable = (schema: object): object =>
  JSON.parse(JSON.stringify(schema), (k, v: unknown) =>
    (k === 'minimum' || k === 'maximum') && typeof v === 'number' ? undefined : v,
  ) as object;

export async function chat(
  key: string,
  model: ModelInfo,
  content: ContentPart[],
  schema: object,
  maxTokens: number,
): Promise<ChatResult> {
  const res = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: model.id,
      messages: [{ role: 'user', content }],
      max_tokens: maxTokens,
      response_format: { type: 'json_schema', json_schema: { name: 'output', strict: true, schema: portable(schema) } },
      // スキーマ指定に対応し、入力を学習に使わない提供元だけに送る
      provider: { require_parameters: true, data_collection: 'deny' },
      // 長い出力は数分かかるので、接続が切れないようにストリームで受け取る
      stream: true,
      stream_options: { include_usage: true },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok || !res.body) throw new ChatError(`HTTP ${res.status} ${(await res.text()).slice(0, 300)}`, 0);

  interface Chunk {
    error?: { message?: string };
    choices?: { delta?: { content?: string | null }; finish_reason?: string | null }[];
    usage?: { prompt_tokens: number; completion_tokens: number; cost?: number };
  }
  let text = '';
  let finish: string | null = null;
  let usage: Chunk['usage'];
  let error: string | undefined;
  const onLine = (line: string) => {
    if (!line.startsWith('data:')) return; // 「: OPENROUTER PROCESSING」などの待機中のコメント
    const data = line.slice(5).trim();
    if (!data || data === '[DONE]') return;
    const c = JSON.parse(data) as Chunk;
    if (c.error) error = c.error.message ?? '不明なエラー';
    text += c.choices?.[0]?.delta?.content ?? '';
    finish = c.choices?.[0]?.finish_reason ?? finish;
    usage = c.usage ?? usage;
  };
  let buf = '';
  const decoder = new TextDecoder();
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    lines.forEach(onLine);
  }
  onLine(buf);

  const input_tokens = usage?.prompt_tokens ?? 0;
  const output_tokens = usage?.completion_tokens ?? 0;
  const usd = usage?.cost ?? input_tokens * model.prompt + output_tokens * model.completion;
  if (error) throw new ChatError(error, usage ? usd : null);
  if (finish === 'length') throw new ChatError(`出力が上限（${maxTokens} トークン）で切れた`, usage ? usd : null);
  if (!usage) throw new ChatError('使用量が返ってこなかった（途中で切れた可能性）', null);
  return { text, usd, input_tokens, output_tokens };
}
