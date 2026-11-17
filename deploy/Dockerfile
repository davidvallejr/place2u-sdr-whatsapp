# Oráculo SDR Place2u — imagem única (Node 22 + Python/whisper + claude CLI)
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv python3-pip fonts-dejavu-core ca-certificates curl git && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
RUN python3 -m venv /app/inbox/venv && /app/inbox/venv/bin/pip install --no-cache-dir faster-whisper pillow
RUN npm install -g @anthropic-ai/claude-code
COPY . .
ENV ORACULO_PY=/app/inbox/venv/bin/python
WORKDIR /app/oraculo
# estado, logs, cards e transcrições ficam no volume /app/oraculo (montado pelo compose)
CMD ["node", "oraculo.mjs"]
