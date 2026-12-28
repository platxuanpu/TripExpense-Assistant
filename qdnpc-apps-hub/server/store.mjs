import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const SAFE_ID_RE = /^[a-z0-9][a-z0-9-]{1,47}$/;
const ALLOWED_CATEGORIES = new Set(['office', 'teaching', 'research', 'tools', 'student']);
const ALLOWED_CERTIFICATIONS = new Set(['official', 'certified']);
const ALLOWED_STATUS = new Set(['published', 'draft', 'archived']);
const ALLOWED_PAGE_MODES = new Set(['template', 'custom']);
const ALLOWED_DIST_TYPES = new Set(['github-release', 'local-file', 'web-app']);
const ALLOWED_PLATFORMS = new Set(['windows', 'macos', 'linux', 'web', 'android', 'ios']);

export function sanitizeText(val, maxLen = 400) {
  return String(val ?? '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function sanitizeUrl(val, maxLen = 600) {
  const s = sanitizeText(val, maxLen);
  if (!s) return '';
  if (s.startsWith('/') || /^https?:\/\//i.test(s)) return s;
  return '';
}

export function isValidAppId(id) {
  return SAFE_ID_RE.test(String(id || ''));
}

export async function atomicWriteJson(targetPath, data) {
  await fsp.mkdir(path.dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${crypto
    .randomBytes(3)
    .toString('hex')}.tmp`;
  await fsp.writeFile(tmpPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  await fsp.rename(tmpPath, targetPath);
}

/**
 * 首次启动自动从 seed/ 初始化可维护数据目录
 */
export async function ensureStoreInitialized(config) {
  await fsp.mkdir(config.dataDir, { recursive: true });
  await fsp.mkdir(config.releasesDir, { recursive: true });
  await fsp.mkdir(config.feedbackDir, { recursive: true });
  await fsp.mkdir(config.uploadsDir, { recursive: true });
  await fsp.mkdir(config.downloadsDir, { recursive: true });

  if (!fs.existsSync(config.siteConfigPath)) {
    const seedSite = path.join(config.seedDir, 'site.json');
    if (fs.existsSync(seedSite)) {
      const content = JSON.parse(await fsp.readFile(seedSite, 'utf8'));
      await atomicWriteJson(config.siteConfigPath, content);
    }
  }

  if (!fs.existsSync(config.appsStorePath)) {
    const seedApps = path.join(config.seedDir, 'apps.json');
    const apps = fs.existsSync(seedApps)
      ? JSON.parse(await fsp.readFile(seedApps, 'utf8'))
      : [];
    await atomicWriteJson(config.appsStorePath, { schemaVersion: 1, apps });
  }
}

export async function readSiteConfig(config) {
  await ensureStoreInitialized(config);
  return JSON.parse(await fsp.readFile(config.siteConfigPath, 'utf8'));
}

export async function readAllApps(config) {
  await ensureStoreInitialized(config);
  const parsed = JSON.parse(await fsp.readFile(config.appsStorePath, 'utf8'));
  const apps = Array.isArray(parsed?.apps) ? parsed.apps : Array.isArray(parsed) ? parsed : [];
  return apps.sort((a, b) => {
    if (Boolean(a.featured) !== Boolean(b.featured)) return a.featured ? -1 : 1;
    return (Number(a.sortOrder) || 100) - (Number(b.sortOrder) || 100);
  });
}

export async function writeAllApps(config, apps) {
  await ensureStoreInitialized(config);
  await atomicWriteJson(config.appsStorePath, {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    apps,
  });
}

export async function readAppReleaseManifest(config, appId) {
  if (!isValidAppId(appId)) return null;
  const target = path.join(config.releasesDir, `${appId}.json`);
  if (!fs.existsSync(target)) return null;
  try {
    return JSON.parse(await fsp.readFile(target, 'utf8'));
  } catch {
    return null;
  }
}

export async function writeAppReleaseManifest(config, appId, manifest) {
  if (!isValidAppId(appId)) throw new Error('无效的软件 ID');
  const target = path.join(config.releasesDir, `${appId}.json`);
  await atomicWriteJson(target, manifest);
}

/**
 * 规范化并校验后台表单提交的软件对象
 */
export function normalizeAppInput(input, existing = null) {
  if (!input || typeof input !== 'object') {
    throw Object.assign(new Error('软件配置不能为空'), { statusCode: 400 });
  }

  const id = existing ? existing.id : sanitizeText(input.id, 48).toLowerCase();
  if (!isValidAppId(id)) {
    throw Object.assign(
      new Error('软件 ID 需为 2~48 位小写字母、数字或连字符（如 lab-helper）'),
      { statusCode: 400 }
    );
  }

  const name = sanitizeText(input.name, 60);
  if (!name) {
    throw Object.assign(new Error('请填写软件名称'), { statusCode: 400 });
  }

  const subtitle = sanitizeText(input.subtitle, 220);
  if (!subtitle) {
    throw Object.assign(new Error('请填写一句话简介'), { statusCode: 400 });
  }

  const category = ALLOWED_CATEGORIES.has(input.category) ? input.category : 'tools';
  const certification = ALLOWED_CERTIFICATIONS.has(input.certification)
    ? input.certification
    : 'certified';
  const status = ALLOWED_STATUS.has(input.status) ? input.status : 'published';
  const pageMode = ALLOWED_PAGE_MODES.has(input.pageMode) ? input.pageMode : 'template';

  const badges = (Array.isArray(input.badges)
    ? input.badges
    : String(input.badges || '')
        .split(/[,，、\n]/)
        .map((s) => s.trim())
  )
    .map((s) => sanitizeText(s, 24))
    .filter(Boolean)
    .slice(0, 6);

  const platforms = (Array.isArray(input.platforms) ? input.platforms : [])
    .map((p) => String(p).toLowerCase())
    .filter((p) => ALLOWED_PLATFORMS.has(p));

  const distIn = input.distribution && typeof input.distribution === 'object' ? input.distribution : {};
  const distType = ALLOWED_DIST_TYPES.has(distIn.type) ? distIn.type : 'web-app';

  const distribution = { type: distType };

  if (distType === 'github-release') {
    const gh = distIn.github && typeof distIn.github === 'object' ? distIn.github : {};
    const owner = sanitizeText(gh.owner, 60);
    const repo = sanitizeText(gh.repo, 100);
    if (!owner || !repo) {
      throw Object.assign(new Error('GitHub 开源模式必须填写仓库拥有者（owner）与仓库名（repo）'), {
        statusCode: 400,
      });
    }
    const excludePatterns = (Array.isArray(gh.excludePatterns)
      ? gh.excludePatterns
      : String(gh.excludePatterns || '')
          .split(/[,\n]/)
          .map((s) => s.trim())
    )
      .map((s) => sanitizeText(s, 80))
      .filter(Boolean)
      .slice(0, 12);

    const assetRules = Array.isArray(gh.assetRules)
      ? gh.assetRules
          .filter((r) => r && r.match)
          .slice(0, 12)
          .map((r, idx) => ({
            match: sanitizeText(r.match, 120),
            platform: sanitizeText(r.platform || `custom-${idx}`, 32),
            os: sanitizeText(r.os || 'other', 20).toLowerCase(),
            label: sanitizeText(r.label || r.match, 60),
            shortLabel: sanitizeText(r.shortLabel || r.label || r.match, 30),
            desc: sanitizeText(r.desc || '', 160),
            priority: Number.isFinite(Number(r.priority)) ? Number(r.priority) : idx + 1,
          }))
      : existing?.distribution?.github?.assetRules || [];

    distribution.github = {
      owner,
      repo,
      keepReleases: Math.max(1, Number.parseInt(gh.keepReleases, 10) || 1),
      syncIntervalMinutes: Math.max(0, Number.parseInt(gh.syncIntervalMinutes, 10) || 15),
      excludePatterns,
      assetRules,
    };
  } else if (distType === 'local-file') {
    const lf = distIn.local && typeof distIn.local === 'object' ? distIn.local : {};
    distribution.local = {
      version: sanitizeText(lf.version || 'v1.0.0', 30),
      releaseNotes: sanitizeText(lf.releaseNotes || '', 2000),
      files: Array.isArray(lf.files)
        ? lf.files
            .filter((f) => f && f.name && f.url)
            .slice(0, 12)
            .map((f) => ({
              name: sanitizeText(f.name, 140),
              label: sanitizeText(f.label || f.name, 60),
              os: sanitizeText(f.os || 'windows', 20).toLowerCase(),
              desc: sanitizeText(f.desc || '', 160),
              size: Number(f.size || 0),
              sha256: sanitizeText(f.sha256 || '', 64),
              url: sanitizeUrl(f.url, 300),
            }))
        : existing?.distribution?.local?.files || [],
    };
  } else {
    const web = distIn.web && typeof distIn.web === 'object' ? distIn.web : {};
    const entryUrl = sanitizeUrl(web.entryUrl, 400);
    if (!entryUrl) {
      throw Object.assign(new Error('Web 在线应用模式必须填写有效的访问地址（http/https 或 / 开头）'), {
        statusCode: 400,
      });
    }
    distribution.web = {
      entryUrl,
      version: sanitizeText(web.version || '在线版', 30),
      repoUrl: sanitizeUrl(web.repoUrl, 300),
      networkHint: sanitizeText(web.networkHint || '校园网 / 互联网可直接访问', 80),
      buttonText: sanitizeText(web.buttonText || '立即打开使用', 24),
    };
  }

  const mediaIn = input.media && typeof input.media === 'object' ? input.media : {};
  const media = {
    videoUrl: sanitizeUrl(mediaIn.videoUrl ?? existing?.media?.videoUrl, 400),
    videoCoverUrl: sanitizeUrl(mediaIn.videoCoverUrl ?? existing?.media?.videoCoverUrl, 400),
    posterUrl: sanitizeUrl(mediaIn.posterUrl ?? existing?.media?.posterUrl, 400),
    screenshotUrl: sanitizeUrl(mediaIn.screenshotUrl ?? existing?.media?.screenshotUrl, 400),
  };

  const highlights = (Array.isArray(input.highlights)
    ? input.highlights
    : String(input.highlights || '')
        .split('\n')
        .map((s) => s.trim())
  )
    .map((s) => sanitizeText(s, 140))
    .filter(Boolean)
    .slice(0, 8);

  const steps = Array.isArray(input.steps)
    ? input.steps
        .filter((s) => s && (s.title || s.desc))
        .slice(0, 6)
        .map((s) => ({
          title: sanitizeText(s.title, 40),
          desc: sanitizeText(s.desc, 220),
        }))
    : existing?.steps || [];

  const unblockIn = input.unblockGuide && typeof input.unblockGuide === 'object' ? input.unblockGuide : {};
  const unblockGuide = {
    enabled: Boolean(unblockIn.enabled),
    windows: Boolean(unblockIn.windows ?? unblockIn.enabled),
    macos: Boolean(unblockIn.macos ?? unblockIn.enabled),
    macAppName: sanitizeText(unblockIn.macAppName || `${name}.app`, 80),
  };

  const themeColorRaw = sanitizeText(input.themeColor || existing?.themeColor || '#0A62C4', 16);
  const themeColor = /^#[0-9a-fA-F]{6}$/.test(themeColorRaw) ? themeColorRaw : '#0A62C4';

  const now = new Date().toISOString();
  return {
    id,
    name,
    enName: sanitizeText(input.enName ?? existing?.enName ?? '', 80),
    subtitle,
    category,
    developer: sanitizeText(input.developer || '教育技术与信息中心', 60),
    certification,
    status,
    featured: Boolean(input.featured),
    sortOrder: Number.isFinite(Number(input.sortOrder)) ? Number(input.sortOrder) : 100,
    badges,
    platforms: platforms.length > 0 ? platforms : distType === 'web-app' ? ['web'] : ['windows'],
    iconUrl: sanitizeUrl(input.iconUrl ?? existing?.iconUrl ?? '', 300),
    pageMode,
    customEntry:
      pageMode === 'custom'
        ? sanitizeUrl(input.customEntry ?? existing?.customEntry ?? `/custom/${id}/`, 200)
        : '',
    themeColor,
    distribution,
    media,
    highlights,
    steps,
    unblockGuide,
    disclaimer: sanitizeText(input.disclaimer ?? existing?.disclaimer ?? '', 600),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };
}
