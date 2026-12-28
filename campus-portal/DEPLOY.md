# 出差报销助手 · 校内发布站 Docker Compose 一键部署手册（技术员交接版）

本文档面向负责上线运维的部门技术员，**无需 Node.js 或前端开发经验**，服务器装有 Docker 即可 **3 分钟完成校内上线**。

> **⚡ 30 秒极速上手（先跑起来再细调，直接照抄这 4 行）**
> ```bash
> sudo mkdir -p /opt && sudo tar -xzf tripexpense-campus-portal-docker-v*.tar.gz -C /opt
> cd /opt/tripexpense-campus-portal
> chmod +x deploy.sh && ./deploy.sh
> ```
> 启动成功后浏览器打开 **`http://<服务器IP>:8787`** 即可验收！脚本会自动创建 `.env`（权限 `600`）、生成随机管理员口令并在后台自动拉取最新 4 端安装包。如需绑定学校正式域名/Nginx 或配置代理，按下方「第 2 步」修改 `.env` 后再执行一次 `./deploy.sh` 即可生效。

---

## 一、服务器环境要求

- **操作系统**：Linux（CentOS / Rocky / Ubuntu / Debian / 银河麒麟等均可）或 macOS
- **基础软件**：已安装 **Docker Engine 20.10+** 与 **Docker Compose**（v2 `docker compose` 或 v1 `docker-compose` 均兼容）
- **磁盘空间**：建议预留 **≥ 2 GB**（服务默认仅在本地保留最新 1 个版本的 4 端安装包，约 360 MB；发新版时自动删除旧版目录释放空间）
- **网络要求**：
  - 校内教职工能访问本服务器 HTTP/HTTPS 端口（默认 `8787`，建议前端接校内 Nginx 提供 80/443 域名访问）
  - 服务器本身可访问 `api.github.com` 与 `github.com`（如校内服务器需走出口代理或加速镜像，可在 `.env` 中配置 `HTTPS_PROXY` 或 `GITHUB_DOWNLOAD_PROXY`）
- **纯内网零外网依赖体验**：本部署包已内置全部同源视觉与演示素材（`public/media/` 下的 H.264 演示视频 `guide.mp4`、新版高清海报 `poster.png`、实机工作台截图 `screenshot.png` 与封面图），教职工纯校园网打开即秒播秒看，无需外网访问 GitHub。

---

## 二、3 步一键部署上线

### 第 1 步：上传并解压部署包

将压缩包上传到校内服务器（示例路径 `/opt/`）：

```bash
sudo mkdir -p /opt
sudo tar -xzf tripexpense-campus-portal-docker-*.tar.gz -C /opt
cd /opt/tripexpense-campus-portal
```

### 第 2 步：按校内实际情况配置 `.env`（推荐先配这 3 项）

```bash
cp .env.example .env
vim .env
```

重点关注以下配置项（其余保持默认即可）：

| 配置项 | 说明 | 推荐填写值 |
| :--- | :--- | :--- |
| `HOST_BIND` / `HOST_PORT` | 宿主机监听地址与端口 | 接本机 Nginx 且 `TRUST_PROXY=true` 时设 **`HOST_BIND=127.0.0.1`**（防绕过反代伪造 `X-Forwarded-For`）；端口默认 `8787` |
| `TRUST_PROXY` | 是否运行在 Nginx / SLB 反向代理之后 | **接 Nginx 反代设为 `true` 并配合 `HOST_BIND=127.0.0.1`**；直接暴露端口保持 `false` |
| `USE_NGINX_DOWNLOADS_BEACON` | Nginx 静态直出 `/downloads/` 时启用前端零隐私下载计数 | Nginx 直出 `/downloads/` 时设为 `true`（由服务端动态注入 `/config.js`，升级不丢配置） |
| `CAMPUS_PUBLIC_BASE_URL` | 校内正式访问根地址（用于生成绝对下载链接） | 如 `https://baoxiao.qdnpc.edu.cn`（留空则自动使用相对路径 `/downloads/...`） |
| `SUPPORT_INFO` | 页面「常见问题」第 5 问的技术支持说明 | 可直接追加办公电话/房间号/交流群（写入 `.env`，覆盖升级不丢失） |
| `DATA_VOLUME` / `DOWNLOADS_VOLUME` | 持久化数据与安装包目录（或 Docker 命名卷） | 默认 `./data` 与 `./public/downloads`；**强烈推荐改为独立路径**如 `/var/lib/tripexpense-portal/data` 与 `/var/lib/tripexpense-portal/downloads` |
| `ADMIN_TOKEN` | 管理员接口口令（仅接受 HTTP Header，禁止 URL 传参） | 设高强度口令（**如留空，`./deploy.sh` 自动生成 32 位随机口令并设 `.env` 权限 `600`**） |
| `GITHUB_TOKEN` | 可选：只读 GitHub Token | 建议配置，避免未认证 60 次/小时 API 限流 |
| `HTTPS_PROXY` / `GITHUB_DOWNLOAD_PROXY` | 可选：校内出口代理或加速镜像前缀 | ⚠️ **安全提醒**：严禁使用不可信公共第三方代理，仅填写校内自建或可信机构代理（下载后强制校验官方 SHA-256） |

> 配置全部集中在 `.env` 中（权限 `600`），服务端会按 `.env` 动态输出 `/config.js`，**无需手改 `public/config.js`**，后续无损升级部署包不会覆盖任何个性化配置。

### 第 3 步：一键构建并启动

```bash
chmod +x deploy.sh
./deploy.sh
```

脚本会自动完成：检查 Docker 环境 → 补全 `.env` 与随机 `ADMIN_TOKEN` → 创建 `data/` 与 `public/downloads/` 挂载目录 → `docker compose up -d --build` → 等待 `/api/health` 健康检查通过，并打印所有访问地址与运维命令。

> 不使用脚本也可以直接执行标准命令：`docker compose up -d --build`。

---

## 三、上线后 5 项验收检查

1. **查看首次自动同步日志**（启动 1.5 秒后会自动从 GitHub 拉取最新版 4 端安装包并校验 `SHA256SUMS.txt`）：
   ```bash
   ./deploy.sh logs
   ```
   看到类似 `[sync] 发布清单已更新: 最新版本 v2.5.2 | 校内仅镜像最新 1 版 ... | 失败 0` 即表示校内安装包与更新日志已全部就绪（后续每发新版会自动随 GitHub Release 同步更新）。
2. **检查健康状态**：
   ```bash
   ./deploy.sh status
   ```
   确认返回 `"ok": true` 且 `"latestTag"` 与 GitHub 最新版一致。
3. **浏览器打开页面验证**：访问 `http://<服务器IP>:8787`（或校内正式域名），确认：
   - 页面首屏正常显示「出差报销助手」与智能双端下载舱；
   - 点击 **⚡ 校内高速下载** 可满速下载安装包，且 **🐙 GitHub 下载** 链接正常；
   - 点击演示视频可流畅播放、一页纸海报与实机界面清晰可见；
   - 在底部提交一条测试反馈并确认收到 `FB-...` 编号。
4. **验证反馈导出与统计**：
   ```bash
   ./deploy.sh stats
   ./deploy.sh export-feedback
   ```
5. **（推荐）配置 Nginx 反向代理与 HTTPS**：
   - 参考 `deploy/nginx.conf` 接入校内域名与 SSL 证书（已默认关闭 `autoindex`、禁止访问 `.env` 与 `data/`、并对齐 `/opt/tripexpense-campus-portal/` 路径）；
   - 若使用 Nginx 的 `location /downloads/` 直接零拷贝托管安装包（千兆内网性能最优），仅需在 `.env` 中完成三项配置：
     1. `HOST_BIND=127.0.0.1`（禁止外网绕过 Nginx 直连容器端口伪造 `X-Forwarded-For`）；
     2. `TRUST_PROXY=true`；
     3. `USE_NGINX_DOWNLOADS_BEACON=true`（服务端自动注入 `/config.js`，无需手改前端文件）；
     4. 重启生效：`./deploy.sh`。

---

## 四、日常运维与数据管理

所有业务数据均通过卷挂载持久化在宿主机当前目录，**容器重建或升级不会丢失任何数据**：

- `data/feedback.csv`：教职工真实反馈表（带 UTF-8 BOM + 防 Excel 公式注入，直接双击打开）
- `data/feedback.jsonl`：反馈原始 JSON 记录
- `data/download-stats.json`：零隐私分平台/分渠道下载计数（绝不记录 IP / UA / 个人身份）
- `data/releases.json`：最新版本元数据快照
- `public/downloads/<tag>/`：校内本地已校验的最新版安装包缓存

### 6 条常用运维命令一览

```bash
./deploy.sh status           # 1. 查看容器状态与健康检查
./deploy.sh logs             # 2. 实时追踪运行与自动同步日志
./deploy.sh sync             # 3. 立即手动同步一次 GitHub 最新版
./deploy.sh stats            # 4. 查询累计下载量与反馈汇总 JSON
./deploy.sh export-feedback  # 5. 导出带时间戳的教职工反馈 CSV
./deploy.sh stop             # 6. 停止服务（保留 data/ 与 downloads/）
```

### 远程查看/导出接口（仅支持 HTTP Header 鉴权，禁止 URL 参数传 `token`）

- **导出反馈 CSV**（必须使用 Header，禁止在 URL 中传 `?token=` 防止泄露到访问日志）：
  ```bash
  curl -H "Authorization: Bearer <ADMIN_TOKEN>" -o feedback.csv \
    "https://<校内域名>/api/admin/feedback?format=csv"
  ```
- **查看下载与反馈汇总统计**：
  ```bash
  curl -H "Authorization: Bearer <ADMIN_TOKEN>" \
    "https://<校内域名>/api/admin/stats"
  ```
- **配置 GitHub 发版秒级实时同步（可选 Webhook）**：
  在 GitHub 仓库 `Settings → Webhooks → Add webhook` 中填入：
  - Payload URL：`https://<校内域名>/api/sync`
  - Content type：`application/json`
  - Secret：与 `.env` 中的 `GITHUB_WEBHOOK_SECRET` 一致
  - Events：仅勾选 **Releases**

---

## 五、常见问题排查（FAQ）

1. **同步日志报错 `GitHub Releases API 请求失败: HTTP 403`**
   - 原因：同出口校园网 IP 触发了 GitHub 未认证 API 的 60 次/小时限流。
   - 解决：在 `.env` 中填入一个只读权限的 `GITHUB_TOKEN`，执行 `./deploy.sh` 重启即可（上限提升至 5,000 次/小时）。
2. **服务器下载 `.dmg` / `.exe` 很慢或超时**
   - 解决：在 `.env` 中配置校内出口代理 `HTTPS_PROXY=http://...` 或校内自建加速前缀 `GITHUB_DOWNLOAD_PROXY=...`（⚠️ **严禁填写不可信公共第三方代理**），然后执行 `./deploy.sh` 与 `./deploy.sh sync`。
3. **8787 端口已被本机其他服务占用**
   - 解决：修改 `.env` 中的 `HOST_PORT=18787`（或其他空闲端口），执行 `./deploy.sh` 即可，无需修改 `docker-compose.yml`。
4. **后续 `v2.5.0+` 部署包有更新如何无损升级？**
   - **仅桌面端发新版时**：无需更新部署包，校内服务每 15 分钟自动从 GitHub Release 同步最新版 4 端安装包、`SHA256SUMS.txt`、版本号与更新日志；下载校验通过后原子切换并自动清理旧版，异常失败时保留现有可用版本。
   - **需要升级校内发布页部署包时（无损保护 `.env` / 反馈数据 / 已下载安装包）**：
     ```bash
     # 方式 1（推荐）：首次部署即在 .env 中设置独立持久化挂载目录，覆盖代码目录零风险
     #   DATA_VOLUME=/var/lib/tripexpense-portal/data
     #   DOWNLOADS_VOLUME=/var/lib/tripexpense-portal/downloads

     # 方式 2：默认目录就地无损升级（解压前先排除 .env / data / public/downloads）
     cd /opt/tripexpense-campus-portal
     sudo cp -p .env /tmp/tripexpense-portal.env.bak
     sudo tar -xzf /path/to/tripexpense-campus-portal-docker-v*.tar.gz -C /opt \
       --exclude='tripexpense-campus-portal/data' \
       --exclude='tripexpense-campus-portal/public/downloads'
     sudo mv /tmp/tripexpense-portal.env.bak /opt/tripexpense-campus-portal/.env
     sudo chmod 600 /opt/tripexpense-campus-portal/.env
     ./deploy.sh
     ```
   - 容器以非 `root` 用户（`node`，UID `1000`）运行，升级后如宿主机挂载目录属主异常，以 `root` 执行 `./deploy.sh` 会自动修正权限。
5. **服务器没有安装 Docker 怎么办？（裸机 Node.js 18+ 备选方案）**
   - 本项目**零第三方 npm 依赖**，若服务器已有 Node.js 18+，解压后可直接运行：
     ```bash
     cd /opt/tripexpense-campus-portal
     cp .env.example .env && chmod 600 .env
     node server/server.mjs
     ```
   - 长期后台托管可参考包内 `deploy/tripexpense-portal.service` 配置 systemd 守护进程。
