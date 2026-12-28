#!/usr/bin/env node
/**
 * 主仓库（TripExpense Assistant）与校内应用软件共创平台（qdnpc-apps-hub）
 * 双向资产/版本同步与发布前合规门禁脚本（纯 Node 零外部依赖）
 *
 * 职责：
 *   1. 将主仓库 package.json 版本号同步至 qdnpc-apps-hub/public/custom/trip-expense/{config.js,index.html,app.js} 兜底展示；
 *   2. 将主仓库最新实机截图 docs/screenshot.png 同步至 qdnpc-apps-hub/public/custom/trip-expense/media/screenshot.png；
 *   3. 校验 qdnpc-apps-hub/seed/apps.json 的仓库指向（platxuanpu/TripExpense-Assistant）与双轨防误识别排除规则；
 *   4. 校验桌面端 Electron build.files 未包含 qdnpc-apps-hub 或 campus-portal（防安装包膨胀）；
 *   5. 校验 Git 索引中 qdnpc-apps-hub/ 零运行态/敏感文件（.env / data / downloads / node_modules）。
 *
 * 用法：
 *   node scripts/sync-hub-tripexpense.mjs          # 执行同步并校验
 *   node scripts/sync-hub-tripexpense.mjs --check  # CI 严格门禁模式（只读，不一致则非零退出）
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..');
export const HUB_ROOT = path.join(REPO_ROOT, 'qdnpc-apps-hub');
export const EXPECTED_OWNER = 'platxuanpu';
export const EXPECTED_REPO = 'TripExpense-Assistant';

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function syncOrCheckTextFile(filePath, updater, { checkOnly, errors, updated, label }) {
  if (!fs.existsSync(filePath)) {
    errors.push(`缺少文件: ${label}`);
    return;
  }
  const before = fs.readFileSync(filePath, 'utf8');
  const after = updater(before);
  if (after === before) return;
  if (checkOnly) {
    errors.push(`${label} 中的兜底版本号与根目录 package.json 不一致，请运行 npm run hub:sync`);
  } else {
    fs.writeFileSync(filePath, after, 'utf8');
    updated.push(label);
  }
}

export function validateAppsHubRepo(repoRoot = REPO_ROOT, hubRoot = HUB_ROOT) {
  const errors = [];
  const warnings = [];

  if (!fs.existsSync(hubRoot)) {
    errors.push(`未找到校内应用软件共创平台目录: ${hubRoot}`);
    return { ok: false, errors, warnings };
  }

  // 1. 关键源码文件存在性校验
  const requiredFiles = [
    'package.json',
    'Dockerfile',
    'docker-compose.yml',
    '.dockerignore',
    '.env.example',
    'deploy.sh',
    'DEPLOY.md',
    'README.md',
    'seed/site.json',
    'seed/apps.json',
    'server/server.mjs',
    'server/sync-engine.mjs',
    'scripts/package-deploy.mjs',
    'test/hub.test.mjs',
    'public/custom/trip-expense/index.html',
    'public/custom/trip-expense/config.js',
    'public/custom/trip-expense/app.js',
    'public/custom/trip-expense/media/screenshot.png',
    'public/custom/trip-expense/media/poster.png',
    'public/custom/trip-expense/media/guide.mp4',
  ];
  for (const rel of requiredFiles) {
    if (!fs.existsSync(path.join(hubRoot, rel))) {
      errors.push(`缺少必要文件: qdnpc-apps-hub/${rel}`);
    }
  }

  // 2. 校验 seed/apps.json 中「出差报销助手」仓库指向与防误识别规则
  const appsSeedPath = path.join(hubRoot, 'seed', 'apps.json');
  if (fs.existsSync(appsSeedPath)) {
    try {
      const apps = JSON.parse(fs.readFileSync(appsSeedPath, 'utf8'));
      const trip = Array.isArray(apps) ? apps.find((a) => a && a.id === 'trip-expense') : null;
      if (!trip) {
        errors.push('qdnpc-apps-hub/seed/apps.json 缺少 id="trip-expense" 预置应用');
      } else {
        const gh = trip.distribution?.github || {};
        if (gh.owner !== EXPECTED_OWNER || gh.repo !== EXPECTED_REPO) {
          errors.push(
            `qdnpc-apps-hub/seed/apps.json 中 trip-expense 仓库地址应为 ${EXPECTED_OWNER}/${EXPECTED_REPO}，当前为 ${gh.owner}/${gh.repo}`
          );
        }
        const excludes = Array.isArray(gh.excludePatterns) ? gh.excludePatterns : [];
        if (!excludes.some((p) => String(p).includes('qdnpc-apps-hub-docker'))) {
          errors.push('qdnpc-apps-hub/seed/apps.json 缺少 qdnpc-apps-hub-docker 排除规则');
        }
        if (!excludes.some((p) => String(p).includes('campus-portal-docker'))) {
          errors.push('qdnpc-apps-hub/seed/apps.json 缺少 campus-portal-docker 排除规则');
        }
      }
    } catch (err) {
      errors.push(`无法解析 qdnpc-apps-hub/seed/apps.json: ${err.message}`);
    }
  }

  // 3. 校验 sync-engine.mjs 默认排除规则
  const syncEnginePath = path.join(hubRoot, 'server', 'sync-engine.mjs');
  if (fs.existsSync(syncEnginePath)) {
    const syncSrc = fs.readFileSync(syncEnginePath, 'utf8');
    if (!syncSrc.includes('qdnpc-apps-hub-docker-') || !syncSrc.includes('tripexpense-campus-portal-docker-')) {
      errors.push('qdnpc-apps-hub/server/sync-engine.mjs 缺少默认部署包排除正则');
    }
  }

  // 4. 校验桌面端 Electron build.files 绝不包含 qdnpc-apps-hub 或 campus-portal
  const rootPkgPath = path.join(repoRoot, 'package.json');
  if (fs.existsSync(rootPkgPath)) {
    const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf8'));
    const buildFiles = Array.isArray(rootPkg.build?.files) ? rootPkg.build.files : [];
    const leaked = buildFiles.filter((f) => {
      const s = String(f || '').trim();
      if (!s || s.startsWith('!')) return false;
      return /qdnpc-apps-hub|campus-portal/i.test(s) || /^(\*\*(\/\*)?|\*)$/.test(s);
    });
    if (leaked.length > 0) {
      errors.push(`根目录 package.json build.files 可能将校内平台打入桌面安装包: ${leaked.join(', ')}`);
    }
  }

  // 5. 校验 Git 索引中严禁跟踪运行态与敏感数据
  try {
    const tracked = execFileSync('git', ['ls-files', 'qdnpc-apps-hub'], {
      cwd: repoRoot,
      encoding: 'utf8',
    })
      .split(/\r?\n/)
      .filter(Boolean);

    const forbiddenTracked = tracked.filter((p) => {
      const norm = p.replace(/\\/g, '/');
      return (
        norm === 'qdnpc-apps-hub/.env' ||
        (norm.startsWith('qdnpc-apps-hub/.env.') && norm !== 'qdnpc-apps-hub/.env.example') ||
        norm.startsWith('qdnpc-apps-hub/data/') ||
        norm.startsWith('qdnpc-apps-hub/downloads/') ||
        norm.startsWith('qdnpc-apps-hub/node_modules/') ||
        /\.(dmg|exe|pdf|ofd|docx?)$/i.test(norm)
      );
    });
    if (forbiddenTracked.length > 0) {
      errors.push(`Git 索引中存在禁止入库的平台运行态/敏感文件: ${forbiddenTracked.join(', ')}`);
    }
  } catch {
    // 非 Git 目录跳过
  }

  return { ok: errors.length === 0, errors, warnings };
}

export function syncHubTripExpense({
  repoRoot = REPO_ROOT,
  hubRoot = HUB_ROOT,
  checkOnly = false,
  logger = console,
} = {}) {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const appVersion = String(rootPkg.version || '').trim();
  if (!appVersion) {
    throw new Error('根目录 package.json 缺少有效 version 字段');
  }
  const latestTag = `v${appVersion}`;

  const validation = validateAppsHubRepo(repoRoot, hubRoot);
  const errors = [...validation.errors];
  const warnings = [...validation.warnings];
  const updated = [];

  const customDir = path.join(hubRoot, 'public', 'custom', 'trip-expense');

  // 1. 同步/校验桌面端最新实机截图 docs/screenshot.png -> custom/trip-expense/media/screenshot.png
  const srcShot = path.join(repoRoot, 'docs', 'screenshot.png');
  const dstShot = path.join(customDir, 'media', 'screenshot.png');
  if (fs.existsSync(srcShot) && fs.existsSync(dstShot)) {
    const srcHash = sha256File(srcShot);
    const dstHash = sha256File(dstShot);
    if (srcHash !== dstHash) {
      if (checkOnly) {
        errors.push(
          'qdnpc-apps-hub/public/custom/trip-expense/media/screenshot.png 与主仓 docs/screenshot.png 不一致，请运行 npm run hub:sync'
        );
      } else {
        fs.copyFileSync(srcShot, dstShot);
        updated.push('qdnpc-apps-hub/public/custom/trip-expense/media/screenshot.png');
      }
    }
  }

  // 2. 同步/校验 custom/trip-expense/config.js 兜底版本
  syncOrCheckTextFile(
    path.join(customDir, 'config.js'),
    (text) =>
      text
        .replace(/defaultTag:\s*'v[0-9]+\.[0-9]+\.[0-9]+[^']*'/g, `defaultTag: '${latestTag}'`)
        .replace(/appVersion:\s*'[0-9]+\.[0-9]+\.[0-9]+[^']*'/g, `appVersion: '${appVersion}'`),
    { checkOnly, errors, updated, label: 'qdnpc-apps-hub/public/custom/trip-expense/config.js' }
  );

  // 3. 同步/校验 custom/trip-expense/index.html 兜底版本与示例安装文件名
  syncOrCheckTextFile(
    path.join(customDir, 'index.html'),
    (text) =>
      text
        .replace(
          /(id="latestVersionDisplay">)v[0-9]+\.[0-9]+\.[0-9]+[^<]*(<\/strong>)/g,
          `$1${latestTag}$2`
        )
        .replace(
          /QDNPC-TripExpense-[0-9]+\.[0-9]+\.[0-9]+-win-setup\.exe/g,
          `QDNPC-TripExpense-${appVersion}-win-setup.exe`
        ),
    { checkOnly, errors, updated, label: 'qdnpc-apps-hub/public/custom/trip-expense/index.html' }
  );

  // 4. 同步/校验 custom/trip-expense/app.js 兜底版本号
  syncOrCheckTextFile(
    path.join(customDir, 'app.js'),
    (text) =>
      text.replace(
        /(CONFIG\.defaultTag\s*\|\|\s*)'v[0-9]+\.[0-9]+\.[0-9]+[^']*'/g,
        `$1'${latestTag}'`
      ),
    { checkOnly, errors, updated, label: 'qdnpc-apps-hub/public/custom/trip-expense/app.js' }
  );

  // 5. 提示海报版本差异（不阻塞构建）
  const configPath = path.join(customDir, 'config.js');
  if (fs.existsSync(configPath)) {
    const cfgRaw = fs.readFileSync(configPath, 'utf8');
    const m = cfgRaw.match(/mediaVersion:\s*'([^']+)'/);
    if (m && m[1] && m[1] !== appVersion) {
      warnings.push(
        `定制页演示视频/海报 mediaVersion (v${m[1]}) 与主程序 (v${appVersion}) 不同，如有重大 UI 改版建议同步更新 media/guide.mp4 与 poster.png（不阻塞构建）`
      );
    }
  }

  if (!checkOnly && updated.length > 0) {
    logger.info(`[sync-hub-tripexpense] ✓ 已同步更新 ${updated.length} 个文件: ${updated.join(', ')}`);
  }

  return {
    ok: errors.length === 0,
    appVersion,
    latestTag,
    updated,
    errors,
    warnings,
  };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const args = new Set(process.argv.slice(2));
  const checkOnly = args.has('--check');
  const res = syncHubTripExpense({ checkOnly });
  for (const w of res.warnings) {
    console.warn(`[sync-hub-tripexpense] ⚠️ ${w}`);
  }
  if (!res.ok) {
    for (const err of res.errors) console.error(`[sync-hub-tripexpense] ❌ ${err}`);
    process.exit(1);
  }
  console.log(
    `[sync-hub-tripexpense] ✅ 校验通过 (${res.latestTag} | repo=${EXPECTED_OWNER}/${EXPECTED_REPO} | updated=${res.updated.length})`
  );
}
