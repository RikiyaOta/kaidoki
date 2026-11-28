FROM node:26-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci && npm cache clean --force
COPY . .
ENV NODE_ENV=production
CMD ["node", "src/cli.ts", "help"]
