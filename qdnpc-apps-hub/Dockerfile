FROM node:20-alpine

WORKDIR /app

ENV TZ=Asia/Shanghai

COPY package.json ./
COPY seed ./seed
COPY server ./server
COPY public ./public

RUN mkdir -p /app/data /app/downloads

ENV HOST=0.0.0.0
ENV PORT=8790
ENV TRUST_PROXY=false
ENV SYNC_INTERVAL_MINUTES=15
ENV SYNC_ON_STARTUP=true
ENV KEEP_RELEASES=1

EXPOSE 8790

VOLUME ["/app/data", "/app/downloads"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8790/api/health >/dev/null 2>&1 || exit 1

CMD ["node", "server/server.mjs"]
