FROM node:26-slim
# pnpm のバージョンは mise.toml と揃える
ARG PNPM_VERSION=12.23.0
RUN npm install -g --no-audit --no-fund "pnpm@${PNPM_VERSION}" && npm cache clean --force
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# ストアはビルド用のキャッシュに置き、イメージには node_modules だけを残す
RUN --mount=type=cache,target=/pnpm-store \
    pnpm install --frozen-lockfile --store-dir /pnpm-store --package-import-method copy
COPY . .
ENV NODE_ENV=production
CMD ["node", "src/cli.ts", "help"]
