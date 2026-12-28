import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { getConfig } from './config.mjs';

let activeSyncPromise = null;

/**
 * 识别安装包所属平台与展示元数据
 */
export function classifyAsset(filename) {
  const lower = String(filename || '').toLowerCase();
  if (lower.includes('mac-arm64') && lower.endsWith('.dmg')) {
    return {
      platform: 'mac-arm64',
      os: 'macos',
      arch: 'arm64',
      label: 'macOS（Apple 芯片）',
      shortLabel: 'Mac M1~M5',
      desc: '适用 M1 / M2 / M3 / M4 / M5 等新款苹果电脑，拖入「应用程序」即可',
      priority: 1,
    };
  }
  if (lower.includes('mac-x64') && lower.endsWith('.dmg')) {
    return {
      platform: 'mac-x64',
      os: 'macos',
      arch: 'x64',
      label: 'macOS（Intel 芯片）',
      shortLabel: 'Mac Intel',
      desc: '适用 2020 年及以前 Intel 处理器苹果电脑，拖入「应用程序」即可',
      priority: 2,
    };
  }
  if (lower.includes('win-setup') && lower.endsWith('.exe')) {
    return {
      platform: 'win-setup',
      os: 'windows',
      arch: 'x64',
      label: 'Windows（标准安装版）',
      shortLabel: 'Win 安装版',
      desc: '个人办公电脑首选 · 自动在桌面创建「出差报销助手 (QDNPC)」图标，下次报销双击即用（支持 Win10/11 64位）',
      priority: 3,
    };
  }
  if (lower.includes('win-portable') && lower.endsWith('.exe')) {
    return {
      platform: 'win-portable',
      os: 'windows',
      arch: 'x64',
      label: 'Windows（绿色免安装版）',
      shortLabel: 'Win 绿色版',
      desc: '机房/公用电脑适用 · 单文件免安装双击即开（建议放桌面保存方便下次查找）',
      priority: 4,
    };
  }
  if (lower === 'sha256sums.txt') {
    return {
      platform: 'checksums',
      os: 'all',
      arch: 'all',
      label: 'SHA-256 完整性校验文件',
      shortLabel: 'SHA256SUMS',
      desc: '用于核对安装包数字指纹，验证下载文件未被篡改',
      priority: 99,
    };
  }
  if (
    (lower.startsWith('tripexpense-campus-portal-docker-') && lower.endsWith('.tar.gz')) ||
    lower.startsWith('qdnpc-apps-hub-docker-')
  ) {
    return {
      platform: 'portal-deploy',
      os: 'server',
      arch: 'all',
      label: lower.startsWith('qdnpc-apps-hub-docker-')
        ? '校内自研软件共创平台 Docker 部署包'
        : '校内发布站 Docker 部署包',
      shortLabel: '校内部署包',
      desc: '供部门技术员部署或升级校内发布平台使用（不作为桌面客户端同步）',
      priority: 100,
    };
  }
  return {
    platform: 'other',
    os: 'other',
    arch: 'unknown',
    label: filename,
    shortLabel: filename,
    desc: '附带发行文件',
    priority: 50,
  };
}

/**
 * 解析 SHA256SUMS.txt 文本 -> Map<filename, sha256>
 */
export function parseSha256Sums(content) {
  const map = new Map();
  if (!content) return map;
  for (const line of String(content).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = trimmed.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (match) {
      const hash = match[1].toLowerCase();
      const name = path.basename(match[2].trim());
      map.set(name, hash);
    }
  }
  return map;
}

/**
 * 计算本地文件 SHA-256
 */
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
    'User-Agent': 'TripExpense-Campus-Portal-Sync/1.0',
    Accept: accept,
  };
  if (config.githubToken) {
    headers.Authorization = `Bearer ${config.githubToken}`;
  }
  return headers;
}

function buildDownloadUrl(rawUrl, config) {
  if (!config.githubDownloadProxy) return rawUrl;
  const proxy = config.githubDownloadProxy;
  if (proxy.includes('{url}')) {
    return proxy.replace('{url}', encodeURIComponent(rawUrl));
  }
  return proxy.endsWith('/') ? `${proxy}${rawUrl}` : `${proxy}/${rawUrl}`;
}

export function buildCampusAssetUrl(tag, filename, config) {
  const safeTag = encodeURIComponent(tag);
  const safeFile = encodeURIComponent(filename);
  const relPath = `/downloads/${safeTag}/${safeFile}`;
  return config.campusPublicBaseUrl ? `${config.campusPublicBaseUrl}${relPath}` : relPath;
}

async function atomicWriteText(targetPath, text) {
  await fsp.mkdir(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
  await fsp.writeFile(tmpPath, text, 'utf8');
  await fsp.rename(tmpPath, targetPath);
}

function readPortalMetaSafe(config) {
  const metaPath = config.portalMetaPath || path.join(config.publicDir, 'portal-meta.json');
  try {
    if (fs.existsSync(metaPath)) {
      return JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    }
  } catch {
    // ignore
  }
  return null;
}

function compareSemver(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

/**
 * 原子写入 JSON 文件（防读到半截内容）
 */
async function atomicWriteJson(targetPath, data) {
  await atomicWriteText(targetPath, JSON.stringify(data, null, 2) + '\n');
}

/**
 * 流式下载单个资产到临时文件并计算 SHA-256（支持自动重试）
 */
async function downloadAssetFile(url, destPath, expectedSha256, config, logger) {
  const maxAttempts = 3;
  await fsp.mkdir(path.dirname(destPath), { recursive: true });
  const targetUrl = buildDownloadUrl(url, config);

  let lastError = null;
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
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} ${res.statusText}`);
      }
      if (!res.body) {
        throw new Error('响应体为空');
      }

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

      const actualSha256 = hash.digest('hex');
      if (expectedSha256 && actualSha256 !== expectedSha256.toLowerCase()) {
        throw new Error(
          `SHA-256 校验不匹配: 期望 ${expectedSha256.slice(0, 12)}... 实际 ${actualSha256.slice(0, 12)}...`
        );
      }

      await fsp.rename(tmpPath, destPath);
      clearTimeout(timer);
      return { size: bytes, sha256: actualSha256 };
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
      await fsp.rm(tmpPath, { force: true }).catch(() => {});
      logger.warn(
        `[sync] 下载失败 (${attempt}/${maxAttempts}) ${path.basename(destPath)}: ${err.message}`
      );
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
  }

  throw lastError || new Error(`下载失败: ${path.basename(destPath)}`);
}

/**
 * 清理超出 KEEP_RELEASES 的旧版本本地目录
 */
async function pruneOldReleaseDirs(downloadsDir, keepTags, logger) {
  if (!fs.existsSync(downloadsDir)) return [];
  const entries = await fsp.readdir(downloadsDir, { withFileTypes: true });
  const keepSet = new Set(keepTags);
  const removed = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!keepSet.has(entry.name)) {
      const target = path.join(downloadsDir, entry.name);
      await fsp.rm(target, { recursive: true, force: true });
      removed.push(entry.name);
      logger.info(`[sync] 已自动清理过期版本缓存目录: ${entry.name}`);
    }
  }
  return removed;
}

/**
 * 执行一次完整的 GitHub -> 校内本地版本同步与发布
 * @param {object} options
 * @param {boolean} [options.dryRun=false] 仅同步元数据不下载大文件
 * @param {object} [options.config] 覆盖配置
 * @param {object} [options.logger=console] 日志器
 */
export async function syncReleases(options = {}) {
  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  const run = async () => {
    const config = options.config || getConfig();
    const logger = options.logger || console;
    const dryRun = Boolean(options.dryRun);
    const startedAt = new Date().toISOString();

    const keepMirrorCount = Math.max(1, Number(config.keepReleases || 1));
    const historyCount = Math.max(keepMirrorCount, Number(config.historyReleases || 5));

    const apiUrl = `${config.githubApiBase}/repos/${config.githubOwner}/${config.githubRepo}/releases?per_page=${Math.max(
      historyCount + 3,
      8
    )}`;

    logger.info(
      `[sync] 开始检查 GitHub Releases: ${config.githubOwner}/${config.githubRepo} (仅本地下载最新 ${keepMirrorCount} 个版本, dryRun=${dryRun})`
    );

    const res = await fetch(apiUrl, {
      headers: buildGithubHeaders(config),
    });

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      throw new Error(
        `GitHub Releases API 请求失败: HTTP ${res.status} ${res.statusText} ${bodyText.slice(0, 160)}`
      );
    }

    const rawReleases = await res.json();
    const validReleases = (Array.isArray(rawReleases) ? rawReleases : [])
      .filter((r) => r && !r.draft && !r.prerelease && r.tag_name)
      .slice(0, historyCount);

    if (validReleases.length === 0) {
      throw new Error('上游 GitHub 仓库未返回任何正式发布的 Release');
    }

    await fsp.mkdir(config.downloadsDir, { recursive: true });

    const processedReleases = [];
    const mirroredTags = [];
    const summary = {
      downloadedFiles: 0,
      reusedFiles: 0,
      failedFiles: 0,
      prunedDirs: [],
    };

    for (let idx = 0; idx < validReleases.length; idx += 1) {
      const rel = validReleases[idx];
      const tag = String(rel.tag_name).trim();
      const shouldMirrorLocally = idx < keepMirrorCount;
      if (shouldMirrorLocally) {
        mirroredTags.push(tag);
      }
      const tagDir = path.join(config.downloadsDir, tag);
      const rawAssets = Array.isArray(rel.assets) ? rel.assets : [];

      // 仅对需要本地镜像的版本（默认仅最新版）拉取 SHA256SUMS.txt 并下载安装包
      const checksumAsset = rawAssets.find(
        (a) => String(a.name || '').toLowerCase() === 'sha256sums.txt'
      );
      let expectedSums = new Map();

      if (shouldMirrorLocally && checksumAsset && checksumAsset.browser_download_url) {
        try {
          const sumUrl = buildDownloadUrl(checksumAsset.browser_download_url, config);
          const sumRes = await fetch(sumUrl, {
            headers: buildGithubHeaders(config, 'text/plain'),
            redirect: 'follow',
          });
          if (sumRes.ok) {
            const sumText = await sumRes.text();
            expectedSums = parseSha256Sums(sumText);
            if (!dryRun) {
              await atomicWriteText(path.join(tagDir, checksumAsset.name), sumText);
            }
          }
        } catch (err) {
          logger.warn(`[sync] 获取 ${tag} 的 SHA256SUMS.txt 失败: ${err.message}`);
        }
      }

      const assets = [];

      for (const asset of rawAssets) {
        const filename = path.basename(String(asset.name || ''));
        if (!filename) continue;
        const meta = classifyAsset(filename);
        const mirrorThisAsset = shouldMirrorLocally && meta.platform !== 'portal-deploy';
        const expectedSha256 = expectedSums.get(filename) || '';
        const localPath = path.join(tagDir, filename);
        let campusReady = false;
        let actualSha256 = expectedSha256;
        let actualSize = Number(asset.size || 0);
        let syncError = '';

        if (!mirrorThisAsset) {
          campusReady = false;
        } else if (dryRun) {
          if (fs.existsSync(localPath)) {
            const stat = await fsp.stat(localPath);
            campusReady = stat.size > 0;
            actualSize = stat.size || actualSize;
          }
        } else if (meta.platform === 'checksums' && fs.existsSync(localPath)) {
          campusReady = true;
          const stat = await fsp.stat(localPath);
          actualSize = stat.size;
          actualSha256 = await computeFileSha256(localPath);
          summary.reusedFiles += 1;
        } else {
          // 校验是否已有完整本地文件，避免重复下载
          let needDownload = true;
          if (fs.existsSync(localPath)) {
            try {
              const stat = await fsp.stat(localPath);
              const sizeMatches = !asset.size || stat.size === asset.size;
              if (sizeMatches && stat.size > 0) {
                const localHash = await computeFileSha256(localPath);
                if (!expectedSha256 || localHash === expectedSha256) {
                  needDownload = false;
                  campusReady = true;
                  actualSha256 = localHash;
                  actualSize = stat.size;
                  summary.reusedFiles += 1;
                }
              }
            } catch {
              needDownload = true;
            }
          }

          if (needDownload) {
            try {
              logger.info(`[sync] 正在下载 ${tag}/${filename} ...`);
              const downloaded = await downloadAssetFile(
                asset.browser_download_url,
                localPath,
                expectedSha256,
                config,
                logger
              );
              campusReady = true;
              actualSize = downloaded.size;
              actualSha256 = downloaded.sha256;
              summary.downloadedFiles += 1;
              logger.info(
                `[sync] 完成并校验通过: ${tag}/${filename} (${(actualSize / 1024 / 1024).toFixed(2)} MB)`
              );
            } catch (err) {
              campusReady = false;
              syncError = err.message;
              summary.failedFiles += 1;
              logger.error(`[sync] 同步资产失败 ${tag}/${filename}: ${err.message}`);
            }
          }
        }

        assets.push({
          name: filename,
          size: actualSize,
          sha256: actualSha256,
          platform: meta.platform,
          os: meta.os,
          arch: meta.arch,
          label: meta.label,
          shortLabel: meta.shortLabel,
          desc: meta.desc,
          priority: meta.priority,
          githubUrl: asset.browser_download_url,
          campusUrl: mirrorThisAsset ? buildCampusAssetUrl(tag, filename, config) : '',
          campusMirrored: mirrorThisAsset,
          campusReady,
          syncError: syncError || undefined,
        });
      }

      assets.sort((a, b) => a.priority - b.priority);

      const portalMeta = readPortalMetaSafe(config);
      let releaseBody = String(rel.body || '').trim();
      const isOnlyAutoCompare =
        !releaseBody ||
        /^\*\*Full Changelog\*\*:\s*https?:\/\/\S+$/i.test(releaseBody);
      if (isOnlyAutoCompare && portalMeta && portalMeta.latestTag === tag && portalMeta.changelogBody) {
        releaseBody = releaseBody
          ? `${portalMeta.changelogBody}\n\n${releaseBody}`
          : portalMeta.changelogBody;
      }

      processedReleases.push({
        tag,
        version: tag.replace(/^v/i, ''),
        name: rel.name || `TripExpense Assistant ${tag}`,
        publishedAt: rel.published_at || rel.created_at || startedAt,
        htmlUrl: rel.html_url,
        body: releaseBody,
        isLatest: idx === 0,
        campusMirrored: shouldMirrorLocally,
        campusAllReady:
          shouldMirrorLocally &&
          assets
            .filter((a) => a.platform !== 'checksums' && a.platform !== 'portal-deploy')
            .every((a) => a.campusReady),
        assets,
      });
    }

    // 安全守卫：仅当全部目标镜像版本下载且 SHA-256 校验通过（零失败）时才清理旧版目录，异常失败绝不清空现有可用版本
    const allMirroredReady = processedReleases
      .filter((r) => r.campusMirrored)
      .every((r) => r.campusAllReady);
    if (!dryRun && summary.failedFiles === 0 && allMirroredReady) {
      summary.prunedDirs = await pruneOldReleaseDirs(
        config.downloadsDir,
        mirroredTags,
        logger
      );
    } else if (!dryRun && (summary.failedFiles > 0 || !allMirroredReady)) {
      logger.warn(
        '[sync] 本次存在未就绪或下载失败的资产，已跳过清理旧版本缓存目录以保护现有可用版本'
      );
    }

    const portalMeta = readPortalMetaSafe(config);
    const mediaVersion = portalMeta?.mediaVersion || '2.4.2';
    const latestVersion = processedReleases[0].version;
    if (compareSemver(mediaVersion, latestVersion) < 0) {
      logger.warn(
        `[sync] 媒体素材版本 (v${mediaVersion}) 低于最新软件版本 (v${latestVersion})，建议按新界面更新演示视频/海报/截图（不阻塞同步）`
      );
    }

    const finishedAt = new Date().toISOString();
    const manifest = {
      schemaVersion: 1,
      source: 'campus-mirror',
      repo: `${config.githubOwner}/${config.githubRepo}`,
      repoUrl: `https://github.com/${config.githubOwner}/${config.githubRepo}`,
      syncedAt: finishedAt,
      syncIntervalMinutes: config.syncIntervalMinutes,
      keepReleases: keepMirrorCount,
      mediaVersion,
      latestTag: processedReleases[0].tag,
      releases: processedReleases,
    };

    await atomicWriteJson(config.releasesDataPath, manifest);
    await atomicWriteJson(config.publicReleasesPath, manifest);

    logger.info(
      `[sync] 发布清单已更新: 最新版本 ${manifest.latestTag} | 校内仅镜像最新 ${keepMirrorCount} 版 (${mirroredTags.join(', ')}) | 新下载 ${summary.downloadedFiles} / 复用 ${summary.reusedFiles} / 清理旧版 ${summary.prunedDirs.length} 个 / 失败 ${summary.failedFiles}`
    );

    return { manifest, summary, startedAt, finishedAt };
  };

  activeSyncPromise = run().finally(() => {
    activeSyncPromise = null;
  });
  return activeSyncPromise;
}

// CLI 直接执行入口（支持 cron 定时任务调用：node server/sync-releases.mjs --once）
const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  syncReleases({ dryRun })
    .then(({ manifest, summary }) => {
      console.log(
        JSON.stringify(
          {
            ok: true,
            latestTag: manifest.latestTag,
            syncedAt: manifest.syncedAt,
            releasesCount: manifest.releases.length,
            summary,
          },
          null,
          2
        )
      );
      process.exit(0);
    })
    .catch((err) => {
      console.error('[sync] 同步执行失败:', err.message);
      process.exit(1);
    });
}
