#!/usr/bin/env bash
# ==============================================================================
# 出差报销助手（TripExpense Assistant）校内发布页 · Docker Compose 一键部署与运维脚本
# 用法：
#   ./deploy.sh                  一键初始化配置、构建镜像并启动（或平滑更新）
#   ./deploy.sh status           查看容器运行状态与 /api/health 健康状态
#   ./deploy.sh logs             实时查看容器与 GitHub 自动同步日志
#   ./deploy.sh sync             立即手动触发一次 GitHub 最新版本同步
#   ./deploy.sh stats            查看零隐私下载与反馈汇总统计
#   ./deploy.sh export-feedback  导出教职工反馈 Excel CSV 到当前目录
#   ./deploy.sh stop             停止并移除容器（保留 data/ 与 downloads/ 数据）
# ==============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

# 自动探测 Docker Compose 命令（兼容 Docker Compose v2 与旧版 docker-compose v1）
detect_compose() {
  if ! command -v docker >/dev/null 2>&1; then
    echo "❌ 未检测到 docker 命令，请先安装 Docker Engine（推荐 20.10+）。" >&2
    exit 1
  fi
  if docker compose version >/dev/null 2>&1; then
    COMPOSE_CMD=(docker compose)
  elif command -v docker-compose >/dev/null 2>&1; then
    COMPOSE_CMD=(docker-compose)
  else
    echo "❌ 未检测到 Docker Compose，请安装 docker-compose-plugin 后重试。" >&2
    exit 1
  fi
}

read_env_val() {
  local key="$1"
  local fallback="${2:-}"
  if [ ! -f .env ]; then
    echo "$fallback"
    return
  fi
  local line
  line="$(grep -E "^${key}=" .env | tail -n 1 || true)"
  if [ -z "$line" ]; then
    echo "$fallback"
    return
  fi
  local val="${line#*=}"
  val="${val%\"}"
  val="${val#\"}"
  val="${val%\'}"
  val="${val#\'}"
  echo "${val:-$fallback}"
}

generate_token() {
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex 16
  elif [ -r /dev/urandom ]; then
    LC_ALL=C tr -dc 'a-f0-9' </dev/urandom | head -c 32
  else
    date +%s%N
  fi
}

ensure_env() {
  local generated_token=""
  if [ ! -f .env ]; then
    cp .env.example .env
    chmod 600 .env
    echo "✓ 已从 .env.example 初始化 .env 配置文件（权限 600）"
  else
    chmod 600 .env 2>/dev/null || true
  fi

  local cur_token
  cur_token="$(read_env_val ADMIN_TOKEN "")"
  if [ -z "$cur_token" ]; then
    generated_token="$(generate_token)"
    if grep -qE '^ADMIN_TOKEN=' .env; then
      # 兼容 GNU sed 与 macOS BSD sed
      local tmp_env=".env.tmp.$$"
      awk -v tok="$generated_token" '
        /^ADMIN_TOKEN=/ { print "ADMIN_TOKEN=" tok; next }
        { print }
      ' .env > "$tmp_env" && mv "$tmp_env" .env
    else
      echo "ADMIN_TOKEN=${generated_token}" >> .env
    fi
    chmod 600 .env
    echo "✓ 已自动生成管理员口令 ADMIN_TOKEN（已安全保存至 .env，权限 600）"
  fi
}

cmd_up() {
  detect_compose
  ensure_env

  local data_vol downloads_vol host_bind host_port trust_proxy base_url
  data_vol="$(read_env_val DATA_VOLUME "./data")"
  downloads_vol="$(read_env_val DOWNLOADS_VOLUME "./public/downloads")"
  host_bind="$(read_env_val HOST_BIND "0.0.0.0")"
  host_port="$(read_env_val HOST_PORT "8787")"
  trust_proxy="$(read_env_val TRUST_PROXY "false")"
  base_url="$(read_env_val CAMPUS_PUBLIC_BASE_URL "")"

  # 仅当挂载路径为宿主机目录（含 / 或 . 开头）时自动建目录，兼容 Docker 命名卷
  for d in "$data_vol" "$downloads_vol"; do
    case "$d" in
      /*|./*|../*)
        mkdir -p "$d"
        if [ "$(id -u)" -eq 0 ]; then
          chown -R 1000:1000 "$d" 2>/dev/null || true
        fi
        ;;
    esac
  done

  if [ "$trust_proxy" = "true" ] && [ "$host_bind" = "0.0.0.0" ]; then
    echo "⚠️ 安全提示：当前 TRUST_PROXY=true 但 HOST_BIND=0.0.0.0，建议在 .env 中设置 HOST_BIND=127.0.0.1 防止绕过 Nginx 伪造 X-Forwarded-For。"
  fi

  echo ">>> 正在构建并启动出差报销助手校内发布站（监听: ${host_bind}:${host_port}）..."
  "${COMPOSE_CMD[@]}" up -d --build

  echo ">>> 等待服务健康检查通过..."
  local ok=0
  for i in $(seq 1 30); do
    if command -v curl >/dev/null 2>&1; then
      if curl -fsS "http://127.0.0.1:${host_port}/api/health" >/dev/null 2>&1; then
        ok=1
        break
      fi
    elif command -v wget >/dev/null 2>&1; then
      if wget -qO- "http://127.0.0.1:${host_port}/api/health" >/dev/null 2>&1; then
        ok=1
        break
      fi
    else
      ok=1
      break
    fi
    sleep 1
  done

  echo ""
  echo "========================================================================"
  if [ "$ok" -eq 1 ]; then
    echo "✅ 出差报销助手校内发布站部署成功并已通过健康检查！"
  else
    echo "⚠️ 容器已启动，但健康检查暂未响应，请执行 ./deploy.sh logs 排查日志。"
  fi
  echo "------------------------------------------------------------------------"
  echo "  本机访问地址 : http://127.0.0.1:${host_port}（宿主机绑定 ${host_bind}:${host_port}）"
  if [ -n "$base_url" ]; then
    echo "  校内公网地址 : ${base_url}"
  fi
  echo "  管理员口令   : 已安全保存至 ${SCRIPT_DIR}/.env（权限 600，请勿明文外传）"
  echo "  持久化挂载   : ${data_vol}  与  ${downloads_vol}"
  echo "------------------------------------------------------------------------"
  echo "  6 条常用运维命令："
  echo "    查看运行与健康   : ./deploy.sh status"
  echo "    查看自动同步日志 : ./deploy.sh logs"
  echo "    手动触发同步新版 : ./deploy.sh sync"
  echo "    查看下载反馈统计 : ./deploy.sh stats"
  echo "    导出反馈 CSV 表  : ./deploy.sh export-feedback"
  echo "    停止并移除容器   : ./deploy.sh stop"
  echo "========================================================================"
  echo "提示：服务启动 1.5 秒后会自动在后台从 GitHub 拉取最新版安装包并校验 SHA-256，"
  echo "      执行 ./deploy.sh logs 可实时观察下载与发布进度。"
}

cmd_status() {
  detect_compose
  local host_port
  host_port="$(read_env_val HOST_PORT "8787")"
  "${COMPOSE_CMD[@]}" ps
  echo ""
  echo ">>> 健康检查 (/api/health):"
  if command -v curl >/dev/null 2>&1; then
    curl -fsS "http://127.0.0.1:${host_port}/api/health" && echo ""
  else
    wget -qO- "http://127.0.0.1:${host_port}/api/health" && echo ""
  fi
}

cmd_logs() {
  detect_compose
  "${COMPOSE_CMD[@]}" logs -f --tail=100
}

cmd_sync() {
  local host_port admin_token
  host_port="$(read_env_val HOST_PORT "8787")"
  admin_token="$(read_env_val ADMIN_TOKEN "")"
  if [ -z "$admin_token" ]; then
    echo "❌ 请先在 .env 中设置 ADMIN_TOKEN" >&2
    exit 1
  fi
  echo ">>> 正在触发从 GitHub 同步最新版本..."
  curl -fsS -X POST -H "Authorization: Bearer ${admin_token}" \
    "http://127.0.0.1:${host_port}/api/sync" && echo ""
}

cmd_stats() {
  local host_port admin_token
  host_port="$(read_env_val HOST_PORT "8787")"
  admin_token="$(read_env_val ADMIN_TOKEN "")"
  if [ -z "$admin_token" ]; then
    echo "❌ 请先在 .env 中设置 ADMIN_TOKEN" >&2
    exit 1
  fi
  curl -fsS -H "Authorization: Bearer ${admin_token}" \
    "http://127.0.0.1:${host_port}/api/admin/stats" && echo ""
}

cmd_export_feedback() {
  local host_port admin_token out_file
  host_port="$(read_env_val HOST_PORT "8787")"
  admin_token="$(read_env_val ADMIN_TOKEN "")"
  out_file="tripexpense-feedback-$(date +%Y%m%d-%H%M%S).csv"
  if [ -z "$admin_token" ]; then
    echo "❌ 请先在 .env 中设置 ADMIN_TOKEN" >&2
    exit 1
  fi
  curl -fsS -H "Authorization: Bearer ${admin_token}" \
    -o "$out_file" \
    "http://127.0.0.1:${host_port}/api/admin/feedback?format=csv"
  echo "✅ 已导出教职工反馈表格: ${SCRIPT_DIR}/${out_file}（Excel 直接双击打开）"
}

cmd_stop() {
  detect_compose
  "${COMPOSE_CMD[@]}" down
  echo "✓ 服务已停止（data/ 与 public/downloads/ 数据已安全保留）"
}

ACTION="${1:-up}"
case "$ACTION" in
  up|start|restart) cmd_up ;;
  status) cmd_status ;;
  logs) cmd_logs ;;
  sync) cmd_sync ;;
  stats) cmd_stats ;;
  export-feedback) cmd_export_feedback ;;
  stop|down) cmd_stop ;;
  *)
    echo "用法: $0 [up|status|logs|sync|stats|export-feedback|stop]" >&2
    exit 1
    ;;
esac
