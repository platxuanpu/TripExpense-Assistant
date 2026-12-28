import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { getConfig } from './config.mjs';
import {
  readAllApps,
  writeAppReleaseManifest,
} from './store.mjs';

const activeAppLocks = new Map(); // appId -> Promise

/**
 * 判断文件是否应被排除（如管理端 Docker 部署包、.blockmap 等）
 */
export function isExcludedAsset(filename, excludePatterns = []) {
  const name = String(filename || '');
  const defaultExcludes = [
    /^tripexpense-campus-portal-docker-/i,
    /^qdnpc-apps-hub-docker-/i,
    /\.blockmap$/i,
    /^latest.*\.yml$/i,
  ];
  for (const re of defaultExcludes) {
    if (re.test(name)) return true;
  }
  for (const pattern of excludePatterns || []) {
    try {
      if (new RegExp(pattern, 'i').test(name)) return true;
    } catch {
      if (name.toLowerCase().includes(String(pattern).toLowerCase())) return true;
    }
  }
  return false;
}

/**
 * 智能识别任意 GitHub 开源软件的安装包平台（优先应用自定义 assetRules，其次通用后缀兜底）
 */
export function classifyAppAsset(filename, app) {
  const name = String(filename || '');
  const lower = name.toLowerCase();

  if (lower === 'sha256sums.txt' || lower === 'sha256sums') {
    return {
      platform: 'checksums',
      os: 'all',
      arch: 'all',
      label: 'SHA-256 完整性校验表',
      shortLabel: 'SHA256SUMS',
      desc: '用于核对安装包数字指纹，验证文件未被篡改',
      priority: 99,
    };
  }

  const customRules = app?.distribution?.github?.assetRules;
  if (Array.isArray(customRules)) {
    for (let i = 0; i < customRules.length; i += 1) {
      const rule = customRules[i];
      if (!rule || !rule.match) continue;
      let matched = false;
      try {
        matched = new RegExp(rule.match, 'i').test(name);
      } catch {
        matched = lower.includes(String(rule.match).toLowerCase());
      }
      if (matched) {
        return {
          platform: rule.platform || `rule-${i}`,
          os: String(rule.os || 'other').toLowerCase(),
          arch: rule.arch || 'universal',
          label: rule.label || name,
          shortLabel: rule.shortLabel || rule.label || name,
          desc: rule.desc || '官方发行安装包',
          priority: Number.isFinite(Number(rule.priority)) ? Number(rule.priority) : i + 1,
        };
      }
    }
  }

  // 通用智能识别兜底（即使后台新增 GitHub 软件不写任何规则也能自动识别双端包）
  if ((lower.includes('arm64') || lower.includes('aarch64')) && lower.endsWith('.dmg')) {
    return {
      platform: 'mac-arm64',
      os: 'macos',
      arch: 'arm64',
      label: 'macOS（Apple 芯片）',
      shortLabel: 'Mac Apple',
      desc: '适用 M1~M5 Apple 芯片苹果电脑，拖入「应用程序」即可',
      priority: 1,
    };
  }
  if ((lower.includes('x64') || lower.includes('intel') || lower.includes('amd64')) && lower.endsWith('.dmg')) {
    return {
      platform: 'mac-x64',
      os: 'macos',
      arch: 'x64',
      label: 'macOS（Intel 芯片）',
      shortLabel: 'Mac Intel',
      desc: '适用 Intel 处理器旧款苹果电脑',
      priority: 2,
    };
  }
  if (lower.endsWith('.dmg') || lower.endsWith('.pkg')) {
    return {
      platform: 'mac-universal',
      os: 'macos',
      arch: 'universal',
      label: 'macOS 通用安装包',
      shortLabel: 'macOS',
      desc: '苹果电脑安装包',
      priority: 3,
    };
  }
  if ((lower.includes('setup') || lower.includes('installer')) && (lower.endsWith('.exe') || lower.endsWith('.msi'))) {
    return {
      platform: 'win-setup',
      os: 'windows',
      arch: 'x64',
      label: 'Windows 标准安装版',
      shortLabel: 'Win 安装版',
      desc: '带安装向导，自动创建桌面快捷方式',
      priority: 1,
    };
  }
  if (lower.includes('portable') && (lower.endsWith('.exe') || lower.endsWith('.zip'))) {
    return {
      platform: 'win-portable',
      os: 'windows',
      arch: 'x64',
      label: 'Windows 绿色免安装版',
      shortLabel: 'Win 绿色版',
      desc: '免安装，下载即可直接运行',
      priority: 2,
    };
  }
  if (lower.endsWith('.exe') || lower.endsWith('.msi')) {
    return {
      platform: 'win-x64',
      os: 'windows',
      arch: 'x64',
      label: 'Windows 安装包',
      shortLabel: 'Windows',
      desc: '适用 Windows 10 / 11 电脑',
      priority: 3,
    };
  }
  if (lower.endsWith('.appimage') || lower.endsWith('.deb') || lower.endsWith('.rpm')) {
    return {
      platform: 'linux-x64',
      os: 'linux',
      arch: 'x64',
      label: 'Linux 安装包',
      shortLabel: 'Linux',
      desc: '适用 Ubuntu / Debian / 统信 / 麒麟等 Linux 桌面',
      priority: 10,
    };
  }
  if (lower.endsWith('.apk')) {
    return {
      platform: 'android-apk',
      os: 'android',
      arch: 'arm64',
      label: 'Android 安卓安装包',
      shortLabel: 'Android',
      desc: '适用安卓手机与平板',
      priority: 12,
    };
  }

  return {
    platform: 'other',
    os: 'other',
    arch: 'unknown',
    label: name,
    shortLabel: name,
    desc: '发行附带文件',
    priority: 50,
  };
}

export function parseSha256Sums(content) {
  const map = new Map();
  if (!content) return map;
  for (const line of String(content).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const m = trimmed.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (m) {
      map.set(path.basename(m[2].trim()), m[1].toLowerCase());
    }
  }
  return map;
}

export async function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function buildGithubHeaders(config, accept = 'application/vnd.github+json') {
  const headers = {
    'User-Agent': 'QDNPC-Apps-Hub-Sync/1.0',
    Accept: accept,
  };
  if (config.githubToken) {
    headers.Authorization = `Bearer ${config.githubToken}`;
  }
  return headers;
}

function buildProxiedUrl(rawUrl, config) {
  if (!config.githubDownloadProxy) return rawUrl;
  const proxy = config.githubDownloadProxy;
  if (proxy.includes('{url}')) {
    return proxy.replace('{url}', encodeURIComponent(rawUrl));
  }
  return proxy.endsWith('/') ? `${proxy}${rawUrl}` : `${proxy}/${rawUrl}`;
}

export function buildCampusDownloadUrl(appId, tag, filename, config) {
  const rel = `/downloads/${encodeURIComponent(appId)}/${encodeURIComponent(
    tag
  )}/${encodeURIComponent(filename)}`;
  return config.campusPublicBaseUrl ? `${config.campusPublicBaseUrl}${rel}` : rel;
}

async function downloadWithSha256(url, destPath, expectedSha256, config, logger) {
  const maxAttempts = 3;
  await fsp.mkdir(path.dirname(destPath), { recursive: true });
  const targetUrl = buildProxiedUrl(url, config);

  let lastErr = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const tmpPath = `${destPath}.part.${process.pid}.${Date.now()}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), config.downloadTimeoutMs);

    try {
      const res = await fetch(targetUrl, {
        method: 'GET',
        headers: buildGithubHeaders(config, 'application/octet-stream'),
        redirect: 'follow',
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
      if (!res.body) throw new Error('响应体为空');

      const hash = crypto.createHash('sha256');
      let bytes = 0;
      const out = fs.createWriteStream(tmpPath);
      const nodeStream = Readable.fromWeb(res.body);

      await new Promise((resolve, reject) => {
        nodeStream.on('data', (chunk) => {
          hash.update(chunk);
          bytes += chunk.length;
        });
        nodeStream.on('error', reject);
        out.on('error', reject);
        out.on('finish', resolve);
        nodeStream.pipe(out);
      });

      const actualSha = hash.digest('hex');
      if (expectedSha256 && actualSha !== expectedSha256.toLowerCase()) {
        throw new Error(
          `SHA-256 校验失败: 期望 ${expectedSha256.slice(0, 12)} 实际 ${actualSha.slice(0, 12)}`
        );
      }

      await fsp.rename(tmpPath, destPath);
      clearTimeout(timer);
      return { size: bytes, sha256: actualSha };
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      await fsp.rm(tmpPath, { force: true }).catch(() => {});
      logger.warn(
        `[sync] 下载失败 (${attempt}/${maxAttempts}) ${path.basename(destPath)}: ${err.message}`
      );
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 1200 * attempt));
      }
    }
  }
  throw lastErr || new Error(`下载失败: ${path.basename(destPath)}`);
}

async function pruneOldTagDirs(appDownloadsDir, keepTags, logger) {
  if (!fs.existsSync(appDownloadsDir)) return [];
  const entries = await fsp.readdir(appDownloadsDir, { withFileTypes: true });
  const keepSet = new Set(keepTags);
  const removed = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!keepSet.has(entry.name)) {
      await fsp.rm(path.join(appDownloadsDir, entry.name), { recursive: true, force: true });
      removed.push(entry.name);
      logger.info(`[sync] 已清理过期缓存目录: ${path.basename(appDownloadsDir)}/${entry.name}`);
    }
  }
  return removed;
}

/**
 * 同步单款 GitHub 开源软件的最新版本到校内服务器本地
 */
export async function syncSingleApp(app, options = {}) {
  if (!app || app.distribution?.type !== 'github-release') {
    return { skipped: true, reason: '非 GitHub 开源同步模式' };
  }

  if (activeAppLocks.has(app.id)) {
    return activeAppLocks.get(app.id);
  }

  const run = async () => {
    const config = options.config || getConfig();
    const logger = options.logger || console;
    const dryRun = Boolean(options.dryRun);
    const gh = app.distribution.github;
    const keepMirrorCount = Math.max(1, Number(gh.keepReleases || config.keepReleases || 1));

    const apiUrl = `${config.githubApiBase}/repos/${gh.owner}/${gh.repo}/releases?per_page=${Math.max(
      keepMirrorCount + 3,
      6
    )}`;

    logger.info(`[sync:${app.id}] 检查 GitHub Releases: ${gh.owner}/${gh.repo} (dryRun=${dryRun})`);
    const res = await fetch(apiUrl, { headers: buildGithubHeaders(config) });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`GitHub API 请求失败: HTTP ${res.status} ${txt.slice(0, 120)}`);
    }

    const rawReleases = await res.json();
    const validReleases = (Array.isArray(rawReleases) ? rawReleases : [])
      .filter((r) => r && !r.draft && !r.prerelease && r.tag_name)
      .slice(0, Math.max(keepMirrorCount, 3));

    if (validReleases.length === 0) {
      throw new Error(`${gh.owner}/${gh.repo} 暂无正式发布的 Release`);
    }

    const appDownloadsDir = path.join(config.downloadsDir, app.id);
    await fsp.mkdir(appDownloadsDir, { recursive: true });

    const processedReleases = [];
    const mirroredTags = [];
    const summary = { downloadedFiles: 0, reusedFiles: 0, failedFiles: 0, prunedDirs: [] };

    for (let idx = 0; idx < validReleases.length; idx += 1) {
      const rel = validReleases[idx];
      const tag = String(rel.tag_name).trim();
      const shouldMirror = idx < keepMirrorCount;
      if (shouldMirror) mirroredTags.push(tag);

      const tagDir = path.join(appDownloadsDir, tag);
      const rawAssets = (Array.isArray(rel.assets) ? rel.assets : []).filter(
        (a) => a && a.name && !isExcludedAsset(a.name, gh.excludePatterns)
      );

      // 优先拉取 SHA256SUMS.txt
      const checksumAsset = rawAssets.find((a) =>
        ['sha256sums.txt', 'sha256sums'].includes(String(a.name).toLowerCase())
      );
      let expectedSums = new Map();

      if (shouldMirror && checksumAsset?.browser_download_url) {
        try {
          const sumRes = await fetch(buildProxiedUrl(checksumAsset.browser_download_url, config), {
            headers: buildGithubHeaders(config, 'text/plain'),
            redirect: 'follow',
          });
          if (sumRes.ok) {
            const sumText = await sumRes.text();
            expectedSums = parseSha256Sums(sumText);
            if (!dryRun) {
              await fsp.mkdir(tagDir, { recursive: true });
              await fsp.writeFile(path.join(tagDir, checksumAsset.name), sumText, 'utf8');
            }
          }
        } catch (err) {
          logger.warn(`[sync:${app.id}] 获取 SHA256SUMS 失败: ${err.message}`);
        }
      }

      const assets = [];
      for (const asset of rawAssets) {
        const filename = path.basename(String(asset.name));
        const meta = classifyAppAsset(filename, app);
        const expectedSha = expectedSums.get(filename) || '';
        const localPath = path.join(tagDir, filename);

        let campusReady = false;
        let actualSha = expectedSha;
        let actualSize = Number(asset.size || 0);
        let syncError = '';

        if (!shouldMirror) {
          campusReady = false;
        } else if (dryRun) {
          if (fs.existsSync(localPath)) {
            const st = await fsp.stat(localPath);
            campusReady = st.size > 0;
            actualSize = st.size || actualSize;
          }
        } else if (meta.platform === 'checksums' && fs.existsSync(localPath)) {
          campusReady = true;
          const st = await fsp.stat(localPath);
          actualSize = st.size;
          actualSha = await computeFileSha256(localPath);
          summary.reusedFiles += 1;
        } else {
          let needDownload = true;
          if (fs.existsSync(localPath)) {
            try {
              const st = await fsp.stat(localPath);
              if (st.size > 0 && (!asset.size || st.size === asset.size)) {
                const localHash = await computeFileSha256(localPath);
                if (!expectedSha || localHash === expectedSha) {
                  needDownload = false;
                  campusReady = true;
                  actualSha = localHash;
                  actualSize = st.size;
                  summary.reusedFiles += 1;
                }
              }
            } catch {
              needDownload = true;
            }
          }

          if (needDownload) {
            try {
              logger.info(`[sync:${app.id}] 正在下载 ${tag}/${filename} ...`);
              const dl = await downloadWithSha256(
                asset.browser_download_url,
                localPath,
                expectedSha,
                config,
                logger
              );
              campusReady = true;
              actualSize = dl.size;
              actualSha = dl.sha256;
              summary.downloadedFiles += 1;
              logger.info(
                `[sync:${app.id}] 下载并校验通过: ${tag}/${filename} (${(
                  actualSize /
                  1024 /
                  1024
                ).toFixed(2)} MB)`
              );
            } catch (err) {
              campusReady = false;
              syncError = err.message;
              summary.failedFiles += 1;
              logger.error(`[sync:${app.id}] 同步资产失败 ${tag}/${filename}: ${err.message}`);
            }
          }
        }

        assets.push({
          name: filename,
          size: actualSize,
          sha256: actualSha,
          platform: meta.platform,
          os: meta.os,
          arch: meta.arch,
          label: meta.label,
          shortLabel: meta.shortLabel,
          desc: meta.desc,
          priority: meta.priority,
          githubUrl: asset.browser_download_url,
          campusUrl: shouldMirror ? buildCampusDownloadUrl(app.id, tag, filename, config) : '',
          campusMirrored: shouldMirror,
          campusReady,
          syncError: syncError || undefined,
        });
      }

      assets.sort((a, b) => a.priority - b.priority);

      processedReleases.push({
        tag,
        version: tag.replace(/^v/i, ''),
        name: rel.name || `${app.name} ${tag}`,
        publishedAt: rel.published_at || rel.created_at || new Date().toISOString(),
        htmlUrl: rel.html_url,
        body: String(rel.body || '').trim(),
        isLatest: idx === 0,
        campusMirrored: shouldMirror,
        campusAllReady:
          shouldMirror &&
          assets.filter((a) => a.platform !== 'checksums').every((a) => a.campusReady),
        assets,
      });
    }

    if (!dryRun) {
      summary.prunedDirs = await pruneOldTagDirs(appDownloadsDir, mirroredTags, logger);
    }

    const finishedAt = new Date().toISOString();
    const manifest = {
      schemaVersion: 1,
      appId: app.id,
      source: 'campus-mirror',
      repo: `${gh.owner}/${gh.repo}`,
      repoUrl: `https://github.com/${gh.owner}/${gh.repo}`,
      syncedAt: finishedAt,
      syncIntervalMinutes: gh.syncIntervalMinutes ?? config.syncIntervalMinutes,
      keepReleases: keepMirrorCount,
      latestTag: processedReleases[0].tag,
      releases: processedReleases,
    };

    await writeAppReleaseManifest(config, app.id, manifest);
    logger.info(
      `[sync:${app.id}] 完成: 最新版 ${manifest.latestTag} | 新下载 ${summary.downloadedFiles} / 复用 ${summary.reusedFiles} / 清理 ${summary.prunedDirs.length} / 失败 ${summary.failedFiles}`
    );

    return { ok: true, appId: app.id, manifest, summary, finishedAt };
  };

  const p = run().finally(() => {
    activeAppLocks.delete(app.id);
  });
  activeAppLocks.set(app.id, p);
  return p;
}

/**
 * 串行同步所有启用中的 GitHub 开源软件（故障完全隔离，单款失败不影响其余软件）
 */
export async function syncAllApps(options = {}) {
  const config = options.config || getConfig();
  const logger = options.logger || console;
  const apps = await readAllApps(config);
  const targets = apps.filter(
    (a) => a.status !== 'archived' && a.distribution?.type === 'github-release'
  );

  const results = [];
  for (const app of targets) {
    try {
      const r = await syncSingleApp(app, { ...options, config, logger });
      results.push({ ok: true, appId: app.id, latestTag: r.manifest?.latestTag, summary: r.summary });
    } catch (err) {
      logger.error(`[sync:${app.id}] 同步失败: ${err.message}`);
      results.push({ ok: false, appId: app.id, error: err.message });
    }
  }
  return results;
}

// CLI 直接执行入口：node server/sync-engine.mjs --once [--app=trip-expense] [--dry-run]
const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const appArg = args.find((a) => a.startsWith('--app='));
  const targetAppId = appArg ? appArg.slice('--app='.length) : '';

  (async () => {
    const config = getConfig();
    if (targetAppId) {
      const apps = await readAllApps(config);
      const hit = apps.find((a) => a.id === targetAppId);
      if (!hit) throw new Error(`未找到软件: ${targetAppId}`);
      const res = await syncSingleApp(hit, { config, dryRun });
      console.log(JSON.stringify(res, null, 2));
    } else {
      const results = await syncAllApps({ config, dryRun });
      console.log(JSON.stringify({ ok: true, results }, null, 2));
    }
    process.exit(0);
  })().catch((err) => {
    console.error('[sync] 执行失败:', err.message);
    process.exit(1);
  });
}
