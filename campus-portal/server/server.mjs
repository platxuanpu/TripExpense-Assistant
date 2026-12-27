import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getConfig } from './config.mjs';
import { classifyAsset, syncReleases } from './sync-releases.mjs';

const SECURITY_HEADERS = {
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'X-Content-Type-Options': 'nosniff',
};

const VALID_METRICS_PLATFORMS = new Set(['win-setup', 'win-portable', 'mac-arm64', 'mac-x64']);
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_KEYS = 5000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.dmg': 'application/octet-stream',
  '.exe': 'application/octet-stream',
  '.zip': 'application/zip',
  '.mov': 'video/quicktime',
  '.mp4': 'video/mp4',
};

const FEEDBACK_CSV_HEADERS = [
  '提交时间',
  '反馈编号',
  '使用感受',
  '反馈标签',
  '使用系统',
  '软件版本',
  '部门或院系',
  '联系方式',
  '详细建议或问题',
  '客户端UA',
];

export function csvEscape(val) {
  let s = String(val ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(s) || /^[=+\-@\t\r]/.test(s.trimStart())) {
    s = `'${s}`;
  }
  return `"${s.replace(/"/g, '""')}"`;
}

function sanitizeText(val, maxLen = 500) {
  return String(val ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
    ...extraHeaders,
  });
  res.end(body);
}

function getClientIp(req, config) {
  if (config.trustProxy) {
    const realIp = String(req.headers['x-real-ip'] || '').trim();
    if (realIp) return realIp;
    const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (xff) return xff;
  }
  return req.socket?.remoteAddress || 'unknown';
}

function pruneRateLimitMap(rateLimitMap, now) {
  for (const [ip, timestamps] of rateLimitMap.entries()) {
    const active = timestamps.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
    if (active.length === 0) {
      rateLimitMap.delete(ip);
    } else if (active.length !== timestamps.length) {
      rateLimitMap.set(ip, active);
    }
  }
  while (rateLimitMap.size > RATE_LIMIT_MAX_KEYS) {
    const oldestKey = rateLimitMap.keys().next().value;
    if (oldestKey === undefined) break;
    rateLimitMap.delete(oldestKey);
  }
}

async function atomicWriteJsonFile(targetPath, data) {
  await fsp.mkdir(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  await fsp.writeFile(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  await fsp.rename(tmpPath, targetPath);
}

async function readDownloadStats(config) {
  const statsPath = config.downloadStatsPath || path.join(config.dataDir, 'download-stats.json');
  try {
    if (fs.existsSync(statsPath)) {
      const parsed = JSON.parse(await fsp.readFile(statsPath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return {
          totalDownloads: Number(parsed.totalDownloads) || 0,
          byTag: parsed.byTag && typeof parsed.byTag === 'object' ? parsed.byTag : {},
          byChannel: {
            campus: Number(parsed.byChannel?.campus) || 0,
            github: Number(parsed.byChannel?.github) || 0,
          },
          updatedAt: parsed.updatedAt || null,
        };
      }
    }
  } catch {
    // 损坏时降级为空统计
  }
  return {
    totalDownloads: 0,
    byTag: {},
    byChannel: { campus: 0, github: 0 },
    updatedAt: null,
  };
}

async function readBodyBuffer(req, maxBytes = 64 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw Object.assign(new Error('请求体过大'), { statusCode: 413 });
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function verifyWebhookSignature(rawBody, signatureHeader, secret) {
  if (!secret || !signatureHeader) return false;
  const expected = `sha256=${crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex')}`;
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signatureHeader));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function isAdminAuthorized(req, _urlObj, config) {
  if (!config.adminToken) return false;
  // 安全加固：仅接受 HTTP 请求头鉴权（Authorization: Bearer 或 X-Admin-Token），严禁 URL 查询参数泄露口令到访问日志
  const auth = String(req.headers.authorization || '');
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const headerToken = String(req.headers['x-admin-token'] || '').trim();
  const candidate = bearer || headerToken;
  if (!candidate) return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(config.adminToken);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function readPortalMeta(config) {
  const metaPath = config.portalMetaPath || path.join(config.publicDir, 'portal-meta.json');
  try {
    if (fs.existsSync(metaPath)) {
      return JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    }
  } catch {
    // 忽略损坏的静态元数据
  }
  return null;
}

export function buildClientConfigPayload(config) {
  const meta = readPortalMeta(config) || {};
  const owner = config.githubOwner || meta.githubOwner || 'platxuanpu';
  const repo = config.githubRepo || meta.githubRepo || 'TripExpense-Assistant';
  const repoUrl = `https://github.com/${owner}/${repo}`;
  return {
    githubOwner: owner,
    githubRepo: repo,
    githubRepoUrl: repoUrl,
    githubReleasesApi: `https://api.github.com/repos/${owner}/${repo}/releases?per_page=6`,
    campusBaseUrl: config.campusPublicBaseUrl || '',
    useNginxDownloadsBeacon: Boolean(config.useNginxDownloadsBeacon),
    defaultTag: meta.latestTag || (meta.appVersion ? `v${meta.appVersion}` : 'v2.5.0'),
    appVersion: meta.appVersion || '2.5.0',
    mediaVersion: meta.mediaVersion || '2.4.2',
    defaultChangelog: meta.changelogBody || '',
    media: {
      posterImageUrl: './media/poster.png',
      posterImageFallbackUrl: `https://raw.githubusercontent.com/${owner}/${repo}/main/docs/image.png`,
      videoUrl: './media/guide.mp4',
      videoCoverUrl: './media/video-cover.jpg',
      screenshotUrl: './media/screenshot.png',
      screenshotFallbackUrl: `https://raw.githubusercontent.com/${owner}/${repo}/main/docs/screenshot.png`,
    },
    clientRefreshMinutes: Number(config.clientRefreshMinutes || 10),
    orgName: config.orgName || '黔东南理工职业学院 · 教育技术与信息中心',
    supportInfo:
      config.supportInfo ||
      '教育技术与信息中心技术支持（也可直接在下方花 30 秒提交问题反馈，我们高频迭代更新）',
  };
}

function buildSeedManifestFromMeta(config) {
  const meta = readPortalMeta(config);
  if (!meta || !meta.latestTag) return null;
  const owner = config.githubOwner || meta.githubOwner || 'platxuanpu';
  const repo = config.githubRepo || meta.githubRepo || 'TripExpense-Assistant';
  const tag = meta.latestTag;
  const ver = meta.appVersion || tag.replace(/^v/i, '');
  const names = [
    `QDNPC-TripExpense-${ver}-win-setup.exe`,
    `QDNPC-TripExpense-${ver}-win-portable.exe`,
    `QDNPC-TripExpense-${ver}-mac-arm64.dmg`,
    `QDNPC-TripExpense-${ver}-mac-x64.dmg`,
    'SHA256SUMS.txt',
  ];
  const assets = names.map((name) => {
    const info = classifyAsset(name);
    return {
      name,
      size: 0,
      sha256: '',
      platform: info.platform,
      os: info.os,
      arch: info.arch,
      label: info.label,
      shortLabel: info.shortLabel,
      desc: info.desc,
      priority: info.priority,
      githubUrl: `https://github.com/${owner}/${repo}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`,
      campusUrl: `/downloads/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`,
      campusMirrored: true,
      campusReady: false,
    };
  });
  return {
    schemaVersion: 1,
    source: 'default-meta',
    repo: `${owner}/${repo}`,
    repoUrl: `https://github.com/${owner}/${repo}`,
    syncedAt: meta.syncedFromRepoAt || null,
    syncIntervalMinutes: config.syncIntervalMinutes,
    keepReleases: config.keepReleases,
    mediaVersion: meta.mediaVersion || '2.4.2',
    latestTag: tag,
    releases: [
      {
        tag,
        version: ver,
        name: `TripExpense Assistant（出差报销助手） ${tag}`,
        publishedAt: meta.publishedAt || meta.syncedFromRepoAt || null,
        htmlUrl: `https://github.com/${owner}/${repo}/releases/tag/${encodeURIComponent(tag)}`,
        body: meta.changelogBody || '',
        isLatest: true,
        campusMirrored: true,
        campusAllReady: false,
        assets,
      },
    ],
  };
}

async function readReleasesManifest(config) {
  for (const candidate of [config.releasesDataPath, config.publicReleasesPath]) {
    if (fs.existsSync(candidate)) {
      const raw = await fsp.readFile(candidate, 'utf8');
      const parsed = JSON.parse(raw);
      const meta = readPortalMeta(config);
      if (meta && !parsed.mediaVersion) parsed.mediaVersion = meta.mediaVersion || '2.4.2';
      return parsed;
    }
  }
  return buildSeedManifestFromMeta(config);
}

async function appendFeedback(record, config) {
  await fsp.mkdir(config.dataDir, { recursive: true });
  await fsp.appendFile(config.feedbackJsonlPath, `${JSON.stringify(record)}\n`, 'utf8');

  const csvExists = fs.existsSync(config.feedbackCsvPath);
  const row = [
    record.createdAt,
    record.id,
    record.sentimentLabel,
    (record.tags || []).join(' / '),
    record.os,
    record.version,
    record.department,
    record.contact,
    record.comment,
    record.userAgent,
  ]
    .map(csvEscape)
    .join(',');

  if (!csvExists) {
    // 写入 UTF-8 BOM 方便学校老师直接用 Excel 双击打开不乱码
    const headerLine = `\uFEFF${FEEDBACK_CSV_HEADERS.map(csvEscape).join(',')}\n`;
    await fsp.writeFile(config.feedbackCsvPath, `${headerLine}${row}\n`, 'utf8');
  } else {
    await fsp.appendFile(config.feedbackCsvPath, `${row}\n`, 'utf8');
  }
}

async function readFeedbackRecords(config) {
  if (!fs.existsSync(config.feedbackJsonlPath)) return [];
  const raw = await fsp.readFile(config.feedbackJsonlPath, 'utf8');
  const list = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      list.push(JSON.parse(line));
    } catch {
      // 跳过损坏行
    }
  }
  return list;
}

/**
 * 托管静态文件（支持大安装包 HTTP Range 断点续传）
 */
async function serveStaticFile(req, res, filePath, isDownload) {
  const stat = await fsp.stat(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const etag = `"${stat.size}-${Math.trunc(stat.mtimeMs)}"`;

  if (req.headers['if-none-match'] === etag && !req.headers.range) {
    res.writeHead(304, { ETag: etag, ...SECURITY_HEADERS });
    res.end();
    return;
  }

  const baseHeaders = {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    ETag: etag,
    'Last-Modified': stat.mtime.toUTCString(),
    ...SECURITY_HEADERS,
  };

  if (isDownload) {
    const filename = path.basename(filePath);
    baseHeaders['Content-Disposition'] = `attachment; filename="${encodeURIComponent(
      filename
    )}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
    baseHeaders['Cache-Control'] = 'public, max-age=86400';
  } else if (ext === '.html' || path.basename(filePath) === 'releases.json') {
    baseHeaders['Cache-Control'] = 'no-cache';
  } else {
    baseHeaders['Cache-Control'] = 'public, max-age=3600';
  }

  const rangeHeader = req.headers.range;
  if (rangeHeader && /^bytes=\d*-\d*$/.test(rangeHeader)) {
    const [startStr, endStr] = rangeHeader.replace(/^bytes=/, '').split('-');
    let start = startStr ? Number.parseInt(startStr, 10) : 0;
    let end = endStr ? Number.parseInt(endStr, 10) : stat.size - 1;
    if (!startStr && endStr) {
      start = Math.max(0, stat.size - Number.parseInt(endStr, 10));
      end = stat.size - 1;
    }
    if (start > end || start >= stat.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
      res.end();
      return;
    }
    end = Math.min(end, stat.size - 1);
    res.writeHead(206, {
      ...baseHeaders,
      'Content-Range': `bytes ${start}-${end}/${stat.size}`,
      'Content-Length': end - start + 1,
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(filePath, { start, end }).pipe(res);
    return;
  }

  res.writeHead(200, {
    ...baseHeaders,
    'Content-Length': stat.size,
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(filePath).pipe(res);
}

/**
 * 创建校内推广站与自动发布 HTTP 服务实例
 */
export function createPortalServer(customConfig = null) {
  const config = customConfig || getConfig();
  const rateLimitMap = new Map(); // ip -> timestamps[]
  let statsWriteQueue = Promise.resolve();

  function recordDownloadMetric({ tag, platform, channel = 'campus' }) {
    const safeTag = sanitizeText(tag, 32).replace(/[^a-zA-Z0-9._-]/g, '');
    if (!safeTag || !VALID_METRICS_PLATFORMS.has(platform)) return Promise.resolve(false);
    const safeChannel = channel === 'github' ? 'github' : 'campus';
    const statsPath = config.downloadStatsPath || path.join(config.dataDir, 'download-stats.json');

    statsWriteQueue = statsWriteQueue
      .catch(() => {})
      .then(async () => {
        const stats = await readDownloadStats(config);
        stats.totalDownloads += 1;
        if (!stats.byTag[safeTag] || typeof stats.byTag[safeTag] !== 'object') {
          stats.byTag[safeTag] = {};
        }
        stats.byTag[safeTag][platform] = (Number(stats.byTag[safeTag][platform]) || 0) + 1;
        stats.byChannel[safeChannel] = (Number(stats.byChannel[safeChannel]) || 0) + 1;
        stats.updatedAt = new Date().toISOString();
        await atomicWriteJsonFile(statsPath, stats);
        return true;
      });
    return statsWriteQueue;
  }

  const syncState = {
    syncing: false,
    lastAttemptAt: null,
    lastSuccessAt: null,
    nextSyncAt: null,
    lastError: null,
    lastSummary: null,
    intervalMinutes: config.syncIntervalMinutes,
  };

  let syncTimer = null;

  async function triggerSync(reason = 'manual') {
    if (syncState.syncing) {
      return { ok: true, alreadyRunning: true, syncState };
    }
    syncState.syncing = true;
    syncState.lastAttemptAt = new Date().toISOString();
    try {
      const result = await syncReleases({ config });
      syncState.lastSuccessAt = result.finishedAt;
      syncState.lastError = null;
      syncState.lastSummary = result.summary;
      return { ok: true, reason, latestTag: result.manifest.latestTag, summary: result.summary };
    } catch (err) {
      syncState.lastError = err.message;
      console.error(`[server] 同步任务失败 (${reason}):`, err.message);
      return { ok: false, reason, error: err.message };
    } finally {
      syncState.syncing = false;
      if (config.syncIntervalMinutes > 0) {
        syncState.nextSyncAt = new Date(
          Date.now() + config.syncIntervalMinutes * 60 * 1000
        ).toISOString();
      }
    }
  }

  function startScheduler() {
    if (config.syncIntervalMinutes > 0) {
      const intervalMs = config.syncIntervalMinutes * 60 * 1000;
      syncState.nextSyncAt = new Date(Date.now() + intervalMs).toISOString();
      syncTimer = setInterval(() => {
        triggerSync('scheduled').catch(() => {});
      }, intervalMs);
      syncTimer.unref?.();
    }
    if (config.syncOnStartup) {
      setTimeout(() => {
        triggerSync('startup').catch(() => {});
      }, 1500).unref?.();
    }
  }

  function stopScheduler() {
    if (syncTimer) {
      clearInterval(syncTimer);
      syncTimer = null;
    }
  }

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = decodeURIComponent(urlObj.pathname);

      // 1. 健康检查
      if (pathname === '/api/health' && req.method === 'GET') {
        const manifest = await readReleasesManifest(config);
        sendJson(res, 200, {
          ok: true,
          service: 'tripexpense-campus-portal',
          latestTag: manifest?.latestTag || null,
          syncedAt: manifest?.syncedAt || null,
          syncState,
        });
        return;
      }

      // 2. 获取版本清单（含校内高速地址与 GitHub 地址）
      if (pathname === '/api/releases' && req.method === 'GET') {
        const manifest = await readReleasesManifest(config);
        if (!manifest) {
          sendJson(res, 503, {
            ok: false,
            error: '校内版本清单尚未生成，请稍后刷新',
            syncState,
          });
          return;
        }
        sendJson(res, 200, {
          ...manifest,
          syncState,
        });
        return;
      }

      // 3. 手动触发同步 / GitHub Release Webhook 秒级实时同步
      if (pathname === '/api/sync' && req.method === 'POST') {
        const rawBody = await readBodyBuffer(req, 256 * 1024);
        const ghSig = req.headers['x-hub-signature-256'];
        const webhookOk = verifyWebhookSignature(rawBody, ghSig, config.githubWebhookSecret);
        const adminOk = isAdminAuthorized(req, urlObj, config);

        if (!webhookOk && !adminOk) {
          sendJson(res, 401, {
            ok: false,
            error: '未授权：请配置 ADMIN_TOKEN 或 GITHUB_WEBHOOK_SECRET 后访问',
          });
          return;
        }

        const reason = webhookOk ? 'github-webhook' : 'admin-manual';
        // Webhook 快速响应 202，后台异步执行避免 GitHub 超时
        if (webhookOk || urlObj.searchParams.get('async') === '1') {
          triggerSync(reason).catch(() => {});
          sendJson(res, 202, { ok: true, accepted: true, reason, syncState });
          return;
        }

        const result = await triggerSync(reason);
        sendJson(res, result.ok ? 200 : 502, result);
        return;
      }

      // 4. 教职工真实使用反馈提交
      if (pathname === '/api/feedback' && req.method === 'POST') {
        const clientIp = getClientIp(req, config);
        const now = Date.now();
        pruneRateLimitMap(rateLimitMap, now);
        const recent = (rateLimitMap.get(clientIp) || []).filter(
          (ts) => now - ts < RATE_LIMIT_WINDOW_MS
        );
        if (recent.length >= 10) {
          sendJson(res, 429, { ok: false, error: '提交过于频繁，请 10 分钟后再试' });
          return;
        }

        const rawBody = await readBodyBuffer(req, 32 * 1024);
        let body;
        try {
          body = JSON.parse(rawBody.toString('utf8') || '{}');
        } catch {
          sendJson(res, 400, { ok: false, error: 'JSON 格式无效' });
          return;
        }

        const sentimentMap = {
          love: '👍 很好用，推荐给同事',
          okay: '🤔 基本能用，有改进建议',
          bug: '🐛 遇到拦截/识别/计算问题',
          idea: '💡 希望新增功能或票种',
        };
        const sentiment = sentimentMap[body.sentiment] ? body.sentiment : 'okay';
        const tags = Array.isArray(body.tags)
          ? body.tags.map((t) => sanitizeText(t, 40)).filter(Boolean).slice(0, 8)
          : [];
        const comment = sanitizeText(body.comment, 1200);
        const department = sanitizeText(body.department, 60);
        const contact = sanitizeText(body.contact, 60);
        const os = sanitizeText(body.os || '未知系统', 40);
        const version = sanitizeText(body.version || '未知版本', 30);

        if (!comment && tags.length === 0) {
          sendJson(res, 400, { ok: false, error: '请至少选择一个标签或填写简短反馈内容' });
          return;
        }

        recent.push(now);
        rateLimitMap.set(clientIp, recent);
        pruneRateLimitMap(rateLimitMap, now);

        const record = {
          id: `FB-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto
            .randomBytes(3)
            .toString('hex')
            .toUpperCase()}`,
          createdAt: new Date().toISOString(),
          sentiment,
          sentimentLabel: sentimentMap[sentiment],
          tags,
          os,
          version,
          department,
          contact,
          comment,
          userAgent: sanitizeText(req.headers['user-agent'] || '', 180),
        };

        await appendFeedback(record, config);
        sendJson(res, 201, {
          ok: true,
          id: record.id,
          message: '反馈已收到，感谢您帮助我们持续打磨校内工具！',
        });
        return;
      }

      // 5. 脱敏反馈统计（公开）
      if (pathname === '/api/feedback/stats' && req.method === 'GET') {
        const list = await readFeedbackRecords(config);
        const positive = list.filter((r) => r.sentiment === 'love').length;
        const recent7d = list.filter(
          (r) => Date.now() - Date.parse(r.createdAt || 0) <= 7 * 24 * 3600 * 1000
        ).length;
        sendJson(res, 200, {
          ok: true,
          total: list.length,
          positive,
          recent7d,
        });
        return;
      }

      // 5.5 零隐私下载计数信标（绝不记录 IP / UA / 任何个人标识，仅累加分平台下载总数）
      if (pathname === '/api/metrics/download' && req.method === 'POST') {
        const rawBody = await readBodyBuffer(req, 4 * 1024);
        let body = {};
        try {
          body = JSON.parse(rawBody.toString('utf8') || '{}');
        } catch {
          sendJson(res, 400, { ok: false, error: 'JSON 格式无效' });
          return;
        }
        const ok = await recordDownloadMetric({
          tag: body.tag,
          platform: body.platform,
          channel: body.channel === 'github' ? 'github' : 'campus',
        });
        sendJson(res, ok ? 200 : 400, { ok });
        return;
      }

      // 6. 管理员导出全部真实反馈（CSV / JSON）
      if (pathname === '/api/admin/feedback' && req.method === 'GET') {
        if (!isAdminAuthorized(req, urlObj, config)) {
          sendJson(res, 401, { ok: false, error: '需要有效 ADMIN_TOKEN 才能导出反馈记录' });
          return;
        }
        const format = (urlObj.searchParams.get('format') || 'json').toLowerCase();
        if (format === 'csv') {
          if (!fs.existsSync(config.feedbackCsvPath)) {
            const emptyCsv = `\uFEFF${FEEDBACK_CSV_HEADERS.map(csvEscape).join(',')}\n`;
            res.writeHead(200, {
              'Content-Type': 'text/csv; charset=utf-8',
              'Content-Disposition': 'attachment; filename="tripexpense-feedback.csv"',
              ...SECURITY_HEADERS,
            });
            res.end(emptyCsv);
            return;
          }
          await serveStaticFile(req, res, config.feedbackCsvPath, true);
          return;
        }
        const records = await readFeedbackRecords(config);
        sendJson(res, 200, { ok: true, total: records.length, records });
        return;
      }

      // 6.5 管理员查询零隐私下载与反馈汇总统计
      if (pathname === '/api/admin/stats' && req.method === 'GET') {
        if (!isAdminAuthorized(req, urlObj, config)) {
          sendJson(res, 401, { ok: false, error: '需要有效 ADMIN_TOKEN 才能查询统计数据' });
          return;
        }
        await statsWriteQueue.catch(() => {});
        const downloads = await readDownloadStats(config);
        const list = await readFeedbackRecords(config);
        const bySentiment = { love: 0, okay: 0, bug: 0, idea: 0 };
        let recent7d = 0;
        const nowMs = Date.now();
        for (const r of list) {
          if (bySentiment[r.sentiment] !== undefined) bySentiment[r.sentiment] += 1;
          if (nowMs - Date.parse(r.createdAt || 0) <= 7 * 24 * 3600 * 1000) recent7d += 1;
        }
        sendJson(res, 200, {
          ok: true,
          downloads,
          feedback: {
            total: list.length,
            positive: bySentiment.love,
            recent7d,
            bySentiment,
          },
        });
        return;
      }

      // 7. 静态资源与校内下载安装包托管
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
        return;
      }

      if (pathname === '/config.js' && (req.method === 'GET' || req.method === 'HEAD')) {
        const cfgPayload = buildClientConfigPayload(config);
        const jsBody = `// 运行期由服务端根据 .env 动态注入（升级覆盖包不会丢失配置）\nwindow.PORTAL_CONFIG = ${JSON.stringify(cfgPayload, null, 2)};\n`;
        res.writeHead(200, {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Length': Buffer.byteLength(jsBody, 'utf8'),
          ...SECURITY_HEADERS,
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        res.end(jsBody);
        return;
      }

      if (pathname === '/favicon.ico') {
        const favSvg = path.join(config.publicDir, 'favicon.svg');
        if (fs.existsSync(favSvg)) {
          await serveStaticFile(req, res, favSvg, false);
          return;
        }
      }

      if (pathname.startsWith('/downloads/')) {
        const rel = pathname.slice('/downloads/'.length);
        const resolved = path.resolve(config.downloadsDir, rel);
        if (!resolved.startsWith(config.downloadsDir + path.sep)) {
          sendJson(res, 403, { ok: false, error: 'Forbidden' });
          return;
        }
        if (!fs.existsSync(resolved) || !(await fsp.stat(resolved)).isFile()) {
          sendJson(res, 404, {
            ok: false,
            error: '该版本的校内镜像安装包正在同步或不存在，请稍候重试或使用 GitHub 官方地址下载',
          });
          return;
        }
        // Node 直出安装包时记录零隐私下载次数（仅 GET 且非后续分段 Range，防多线程断点续传重复刷数）
        const rangeHdr = String(req.headers.range || '');
        if (req.method === 'GET' && (!rangeHdr || /^bytes=0-/.test(rangeHdr))) {
          const parts = rel.split('/').filter(Boolean);
          if (parts.length >= 2) {
            const meta = classifyAsset(parts[parts.length - 1]);
            if (VALID_METRICS_PLATFORMS.has(meta.platform)) {
              await recordDownloadMetric({ tag: parts[0], platform: meta.platform, channel: 'campus' });
            }
          }
        }
        await serveStaticFile(req, res, resolved, true);
        return;
      }

      const relPublic = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      let targetFile = path.resolve(config.publicDir, relPublic);
      if (!targetFile.startsWith(config.publicDir + path.sep) && targetFile !== config.publicDir) {
        sendJson(res, 403, { ok: false, error: 'Forbidden' });
        return;
      }
      if (fs.existsSync(targetFile) && (await fsp.stat(targetFile)).isDirectory()) {
        targetFile = path.join(targetFile, 'index.html');
      }
      if (!fs.existsSync(targetFile)) {
        sendJson(res, 404, { ok: false, error: 'Not Found' });
        return;
      }
      await serveStaticFile(req, res, targetFile, false);
    } catch (err) {
      const code = err.statusCode || 500;
      sendJson(res, code, { ok: false, error: err.message || 'Internal Server Error' });
    }
  });

  return { server, config, syncState, triggerSync, startScheduler, stopScheduler };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const { server, config, startScheduler, stopScheduler } = createPortalServer();
  server.listen(config.port, config.host, () => {
    console.log(
      `[portal] 出差报销助手校内推广站已启动: http://${config.host}:${config.port}`
    );
    console.log(
      `[portal] 自动同步周期: ${
        config.syncIntervalMinutes > 0
          ? `每 ${config.syncIntervalMinutes} 分钟同步 ${config.githubOwner}/${config.githubRepo}`
          : '已关闭内置定时（请使用系统 cron 执行 npm run sync）'
      }`
    );
    startScheduler();
  });

  const shutdown = () => {
    console.log('\n[portal] 正在优雅停止服务...');
    stopScheduler();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
