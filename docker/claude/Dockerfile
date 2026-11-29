# Claude Code をネイティブ版（単体のバイナリ）で入れる。Node.js は使わない。
# バージョンとチェックサムは https://downloads.claude.ai/claude-code-releases/<version>/manifest.json から取る。
# 上げるときは、公開から3日以上たったバージョンを選ぶ（mise・pnpm の minimum release age と揃える）。

FROM debian:trixie-slim AS download
ARG CLAUDE_CODE_VERSION=2.1.332
ARG CLAUDE_CODE_SHA256_ARM64=50c305fcb8912851ce774429131d94ed6f84edbe3d8d0ed7a59dade5d893acc0
ARG CLAUDE_CODE_SHA256_AMD64=a2df1f41bb00250992926420d0063f89b127cb81abdd284dbefb80c50ff1d026
ARG TARGETARCH
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
RUN set -eu; \
    case "${TARGETARCH:-arm64}" in \
      arm64) platform=linux-arm64; sha256="${CLAUDE_CODE_SHA256_ARM64}" ;; \
      amd64) platform=linux-x64;   sha256="${CLAUDE_CODE_SHA256_AMD64}" ;; \
      *) echo "未対応のアーキテクチャ: ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    curl -fsSLo /claude "https://downloads.claude.ai/claude-code-releases/${CLAUDE_CODE_VERSION}/${platform}/claude"; \
    echo "${sha256}  /claude" | sha256sum -c -; \
    chmod 755 /claude

FROM debian:trixie-slim
# ca-certificates: Anthropic API への TLS 接続に使う
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY --from=download /claude /usr/local/bin/claude
COPY run-claude.sh /usr/local/bin/run-claude
WORKDIR /work
ENTRYPOINT ["/usr/local/bin/run-claude"]
