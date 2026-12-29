import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const ROOT_DIR = path.resolve(__dirname, '..');

/**
 * 零依赖加载本地 .env 文件（不覆盖进程已注入环境变量）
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

// 清理空字符串代理环境变量，避免 Node 22 NODE_USE_ENV_PROXY=1 将 "" 误判为非法代理地址
for (const k of ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy', 'ALL_PROXY', 'all_proxy']) {
  if (typeof process.env[k] === 'string' && process.env[k].trim() === '') {
    delete process.env[k];
  }
}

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
  const dataDir = path.resolve(ROOT_DIR, process.env.DATA_DIR || 'data');
  const publicDir = path.resolve(ROOT_DIR, process.env.PUBLIC_DIR || 'public');
  const seedDir = path.resolve(ROOT_DIR, process.env.SEED_DIR || 'seed');
  const downloadsDir = path.resolve(ROOT_DIR, process.env.DOWNLOADS_DIR || 'downloads');
  const uploadsDir = path.resolve(dataDir, 'uploads');

  return {
    rootDir: ROOT_DIR,
    publicDir,
    seedDir,
    dataDir,
    downloadsDir,
    uploadsDir,
    appsStorePath: path.join(dataDir, 'apps-store.json'),
    siteConfigPath: path.join(dataDir, 'site-config.json'),
    releasesDir: path.join(dataDir, 'releases'),
    feedbackDir: path.join(dataDir, 'feedback'),
    downloadStatsPath: path.join(dataDir, 'download-stats.json'),
    host: (process.env.HOST || '0.0.0.0').trim(),
    port: parseIntEnv('PORT', 8790, 1),
    trustProxy: parseBoolEnv('TRUST_PROXY', false),
    githubApiBase: trimTrailingSlash(process.env.GITHUB_API_BASE || 'https://api.github.com'),
    githubToken: (process.env.GITHUB_TOKEN || '').trim(),
    githubDownloadProxy: (process.env.GITHUB_DOWNLOAD_PROXY || '').trim(),
    campusPublicBaseUrl: trimTrailingSlash(process.env.CAMPUS_PUBLIC_BASE_URL || ''),
    syncIntervalMinutes: parseIntEnv('SYNC_INTERVAL_MINUTES', 15, 0),
    syncOnStartup: parseBoolEnv('SYNC_ON_STARTUP', true),
    keepReleases: parseIntEnv('KEEP_RELEASES', 1, 1),
    apiTimeoutMs: parseIntEnv('API_TIMEOUT_MS', 20 * 1000, 3000),
    downloadIdleTimeoutMs: parseIntEnv('DOWNLOAD_IDLE_TIMEOUT_MS', 45 * 1000, 5000),
    downloadTimeoutMs: parseIntEnv('DOWNLOAD_TIMEOUT_MS', 10 * 60 * 1000, 10000),
    adminToken: (process.env.ADMIN_TOKEN || '').trim(),
    githubWebhookSecret: (process.env.GITHUB_WEBHOOK_SECRET || '').trim(),
  };
}
