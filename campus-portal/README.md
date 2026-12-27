# 出差报销助手（TripExpense Assistant）校内推广站 & 自动定时镜像服务

本目录包含面向高校教职工微信群推广的 **极简高审美 H5 校内发布页**、**GitHub Releases → 校内服务器自动定时镜像发布引擎**、**零隐私下载统计**以及**第一批真实使用反馈收集服务**。

> 📌 **交付给部门技术员一键上线请直接查看：[DEPLOY.md](DEPLOY.md)**

---

## 核心特性（最新版）

1. **极简聚焦 UI 与零外网依赖同源媒体**：
   - 4 板块清晰动线：**智能焦点下载舱 → 三合一宽屏大展台 → Win/Mac 首次放行图解 → 30 秒真实反馈 + 简洁免责声明**。
   - 全部演示素材（H.264 1080P 演示视频 `public/media/guide.mp4`、新版高清一页纸海报 `public/media/poster.png`、实机工作台截图 `public/media/screenshot.png` 与封面图）均同源托管，纯校园网秒开秒播，无外网依赖。
   - 智能设备识别：电脑端自动匹配当前系统（Windows / macOS）一次只展示 2 项精简安装包，手机微信群打开自动提示「一键复制链接发给文件传输助手在电脑下载」。
2. **重点打磨：Windows & macOS 首次打开图形界面放行教程**：
   - 与顶部下载系统自动联动：切换 Windows 或 macOS 下载时，下方放行指南自动同步切换。
   - **Windows**：内置高保真可交互 SmartScreen 蓝色弹窗模拟，老师可直接点「更多信息 → 仍要运行」练手体验。
   - **macOS（含 M1~M5 与 Sequoia 15+）**：清晰图解先拖入「应用程序」、红叉警示「千万别点移到废纸篓」、直达「系统设置 → 隐私与安全性 → 仍要打开」，并附一键复制终端命令。
3. **自动定时与 GitHub 保持一致 + 双通道高速下载**：
   - 最新版全平台安装包与 `SHA256SUMS.txt` 均同时提供 **⚡ 校内服务器高速下载** 与 **🐙 GitHub 官方下载** 双通道。
   - 校内服务器默认每 15 分钟自动检查 GitHub Releases，**仅下载最新 1 个版本到本地**（`KEEP_RELEASES=1`），下载后用官方 `SHA256SUMS.txt` **强校验 SHA-256 哈希**原子发布，发新版时自动清理旧版目录释放磁盘。
   - 支持配置 **GitHub Release Webhook（`POST /api/sync`）** 实现发版秒级同步。
4. **第一批真实反馈收集 & 零隐私统计 & 安全加固**：
   - 30 秒轻量反馈表单自动落盘 `data/feedback.jsonl` 与带 UTF-8 BOM 的 `data/feedback.csv`（已内置防 Excel 公式注入转义，双击直接打开不乱码）。
   - 内置零隐私分平台下载计数（`data/download-stats.json`，不记录任何 IP/UA/身份信息），提供 `/api/admin/stats` 支撑推广汇报。
   - 全站默认启用安全响应头（`Referrer-Policy` / `X-Frame-Options` / `X-Content-Type-Options`）与可配置的 `TRUST_PROXY` 反代真实 IP 限流保护。

---

## 快速部署方式

### 方式 A：Docker Compose 一键部署（最推荐，详见 [DEPLOY.md](DEPLOY.md)）

```bash
cd campus-portal
chmod +x deploy.sh
./deploy.sh
```

或使用标准 Docker Compose 命令：

```bash
cd campus-portal
cp .env.example .env
# 按需修改 .env（建议配置 ADMIN_TOKEN、CAMPUS_PUBLIC_BASE_URL、反代时设 TRUST_PROXY=true）
docker compose up -d --build
```

### 方式 B：打包生成可分发给技术员的 Docker Compose 一键部署压缩包

在 `campus-portal` 目录下执行：

```bash
npm run package:docker
```

将自动跑完测试、清理运行态缓存/私钥并生成干净的 `.tar.gz` 与 `.zip` 一键部署包及 `SHA256SUMS.txt` 到仓库 `release/` 目录，直接发给技术员解压运行 `./deploy.sh` 即可上线。

### 方式 C：Linux 裸机 Node.js 18+ + systemd + Nginx 部署

```bash
cp -r campus-portal /opt/tripexpense-portal
cd /opt/tripexpense-portal
cp .env.example .env
npm run sync
sudo cp deploy/tripexpense-portal.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now tripexpense-portal
sudo cp deploy/nginx.conf /etc/nginx/conf.d/tripexpense-portal.conf
sudo nginx -t && sudo systemctl reload nginx
```

### 方式 D：纯静态 Nginx + 系统 Cron 定时同步（免常驻 Node 进程）

1. Nginx 站点根目录指向 `campus-portal/public/`；
2. 参考 `deploy/sync-releases.cron` 配置每 15 分钟执行 `node /opt/tripexpense-portal/server/sync-releases.mjs --once`。

---

## 管理员常用运维命令

- **通过一键脚本快捷运维（共 6 条常用命令）**：
  ```bash
  ./deploy.sh status           # 容器状态与健康检查
  ./deploy.sh logs             # 实时查看同步与运行日志
  ./deploy.sh sync             # 立即手动触发一次同步
  ./deploy.sh stats            # 查看零隐私下载与反馈统计
  ./deploy.sh export-feedback  # 导出教职工反馈 CSV
  ./deploy.sh stop             # 停止并移除容器（保留持久化数据）
  ```
- **通过 HTTP 接口远程调用（仅支持 HTTP Header 鉴权，禁止 URL 参数传 `token`）**：
  ```bash
  # 导出教职工反馈 Excel CSV
  curl -H "Authorization: Bearer <ADMIN_TOKEN>" -o tripexpense-feedback.csv \
    "https://<校内域名>/api/admin/feedback?format=csv"

  # 查看零隐私下载与反馈汇总
  curl -H "Authorization: Bearer <ADMIN_TOKEN>" \
    "https://<校内域名>/api/admin/stats"

  # 手动触发同步
  curl -X POST -H "Authorization: Bearer <ADMIN_TOKEN>" \
    "https://<校内域名>/api/sync"
  ```
- **重新生成校内同源视觉素材（海报 / 视频封面 / H.264 MP4）**：
  ```bash
  npm run build:media
  ```
- **运行全链路自动化回归测试**：
  ```bash
  npm test
  ```

---

## 附：直接发教职工微信群的推广文案模板

> 【推荐一款学院自研免费神器】**出差报销助手（TripExpense Assistant）**
> 每次出差回来算补助、查 46 号文住宿标准、贴发票都要折腾半天？
> 教育技术与信息中心做了一款**纯本机离线**开源免费工具：
> ✅ 把发票、12306 压缩包、出差通知**一把拖进去**，3 分钟自动核对完毕
> ✅ 一键出齐可直接打印交财务的 **5 套标准报销单据**（含高清 2 合 1 发票拼版）
> ✅ 内置 46 号文全国 96 城淡旺季标准，带学生自动分流，退单 10 秒改完重打
> ✅ **一页纸上手指南 + 23 秒视频演示 + Win/Mac 首次打开放行图解 + 校内高速下载**：
> 👉 `https://<替换为你的校内推广域名>`
> （手机点开可先点「发给电脑」转到文件传输助手；首批试用中，用完欢迎顺手在页面底部花 30 秒留条真实反馈！）
