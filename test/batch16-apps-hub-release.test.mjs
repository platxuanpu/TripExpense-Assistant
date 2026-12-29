import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  syncHubTripExpense,
  validateAppsHubRepo,
  EXPECTED_OWNER,
  EXPECTED_REPO,
} from '../scripts/sync-hub-tripexpense.mjs';
import {
  packAppsHub,
  resolvePackageVersion,
  normalizeVersion,
} from '../qdnpc-apps-hub/scripts/package-deploy.mjs';
import { isExcludedAsset } from '../qdnpc-apps-hub/server/sync-engine.mjs';
import { classifyAsset as classifyLegacyPortalAsset } from '../campus-portal/server/sync-releases.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

test('batch16.electronIsolationAndGitignore: 桌面端 build.files 严格隔离且 .gitignore 屏蔽平台运行态数据', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const files = pkg.build?.files || [];
  assert.ok(Array.isArray(files) && files.length > 0);
  assert.deepEqual(files, ['electron/**', 'src/**', 'package.json', '!**/*.map']);

  // 校验根 package.json 已注册 hub:* 统一命令
  assert.equal(pkg.scripts['hub:test'], 'node qdnpc-apps-hub/test/hub.test.mjs');
  assert.equal(pkg.scripts['hub:check'], 'node scripts/sync-hub-tripexpense.mjs --check');
  assert.ok(pkg.scripts['hub:package'].includes('qdnpc-apps-hub/scripts/package-deploy.mjs'));

  // 校验根 .gitignore 排除运行态目录与敏感 .env
  const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  for (const rule of [
    'qdnpc-apps-hub/.env',
    'qdnpc-apps-hub/.env.*',
    '!qdnpc-apps-hub/.env.example',
    'qdnpc-apps-hub/data/',
    'qdnpc-apps-hub/downloads/',
    'qdnpc-apps-hub/node_modules/',
  ]) {
    assert.ok(gitignore.includes(rule), `.gitignore 缺少规则: ${rule}`);
  }
});

test('batch16.dualTrackExcludeSafety: 新旧双校内同步引擎均严防把部署包误判为桌面安装包', () => {
  const deployAssets = [
    'qdnpc-apps-hub-docker-v2.5.2.tar.gz',
    'qdnpc-apps-hub-docker-v2.5.2.zip',
    'qdnpc-apps-hub-docker-v2.5.2-SHA256SUMS.txt',
    'tripexpense-campus-portal-docker-v2.5.2.tar.gz',
  ];
  for (const name of deployAssets) {
    assert.equal(isExcludedAsset(name, []), true, `qdnpc-apps-hub 同步引擎必须排除: ${name}`);
    assert.equal(
      classifyLegacyPortalAsset(name).platform,
      'portal-deploy',
      `legacy campus-portal 同步引擎必须归类为 portal-deploy: ${name}`
    );
  }
  assert.equal(isExcludedAsset('QDNPC-TripExpense-2.5.2-win-setup.exe', []), false);
  assert.equal(isExcludedAsset('QDNPC-TripExpense-2.5.2-mac-arm64.dmg', []), false);
});

test('batch16.syncCheckAndReleaseWorkflow: 主仓与平台同步门禁通过且 release.yml 接入完整', () => {
  const repoVal = validateAppsHubRepo();
  assert.equal(repoVal.ok, true, `validateAppsHubRepo 失败: ${repoVal.errors.join('; ')}`);

  const syncRes = syncHubTripExpense({ checkOnly: true, logger: { info() {}, warn() {}, error() {} } });
  assert.equal(syncRes.ok, true, `syncHubTripExpense --check 失败: ${syncRes.errors.join('; ')}`);
  assert.equal(EXPECTED_OWNER, 'platxuanpu');
  assert.equal(EXPECTED_REPO, 'TripExpense-Assistant');

  const dockerfile = fs.readFileSync(path.join(ROOT, 'qdnpc-apps-hub', 'Dockerfile'), 'utf8');
  const compose = fs.readFileSync(path.join(ROOT, 'qdnpc-apps-hub', 'docker-compose.yml'), 'utf8');
  assert.ok(dockerfile.includes('FROM node:22-alpine'), 'Dockerfile 须使用 node:22-alpine 以原生支持 NODE_USE_ENV_PROXY');
  assert.ok(dockerfile.includes('NODE_USE_ENV_PROXY=1'), 'Dockerfile 须开启 NODE_USE_ENV_PROXY=1');
  assert.ok(compose.includes('NODE_USE_ENV_PROXY=1'), 'docker-compose.yml 须透传 NODE_USE_ENV_PROXY=1');

  const releaseYml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');
  for (const expectedSnippet of [
    'build-apps-hub:',
    'npm run hub:check',
    'npm run hub:test',
    'HUB_RELEASE_VERSION=',
    'qdnpc-apps-hub/scripts/package-deploy.mjs --check',
    'apps-hub-package/qdnpc-apps-hub-docker-v*.tar.gz',
    'apps-hub-package/qdnpc-apps-hub-docker-v*.zip',
    'apps-hub-package/qdnpc-apps-hub-docker-v*-SHA256SUMS.txt',
    '校内自研软件共创平台（apps.qdnpc.edu.cn）一键部署包与升级指引',
    'qdnpc-apps-hub/DEPLOY.md',
    'docker compose up -d --build',
  ]) {
    assert.ok(releaseYml.includes(expectedSnippet), `release.yml 缺少关键段落/步骤: ${expectedSnippet}`);
  }
});

test('batch16.packageDeployVersionAndPurity: 一键打包支持外部版本号且产物纯净无运行态数据', async () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const hubPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'qdnpc-apps-hub', 'package.json'), 'utf8'));

  // 校验版本号优先级与格式化
  assert.equal(normalizeVersion('v2.6.0'), '2.6.0');
  assert.equal(resolvePackageVersion({ version: 'v2.6.0' }), '2.6.0');
  assert.equal(resolvePackageVersion({ followRoot: true }), pkg.version);
  assert.equal(resolvePackageVersion({}), hubPkg.version);
  assert.throws(() => normalizeVersion('../evil'), /非法版本号/);

  const tmpOut = await fsp.mkdtemp(path.join(os.tmpdir(), 'tea-hub-pkg-test-'));
  try {
    const res = await packAppsHub({
      version: `v${pkg.version}`,
      outDir: tmpOut,
      verify: true,
      silent: true,
    });
    assert.equal(res.version, pkg.version);
    assert.equal(res.baseName, `qdnpc-apps-hub-docker-v${pkg.version}`);
    assert.ok(fs.existsSync(res.tarPath), '必须产出 .tar.gz');
    assert.ok(fs.existsSync(res.zipPath), '必须产出 .zip');
    assert.ok(fs.existsSync(res.sumsPath), '必须产出 -SHA256SUMS.txt');

    const sumsText = fs.readFileSync(res.sumsPath, 'utf8');
    assert.ok(sumsText.includes(`${res.tarSha}  qdnpc-apps-hub-docker-v${pkg.version}.tar.gz`));
    assert.ok(sumsText.includes(`${res.zipSha}  qdnpc-apps-hub-docker-v${pkg.version}.zip`));
    assert.ok(res.verifyResult && res.verifyResult.entryCount > 20);
  } finally {
    await fsp.rm(tmpOut, { recursive: true, force: true });
  }
});
