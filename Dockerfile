FROM node:20-slim

RUN apt-get update && apt-get install -y \
    curl git ca-certificates \
    && rm -rf /var/lib/apt/lists/*

RUN curl -fsSL https://get.opencode.ai | bash

WORKDIR /app

COPY --chown=user package.json .
RUN npm install --omit=dev

COPY --chown=user server.js start.sh opencode.json ./
RUN chmod +x start.sh

RUN useradd -m -u 1000 user && chown -R user:user /app
USER user

ENV HOME=/home/user \
    PATH="/usr/local/bin:/home/user/.local/bin:$PATH" \
    OPENROUTER_API_KEY="" \
    GITHUB_PAT="" \
    HF_TOKEN=""

EXPOSE 7860

HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=3 \
  CMD curl -fsS http://127.0.0.1:7860/health || exit 1

CMD ["./start.sh"]
