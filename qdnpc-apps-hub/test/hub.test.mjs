import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHubServer } from '../server/server.mjs';
import { classifyAppAsset, isExcludedAsset } from '../server/sync-engine.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const HUB_ROOT = path.resolve(__dirname, '..');

async function runTests() {
  console.log('=== 开始运行 apps.qdnpc.edu.cn 自研软件中心全链路测试 ===');

  // 1. 单元测试：排除规则与通用资产分类
  assert.equal(isExcludedAsset('tripexpense-campus-portal-docker-v2.4.2.tar.gz', []), true);
  assert.equal(isExcludedAsset('qdnpc-apps-hub-docker-v1.0.0.tar.gz', []), true);
  assert.equal(isExcludedAsset('QDNPC-TripExpense-2.4.2-win-setup.exe', []), false);
  assert.equal(classifyAppAsset('my-tool-1.0.0-arm64.dmg', {}).os, 'macos');
  assert.equal(classifyAppAsset('my-tool-1.0.0-setup.exe', {}).os, 'windows');
  assert.equal(classifyAppAsset('my-tool-1.0.0.apk', {}).os, 'android');
  console.log('✓ 1. 多软件资产自动识别与部署包排除规则通过');

  // 2. 启动模拟 GitHub API & 资产下载服务
  const binWin = Buffer.from('FAKE_WIN_INSTALLER_V3_0_0_CONTENT');
  const binWinSha = crypto.createHash('sha256').update(binWin).digest('hex');
  const sumsText = `${binWinSha}  DemoTool-3.0.0-win-setup.exe\n`;

  const mockGh = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const origin = `http://127.0.0.1:${mockGh.address().port}`;
    if (u.pathname === '/repos/qdnpc-dev/demo-tool/releases') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            tag_name: 'v3.0.0',
            name: 'Demo Tool v3.0.0',
            draft: false,
            prerelease: false,
            published_at: '2026-12-28T09:00:00Z',
            html_url: 'https://github.com/qdnpc-dev/demo-tool/releases/tag/v3.0.0',
            body: '新版特性测试',
            assets: [
              {
                name: 'DemoTool-3.0.0-win-setup.exe',
                size: binWin.length,
                browser_download_url: `${origin}/dl/DemoTool-3.0.0-win-setup.exe`,
              },
              {
                name: 'tripexpense-campus-portal-docker-v3.0.0.tar.gz',
                size: 999999,
                browser_download_url: `${origin}/dl/should-skip.tar.gz`,
              },
              {
                name: 'SHA256SUMS.txt',
                size: Buffer.byteLength(sumsText),
                browser_download_url: `${origin}/dl/SHA256SUMS.txt`,
              },
            ],
          },
        ])
      );
      return;
    }
    if (u.pathname === '/dl/SHA256SUMS.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(sumsText);
      return;
    }
    if (u.pathname === '/dl/DemoTool-3.0.0-win-setup.exe') {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end(binWin);
      return;
    }
    if (u.pathname === '/repos/qdnpc-dev/partial-tool/releases') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            tag_name: 'v2.1.0',
            name: 'Partial Tool v2.1.0',
            draft: false,
            prerelease: false,
            published_at: '2026-12-29T06:00:00Z',
            html_url: 'https://github.com/qdnpc-dev/partial-tool/releases/tag/v2.1.0',
            body: '渐进落盘与部分失败保旧版测试',
            assets: [
              {
                name: 'PartialTool-2.1.0-win-setup.exe',
                size: binWin.length,
                browser_download_url: `${origin}/dl/DemoTool-3.0.0-win-setup.exe`,
              },
              {
                name: 'PartialTool-2.1.0-mac-arm64.dmg',
                size: 4096,
                browser_download_url: `${origin}/dl/broken-mac.dmg`,
              },
            ],
          },
        ])
      );
      return;
    }
    if (u.pathname === '/dl/broken-mac.dmg') {
      res.writeHead(500);
      res.end('upstream download error');
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((r) => mockGh.listen(0, '127.0.0.1', r));
  const ghPort = mockGh.address().port;

  // 3. 在临时目录启动完整 Hub 服务
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'qdnpc-hub-test-'));
  const dataDir = path.join(tmpDir, 'data');
  const downloadsDir = path.join(tmpDir, 'downloads');
  const adminToken = 'hub-test-secret-2026';

  const testConfig = {
    rootDir: HUB_ROOT,
    publicDir: path.join(HUB_ROOT, 'public'),
    seedDir: path.join(HUB_ROOT, 'seed'),
    dataDir,
    downloadsDir,
    uploadsDir: path.join(dataDir, 'uploads'),
    appsStorePath: path.join(dataDir, 'apps-store.json'),
    siteConfigPath: path.join(dataDir, 'site-config.json'),
    releasesDir: path.join(dataDir, 'releases'),
    feedbackDir: path.join(dataDir, 'feedback'),
    downloadStatsPath: path.join(dataDir, 'download-stats.json'),
    host: '127.0.0.1',
    port: 0,
    trustProxy: false,
    githubApiBase: `http://127.0.0.1:${ghPort}`,
    githubToken: '',
    githubDownloadProxy: '',
    campusPublicBaseUrl: '',
    syncIntervalMinutes: 0,
    syncOnStartup: false,
    keepReleases: 1,
    downloadTimeoutMs: 15000,
    adminToken,
    githubWebhookSecret: '',
  };

  const hub = createHubServer(testConfig);
  await new Promise((r) => hub.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${hub.server.address().port}`;
  const authHeaders = {
    Authorization: `Bearer ${adminToken}`,
    'Content-Type': 'application/json',
  };

  try {
    // 3.1 首页、预置明星软件「出差报销助手」与专属定制页路由校验
    const homeRes = await fetch(`${base}/`);
    assert.equal(homeRes.status, 200);
    const homeHtml = await homeRes.text();
    assert.ok(homeHtml.includes('school-logo-white.png'));
    assert.ok(homeHtml.includes('校内自研软件'));
    const headerBlock = homeHtml.match(/<header[\s\S]*?<\/header>/)?.[0] || '';
    assert.ok(!headerBlock.includes('/admin'), '页面顶部导航不应显示管理后台入口');

    const appsRes = await fetch(`${base}/api/apps`);
    const appsJson = await appsRes.json();
    assert.equal(appsJson.ok, true);
    assert.equal(appsJson.apps.length, 1);
    assert.equal(appsJson.apps[0].id, 'trip-expense');

    const customPageRes = await fetch(`${base}/apps/trip-expense/`);
    assert.equal(customPageRes.status, 200);
    const customHtml = await customPageRes.text();
    assert.ok(customHtml.includes('btn-back-hub') && customHtml.includes('共创平台'));

    // 品牌化 404 页面校验
    const notFoundRes = await fetch(`${base}/apps/not-exist-check/`);
    assert.equal(notFoundRes.status, 404);
    const notFoundHtml = await notFoundRes.text();
    assert.ok(notFoundHtml.includes('返回应用软件共创平台') && notFoundHtml.includes('school-emblem.png'));
    console.log('✓ 2. 官网蓝首页、预置出差报销助手、专属定制单页与品牌化 404 路由通过');

    // 3.2 管理后台鉴权拦截与登录页脱敏校验 + 在线新增 GitHub 开源软件 + 在线上传图标 + 手动触发同步
    const adminHtmlRes = await fetch(`${base}/admin`);
    assert.equal(adminHtmlRes.status, 200);
    const adminHtml = await adminHtmlRes.text();
    assert.ok(!adminHtml.includes('ADMIN_TOKEN') && !adminHtml.includes('.env'), '后台登录页不应暴露内部配置项');

    const unauth = await fetch(`${base}/api/admin/apps`);
    assert.equal(unauth.status, 401);
    const unauthJson = await unauth.json();
    assert.ok(
      !String(unauthJson.error || '').includes('ADMIN_TOKEN') && !String(unauthJson.error || '').includes('.env'),
      '未授权错误响应不应暴露内部配置项'
    );

    const svgIcon = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#0A62C4"/></svg>');
    const upRes = await fetch(`${base}/api/admin/apps/demo-tool/upload`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        kind: 'icon',
        filename: 'logo.svg',
        dataBase64: svgIcon.toString('base64'),
      }),
    });
    assert.equal(upRes.status, 201);
    const upJson = await upRes.json();
    assert.ok(upJson.url.startsWith('/uploads/demo-tool/'));

    const createRes = await fetch(`${base}/api/admin/apps`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        id: 'demo-tool',
        name: '实训数据助手',
        subtitle: '由信息工程系师生共创的实验数据整理小工具',
        category: 'research',
        developer: '信息工程系创新社',
        certification: 'certified',
        status: 'published',
        pageMode: 'template',
        iconUrl: upJson.url,
        platforms: ['windows'],
        syncNow: false,
        distribution: {
          type: 'github-release',
          github: { owner: 'qdnpc-dev', repo: 'demo-tool', keepReleases: 1 },
        },
      }),
    });
    assert.equal(createRes.status, 201);

    // 触发同步新上架软件
    const syncRes = await fetch(`${base}/api/admin/sync/demo-tool`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(syncRes.status, 200);
    const syncJson = await syncRes.json();
    assert.equal(syncJson.latestTag, 'v3.0.0');
    assert.equal(syncJson.summary.downloadedFiles, 1);

    // 验证通用详情页模板与断点下载 + 零隐私下载计数
    const tplPageRes = await fetch(`${base}/apps/demo-tool/`);
    assert.equal(tplPageRes.status, 200);
    assert.ok((await tplPageRes.text()).includes('返回应用软件共创平台'));

    const dlRes = await fetch(`${base}/downloads/demo-tool/v3.0.0/DemoTool-3.0.0-win-setup.exe`, {
      headers: { Range: 'bytes=0-11' },
    });
    assert.equal(dlRes.status, 206);
    assert.equal(Buffer.from(await dlRes.arrayBuffer()).toString('utf8'), 'FAKE_WIN_INS');

    // 验证上下架编辑（设为草稿后前台列表不可见）
    const putRes = await fetch(`${base}/api/admin/apps/demo-tool`, {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({ status: 'draft' }),
    });
    assert.equal(putRes.status, 200);
    const pubAppsAfter = await (await fetch(`${base}/api/apps`)).json();
    assert.equal(pubAppsAfter.apps.some((a) => a.id === 'demo-tool'), false);
    console.log('✓ 3. 网页后台在线增改上下架、图标上传、多软件 GitHub 同步、SHA-256 校验与 Range 下载通过');

    // 3.3 分应用反馈提交 + CSV 公式注入防护 + 统计汇总
    const fbRes = await fetch(`${base}/api/apps/trip-expense/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sentiment: 'love',
        comment: '=HYPERLINK("http://evil.test","click") 实际很好用',
        department: '教务处',
        os: 'Windows 11 / 10',
      }),
    });
    assert.equal(fbRes.status, 201);

    const csvRes = await fetch(`${base}/api/admin/feedback?format=csv&appId=trip-expense`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes("'=HYPERLINK"), '必须防 Excel 公式注入');

    const statsRes = await fetch(`${base}/api/admin/stats`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    const statsJson = await statsRes.json();
    assert.equal(statsJson.downloads.totalDownloads, 1);
    assert.equal(statsJson.feedback.total, 1);
    console.log('✓ 4. 分应用反馈入库、CSV 防公式注入导出与全站零隐私统计通过');

    // 3.4 首次同步前 /api/apps/:id/releases 返回 200 pending:true（绝不返回 503 触发前端误报）
    const pendingRes = await fetch(`${base}/api/apps/trip-expense/releases`);
    assert.equal(pendingRes.status, 200);
    const pendingJson = await pendingRes.json();
    assert.equal(pendingJson.ok, true);
    assert.equal(pendingJson.pending, true);
    assert.deepEqual(pendingJson.releases, []);

    // 3.5 渐进式落盘 + 部分资产失败不清理旧版缓存 + 后台部分失败告警透传
    const oldKeepDir = path.join(downloadsDir, 'partial-tool', 'v2.0.0');
    await fsp.mkdir(oldKeepDir, { recursive: true });
    const oldFile = path.join(oldKeepDir, 'PartialTool-2.0.0-win-setup.exe');
    await fsp.writeFile(oldFile, 'KEEP_OLD_VERSION_WHEN_PARTIAL_FAIL');

    const createPartialRes = await fetch(`${base}/api/admin/apps`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        id: 'partial-tool',
        name: '渐进同步测试工具',
        subtitle: '验证单文件就绪即落盘与部分失败保旧版',
        category: 'tools',
        developer: '网信中心',
        certification: 'official',
        status: 'published',
        pageMode: 'template',
        platforms: ['windows', 'macos'],
        syncNow: false,
        distribution: {
          type: 'github-release',
          github: { owner: 'qdnpc-dev', repo: 'partial-tool', keepReleases: 1 },
        },
      }),
    });
    assert.equal(createPartialRes.status, 201);

    const partialSyncRes = await fetch(`${base}/api/admin/sync/partial-tool`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(partialSyncRes.status, 200);
    const partialSyncJson = await partialSyncRes.json();
    assert.equal(partialSyncJson.summary.downloadedFiles, 1);
    assert.equal(partialSyncJson.summary.failedFiles, 1);
    assert.equal(partialSyncJson.summary.prunedDirs.length, 0, '存在下载失败时严禁清理旧版目录');
    assert.equal(fs.existsSync(oldFile), true, '旧版缓存文件必须完整保留');
    assert.ok(partialSyncJson.warning && partialSyncJson.warning.includes('部分安装包同步失败'));

    const partialRelRes = await fetch(`${base}/api/apps/partial-tool/releases`);
    assert.equal(partialRelRes.status, 200);
    const partialRelJson = await partialRelRes.json();
    assert.equal(partialRelJson.pending, false);
    const readyAssets = partialRelJson.releases[0].assets.filter((a) => a.campusReady);
    assert.equal(readyAssets.length, 1, '已下完的安装包必须立即对外开放校内高速下载');
    assert.ok(
      partialRelJson.syncState?.lastError?.includes('部分安装包同步失败'),
      '部分失败原因必须透传至 syncState.lastError'
    );
    console.log('✓ 5. 首次同步 200 pending 防误报、渐进落盘与部分失败保旧版通过');
  } finally {
    hub.stopScheduler();
    await new Promise((r) => hub.server.close(r));
    await new Promise((r) => mockGh.close(r));
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }

  console.log('=== apps.qdnpc.edu.cn 全部测试 100% 通过 ===');
}

runTests().catch((err) => {
  console.error('❌ 测试失败:', err);
  process.exit(1);
});
