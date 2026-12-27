#!/usr/bin/env node
/**
 * 单一数据源同步与校内发布页合规校验脚本（纯 Node 零外部依赖）
 * - 从根目录 package.json 与 CHANGELOG.md 提取最新版本号与更新摘要
 * - 同步生成 campus-portal/public/portal-meta.json（含 mediaVersion 追踪）
 * - 校验 GitHub 仓库地址精确为 platxuanpu/TripExpense-Assistant 且无敏感运行态文件被 Git 跟踪
 *
 * 用法：
 *   node scripts/sync-campus-portal.mjs           # 同步更新 portal-meta.json 并校验
 *   node scripts/sync-campus-portal.mjs --check   # CI 严格校验模式（不写盘，元数据不一致即非零退出）
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const REPO_ROOT = path.resolve(__dirname, '..');
export const PORTAL_ROOT = path.join(REPO_ROOT, 'campus-portal');
export const EXPECTED_OWNER = 'platxuanpu';
export const EXPECTED_REPO = 'TripExpense-Assistant';
export const DEFAULT_MEDIA_VERSION = '2.4.2';

export function compareSemver(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

/**
 * 从 CHANGELOG.md 提取最新（或指定）版本节的标题、日期与正文
 */
export function extractLatestChangelog(changelogText, targetVersion = '') {
  const text = String(changelogText || '').replace(/\r\n/g, '\n');
  const sectionRegex = /^##\s+\[([^\]]+)\](?:\s*-\s*(\d{4}-\d{2}-\d{2}))?\s*$/gm;
  const matches = [];
  let m;
  while ((m = sectionRegex.exec(text)) !== null) {
    matches.push({
      version: m[1].trim(),
      date: m[2] ? m[2].trim() : '',
      startIdx: m.index,
      bodyStart: m.index + m[0].length,
    });
  }
  if (!matches.length) {
    return { version: targetVersion || '', date: '', title: '', body: '' };
  }
  let chosenIdx = 0;
  if (targetVersion) {
    const cleanTarget = targetVersion.replace(/^v/i, '');
    const hitIdx = matches.findIndex((x) => x.version.replace(/^v/i, '') === cleanTarget);
    if (hitIdx >= 0) chosenIdx = hitIdx;
  }
  const cur = matches[chosenIdx];
  const next = matches[chosenIdx + 1];
  const rawBody = text.slice(cur.bodyStart, next ? next.startIdx : text.length).trim();
  return {
    version: cur.version,
    date: cur.date,
    title: `v${cur.version.replace(/^v/i, '')}${cur.date ? ` (${cur.date})` : ''}`,
    body: rawBody,
  };
}

/**
 * 校验 campus-portal/ 源码中的仓库地址精确匹配，且 Git 索引无敏感运行态文件
 */
export function validateCampusPortalRepo(repoRoot = REPO_ROOT, portalRoot = PORTAL_ROOT) {
  const errors = [];
  const warnings = [];

  if (!fs.existsSync(portalRoot)) {
    errors.push(`未找到校内发布页目录: ${portalRoot}`);
    return { ok: false, errors, warnings };
  }

  const requiredFiles = [
    'Dockerfile',
    'docker-compose.yml',
    'deploy.sh',
    '.env.example',
    'server/config.mjs',
    'server/server.mjs',
    'server/sync-releases.mjs',
    'public/index.html',
    'public/app.js',
    'public/config.js',
    'deploy/nginx.conf',
  ];
  for (const rel of requiredFiles) {
    if (!fs.existsSync(path.join(portalRoot, rel))) {
      errors.push(`缺少必要文件: campus-portal/${rel}`);
    }
  }

  // 1. 核查源码中 GitHub 仓库地址一致性（严禁残留旧仓库名 travel-expense-assistant）
  const repoCheckFiles = [
    'server/config.mjs',
    'public/config.js',
    'public/app.js',
    'public/index.html',
    '.env.example',
  ];
  for (const rel of repoCheckFiles) {
    const abs = path.join(portalRoot, rel);
    if (!fs.existsSync(abs)) continue;
    const content = fs.readFileSync(abs, 'utf8');
    if (/platxuanpu\/travel-expense-assistant/i.test(content)) {
      errors.push(`发现旧仓库地址残留 (travel-expense-assistant): campus-portal/${rel}`);
    }
    if (!content.includes(EXPECTED_REPO)) {
      errors.push(`未检测到预期仓库名 ${EXPECTED_REPO}: campus-portal/${rel}`);
    }
  }

  // 2. 核查 Git 索引中严禁跟踪敏感运行态文件（.env / data/ / public/downloads/ / node_modules/）
  try {
    const tracked = execFileSync('git', ['ls-files', 'campus-portal'], {
      cwd: repoRoot,
      encoding: 'utf8',
    })
      .split(/\r?\n/)
      .filter(Boolean);

    const forbiddenTracked = tracked.filter((p) => {
      const norm = p.replace(/\\/g, '/');
      return (
        norm === 'campus-portal/.env' ||
        (norm.startsWith('campus-portal/.env.') && norm !== 'campus-portal/.env.example') ||
        norm.startsWith('campus-portal/data/') ||
        norm.startsWith('campus-portal/public/downloads/') ||
        norm === 'campus-portal/public/releases.json' ||
        norm.startsWith('campus-portal/node_modules/') ||
        /\.(dmg|exe|pdf|ofd|docx?)$/i.test(norm)
      );
    });
    if (forbiddenTracked.length > 0) {
      errors.push(`Git 索引中存在禁止入库的敏感/运行态文件: ${forbiddenTracked.join(', ')}`);
    }
  } catch {
    // 非 Git 环境（例如解压后的源码目录）跳过 git ls-files
  }

  return { ok: errors.length === 0, errors, warnings };
}

/**
 * 同步或校验 campus-portal/public/portal-meta.json 与根目录 package.json + CHANGELOG.md
 */
export function syncCampusPortal({
  repoRoot = REPO_ROOT,
  portalRoot = PORTAL_ROOT,
  checkOnly = false,
  logger = console,
} = {}) {
  const pkgPath = path.join(repoRoot, 'package.json');
  const changelogPath = path.join(repoRoot, 'CHANGELOG.md');
  const metaPath = path.join(portalRoot, 'public', 'portal-meta.json');

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const appVersion = String(pkg.version || '').trim();
  if (!appVersion) {
    throw new Error('根目录 package.json 缺少有效 version 字段');
  }
  const latestTag = `v${appVersion}`;

  const changelogRaw = fs.existsSync(changelogPath)
    ? fs.readFileSync(changelogPath, 'utf8')
    : '';
  const extracted = extractLatestChangelog(changelogRaw, appVersion);

  let existingMeta = null;
  if (fs.existsSync(metaPath)) {
    try {
      existingMeta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    } catch {
      existingMeta = null;
    }
  }

  const mediaVersion = String(existingMeta?.mediaVersion || DEFAULT_MEDIA_VERSION).trim();
  const nextMeta = {
    schemaVersion: 1,
    appVersion,
    latestTag,
    mediaVersion,
    githubOwner: EXPECTED_OWNER,
    githubRepo: EXPECTED_REPO,
    githubRepoUrl: `https://github.com/${EXPECTED_OWNER}/${EXPECTED_REPO}`,
    publishedAt: extracted.date ? `${extracted.date}T00:00:00Z` : existingMeta?.publishedAt || '',
    changelogTitle: extracted.title || latestTag,
    changelogBody: extracted.body || '',
  };

  const validation = validateCampusPortalRepo(repoRoot, portalRoot);
  const errors = [...validation.errors];
  const warnings = [...validation.warnings];

  if (compareSemver(mediaVersion, appVersion) < 0) {
    const msg = `媒体素材版本 (v${mediaVersion}) 低于当前主程序版本 (v${appVersion})，建议按新界面重录演示视频/海报/截图（不阻塞构建）`;
    warnings.push(msg);
    logger.warn(`[sync-campus-portal] ⚠️ ${msg}`);
  }

  if (checkOnly) {
    if (!existingMeta) {
      errors.push('缺少 campus-portal/public/portal-meta.json，请先运行 node scripts/sync-campus-portal.mjs');
    } else {
      if (existingMeta.appVersion !== appVersion || existingMeta.latestTag !== latestTag) {
        errors.push(
          `portal-meta.json 版本 (${existingMeta.appVersion}) 与根目录 package.json (${appVersion}) 不一致，请运行 node scripts/sync-campus-portal.mjs`
        );
      }
      if (existingMeta.githubOwner !== EXPECTED_OWNER || existingMeta.githubRepo !== EXPECTED_REPO) {
        errors.push(`portal-meta.json 仓库地址与 ${EXPECTED_OWNER}/${EXPECTED_REPO} 不一致`);
      }
    }
  } else if (errors.length === 0) {
    fs.mkdirSync(path.dirname(metaPath), { recursive: true });
    fs.writeFileSync(metaPath, JSON.stringify(nextMeta, null, 2) + '\n', 'utf8');
    logger.info(
      `[sync-campus-portal] ✓ 已同步校内发布页默认元数据: ${latestTag} (mediaVersion=v${mediaVersion}) -> campus-portal/public/portal-meta.json`
    );
  }

  return {
    ok: errors.length === 0,
    appVersion,
    latestTag,
    mediaVersion,
    meta: nextMeta,
    metaPath,
    errors,
    warnings,
  };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const args = new Set(process.argv.slice(2));
  const checkOnly = args.has('--check');
  const res = syncCampusPortal({ checkOnly });
  if (!res.ok) {
    for (const err of res.errors) console.error(`[sync-campus-portal] ❌ ${err}`);
    process.exit(1);
  }
  console.log(
    `[sync-campus-portal] ✅ 校验通过 (${res.latestTag} | repo=${EXPECTED_OWNER}/${EXPECTED_REPO} | media=v${res.mediaVersion})`
  );
}
