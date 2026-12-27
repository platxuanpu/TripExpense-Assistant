import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPortalServer } from '../server/server.mjs';
import { classifyAsset, parseSha256Sums, syncReleases } from '../server/sync-releases.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORTAL_ROOT = path.resolve(__dirname, '..');

async function runTests() {
  console.log('=== 开始运行校内推广站与自动同步服务全链路测试 ===');

  // 1. 单元测试：资产分类（含 Windows 标准安装版首选排序）与 SHA256SUMS 解析
  const macArm = classifyAsset('QDNPC-TripExpense-2.4.2-mac-arm64.dmg');
  const macX64 = classifyAsset('QDNPC-TripExpense-2.4.2-mac-x64.dmg');
  const winSetup = classifyAsset('QDNPC-TripExpense-2.4.2-win-setup.exe');
  const winPortable = classifyAsset('QDNPC-TripExpense-2.4.2-win-portable.exe');
  assert.equal(macArm.platform, 'mac-arm64');
  assert.equal(macX64.platform, 'mac-x64');
  assert.equal(winSetup.platform, 'win-setup');
  assert.equal(winPortable.platform, 'win-portable');
  assert.ok(winSetup.priority < winPortable.priority, 'Windows 标准安装版应排在绿色版之前作为首选');
  assert.equal(classifyAsset('SHA256SUMS.txt').platform, 'checksums');

  const samplePayload = Buffer.from('QDNPC-TripExpense fake installer binary content v2.5.0');
  const sampleHash = crypto.createHash('sha256').update(samplePayload).digest('hex');
  const parsedSums = parseSha256Sums(
    `${sampleHash}  QDNPC-TripExpense-2.5.0-win-setup.exe\n`
  );
  assert.equal(parsedSums.get('QDNPC-TripExpense-2.5.0-win-setup.exe'), sampleHash);
  console.log('✓ 1. 资产平台识别、首选排序与 SHA256SUMS 解析通过');

  // 2. 启动模拟 GitHub API & 二进制下载服务器
  const mockAssets = {
    'QDNPC-TripExpense-2.5.0-win-setup.exe': samplePayload,
    'QDNPC-TripExpense-2.5.0-mac-arm64.dmg': Buffer.from('fake dmg bytes v2.5.0'),
  };
  const dmgHash = crypto
    .createHash('sha256')
    .update(mockAssets['QDNPC-TripExpense-2.5.0-mac-arm64.dmg'])
    .digest('hex');
  const sumsContent = [
    `${sampleHash}  QDNPC-TripExpense-2.5.0-win-setup.exe`,
    `${dmgHash}  QDNPC-TripExpense-2.5.0-mac-arm64.dmg`,
  ].join('\n');

  const mockGhServer = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/repos/platxuanpu/TripExpense-Assistant/releases') {
      const origin = `http://127.0.0.1:${mockGhServer.address().port}`;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify([
          {
            tag_name: 'v2.5.0',
            name: 'TripExpense Assistant（出差报销助手） v2.5.0',
            draft: false,
            prerelease: false,
            published_at: '2026-12-26T12:00:00Z',
            html_url: 'https://github.com/platxuanpu/TripExpense-Assistant/releases/tag/v2.5.0',
            body: '## 更新说明\n- 优化体验',
            assets: [
              {
                name: 'QDNPC-TripExpense-2.5.0-win-setup.exe',
                size: samplePayload.length,
                browser_download_url: `${origin}/dl/QDNPC-TripExpense-2.5.0-win-setup.exe`,
              },
              {
                name: 'QDNPC-TripExpense-2.5.0-mac-arm64.dmg',
                size: mockAssets['QDNPC-TripExpense-2.5.0-mac-arm64.dmg'].length,
                browser_download_url: `${origin}/dl/QDNPC-TripExpense-2.5.0-mac-arm64.dmg`,
              },
              {
                name: 'SHA256SUMS.txt',
                size: Buffer.byteLength(sumsContent),
                browser_download_url: `${origin}/dl/SHA256SUMS.txt`,
              },
            ],
          },
          {
            tag_name: 'v2.4.0',
            name: 'TripExpense Assistant（出差报销助手） v2.4.0',
            draft: false,
            prerelease: false,
            published_at: '2026-12-20T12:00:00Z',
            html_url: 'https://github.com/platxuanpu/TripExpense-Assistant/releases/tag/v2.4.0',
            body: '历史版本（不应被下载到本地）',
            assets: [
              {
                name: 'QDNPC-TripExpense-2.4.0-win-setup.exe',
                size: 123456,
                browser_download_url: `${origin}/dl/should-not-be-downloaded.exe`,
              },
            ],
          },
        ])
      );
      return;
    }

    if (u.pathname === '/dl/SHA256SUMS.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(sumsContent);
      return;
    }

    const fileKey = decodeURIComponent(u.pathname.replace(/^\/dl\//, ''));
    if (mockAssets[fileKey]) {
      res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
      res.end(mockAssets[fileKey]);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((r) => mockGhServer.listen(0, '127.0.0.1', r));
  const ghPort = mockGhServer.address().port;

  // 3. 在临时目录测试完整自动同步（下载 + SHA256 校验 + 原子落盘 + 清理旧版）
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'tripexpense-portal-test-'));
  const dataDir = path.join(tmpDir, 'data');
  const publicDir = path.join(tmpDir, 'public');
  const downloadsDir = path.join(publicDir, 'downloads');
  await fsp.mkdir(path.join(downloadsDir, 'v1.0.0-old'), { recursive: true });
  await fsp.writeFile(path.join(downloadsDir, 'v1.0.0-old', 'obsolete.exe'), 'old');
  // 拷贝真实前端页面与同源 media 资产（不拷贝庞大的真实 downloads 目录）
  await fsp.cp(path.join(PORTAL_ROOT, 'public'), publicDir, {
    recursive: true,
    filter: (src) => !src.includes(`${path.sep}downloads${path.sep}`) && !src.endsWith(`${path.sep}downloads`),
  });

  const testConfig = {
    rootDir: tmpDir,
    publicDir,
    dataDir,
    downloadsDir,
    releasesDataPath: path.join(dataDir, 'releases.json'),
    publicReleasesPath: path.join(publicDir, 'releases.json'),
    feedbackJsonlPath: path.join(dataDir, 'feedback.jsonl'),
    feedbackCsvPath: path.join(dataDir, 'feedback.csv'),
    downloadStatsPath: path.join(dataDir, 'download-stats.json'),
    host: '127.0.0.1',
    port: 0,
    trustProxy: false,
    githubOwner: 'platxuanpu',
    githubRepo: 'TripExpense-Assistant',
    githubApiBase: `http://127.0.0.1:${ghPort}`,
    githubToken: '',
    githubDownloadProxy: '',
    campusPublicBaseUrl: 'https://baoxiao.qdnpc.edu.cn',
    syncIntervalMinutes: 0,
    syncOnStartup: false,
    keepReleases: 1,
    historyReleases: 5,
    downloadTimeoutMs: 15000,
    adminToken: 'secret-test-token',
    githubWebhookSecret: 'webhook-test-secret',
  };

  try {
    const syncRes1 = await syncReleases({ config: testConfig, logger: { info() {}, warn() {}, error() {} } });
    assert.equal(syncRes1.manifest.latestTag, 'v2.5.0');
    assert.equal(syncRes1.manifest.releases.length, 2);
    assert.equal(syncRes1.summary.downloadedFiles, 2);
    assert.equal(syncRes1.summary.failedFiles, 0);
    assert.ok(syncRes1.summary.prunedDirs.includes('v1.0.0-old'));
    assert.equal(fs.existsSync(path.join(downloadsDir, 'v1.0.0-old')), false);
    assert.equal(fs.existsSync(path.join(downloadsDir, 'v2.4.0')), false);
    assert.equal(syncRes1.manifest.releases[1].campusMirrored, false);
    assert.equal(syncRes1.manifest.releases[1].assets[0].campusReady, false);

    const winAsset = syncRes1.manifest.releases[0].assets.find((a) => a.platform === 'win-setup');
    assert.equal(winAsset.campusReady, true);
    assert.equal(winAsset.sha256, sampleHash);
    assert.equal(
      winAsset.campusUrl,
      'https://baoxiao.qdnpc.edu.cn/downloads/v2.5.0/QDNPC-TripExpense-2.5.0-win-setup.exe'
    );
    assert.ok(winAsset.githubUrl.includes('/dl/QDNPC-TripExpense-2.5.0-win-setup.exe'));

    // 二次幂等同步验证：应全部复用，0 重复下载
    const syncRes2 = await syncReleases({ config: testConfig, logger: { info() {}, warn() {}, error() {} } });
    assert.equal(syncRes2.summary.downloadedFiles, 0);
    assert.ok(syncRes2.summary.reusedFiles >= 2);
    console.log('✓ 2. 自动下载、SHA-256 强校验、双通道清单生成、旧版清理与幂等复用通过');

    // 4. 启动校内 HTTP 服务并测试全部端点、同源媒体、安全防护与零隐私下载计数
    const portal = createPortalServer(testConfig);
    await new Promise((r) => portal.server.listen(0, '127.0.0.1', r));
    const portalBase = `http://127.0.0.1:${portal.server.address().port}`;

    try {
      // 4.1 首页 HTML 同源媒体引用 + 安全响应头 + favicon
      const htmlRes = await fetch(`${portalBase}/`);
      assert.equal(htmlRes.status, 200);
      assert.equal(htmlRes.headers.get('referrer-policy'), 'same-origin');
      assert.equal(htmlRes.headers.get('x-frame-options'), 'SAMEORIGIN');
      assert.equal(htmlRes.headers.get('x-content-type-options'), 'nosniff');
      const htmlText = await htmlRes.text();
      for (const expectedMedia of [
        './media/poster.png',
        './media/guide.mp4',
        './media/video-cover.jpg',
        './media/screenshot.png',
        './favicon.svg',
      ]) {
        assert.ok(htmlText.includes(expectedMedia), `首页必须同源引用 ${expectedMedia}`);
      }
      assert.ok(
        !htmlText.includes('raw.githubusercontent.com'),
        '首页 HTML 不应直接外链 raw.githubusercontent.com'
      );

      // 验证 /media/* 四个媒体文件与 /favicon.ico 全部 HTTP 200 且字节有效
      for (const mediaPath of [
        '/media/poster.png',
        '/media/guide.mp4',
        '/media/video-cover.jpg',
        '/media/screenshot.png',
      ]) {
        const mRes = await fetch(`${portalBase}${mediaPath}`);
        assert.equal(mRes.status, 200, `${mediaPath} 应返回 200`);
        const buf = Buffer.from(await mRes.arrayBuffer());
        assert.ok(buf.length > 1000, `${mediaPath} 应为非空有效媒体文件`);
      }
      const favRes = await fetch(`${portalBase}/favicon.ico`);
      assert.equal(favRes.status, 200, '/favicon.ico 应返回 200 避免控制台 404');
      console.log('✓ 3. 首页同源 /media/* 四个媒体文件 200 响应、Favicon 与安全响应头校验通过');

      // 4.2 /api/releases 返回最新双通道清单
      const relRes = await fetch(`${portalBase}/api/releases`);
      assert.equal(relRes.status, 200);
      const relJson = await relRes.json();
      assert.equal(relJson.latestTag, 'v2.5.0');

      // 4.3 校内安装包断点续传（Range 请求）与零隐私下载计数
      // 首段 Range bytes=0-15 应计数 +1
      const dlRes1 = await fetch(
        `${portalBase}/downloads/v2.5.0/QDNPC-TripExpense-2.5.0-win-setup.exe`,
        { headers: { Range: 'bytes=0-15' } }
      );
      assert.equal(dlRes1.status, 206);
      const partialBuf = Buffer.from(await dlRes1.arrayBuffer());
      assert.equal(partialBuf.toString('utf8'), samplePayload.subarray(0, 16).toString('utf8'));

      // 后续分片 Range bytes=16-31 不应重复计数
      const dlRes2 = await fetch(
        `${portalBase}/downloads/v2.5.0/QDNPC-TripExpense-2.5.0-win-setup.exe`,
        { headers: { Range: 'bytes=16-31' } }
      );
      assert.equal(dlRes2.status, 206);

      // 信标接口 POST /api/metrics/download 上报 GitHub 通道下载 +1
      const beaconRes = await fetch(`${portalBase}/api/metrics/download`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tag: 'v2.5.0', platform: 'mac-arm64', channel: 'github' }),
      });
      assert.equal(beaconRes.status, 200);

      // 管理员统计接口鉴权校验（仅接受 Header，严禁 URL ?token= 泄露）
      const unauthStats = await fetch(`${portalBase}/api/admin/stats`);
      assert.equal(unauthStats.status, 401);
      const queryTokenStats = await fetch(`${portalBase}/api/admin/stats?token=secret-test-token`);
      assert.equal(queryTokenStats.status, 401, '严禁通过 URL ?token= 参数鉴权以防泄露到日志');

      // 动态 /config.js 注入校验（无需手改静态 public/config.js）
      const dynCfgRes = await fetch(`${portalBase}/config.js`);
      assert.equal(dynCfgRes.status, 200);
      assert.equal(dynCfgRes.headers.get('cache-control'), 'no-store');
      const dynCfgJs = await dynCfgRes.text();
      assert.ok(dynCfgJs.includes('window.PORTAL_CONFIG =') && dynCfgJs.includes('useNginxDownloadsBeacon'));

      const adminStatsRes = await fetch(`${portalBase}/api/admin/stats`, {
        headers: { Authorization: 'Bearer secret-test-token' },
      });
      assert.equal(adminStatsRes.status, 200);
      const adminStats = await adminStatsRes.json();
      assert.equal(adminStats.downloads.totalDownloads, 2);
      assert.equal(adminStats.downloads.byTag['v2.5.0']['win-setup'], 1);
      assert.equal(adminStats.downloads.byTag['v2.5.0']['mac-arm64'], 1);
      assert.equal(adminStats.downloads.byChannel.campus, 1);
      assert.equal(adminStats.downloads.byChannel.github, 1);

      // 核验 download-stats.json 绝不包含任何 IP / UA 隐私字段
      const rawStatsText = await fsp.readFile(testConfig.downloadStatsPath, 'utf8');
      assert.ok(!rawStatsText.includes('127.0.0.1'), 'download-stats.json 严禁记录访客 IP');
      assert.ok(!rawStatsText.toLowerCase().includes('useragent'), 'download-stats.json 严禁记录 UA');
      console.log('✓ 4. Range 断点续传防刷数、信标接口、零隐私下载计数与 /api/admin/stats 鉴权通过');

      // 4.4 反馈提交 + CSV 公式注入安全防御校验
      const fbRes1 = await fetch(`${portalBase}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sentiment: 'love',
          tags: ['3分钟出单很省事'],
          comment: '12306 压缩包直接拖进去非常快！',
          os: 'Windows 11 / 10',
          version: 'v2.5.0',
          department: '教务处',
          contact: '张老师',
        }),
      });
      assert.equal(fbRes1.status, 201);
      const fbJson1 = await fbRes1.json();
      assert.ok(fbJson1.id.startsWith('FB-'));

      // 提交含 Excel 公式注入载荷的恶意反馈
      const fbResInject = await fetch(`${portalBase}/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sentiment: 'bug',
          tags: ['发票识别有误差'],
          comment: "=cmd|' /C calc'!A0",
          os: 'Windows 11 / 10',
          version: 'v2.5.0',
          department: '@SUM(1,2)',
          contact: '+13800138000',
        }),
      });
      assert.equal(fbResInject.status, 201);

      // 未带管理员口令应被拒绝
      const unauthAdmin = await fetch(`${portalBase}/api/admin/feedback?format=csv`);
      assert.equal(unauthAdmin.status, 401);

      const csvRes = await fetch(`${portalBase}/api/admin/feedback?format=csv`, {
        headers: { Authorization: 'Bearer secret-test-token' },
      });
      assert.equal(csvRes.status, 200);
      const csvText = await csvRes.text();
      assert.ok(csvText.includes('教务处'));
      assert.ok(csvText.includes("\"'=cmd|' /C calc'!A0\""), 'CSV 必须对 = 开头内容加单引号前缀防御公式注入');
      assert.ok(csvText.includes("\"'@SUM(1,2)\""), 'CSV 必须对 @ 开头内容加单引号前缀防御公式注入');
      assert.ok(csvText.includes("\"'+13800138000\""), 'CSV 必须对 + 开头内容加单引号前缀防御公式注入');
      console.log('✓ 5. 反馈入库、Bearer 鉴权导出与 Excel CSV 公式注入拦截通过');

      // 4.5 X-Forwarded-For 伪造限流绕过拦截测试（默认 trustProxy: false）
      // 前面已发 2 次反馈，再连续用不同伪造 XFF 发送 8 次（合计 10 次）均应成功，第 11 次必须 429
      for (let i = 3; i <= 10; i++) {
        const okRes = await fetch(`${portalBase}/api/feedback`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Forwarded-For': `10.99.0.${i}`,
          },
          body: JSON.stringify({
            sentiment: 'okay',
            tags: ['打印或表格排版问题'],
            comment: `限流测试第 ${i} 条`,
          }),
        });
        assert.equal(okRes.status, 201, `第 ${i} 次请求应在 10 次阈值内放行`);
      }

      const blockedRes = await fetch(`${portalBase}/api/feedback`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Forwarded-For': '10.99.0.99',
        },
        body: JSON.stringify({
          sentiment: 'okay',
          tags: ['打印或表格排版问题'],
          comment: '第 11 次伪造 XFF 应被限流拦截',
        }),
      });
      assert.equal(blockedRes.status, 429, '默认 trustProxy=false 时伪造 X-Forwarded-For 第 11 次必须返回 429');

      const statsRes = await fetch(`${portalBase}/api/feedback/stats`);
      const statsJson = await statsRes.json();
      assert.equal(statsJson.total, 10);
      console.log('✓ 6. X-Forwarded-For 伪造绕过防护与 429 限流拦截通过');
    } finally {
      portal.stopScheduler();
      await new Promise((r) => portal.server.close(r));
    }
  } finally {
    await new Promise((r) => mockGhServer.close(r));
    await fsp.rm(tmpDir, { recursive: true, force: true });
  }

  console.log('=== 全部测试 100% 通过 ===');
}

runTests().catch((err) => {
  console.error('❌ 测试失败:', err);
  process.exit(1);
});
