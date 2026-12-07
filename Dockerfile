FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
COPY public ./public

# Compile TypeScript and bake atamano/whisper-chess-tiny (INT8 ONNX) into /app/models
RUN npm run build \
  && npm run download-model \
  && npm prune --omit=dev \
  && chown -R 1000:1000 /app

USER 1000

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=7860

EXPOSE 7860

CMD ["node", "dist/startServer.js"]
