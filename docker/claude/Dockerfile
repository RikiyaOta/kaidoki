FROM node:26-slim
ARG CLAUDE_CODE_VERSION=2.1.329
RUN npm install -g --omit=dev @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} \
 && npm cache clean --force
COPY run-claude.sh /usr/local/bin/run-claude
WORKDIR /work
ENTRYPOINT ["/usr/local/bin/run-claude"]
