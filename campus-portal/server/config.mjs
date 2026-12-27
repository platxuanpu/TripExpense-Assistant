import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');

/**
 * 零依赖读取本地 .env 文件（不覆盖进程已注入的环境变量）
 */
export function loadDotEnv(envPath = path.join(ROOT_DIR, '.env')) {
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

function parseIntEnv(name, fallback, min = 0) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n >= min ? n : fallback;
}

function parseBoolEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return !['0', 'false', 'no', 'off'].includes(String(raw).trim().toLowerCase());
}

function trimTrailingSlash(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

export function getConfig() {
  const owner = (process.env.GITHUB_OWNER || 'platxuanpu').trim();
  const repo = (process.env.GITHUB_REPO || 'TripExpense-Assistant').trim();
  const dataDir = path.resolve(ROOT_DIR, process.env.DATA_DIR || 'data');
  const publicDir = path.resolve(ROOT_DIR, process.env.PUBLIC_DIR || 'public');
  const downloadsDir = path.resolve(
    ROOT_DIR,
    process.env.DOWNLOADS_DIR || path.join('public', 'downloads')
  );

  return {
    rootDir: ROOT_DIR,
    publicDir,
    dataDir,
    downloadsDir,
    releasesDataPath: path.join(dataDir, 'releases.json'),
    publicReleasesPath: path.join(publicDir, 'releases.json'),
    portalMetaPath: path.join(publicDir, 'portal-meta.json'),
    feedbackJsonlPath: path.join(dataDir, 'feedback.jsonl'),
    feedbackCsvPath: path.join(dataDir, 'feedback.csv'),
    downloadStatsPath: path.join(dataDir, 'download-stats.json'),
    host: (process.env.HOST || '0.0.0.0').trim(),
    hostBind: (process.env.HOST_BIND || '0.0.0.0').trim(),
    port: parseIntEnv('PORT', 8787, 1),
    trustProxy: parseBoolEnv('TRUST_PROXY', false),
    githubOwner: owner,
    githubRepo: repo,
    githubApiBase: trimTrailingSlash(process.env.GITHUB_API_BASE || 'https://api.github.com'),
    githubToken: (process.env.GITHUB_TOKEN || '').trim(),
    githubDownloadProxy: (process.env.GITHUB_DOWNLOAD_PROXY || '').trim(),
    campusPublicBaseUrl: trimTrailingSlash(process.env.CAMPUS_PUBLIC_BASE_URL || ''),
    useNginxDownloadsBeacon: parseBoolEnv('USE_NGINX_DOWNLOADS_BEACON', false),
    clientRefreshMinutes: parseIntEnv('CLIENT_REFRESH_MINUTES', 10, 1),
    orgName: (process.env.ORG_NAME || '黔东南理工职业学院 · 教育技术与信息中心').trim(),
    supportInfo: (
      process.env.SUPPORT_INFO ||
      '教育技术与信息中心技术支持（也可直接在下方花 30 秒提交问题反馈，我们高频迭代更新）'
    ).trim(),
    syncIntervalMinutes: parseIntEnv('SYNC_INTERVAL_MINUTES', 15, 0),
    syncOnStartup: parseBoolEnv('SYNC_ON_STARTUP', true),
    keepReleases: parseIntEnv('KEEP_RELEASES', 1, 1),
    historyReleases: parseIntEnv('HISTORY_RELEASES', 5, 1),
    downloadTimeoutMs: parseIntEnv('DOWNLOAD_TIMEOUT_MS', 10 * 60 * 1000, 10000),
    adminToken: (process.env.ADMIN_TOKEN || '').trim(),
    githubWebhookSecret: (process.env.GITHUB_WEBHOOK_SECRET || '').trim(),
  };
}
