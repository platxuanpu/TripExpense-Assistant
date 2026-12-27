FROM node:20-alpine

WORKDIR /app

# 设置东八区时区，确保同步日志与反馈记录时间均为北京时间
ENV TZ=Asia/Shanghai

# 零第三方依赖，仅拷贝服务端代码与静态前端（含同源 public/media 高清视频/海报/截图）
COPY package.json ./
COPY server ./server
COPY public ./public

# 创建持久化数据目录并以非 root 用户 (node) 运行容器，降低容器逃逸风险
RUN mkdir -p /app/data /app/public/downloads && chown -R node:node /app

ENV HOST=0.0.0.0
ENV PORT=8787
ENV TRUST_PROXY=false
ENV USE_NGINX_DOWNLOADS_BEACON=false
ENV SYNC_INTERVAL_MINUTES=15
ENV SYNC_ON_STARTUP=true
ENV KEEP_RELEASES=1
ENV HISTORY_RELEASES=5

EXPOSE 8787

VOLUME ["/app/data", "/app/public/downloads"]

USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8787/api/health >/dev/null 2>&1 || exit 1

CMD ["node", "server/server.mjs"]
