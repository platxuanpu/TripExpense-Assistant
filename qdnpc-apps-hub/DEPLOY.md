# `apps.qdnpc.edu.cn` 应用软件共创平台 · 服务器部署与无损升级说明书

## 一、3 步首次一键部署

> 前置条件：Linux 服务器（Ubuntu / Debian / CentOS / Rocky / 银河麒麟均可），已安装 **Docker Engine 20.10+** 与 **Docker Compose**，建议预留 ≥ 2 GB 磁盘空间。

```bash
# 1. 解压一键部署包至 /opt（.tar.gz 或 .zip 二选一）
sudo mkdir -p /opt
sudo tar -xzf qdnpc-apps-hub-docker-v*.tar.gz -C /opt
cd /opt/qdnpc-apps-hub

# 2. 初始化配置并按需调整 .env
cp .env.example .env
vim .env   # 按需修改 HOST_PORT、CAMPUS_PUBLIC_BASE_URL、TRUST_PROXY（接 Nginx 设 true）、GITHUB_TOKEN

# 3. 一键构建并启动
chmod +x deploy.sh
./deploy.sh
```

脚本会自动生成 32 位 `ADMIN_TOKEN`（如 `.env` 未填）、构建镜像、启动容器并完成 `/api/health` 健康检查。

常用运维命令：

```bash
./deploy.sh status           # 查看容器状态与健康检查
./deploy.sh logs             # 实时查看运行与 GitHub 镜像同步日志
./deploy.sh sync             # 立即手动触发一次全站开源软件同步
./deploy.sh stats            # 查看零隐私下载量与反馈汇总
./deploy.sh export-feedback  # 导出全站反馈 CSV（UTF-8 BOM，Excel 双击不乱码）
./deploy.sh stop             # 停止服务（安全保留 data/、downloads/ 与 .env）
```

---

## 二、已部署服务器无损升级（保留全部历史数据）

当 GitHub 发布新版 `qdnpc-apps-hub-docker-v*.tar.gz` 时，按以下步骤升级，**100% 保留原有 `.env`、`data/`（已上架软件清单、上传图标、下载统计、师生反馈）和 `downloads/`（已缓存安装包）**：

```bash
# 1. 解压新版部署包到临时目录（切勿直接清空 /opt/qdnpc-apps-hub）
rm -rf /tmp/qdnpc-apps-hub-upgrade
mkdir -p /tmp/qdnpc-apps-hub-upgrade
tar -xzf qdnpc-apps-hub-docker-v*.tar.gz -C /tmp/qdnpc-apps-hub-upgrade

# 2. 仅覆盖程序源码与模板文件，严格排除 .env、data/ 与 downloads/
rsync -av --delete \
  --exclude='.env' \
  --exclude='data/' \
  --exclude='downloads/' \
  /tmp/qdnpc-apps-hub-upgrade/qdnpc-apps-hub/ \
  /opt/qdnpc-apps-hub/

# 3. 重建镜像并无损重启（自动衔接原有数据卷）
cd /opt/qdnpc-apps-hub
chmod +x deploy.sh
docker compose up -d --build

# 4. 校验服务健康状态并清理临时目录
./deploy.sh status
rm -rf /tmp/qdnpc-apps-hub-upgrade
```

> **提示**：如服务器未安装 `rsync`，也可用以下方式覆盖代码目录（同样不会动 `.env`、`data/`、`downloads/`）：
> ```bash
> cd /opt/qdnpc-apps-hub
> cp -r /tmp/qdnpc-apps-hub-upgrade/qdnpc-apps-hub/{server,public,seed,deploy,Dockerfile,docker-compose.yml,deploy.sh,package.json,DEPLOY.md,README.md,.env.example,.dockerignore} .
> docker compose up -d --build
> ```

---

## 三、GitHub 自动定时镜像与 Webhook 秒级同步

- **默认自动定时同步**：平台内置同步引擎，每 **15 分钟**自动检测所有 GitHub 开源软件（含「出差报销助手」）的最新 Release，拉取桌面端安装包并严格核对 `SHA256SUMS.txt`，自动跳过 `qdnpc-apps-hub-docker-*` 与 `tripexpense-campus-portal-docker-*` 部署包，并清理旧版缓存释放空间。
- **可选 GitHub Webhook 秒级同步**：
  1. 在 `.env` 中配置强随机密钥 `GITHUB_WEBHOOK_SECRET=<你的密钥>` 并重启 `./deploy.sh`；
  2. 在对应 GitHub 仓库的 `Settings → Webhooks → Add webhook` 中填写：
     - Payload URL：`https://apps.qdnpc.edu.cn/api/webhook/github`
     - Content type：`application/json`
     - Secret：与 `.env` 中 `GITHUB_WEBHOOK_SECRET` 一致
     - Events：勾选 `Releases`
  3. 此后每当 GitHub 发布新 Release，校内镜像站会在数秒内自动完成拉取与切换，无需等待 15 分钟轮询。

---

## 四、日常在网页后台维护软件（无需改配置文件）

1. 浏览器访问 `https://apps.qdnpc.edu.cn/admin`（或 `http://<服务器IP>:8790/admin`）。
2. 输入 `.env` 中的 `ADMIN_TOKEN` 登录。
3. 可直接在线：
   - 点击 **➕ 上架新软件**：填写名称、简介、上传大图标，选择「GitHub 开源镜像 / 本地安装包 / Web 在线工具」，保存即刻生效；
   - 点击 **🔄 同步**：随时手动触发某款或全部开源软件从 GitHub 同步最新版到校内服务器；
   - 切换 **💬 真实反馈**：按软件筛选查看师生反馈，并一键导出带 UTF-8 BOM 的 Excel CSV 表格。

---

## 五、Nginx 反向代理接入

参考 `deploy/nginx.conf`，配置好域名 `apps.qdnpc.edu.cn` 与 SSL 证书后，记得将 `.env` 中 `TRUST_PROXY=true` 与 `CAMPUS_PUBLIC_BASE_URL=https://apps.qdnpc.edu.cn` 写入并重新执行 `./deploy.sh`。

---

## 六、数据持久化位置

- `.env`：站点运行配置与管理员口令
- `data/apps-store.json`：所有已上架/草稿软件清单
- `data/uploads/`：后台上传的图标、截图与本地安装包
- `data/feedback/`：分软件与全站反馈 CSV / JSONL
- `data/download-stats.json`：零隐私下载统计
- `downloads/<appId>/<tag>/`：各开源软件自动同步的最新安装包缓存
