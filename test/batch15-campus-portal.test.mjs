import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import {
  csvEscape,
  isAdminAuthorized,
  buildClientConfigPayload,
} from '../campus-portal/server/server.mjs';
import { classifyAsset, syncReleases } from '../campus-portal/server/sync-releases.mjs';
import {
  syncCampusPortal,
  extractLatestChangelog,
  EXPECTED_OWNER,
  EXPECTED_REPO,
} from '../scripts/sync-campus-portal.mjs';
import { packCampusPortal } from '../scripts/pack-campus-portal.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const PORTAL_ROOT = path.join(ROOT, 'campus-portal');

test('batch15.csvFormulaInjection: 校内反馈 CSV 严格防御 Excel 公式注入与控制符', () => {
  assert.equal(csvEscape("=cmd|' /C calc'!A0"), "\"'=cmd|' /C calc'!A0\"");
  assert.equal(csvEscape('+13800138000'), "\"'+13800138000\"");
  assert.equal(csvEscape('-2+3'), "\"'-2+3\"");
  assert.equal(csvEscape('@SUM(1,2)'), "\"'@SUM(1,2)\"");
  assert.equal(csvEscape('\t=HYPERLINK("http://evil")'), "\"'\t=HYPERLINK(\"\"http://evil\"\")\"");
  assert.equal(csvEscape('  =1+1'), "\"'  =1+1\"");
  assert.equal(csvEscape('普通文本\n换行"引号"'), '"普通文本 换行""引号"""');
});

test('batch15.adminHeaderAndDynamicConfig: ADMIN_TOKEN 仅接受请求头且 /config.js 由环境变量动态生成', () => {
  const cfg = {
    adminToken: 'super-secret-token-32bytes',
    githubOwner: EXPECTED_OWNER,
    githubRepo: EXPECTED_REPO,
    campusPublicBaseUrl: 'https://baoxiao.example.edu.cn',
    useNginxDownloadsBeacon: true,
    clientRefreshMinutes: 12,
    orgName: '示例学院信息中心',
    supportInfo: '办公楼 302 室',
    publicDir: path.join(PORTAL_ROOT, 'public'),
    portalMetaPath: path.join(PORTAL_ROOT, 'public', 'portal-meta.json'),
  };

  // URL ?token= 必须被拒绝
  const fakeUrlWithToken = new URL('http://localhost:8787/api/admin/stats?token=super-secret-token-32bytes');
  assert.equal(isAdminAuthorized({ headers: {} }, fakeUrlWithToken, cfg), false, '禁止 URL 参数传递 ADMIN_TOKEN');

  // Authorization: Bearer 与 X-Admin-Token 必须通过
  assert.equal(
    isAdminAuthorized({ headers: { authorization: 'Bearer super-secret-token-32bytes' } }, fakeUrlWithToken, cfg),
    true
  );
  assert.equal(
    isAdminAuthorized({ headers: { 'x-admin-token': 'super-secret-token-32bytes' } }, fakeUrlWithToken, cfg),
    true
  );

  // 动态前端配置payload反映 .env 开关
  const payload = buildClientConfigPayload(cfg);
  assert.equal(payload.useNginxDownloadsBeacon, true);
  assert.equal(payload.campusBaseUrl, 'https://baoxiao.example.edu.cn');
  assert.equal(payload.supportInfo, '办公楼 302 室');
  assert.equal(payload.githubOwner, EXPECTED_OWNER);
  assert.equal(payload.githubRepo, EXPECTED_REPO);
});

test('batch15.releaseNotesXssEscape: Release 更新日志安全转义并拦截 HTML/JS 注入', () => {
  const appJs = fs.readFileSync(path.join(PORTAL_ROOT, 'public', 'app.js'), 'utf8');
  const startEscape = appJs.indexOf('function escapeHtml(str)');
  const endEscape = appJs.indexOf('function formatBytes(bytes)');
  const startMd = appJs.indexOf('function renderInlineMarkdown(rawText)');
  const endMd = appJs.indexOf('function positionSegThumb(');

  assert.ok(startEscape > 0 && endEscape > startEscape, '应找到 escapeHtml 定义');
  assert.ok(startMd > 0 && endMd > startMd, '应找到 renderReleaseMarkdown 定义');

  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(
    `${appJs.slice(startEscape, endEscape)}\n${appJs.slice(startMd, endMd)}\nthis.__render = renderReleaseMarkdown;`,
    sandbox
  );

  const maliciousMd = [
    '## 更新说明 <script>alert("xss")</script>',
    '- 修复 **重要** 问题：<img src=x onerror=alert(1)>',
    '- 非法协议链接：javascript:alert(1)',
    '- 官方对比：https://github.com/platxuanpu/TripExpense-Assistant/releases/tag/v2.5.0',
  ].join('\n');

  const html = sandbox.__render(maliciousMd);
  assert.ok(!html.includes('<script>'), '禁止渲染原始 script 标签');
  assert.ok(!html.includes('<img'), '禁止渲染原始 img 标签');
  assert.ok(!html.includes('href="javascript:'), '禁止生成 javascript: 协议链接');
  assert.ok(html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'), '恶意 HTML 必须严格实体转义');
  assert.ok(html.includes('<strong>重要</strong>'), '正常 Markdown 粗体应正常渲染');
  assert.ok(
    html.includes('href="https://github.com/platxuanpu/TripExpense-Assistant/releases/tag/v2.5.0"'),
    '合法 GitHub 链接应正常渲染'
  );
});

test('batch15.syncFailPreservesOldMirror: 同步下载失败时严禁清空现有可用旧版缓存，且跳过部署包自镜像', async () => {
  assert.equal(classifyAsset('tripexpense-campus-portal-docker-v2.5.0.tar.gz').platform, 'portal-deploy');

  const mockServer = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/repos/platxuanpu/TripExpense-Assistant/releases') {
      const origin = `http://127.0.0.1:${mockServer.address().port}`;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            tag_name: 'v9.9.9',
            name: 'TripExpense Assistant v9.9.9',
            draft: false,
            prerelease: false,
            published_at: '2026-12-28T00:00:00Z',
            html_url: 'https://github.com/platxuanpu/TripExpense-Assistant/releases/tag/v9.9.9',
            body: '## 新版更新\n- 测试回退保护',
            assets: [
              {
                name: 'QDNPC-TripExpense-9.9.9-win-setup.exe',
                size: 1024,
                browser_download_url: `${origin}/dl/broken.exe`,
              },
              {
                name: 'tripexpense-campus-portal-docker-v9.9.9.tar.gz',
                size: 2048,
                browser_download_url: `${origin}/dl/portal.tar.gz`,
              },
            ],
          },
        ])
      );
      return;
    }
    res.writeHead(500);
    res.end('upstream error');
  });

  await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'tea-portal-fail-'));
  try {
    const downloadsDir = path.join(tmpDir, 'public', 'downloads');
    const existingDir = path.join(downloadsDir, 'v2.5.0');
    await fsp.mkdir(existingDir, { recursive: true });
    const existingFile = path.join(existingDir, 'QDNPC-TripExpense-2.5.0-win-setup.exe');
    await fsp.writeFile(existingFile, 'WORKING_EXISTING_INSTALLER');

    const cfg = {
      rootDir: tmpDir,
      publicDir: path.join(tmpDir, 'public'),
      dataDir: path.join(tmpDir, 'data'),
      downloadsDir,
      releasesDataPath: path.join(tmpDir, 'data', 'releases.json'),
      publicReleasesPath: path.join(tmpDir, 'public', 'releases.json'),
      portalMetaPath: path.join(PORTAL_ROOT, 'public', 'portal-meta.json'),
      githubOwner: EXPECTED_OWNER,
      githubRepo: EXPECTED_REPO,
      githubApiBase: `http://127.0.0.1:${mockServer.address().port}`,
      githubToken: '',
      githubDownloadProxy: '',
      campusPublicBaseUrl: '',
      syncIntervalMinutes: 15,
      keepReleases: 1,
      historyReleases: 5,
      downloadTimeoutMs: 5000,
    };

    const res = await syncReleases({ config: cfg, logger: { info() {}, warn() {}, error() {} } });
    assert.equal(res.summary.failedFiles, 1, '仅桌面端安装包应计入失败，不应尝试下载 portal-deploy 部署包');
    assert.equal(res.summary.prunedDirs.length, 0, '存在下载失败时严禁清理旧版缓存目录');
    assert.equal(fs.existsSync(existingFile), true, '现有可用 v2.5.0 安装包必须保留');
    assert.equal(fs.readFileSync(existingFile, 'utf8'), 'WORKING_EXISTING_INSTALLER');
    const portalAsset = res.manifest.releases[0].assets.find((a) => a.platform === 'portal-deploy');
    assert.equal(portalAsset.campusMirrored, false, '校内站不应自我镜像 Docker 部署包');
  } finally {
    await new Promise((r) => mockServer.close(r));
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }
});

test('batch15.syncAndHardeningAudit: 单一数据源版本同步、安全加固与 Release 流水线配置校验', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const syncCheck = syncCampusPortal({ checkOnly: true, logger: { info() {}, warn() {}, error() {} } });
  assert.equal(syncCheck.ok, true, `syncCampusPortal --check 失败: ${syncCheck.errors.join('; ')}`);
  assert.equal(syncCheck.appVersion, pkg.version);
  assert.equal(syncCheck.latestTag, `v${pkg.version}`);
  assert.ok(syncCheck.meta.changelogBody.length > 20, '应从根目录 CHANGELOG.md 提取当前版本更新摘要');
  assert.ok(syncCheck.mediaVersion, '必须记录 mediaVersion 元数据');

  const extracted = extractLatestChangelog(fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8'), pkg.version);
  assert.equal(extracted.version, pkg.version);

  // 安全基础设施静态检查
  const dockerfile = fs.readFileSync(path.join(PORTAL_ROOT, 'Dockerfile'), 'utf8');
  const compose = fs.readFileSync(path.join(PORTAL_ROOT, 'docker-compose.yml'), 'utf8');
  const deploySh = fs.readFileSync(path.join(PORTAL_ROOT, 'deploy.sh'), 'utf8');
  const nginxConf = fs.readFileSync(path.join(PORTAL_ROOT, 'deploy', 'nginx.conf'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(PORTAL_ROOT, 'public', 'index.html'), 'utf8');
  const releaseYml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');

  assert.ok(/\bUSER\s+node\b/.test(dockerfile), 'Dockerfile 必须以非 root 用户 node 运行');
  assert.ok(compose.includes('${HOST_BIND:-0.0.0.0}:${HOST_PORT:-8787}:8787'), 'docker-compose 须支持 HOST_BIND=127.0.0.1 绑定');
  assert.ok(compose.includes('USE_NGINX_DOWNLOADS_BEACON'), 'docker-compose 须透传 USE_NGINX_DOWNLOADS_BEACON');
  assert.ok(deploySh.includes('chmod 600 .env'), 'deploy.sh 须对 .env 执行 chmod 600');
  assert.ok(nginxConf.includes('autoindex off;'), 'nginx.conf 必须关闭 autoindex');
  assert.ok(nginxConf.includes('location ~ /\\.') && nginxConf.includes('location ^~ /data/'), 'nginx.conf 必须禁止访问隐藏文件与 data/');
  assert.ok(nginxConf.includes('/opt/tripexpense-campus-portal/public/downloads/'), 'nginx.conf 路径须与 /opt/tripexpense-campus-portal 一致');
  assert.ok(indexHtml.includes('请勿填写身份证号'), '反馈表单须包含勿填敏感个人信息提示');
  assert.ok(
    releaseYml.includes('build-campus-portal') &&
      releaseYml.includes('scripts/sync-campus-portal.mjs --check') &&
      releaseYml.includes('scripts/pack-campus-portal.mjs --check') &&
      releaseYml.includes('campus-portal-package/*.tar.gz'),
    'release.yml 须接入校内发布页校验、打包并并入 SHA256SUMS.txt 与 Release 资产'
  );
});

test('batch15.packTarballIsolation: 打包产物版本一致、deploy.sh 可执行且严格排除 .env/data/downloads', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const tmpOut = await fsp.mkdtemp(path.join(os.tmpdir(), 'tea-portal-tar-'));
  try {
    const res = await packCampusPortal({
      outDir: tmpOut,
      checkOnlySync: true,
      logger: { info() {}, warn() {}, error() {} },
    });
    assert.equal(res.ok, true);
    assert.equal(res.archiveName, `tripexpense-campus-portal-docker-v${pkg.version}.tar.gz`);
    assert.ok(fs.existsSync(res.tarPath));
    assert.ok(res.entries.includes('tripexpense-campus-portal/deploy.sh'));
    assert.ok(res.entries.includes('tripexpense-campus-portal/public/portal-meta.json'));
    assert.ok(res.entries.includes('tripexpense-campus-portal/.env.example'));

    // 校验严格排除项
    for (const entry of res.entries) {
      assert.ok(!entry.endsWith('/.env'), `严禁打包 .env: ${entry}`);
      assert.ok(!entry.includes('feedback.csv') && !entry.includes('feedback.jsonl'), `严禁打包反馈数据: ${entry}`);
      assert.ok(!entry.includes('node_modules'), `严禁打包 node_modules: ${entry}`);
      assert.ok(!entry.endsWith('.dmg') && !entry.endsWith('.exe'), `严禁打包缓存安装包: ${entry}`);
      assert.ok(!entry.endsWith('/public/releases.json'), `严禁打包本地运行态 releases.json: ${entry}`);
      assert.ok(!entry.endsWith('.DS_Store'), `严禁打包 .DS_Store: ${entry}`);
    }

    // 校验 deploy.sh 具备可执行权限（Windows NTFS 不保留 POSIX +x 权限位，正式打包始终运行于 ubuntu-latest）
    const verboseList = execFileSync('tar', ['-tvzf', path.basename(res.tarPath)], {
      cwd: path.dirname(res.tarPath),
      encoding: 'utf8',
    });
    const deployLine = verboseList
      .split(/\r?\n/)
      .map((l) => l.replace(/\\/g, '/'))
      .find((l) => l.endsWith('tripexpense-campus-portal/deploy.sh'));
    assert.ok(deployLine, '压缩包条目列表中必须包含 tripexpense-campus-portal/deploy.sh');
    if (process.platform !== 'win32') {
      assert.ok(/x/.test(deployLine.slice(0, 10)), `deploy.sh 须具可执行权限: ${deployLine}`);
    }
  } finally {
    await fsp.rm(tmpOut, { recursive: true, force: true });
  }
});
