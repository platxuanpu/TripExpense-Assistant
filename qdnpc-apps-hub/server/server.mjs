import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getConfig } from './config.mjs';
import {
  atomicWriteJson,
  ensureStoreInitialized,
  isValidAppId,
  normalizeAppInput,
  readAllApps,
  readAppReleaseManifest,
  readSiteConfig,
  sanitizeText,
  writeAllApps,
} from './store.mjs';
import { classifyAppAsset, syncAllApps, syncSingleApp } from './sync-engine.mjs';

const SECURITY_HEADERS = {
  'Referrer-Policy': 'same-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  'X-Content-Type-Options': 'nosniff',
};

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
  '.msi': 'application/octet-stream',
  '.zip': 'application/zip',
  '.apk': 'application/vnd.android.package-archive',
  '.deb': 'application/octet-stream',
  '.appimage': 'application/octet-stream',
  '.mov': 'video/quicktime',
  '.mp4': 'video/mp4',
};

const UPLOAD_ALLOWED_EXTS = {
  icon: new Set(['.svg', '.png', '.jpg', '.jpeg', '.webp']),
  media: new Set(['.png', '.jpg', '.jpeg', '.webp', '.mp4']),
  package: new Set(['.exe', '.msi', '.dmg', '.pkg', '.zip', '.apk', '.deb', '.appimage', '.txt']),
};

const FEEDBACK_CSV_HEADERS = [
  '提交时间',
  '反馈编号',
  '所属软件ID',
  '所属软件名称',
  '使用感受',
  '反馈标签',
  '使用系统',
  '软件版本',
  '部门或院系',
  '联系方式',
  '详细建议或问题',
  '客户端UA',
];

const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const RATE_LIMIT_MAX_KEYS = 5000;

function csvEscape(val) {
  let s = String(val ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(s) || /^[=+\-@\t\r]/.test(s.trimStart())) {
    s = `'${s}`;
  }
  return `"${s.replace(/"/g, '""')}"`;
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
  for (const [ip, list] of rateLimitMap.entries()) {
    const active = list.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
    if (active.length === 0) rateLimitMap.delete(ip);
    else if (active.length !== list.length) rateLimitMap.set(ip, active);
  }
  while (rateLimitMap.size > RATE_LIMIT_MAX_KEYS) {
    const firstKey = rateLimitMap.keys().next().value;
    if (firstKey === undefined) break;
    rateLimitMap.delete(firstKey);
  }
}

async function readBodyBuffer(req, maxBytes = 64 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      throw Object.assign(new Error(`请求体超过大小限制（${Math.round(maxBytes / 1024 / 1024)}MB）`), {
        statusCode: 413,
      });
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function verifyWebhookSignature(rawBody, signatureHeader, secret) {
  if (!secret || !signatureHeader) return false;
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signatureHeader));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function isAdminAuthorized(req, urlObj, config) {
  if (!config.adminToken) return false;
  const auth = String(req.headers.authorization || '');
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const queryToken = urlObj.searchParams.get('token') || '';
  const candidate = bearer || queryToken;
  if (!candidate) return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(config.adminToken);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function readDownloadStats(config) {
  try {
    if (fs.existsSync(config.downloadStatsPath)) {
      const parsed = JSON.parse(await fsp.readFile(config.downloadStatsPath, 'utf8'));
      if (parsed && typeof parsed === 'object') {
        return {
          totalDownloads: Number(parsed.totalDownloads) || 0,
          byApp: parsed.byApp && typeof parsed.byApp === 'object' ? parsed.byApp : {},
          updatedAt: parsed.updatedAt || null,
        };
      }
    }
  } catch {
    // 损坏降级
  }
  return { totalDownloads: 0, byApp: {}, updatedAt: null };
}

async function appendFeedbackRecord(record, config) {
  await fsp.mkdir(config.feedbackDir, { recursive: true });
  const appJsonl = path.join(config.feedbackDir, `${record.appId}.jsonl`);
  const allJsonl = path.join(config.feedbackDir, '_all.jsonl');
  const line = `${JSON.stringify(record)}\n`;
  await fsp.appendFile(appJsonl, line, 'utf8');
  await fsp.appendFile(allJsonl, line, 'utf8');

  const row = [
    record.createdAt,
    record.id,
    record.appId,
    record.appName,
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

  const headerLine = `\uFEFF${FEEDBACK_CSV_HEADERS.map(csvEscape).join(',')}\n`;
  for (const csvPath of [
    path.join(config.feedbackDir, `${record.appId}.csv`),
    path.join(config.feedbackDir, '_all.csv'),
  ]) {
    if (!fs.existsSync(csvPath)) {
      await fsp.writeFile(csvPath, `${headerLine}${row}\n`, 'utf8');
    } else {
      await fsp.appendFile(csvPath, `${row}\n`, 'utf8');
    }
  }
}

async function readFeedbackRecords(config, appId = '') {
  const filePath = appId
    ? path.join(config.feedbackDir, `${appId}.jsonl`)
    : path.join(config.feedbackDir, '_all.jsonl');
  if (!fs.existsSync(filePath)) return [];
  const raw = await fsp.readFile(filePath, 'utf8');
  const list = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      list.push(JSON.parse(line));
    } catch {
      // skip invalid line
    }
  }
  return list;
}

function buildCsvFromRecords(records) {
  const header = `\uFEFF${FEEDBACK_CSV_HEADERS.map(csvEscape).join(',')}\n`;
  const rows = records.map((r) =>
    [
      r.createdAt,
      r.id,
      r.appId,
      r.appName,
      r.sentimentLabel,
      (r.tags || []).join(' / '),
      r.os,
      r.version,
      r.department,
      r.contact,
      r.comment,
      r.userAgent,
    ]
      .map(csvEscape)
      .join(',')
  );
  return header + rows.join('\n') + (rows.length ? '\n' : '');
}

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
  } else if (ext === '.html' || ext === '.json') {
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

  res.writeHead(200, { ...baseHeaders, 'Content-Length': stat.size });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  fs.createReadStream(filePath).pipe(res);
}

/**
 * 构建单款软件的公开摘要视图（附带实时版本号与镜像状态）
 */
async function enrichAppView(app, config, appSyncStates) {
  const syncState = appSyncStates.get(app.id) || null;
  let latestTag = '';
  let campusReady = false;
  let readyCount = 0;
  let totalCount = 0;
  let syncedAt = null;
  let releaseManifest = null;

  if (app.distribution?.type === 'github-release') {
    releaseManifest = await readAppReleaseManifest(config, app.id);
    latestTag = releaseManifest?.latestTag || syncState?.progress?.tag || '';
    syncedAt = releaseManifest?.syncedAt || null;
    const latestRel = releaseManifest?.releases?.[0];
    const installers = (latestRel?.assets || []).filter((a) => a.platform !== 'checksums');
    totalCount = installers.length || syncState?.progress?.totalFiles || 0;
    readyCount = installers.filter((a) => a.campusReady).length;
    campusReady = readyCount > 0;
  } else if (app.distribution?.type === 'local-file') {
    latestTag = app.distribution.local?.version || 'v1.0.0';
    totalCount = (app.distribution.local?.files || []).length;
    readyCount = totalCount;
    campusReady = totalCount > 0;
  } else if (app.distribution?.type === 'web-app') {
    latestTag = app.distribution.web?.version || '在线版';
    campusReady = true;
  }

  return {
    ...app,
    detailUrl: `/apps/${encodeURIComponent(app.id)}/`,
    runtime: {
      latestTag,
      campusReady,
      readyCount,
      totalCount,
      syncedAt,
      syncing: Boolean(syncState?.syncing),
      progress: syncState?.progress || null,
      lastError: syncState?.lastError || null,
    },
  };
}

export function createHubServer(customConfig = null) {
  const config = customConfig || getConfig();
  const rateLimitMap = new Map();
  const appSyncStates = new Map(); // appId -> { syncing, lastAttemptAt, lastSuccessAt, lastError, lastSummary }
  let statsWriteQueue = Promise.resolve();
  let syncTimer = null;

  function recordDownloadMetric({ appId, tag = '', platform = 'unknown', channel = 'campus' }) {
    if (!isValidAppId(appId)) return Promise.resolve(false);
    const safeTag = sanitizeText(tag || 'latest', 32).replace(/[^a-zA-Z0-9._-]/g, '');
    const safePlatform = sanitizeText(platform || 'unknown', 32).replace(/[^a-zA-Z0-9._-]/g, '');
    const safeChannel = channel === 'github' ? 'github' : channel === 'web' ? 'web' : 'campus';

    statsWriteQueue = statsWriteQueue
      .catch(() => {})
      .then(async () => {
        const stats = await readDownloadStats(config);
        stats.totalDownloads += 1;
        if (!stats.byApp[appId]) {
          stats.byApp[appId] = {
            total: 0,
            byChannel: { campus: 0, github: 0, web: 0 },
            byPlatform: {},
            byTag: {},
          };
        }
        const entry = stats.byApp[appId];
        entry.total += 1;
        entry.byChannel[safeChannel] = (Number(entry.byChannel[safeChannel]) || 0) + 1;
        entry.byPlatform[safePlatform] = (Number(entry.byPlatform[safePlatform]) || 0) + 1;
        entry.byTag[safeTag] = (Number(entry.byTag[safeTag]) || 0) + 1;
        stats.updatedAt = new Date().toISOString();
        await atomicWriteJson(config.downloadStatsPath, stats);
        return true;
      });
    return statsWriteQueue;
  }

  async function triggerSyncForApp(app, reason = 'manual') {
    const prev = appSyncStates.get(app.id) || {};
    if (prev.syncing) return { ok: true, alreadyRunning: true, appId: app.id };
    const startedAt = new Date().toISOString();
    appSyncStates.set(app.id, {
      ...prev,
      syncing: true,
      lastAttemptAt: startedAt,
      progress: {
        stage: 'starting',
        tag: prev.progress?.tag || '',
        readyFiles: 0,
        totalFiles: 0,
        currentFile: '',
        downloadedBytes: 0,
        totalBytes: 0,
      },
    });
    try {
      const result = await syncSingleApp(app, {
        config,
        onProgress: (progress) => {
          const cur = appSyncStates.get(app.id) || {};
          appSyncStates.set(app.id, {
            ...cur,
            syncing: true,
            progress,
          });
        },
      });
      const partialErrMsg =
        result.summary?.failedFiles > 0
          ? `部分安装包同步失败（失败 ${result.summary.failedFiles} 个）：${(
              result.summary.partialErrors || []
            )
              .slice(0, 2)
              .join('；')}`
          : null;
      appSyncStates.set(app.id, {
        syncing: false,
        lastAttemptAt: startedAt,
        lastSuccessAt: result.finishedAt,
        lastError: partialErrMsg,
        lastSummary: result.summary,
        progress: appSyncStates.get(app.id)?.progress || null,
      });
      return {
        ok: true,
        reason,
        appId: app.id,
        latestTag: result.manifest?.latestTag,
        summary: result.summary,
        warning: partialErrMsg || undefined,
      };
    } catch (err) {
      appSyncStates.set(app.id, {
        ...appSyncStates.get(app.id),
        syncing: false,
        lastError: err.message,
        progress: null,
      });
      console.error(`[hub] 同步 ${app.id} 失败 (${reason}):`, err.message);
      return { ok: false, reason, appId: app.id, error: err.message };
    }
  }

  async function triggerSyncAll(reason = 'scheduled') {
    const apps = await readAllApps(config);
    const targets = apps.filter(
      (a) => a.status !== 'archived' && a.distribution?.type === 'github-release'
    );
    const results = [];
    for (const app of targets) {
      results.push(await triggerSyncForApp(app, reason));
    }
    return results;
  }

  function startScheduler() {
    if (config.syncIntervalMinutes > 0) {
      const ms = config.syncIntervalMinutes * 60 * 1000;
      syncTimer = setInterval(() => {
        triggerSyncAll('scheduled').catch(() => {});
      }, ms);
      syncTimer.unref?.();
    }
    if (config.syncOnStartup) {
      setTimeout(() => {
        triggerSyncAll('startup').catch(() => {});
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
      await ensureStoreInitialized(config);
      const urlObj = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = decodeURIComponent(urlObj.pathname);

      // ==================== 1. 公开基础 API ====================
      if (pathname === '/api/health' && req.method === 'GET') {
        const apps = await readAllApps(config);
        const published = apps.filter((a) => a.status === 'published');
        const syncOverview = {};
        for (const [k, v] of appSyncStates.entries()) syncOverview[k] = v;
        sendJson(res, 200, {
          ok: true,
          service: 'qdnpc-apps-hub',
          appsTotal: apps.length,
          appsPublished: published.length,
          syncIntervalMinutes: config.syncIntervalMinutes,
          syncOverview,
        });
        return;
      }

      if (pathname === '/api/site' && req.method === 'GET') {
        const site = await readSiteConfig(config);
        sendJson(res, 200, { ok: true, site });
        return;
      }

      if (pathname === '/api/apps' && req.method === 'GET') {
        const apps = await readAllApps(config);
        const published = apps.filter((a) => a.status === 'published');
        const enriched = await Promise.all(
          published.map((a) => enrichAppView(a, config, appSyncStates))
        );
        sendJson(res, 200, { ok: true, apps: enriched });
        return;
      }

      // 单款软件详情/发布清单/反馈/下载统计 API
      const appApiMatch = pathname.match(
        /^\/api\/apps\/([a-z0-9-]+)(?:\/(releases|feedback|feedback\/stats|metrics\/download))?$/
      );
      if (appApiMatch) {
        const [, appId, subRoute] = appApiMatch;
        const apps = await readAllApps(config);
        const app = apps.find((a) => a.id === appId);
        if (!app || (app.status !== 'published' && !isAdminAuthorized(req, urlObj, config))) {
          sendJson(res, 404, { ok: false, error: '未找到该应用或应用尚未上架' });
          return;
        }

        if (!subRoute && req.method === 'GET') {
          const enriched = await enrichAppView(app, config, appSyncStates);
          const releases =
            app.distribution?.type === 'github-release'
              ? await readAppReleaseManifest(config, app.id)
              : null;
          sendJson(res, 200, { ok: true, app: enriched, releases });
          return;
        }

        if (subRoute === 'releases' && req.method === 'GET') {
          const manifest = await readAppReleaseManifest(config, app.id);
          const syncState = appSyncStates.get(app.id) || null;
          if (!manifest) {
            // 返回 200 + pending:true，避免前端把“正在首次同步/上游连不通”误报为“校内接口暂不可达”
            sendJson(res, 200, {
              ok: true,
              pending: true,
              source: 'campus-mirror',
              appId: app.id,
              latestTag: syncState?.progress?.tag || '',
              syncedAt: null,
              syncIntervalMinutes:
                app.distribution?.github?.syncIntervalMinutes ?? config.syncIntervalMinutes,
              releases: [],
              syncState,
              message: syncState?.lastError
                ? `校内同步上次失败：${syncState.lastError}`
                : '校内版本清单正在首次同步中，请稍候刷新',
            });
            return;
          }
          sendJson(res, 200, { ...manifest, pending: false, syncState });
          return;
        }

        if (subRoute === 'feedback/stats' && req.method === 'GET') {
          const list = await readFeedbackRecords(config, app.id);
          const positive = list.filter((r) => r.sentiment === 'love').length;
          const recent7d = list.filter(
            (r) => Date.now() - Date.parse(r.createdAt || 0) <= 7 * 24 * 3600 * 1000
          ).length;
          sendJson(res, 200, { ok: true, total: list.length, positive, recent7d });
          return;
        }

        if (subRoute === 'feedback' && req.method === 'POST') {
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
            love: '👍 很好用，推荐给同事/同学',
            okay: '🤔 基本能用，有改进建议',
            bug: '🐛 遇到问题或报错',
            idea: '💡 希望新增功能',
          };
          const sentiment = sentimentMap[body.sentiment] ? body.sentiment : 'okay';
          const tags = Array.isArray(body.tags)
            ? body.tags.map((t) => sanitizeText(t, 40)).filter(Boolean).slice(0, 8)
            : [];
          const comment = sanitizeText(body.comment, 1200);
          if (!comment && tags.length === 0) {
            sendJson(res, 400, { ok: false, error: '请至少选择一个标签或填写简短反馈' });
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
            appId: app.id,
            appName: app.name,
            sentiment,
            sentimentLabel: sentimentMap[sentiment],
            tags,
            os: sanitizeText(body.os || '未知系统', 40),
            version: sanitizeText(body.version || '未知版本', 30),
            department: sanitizeText(body.department, 60),
            contact: sanitizeText(body.contact, 60),
            comment,
            userAgent: sanitizeText(req.headers['user-agent'] || '', 180),
          };
          await appendFeedbackRecord(record, config);
          sendJson(res, 201, { ok: true, id: record.id, message: '反馈已收到，感谢您的支持！' });
          return;
        }

        if (subRoute === 'metrics/download' && req.method === 'POST') {
          const rawBody = await readBodyBuffer(req, 4 * 1024);
          let body = {};
          try {
            body = JSON.parse(rawBody.toString('utf8') || '{}');
          } catch {
            sendJson(res, 400, { ok: false, error: 'JSON 格式无效' });
            return;
          }
          const ok = await recordDownloadMetric({
            appId: app.id,
            tag: body.tag || 'latest',
            platform: body.platform || 'unknown',
            channel: body.channel || 'campus',
          });
          sendJson(res, ok ? 200 : 400, { ok });
          return;
        }
      }

      // ==================== 2. 管理员 API（需 ADMIN_TOKEN 鉴权） ====================
      if (pathname.startsWith('/api/admin/')) {
        // 特例：POST /api/admin/sync/<appId> 允许 GitHub Webhook 验签访问
        const syncOneMatch = pathname.match(/^\/api\/admin\/sync\/([a-z0-9-]+)$/);
        if (syncOneMatch && req.method === 'POST') {
          const targetId = syncOneMatch[1];
          const rawBody = await readBodyBuffer(req, 256 * 1024);
          const webhookOk = verifyWebhookSignature(
            rawBody,
            req.headers['x-hub-signature-256'],
            config.githubWebhookSecret
          );
          const adminOk = isAdminAuthorized(req, urlObj, config);
          if (!webhookOk && !adminOk) {
            sendJson(res, 401, { ok: false, error: '身份验证失败，无权访问' });
            return;
          }
          const apps = await readAllApps(config);
          const app = apps.find((a) => a.id === targetId);
          if (!app) {
            sendJson(res, 404, { ok: false, error: `未找到软件 ${targetId}` });
            return;
          }
          if (app.distribution?.type !== 'github-release') {
            sendJson(res, 400, { ok: false, error: '该软件非 GitHub 开源分发模式，无需同步' });
            return;
          }
          if (webhookOk || urlObj.searchParams.get('async') === '1') {
            triggerSyncForApp(app, webhookOk ? 'github-webhook' : 'admin-async').catch(() => {});
            sendJson(res, 202, { ok: true, accepted: true, appId: app.id });
            return;
          }
          const result = await triggerSyncForApp(app, 'admin-manual');
          sendJson(res, result.ok ? 200 : 502, result);
          return;
        }

        if (!isAdminAuthorized(req, urlObj, config)) {
          sendJson(res, 401, { ok: false, error: '身份验证失败，请核对凭证后重试' });
          return;
        }

        // 2.1 校验登录口令 & 获取全部软件（含草稿/下架）
        if (pathname === '/api/admin/apps' && req.method === 'GET') {
          const apps = await readAllApps(config);
          const enriched = await Promise.all(
            apps.map((a) => enrichAppView(a, config, appSyncStates))
          );
          sendJson(res, 200, { ok: true, apps: enriched });
          return;
        }

        // 2.2 在线新增软件
        if (pathname === '/api/admin/apps' && req.method === 'POST') {
          const rawBody = await readBodyBuffer(req, 128 * 1024);
          let body;
          try {
            body = JSON.parse(rawBody.toString('utf8') || '{}');
          } catch {
            sendJson(res, 400, { ok: false, error: 'JSON 格式无效' });
            return;
          }
          const apps = await readAllApps(config);
          const normalized = normalizeAppInput(body, null);
          if (apps.some((a) => a.id === normalized.id)) {
            sendJson(res, 409, { ok: false, error: `软件 ID「${normalized.id}」已存在，请换一个 ID` });
            return;
          }
          apps.push(normalized);
          await writeAllApps(config, apps);

          // 若为 GitHub 开源模式，异步触发首次自动拉取同步
          if (normalized.distribution.type === 'github-release' && body.syncNow !== false) {
            triggerSyncForApp(normalized, 'admin-create').catch(() => {});
          }
          const enriched = await enrichAppView(normalized, config, appSyncStates);
          sendJson(res, 201, { ok: true, app: enriched });
          return;
        }

        // 2.3 在线编辑 / 上下架 / 删除软件
        const adminAppMatch = pathname.match(/^\/api\/admin\/apps\/([a-z0-9-]+)$/);
        if (adminAppMatch) {
          const targetId = adminAppMatch[1];
          const apps = await readAllApps(config);
          const idx = apps.findIndex((a) => a.id === targetId);
          if (idx === -1) {
            sendJson(res, 404, { ok: false, error: `未找到软件 ${targetId}` });
            return;
          }

          if (req.method === 'PUT') {
            const rawBody = await readBodyBuffer(req, 128 * 1024);
            let body;
            try {
              body = JSON.parse(rawBody.toString('utf8') || '{}');
            } catch {
              sendJson(res, 400, { ok: false, error: 'JSON 格式无效' });
              return;
            }
            const updated = normalizeAppInput({ ...apps[idx], ...body, id: targetId }, apps[idx]);
            apps[idx] = updated;
            await writeAllApps(config, apps);
            const enriched = await enrichAppView(updated, config, appSyncStates);
            sendJson(res, 200, { ok: true, app: enriched });
            return;
          }

          if (req.method === 'DELETE') {
            const [removed] = apps.splice(idx, 1);
            await writeAllApps(config, apps);
            sendJson(res, 200, { ok: true, deletedId: removed.id });
            return;
          }
        }

        // 2.4 后台上传图标 / 宣传图 / 本地安装包（JSON base64，白名单扩展名 + 自动计算 SHA-256）
        const uploadMatch = pathname.match(/^\/api\/admin\/apps\/([a-z0-9-]+)\/upload$/);
        if (uploadMatch && req.method === 'POST') {
          const appId = uploadMatch[1];
          if (!isValidAppId(appId)) {
            sendJson(res, 400, { ok: false, error: '无效软件 ID' });
            return;
          }
          // 图标/媒体限制 25MB，本地安装包限制 180MB（JSON base64 上限略放宽）
          const rawBody = await readBodyBuffer(req, 64 * 1024 * 1024);
          let body;
          try {
            body = JSON.parse(rawBody.toString('utf8') || '{}');
          } catch {
            sendJson(res, 400, { ok: false, error: '上传请求 JSON 无效' });
            return;
          }

          const kind = UPLOAD_ALLOWED_EXTS[body.kind] ? body.kind : 'media';
          const origName = path.basename(String(body.filename || 'file'));
          const ext = path.extname(origName).toLowerCase();
          if (!UPLOAD_ALLOWED_EXTS[kind].has(ext)) {
            sendJson(res, 400, { ok: false, error: `不支持的 ${kind} 文件格式: ${ext || '无后缀'}` });
            return;
          }

          const rawData = String(body.dataBase64 || '').replace(/^data:[^;]+;base64,/, '');
          if (!rawData) {
            sendJson(res, 400, { ok: false, error: '文件内容为空' });
            return;
          }
          const buf = Buffer.from(rawData, 'base64');
          if (buf.length === 0) {
            sendJson(res, 400, { ok: false, error: '文件内容解码为空' });
            return;
          }

          const safeStem = origName
            .slice(0, origName.length - ext.length)
            .replace(/[^a-zA-Z0-9._-]/g, '_')
            .slice(0, 60) || kind;
          const finalName = `${kind}-${Date.now()}-${safeStem}${ext}`;
          const targetDir = path.join(config.uploadsDir, appId);
          await fsp.mkdir(targetDir, { recursive: true });
          const targetPath = path.join(targetDir, finalName);
          await fsp.writeFile(targetPath, buf);

          const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
          const url = `/uploads/${encodeURIComponent(appId)}/${encodeURIComponent(finalName)}`;

          sendJson(res, 201, {
            ok: true,
            url,
            name: origName,
            storedName: finalName,
            size: buf.length,
            sha256,
          });
          return;
        }

        // 2.5 手动全量同步
        if (pathname === '/api/admin/sync' && req.method === 'POST') {
          if (urlObj.searchParams.get('async') === '1') {
            triggerSyncAll('admin-all-async').catch(() => {});
            sendJson(res, 202, { ok: true, accepted: true });
            return;
          }
          const results = await triggerSyncAll('admin-all');
          sendJson(res, 200, { ok: true, results });
          return;
        }

        // 2.6 全平台与分应用统计
        if (pathname === '/api/admin/stats' && req.method === 'GET') {
          await statsWriteQueue.catch(() => {});
          const downloads = await readDownloadStats(config);
          const allFeedback = await readFeedbackRecords(config, '');
          const byAppFeedback = {};
          let recent7d = 0;
          const nowMs = Date.now();
          for (const fb of allFeedback) {
            byAppFeedback[fb.appId] = (byAppFeedback[fb.appId] || 0) + 1;
            if (nowMs - Date.parse(fb.createdAt || 0) <= 7 * 24 * 3600 * 1000) recent7d += 1;
          }
          sendJson(res, 200, {
            ok: true,
            downloads,
            feedback: {
              total: allFeedback.length,
              recent7d,
              byApp: byAppFeedback,
            },
          });
          return;
        }

        // 2.7 反馈查看与 Excel CSV 导出（支持按 ?appId= 筛选）
        if (pathname === '/api/admin/feedback' && req.method === 'GET') {
          const appIdFilter = sanitizeText(urlObj.searchParams.get('appId') || '', 48);
          if (appIdFilter && !isValidAppId(appIdFilter)) {
            sendJson(res, 400, { ok: false, error: '无效的 appId 参数' });
            return;
          }
          const records = await readFeedbackRecords(config, appIdFilter);
          const format = (urlObj.searchParams.get('format') || 'json').toLowerCase();
          if (format === 'csv') {
            const csv = buildCsvFromRecords(records);
            const filename = appIdFilter
              ? `qdnpc-feedback-${appIdFilter}.csv`
              : 'qdnpc-feedback-all.csv';
            res.writeHead(200, {
              'Content-Type': 'text/csv; charset=utf-8',
              'Content-Disposition': `attachment; filename="${filename}"`,
              ...SECURITY_HEADERS,
            });
            res.end(csv);
            return;
          }
          sendJson(res, 200, {
            ok: true,
            total: records.length,
            records: [...records].reverse(),
          });
          return;
        }

        // 2.8 一键导出全部软件配置快照
        if (pathname === '/api/admin/export-config' && req.method === 'GET') {
          const apps = await readAllApps(config);
          const site = await readSiteConfig(config);
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Disposition': 'attachment; filename="qdnpc-apps-hub-config.json"',
            ...SECURITY_HEADERS,
          });
          res.end(JSON.stringify({ exportedAt: new Date().toISOString(), site, apps }, null, 2));
          return;
        }

        sendJson(res, 404, { ok: false, error: '未找到管理接口' });
        return;
      }

      // ==================== 3. 页面路由与静态资源 / 断点续传下载 ====================
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
        return;
      }

      if (pathname === '/favicon.ico') {
        const fav = path.join(config.publicDir, 'assets', 'school-emblem.png');
        if (fs.existsSync(fav)) {
          await serveStaticFile(req, res, fav, false);
          return;
        }
      }

function renderBranded404Html(title = '未找到该应用或页面', desc = '您访问的应用可能已下架或链接有误，请返回学院应用软件共创平台浏览全部已认证软件。') {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>404 · 黔东南理工职业学院应用软件共创平台</title>
  <link rel="icon" href="/assets/school-emblem.png" type="image/png" />
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      font-family: "PingFang SC", "Microsoft YaHei", -apple-system, sans-serif;
      color: #0a2240;
      background:
        radial-gradient(ellipse 70% 60% at 50% 0%, rgba(10, 98, 196, 0.14), transparent 70%),
        linear-gradient(180deg, #e8f2fe 0%, #f6faff 100%);
    }
    .card {
      width: min(520px, 100%);
      background: #ffffff;
      border: 1px solid rgba(10, 98, 196, 0.16);
      border-radius: 26px;
      padding: 40px 32px 34px;
      text-align: center;
      box-shadow: 0 24px 56px rgba(10, 62, 138, 0.12);
    }
    .emblem {
      width: 68px;
      height: 68px;
      margin: 0 auto 16px;
      display: block;
    }
    .code {
      display: inline-block;
      padding: 4px 14px;
      border-radius: 999px;
      background: #e6f1ff;
      color: #004cb0;
      font-weight: 800;
      font-size: 13.5px;
      letter-spacing: 0.08em;
      margin-bottom: 14px;
    }
    h1 {
      margin: 0 0 12px;
      font-size: 26px;
      font-weight: 900;
      color: #0a2240;
    }
    p {
      margin: 0 0 26px;
      font-size: 15.5px;
      line-height: 1.7;
      color: #4b6584;
    }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      height: 48px;
      padding: 0 28px;
      border-radius: 999px;
      text-decoration: none;
      background: linear-gradient(135deg, #1b78e4 0%, #0a62c4 55%, #004cb0 100%);
      color: #ffffff;
      font-size: 15.5px;
      font-weight: 800;
      box-shadow: 0 10px 24px rgba(10, 98, 196, 0.28);
    }
    .btn:hover { filter: brightness(1.06); }
    .foot {
      margin-top: 24px;
      padding-top: 16px;
      border-top: 1px solid rgba(10, 98, 196, 0.1);
      font-size: 13px;
      color: #7f97b5;
    }
  </style>
</head>
<body>
  <main class="card">
    <img src="/assets/school-emblem.png" alt="黔东南理工职业学院校徽" class="emblem" />
    <div class="code">404 NOT FOUND</div>
    <h1>${title}</h1>
    <p>${desc}</p>
    <a href="/" class="btn">← 返回应用软件共创平台</a>
    <div class="foot">黔东南理工职业学院 · 教育技术与信息中心 · apps.qdnpc.edu.cn</div>
  </main>
</body>
</html>`;
}

const ATTACHMENT_EXT_RE = /\.(exe|dmg|msi|pkg|zip|tar|gz|tgz|7z|rar|apk|deb|rpm|appimage|txt|csv|ics)$/i;

      // 3.1 网页管理后台入口
      if (pathname === '/admin' || pathname === '/admin/') {
        await serveStaticFile(req, res, path.join(config.publicDir, 'admin.html'), false);
        return;
      }

      // 3.2 双轨软件详情页路由：/apps/<appId> 或 /apps/<appId>/
      const appPageMatch = pathname.match(/^\/apps\/([a-z0-9-]+)\/?$/);
      if (appPageMatch) {
        const appId = appPageMatch[1];
        const apps = await readAllApps(config);
        const app = apps.find((a) => a.id === appId);
        if (!app) {
          res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS });
          res.end(renderBranded404Html('未找到该软件页面', '您访问的软件可能尚未上架、已下架或网址拼写有误，请返回首页查找。'));
          return;
        }
        if (app.pageMode === 'custom' && app.customEntry) {
          const relCustom = app.customEntry.replace(/^\/+/, '');
          let customFile = path.resolve(config.publicDir, relCustom);
          if (fs.existsSync(customFile) && (await fsp.stat(customFile)).isDirectory()) {
            customFile = path.join(customFile, 'index.html');
          }
          if (
            customFile.startsWith(config.publicDir + path.sep) &&
            fs.existsSync(customFile)
          ) {
            await serveStaticFile(req, res, customFile, false);
            return;
          }
        }
        await serveStaticFile(req, res, path.join(config.publicDir, 'app.html'), false);
        return;
      }

      // 3.3 校内安装包高速断点下载：/downloads/<appId>/<tag>/<filename>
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
            error: '该软件的校内镜像安装包正在同步或不存在，请稍候重试或使用 GitHub 官方源下载',
          });
          return;
        }
        const rangeHdr = String(req.headers.range || '');
        if (req.method === 'GET' && (!rangeHdr || /^bytes=0-/.test(rangeHdr))) {
          const parts = rel.split('/').filter(Boolean);
          if (parts.length >= 3 && isValidAppId(parts[0])) {
            const apps = await readAllApps(config);
            const app = apps.find((a) => a.id === parts[0]);
            const meta = classifyAppAsset(parts[parts.length - 1], app);
            if (meta.platform !== 'checksums') {
              await recordDownloadMetric({
                appId: parts[0],
                tag: parts[1],
                platform: meta.platform,
                channel: 'campus',
              });
            }
          }
        }
        await serveStaticFile(req, res, resolved, true);
        return;
      }

      // 3.4 后台上传资源托管：/uploads/<appId>/<filename>
      if (pathname.startsWith('/uploads/')) {
        const rel = pathname.slice('/uploads/'.length);
        const resolved = path.resolve(config.uploadsDir, rel);
        if (!resolved.startsWith(config.uploadsDir + path.sep)) {
          sendJson(res, 403, { ok: false, error: 'Forbidden' });
          return;
        }
        if (!fs.existsSync(resolved) || !(await fsp.stat(resolved)).isFile()) {
          sendJson(res, 404, { ok: false, error: 'Not Found' });
          return;
        }
        const baseName = path.basename(resolved);
        const isDownloadable =
          baseName.startsWith('package-') ||
          ATTACHMENT_EXT_RE.test(baseName) ||
          urlObj.searchParams.get('download') === '1';
        await serveStaticFile(req, res, resolved, isDownloadable);
        return;
      }

      // 3.5 其他静态文件托管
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
        const accept = String(req.headers.accept || '');
        if (accept.includes('text/html') && !pathname.startsWith('/api/')) {
          res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', ...SECURITY_HEADERS });
          res.end(renderBranded404Html());
          return;
        }
        sendJson(res, 404, { ok: false, error: 'Not Found' });
        return;
      }
      await serveStaticFile(req, res, targetFile, false);
    } catch (err) {
      const code = err.statusCode || 500;
      if (code >= 500) {
        console.error('[apps-hub] internal error:', err);
      }
      sendJson(res, code, {
        ok: false,
        error: code >= 500 ? '服务暂不可用，请稍后重试' : err.message || '请求参数无效',
      });
    }
  });

  return { server, config, appSyncStates, triggerSyncAll, triggerSyncForApp, startScheduler, stopScheduler };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const { server, config, startScheduler, stopScheduler } = createHubServer();
  server.listen(config.port, config.host, () => {
    console.log(
      `[apps-hub] 黔东南理工职业学院应用软件共创平台已启动: http://${config.host}:${config.port}`
    );
    console.log(
      `[apps-hub] 网页管理后台: http://${config.host}:${config.port}/admin`
    );
    startScheduler();
  });

  const shutdown = () => {
    console.log('\n[apps-hub] 正在优雅停止服务...');
    stopScheduler();
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
