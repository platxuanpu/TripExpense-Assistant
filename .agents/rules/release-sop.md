---
trigger: model_decision
description: 发布 TripExpense Assistant（出差报销助手）新版本、升级版本号、同步校内平台（qdnpc-apps-hub / campus-portal）、提交 GitHub 或推送 v* Release Tag 时必须严格遵循的标准发版 SOP 与合规铁律。
---

# TripExpense Assistant 标准发版 SOP 与提交规范

每次发布新版本（例如 `vX.Y.Z`）必须严格按本流程执行，缺一不可：

## 一、不可违背的红线
1. **桌面端安装包零膨胀**：根目录 `package.json` 的 `build.files` 必须严格保持 `["electron/**", "src/**", "package.json", "!**/*.map"]`，严禁将 `qdnpc-apps-hub/`、`campus-portal/`、`.agents/` 或任何部署包打入 Electron 桌面安装包。
2. **双平台与防误识别定位**：
   - `qdnpc-apps-hub/`（`apps.qdnpc.edu.cn`）是学院正式定稿的校内发布平台，Release 资产命名必须以 `qdnpc-apps-hub-docker-v` 开头；
   - `campus-portal/` 为早期单应用历史兼容版，命名以 `tripexpense-campus-portal-docker-v` 开头；
   - 两个同步引擎（`qdnpc-apps-hub/server/sync-engine.mjs`、`qdnpc-apps-hub/seed/apps.json`、`campus-portal/server/sync-releases.mjs`）均须排除上述两类部署包，绝不误认成桌面客户端。
3. **仓库纯净度与隐私零泄露**：严禁提交 `.env`（仅保留 `.env.example`）、`data/`、`downloads/`、`records/`、`draft_files/`、`release/`、`node_modules/`、真实票据/人名、46 号文原件 PDF 或任何本机绝对路径（`/Volumes/`、`/Users/`）。
4. **严禁覆写已发布的线上 Tag**：线上修复一律递增版本号发新 Tag，绝不强推覆盖旧 Tag。

## 二、标准发版 5 步 SOP
假设本次目标版本为 `X.Y.Z`（Tag 为 `vX.Y.Z`）：

### 第 1 步：全仓同步版本号与更新日志
1. 更新 `package.json`、`package-lock.json`（根 `version` 与 `packages[""].version`）与 `src/index.html`（`#ver`）中的版本号为 `X.Y.Z`，全局检查确认无旧版本号残留。
2. 在 `CHANGELOG.md` 顶部新增 `## [X.Y.Z] - YYYY-MM-DD` 章节，清晰记录桌面端及校内平台变更要点。
3. 若界面发生显著变化，同步更新脱敏实机截图 `docs/screenshot.png`。

### 第 2 步：一键同步双校内平台元数据与截图
```bash
npm run hub:sync
node scripts/sync-campus-portal.mjs
```
- 自动对齐 `qdnpc-apps-hub/public/custom/trip-expense/{config.js,index.html,app.js,media/screenshot.png}` 及 `campus-portal/public/portal-meta.json`。

### 第 3 步：执行全量发布门禁测试（必须 100% 绿灯）
```bash
npm run prebuild              # 离线 vendor 资产校验 + 全量自动化测试（含 batch15 / batch16）
npm run hub:check             # 校验平台版本/截图同步、仓库指向、防误识别、Git 纯净度与桌面隔离
npm run hub:test              # 运行 apps.qdnpc.edu.cn 全链路测试
npm --prefix campus-portal test
```
- 可选本地打包冒烟：`npm run hub:package:release`，验证完后务必删除临时 `release/qdnpc-apps-hub-docker-*` 产物。

### 第 4 步：纯净度复核与规范提交推送
1. 执行 `git status -uall --short` 与 `git diff --cached --name-only`，确认零 `.env`、`data/`、`downloads/`、`node_modules/`、`.dmg`/`.exe` 或本机绝对路径混入，且 `deploy.sh` 具备 `100755` 可执行权限。
2. 按 Conventional Commits 规范提交并推送至 `origin main`：
   ```bash
   git add <变更文件清单>
   git commit -m "release(vX.Y.Z): <简明英文核心变更摘要>"
   git push origin main
   ```

### 第 5 步：打标触发双端 + 校内平台自动发布
```bash
git tag -a vX.Y.Z -m "Release vX.Y.Z"
git push origin vX.Y.Z
```
- 推送 `vX.Y.Z` Tag 将自动触发 `.github/workflows/release.yml`：
  1. `test`（全量核心测试 + `hub:check` + `hub:test`）；
  2. `build-mac`（macOS arm64 + x64 DMG）；
  3. `build-win`（Windows x64 Setup + Portable EXE）；
  4. `build-apps-hub`（门禁测试 + 产出 `qdnpc-apps-hub-docker-vX.Y.Z.{tar.gz,zip}` 及独立 `-SHA256SUMS.txt`）；
  5. `build-campus-portal`（兼容旧包 `tripexpense-campus-portal-docker-vX.Y.Z.tar.gz`）；
  6. `publish-release`（汇总 `SHA256SUMS.txt` 并发布 Release 及含首次部署/无损升级指引的说明正文）。
- 推送完成后向用户汇报：**Commit Hash**、**GitHub Actions 构建状态页链接** 与 **`vX.Y.Z` Release 页面地址**。
