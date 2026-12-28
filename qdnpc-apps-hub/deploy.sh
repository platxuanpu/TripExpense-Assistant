#!/usr/bin/env bash
# ==============================================================================
# 黔东南理工职业学院自研软件中心（apps.qdnpc.edu.cn）Docker Compose 一键部署脚本
# 用法：./deploy.sh [up|status|logs|sync|stats|export-feedback|stop]
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

detect_compose() {
  if ! command -v docker >/dev/null 2>&1; then
    echo "❌ 未检测到 docker 命令，请先安装 Docker Engine。" >&2
    exit 1
  fi
  if docker compose version >/dev/null 2>&1; then
    COMPOSE_CMD=(docker compose)
  elif command -v docker-compose >/dev/null 2>&1; then
    COMPOSE_CMD=(docker-compose)
  else
    echo "❌ 未检测到 Docker Compose。" >&2
    exit 1
  fi
}

read_env_val() {
  local key="$1"
  local fallback="${2:-}"
  [ ! -f .env ] && { echo "$fallback"; return; }
  local line
  line="$(grep -E "^${key}=" .env | tail -n 1 || true)"
  [ -z "$line" ] && { echo "$fallback"; return; }
  local val="${line#*=}"
  val="${val%\"}"; val="${val#\"}"; val="${val%\'}"; val="${val#\'}"
  echo "${val:-$fallback}"
}

generate_token() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 16
  else
    LC_ALL=C tr -dc 'a-f0-9' </dev/urandom | head -c 32
  fi
}

ensure_env() {
  if [ ! -f .env ]; then
    cp .env.example .env
    echo "✓ 已初始化 .env 配置文件"
  fi
  local tok
  tok="$(read_env_val ADMIN_TOKEN "")"
  if [ -z "$tok" ]; then
    tok="$(generate_token)"
    local tmp=".env.tmp.$$"
    if grep -qE '^ADMIN_TOKEN=' .env; then
      awk -v t="$tok" '/^ADMIN_TOKEN=/{print "ADMIN_TOKEN=" t; next}{print}' .env > "$tmp" && mv "$tmp" .env
    else
      echo "ADMIN_TOKEN=${tok}" >> .env
    fi
    echo "✓ 已自动生成 32 位管理员口令 ADMIN_TOKEN（保存在 .env）"
  fi
}

cmd_up() {
  detect_compose
  ensure_env
  mkdir -p data downloads

  local host_port admin_token base_url
  host_port="$(read_env_val HOST_PORT "8790")"
  admin_token="$(read_env_val ADMIN_TOKEN "")"
  base_url="$(read_env_val CAMPUS_PUBLIC_BASE_URL "")"

  echo ">>> 正在构建并启动 apps.qdnpc.edu.cn 自研软件中心（端口: ${host_port}）..."
  "${COMPOSE_CMD[@]}" up -d --build

  local ok=0
  for i in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:${host_port}/api/health" >/dev/null 2>&1; then
      ok=1; break
    fi
    sleep 1
  done

  echo ""
  echo "========================================================================"
  [ "$ok" -eq 1 ] && echo "✅ 学院自研软件中心（apps.qdnpc.edu.cn）启动成功！" || echo "⚠️ 容器已启动，请运行 ./deploy.sh logs 排查。"
  echo "  前台首页     : http://127.0.0.1:${host_port}/"
  echo "  网页管理后台 : http://127.0.0.1:${host_port}/admin"
  [ -n "$base_url" ] && echo "  校内正式域名 : ${base_url}"
  echo "  管理员口令   : ${admin_token}"
  echo "  常用命令     : ./deploy.sh logs | status | sync | stats | export-feedback"
  echo "========================================================================"
}

cmd_status() {
  detect_compose
  local p; p="$(read_env_val HOST_PORT "8790")"
  "${COMPOSE_CMD[@]}" ps
  echo ""
  curl -fsS "http://127.0.0.1:${p}/api/health" && echo ""
}

cmd_logs() { detect_compose; "${COMPOSE_CMD[@]}" logs -f --tail=100; }

cmd_sync() {
  local p tok; p="$(read_env_val HOST_PORT "8790")"; tok="$(read_env_val ADMIN_TOKEN "")"
  curl -fsS -X POST -H "Authorization: Bearer ${tok}" "http://127.0.0.1:${p}/api/admin/sync" && echo ""
}

cmd_stats() {
  local p tok; p="$(read_env_val HOST_PORT "8790")"; tok="$(read_env_val ADMIN_TOKEN "")"
  curl -fsS -H "Authorization: Bearer ${tok}" "http://127.0.0.1:${p}/api/admin/stats" && echo ""
}

cmd_export() {
  local p tok out; p="$(read_env_val HOST_PORT "8790")"; tok="$(read_env_val ADMIN_TOKEN "")"
  out="qdnpc-feedback-all-$(date +%Y%m%d-%H%M%S).csv"
  curl -fsS -H "Authorization: Bearer ${tok}" -o "$out" "http://127.0.0.1:${p}/api/admin/feedback?format=csv"
  echo "✅ 已导出全站反馈 CSV: ${SCRIPT_DIR}/${out}"
}

cmd_stop() { detect_compose; "${COMPOSE_CMD[@]}" down; }

case "${1:-up}" in
  up|start|restart) cmd_up ;;
  status) cmd_status ;;
  logs) cmd_logs ;;
  sync) cmd_sync ;;
  stats) cmd_stats ;;
  export-feedback) cmd_export ;;
  stop|down) cmd_stop ;;
  *) echo "用法: $0 [up|status|logs|sync|stats|export-feedback|stop]" >&2; exit 1 ;;
esac
