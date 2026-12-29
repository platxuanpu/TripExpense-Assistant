(function () {
  'use strict';

  const CONFIG = window.PORTAL_CONFIG || {};
  const REPO_OWNER = CONFIG.githubOwner || 'platxuanpu';
  const REPO_NAME = CONFIG.githubRepo || 'TripExpense-Assistant';
  const REPO_URL =
    CONFIG.githubRepoUrl || `https://github.com/${REPO_OWNER}/${REPO_NAME}`;
  const GITHUB_RELEASES_API =
    CONFIG.githubReleasesApi ||
    `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases?per_page=6`;

  const env = detectUserEnvironment();
  const state = {
    osInfo: env,
    // 智能默认只聚焦用户当前电脑系统（桌面 Mac 默认 macOS，其他默认 Windows），零选择困难
    osFilter: env.os === 'macos' ? 'macos' : 'windows',
    macArch: null, // 'arm64' | 'x64' | null（零隐私本地探测）
    manifest: null,
    campusManifest: null,
    latestTag: CONFIG.defaultTag || 'v2.5.4',
    selectedTags: new Set(),
    apiAvailable: false,
    pendingMobileDownload: null,
  };

  /* ==================== 工具函数 ==================== */
  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (!Number.isFinite(n) || n <= 0) return '实时读取';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    return `${(n / 1024 / 1024).toFixed(1)} MB`;
  }

  function formatDateTime(iso) {
    if (!iso) return '刚刚';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return String(iso);
    const pad = (v) => String(v).padStart(2, '0');
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
      d.getMinutes()
    )}`;
  }

  function detectUserEnvironment() {
    const ua = navigator.userAgent || '';
    const platform = navigator.platform || '';
    const coarseNarrow =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches &&
      window.innerWidth <= 820;
    const isMobile =
      /Android|iPhone|iPad|iPod|Mobile|MicroMessenger|wxwork|DingTalk|Lark|HarmonyOS/i.test(ua) ||
      coarseNarrow;
    const isMac = !isMobile && /Mac/i.test(platform || ua);
    const isWindows = !isMobile && /Win/i.test(platform || ua);
    return {
      isMobile,
      os: isMac ? 'macos' : isWindows ? 'windows' : 'other',
    };
  }

  async function detectMacArch() {
    if (state.osInfo.os !== 'macos') return null;

    // 1. 优先尝试标准 Client Hints（Chromium 浏览器支持，零隐私外传）
    try {
      if (
        navigator.userAgentData &&
        typeof navigator.userAgentData.getHighEntropyValues === 'function'
      ) {
        const hints = await navigator.userAgentData.getHighEntropyValues(['architecture']);
        const arch = String(hints?.architecture || '').toLowerCase();
        if (arch === 'arm') return 'arm64';
        if (arch === 'x86') return 'x64';
      }
    } catch {
      // 降级尝试 WebGL
    }

    // 2. 兜底使用离屏 Canvas WebGL 探测 GPU 型号，读完立即销毁上下文
    try {
      const canvas = document.createElement('canvas');
      const gl =
        canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
      if (gl) {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        const renderer = dbg
          ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
          : '';
        const loseCtx = gl.getExtension('WEBGL_lose_context');
        if (loseCtx) loseCtx.loseContext();

        if (/Apple\s*M\d/i.test(renderer)) return 'arm64';
        if (/(Intel|AMD|Radeon)/i.test(renderer) && !/Apple/i.test(renderer)) {
          return 'x64';
        }
      }
    } catch {
      // 隐私浏览器禁用了 WebGL，静默忽略
    }
    return null;
  }

  function resolveCampusBase() {
    const configured = String(CONFIG.campusBaseUrl || '').trim().replace(/\/+$/, '');
    if (configured) return configured;
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      return window.location.origin;
    }
    return '';
  }

  function buildCampusAssetUrl(tag, filename, existingUrl) {
    const configured = String(CONFIG.campusBaseUrl || '').trim().replace(/\/+$/, '');
    if (existingUrl && /^https?:\/\//i.test(existingUrl)) return existingUrl;
    const rel =
      existingUrl && existingUrl.startsWith('/')
        ? existingUrl
        : `/downloads/${encodeURIComponent(tag)}/${encodeURIComponent(filename)}`;
    return configured ? `${configured}${rel}` : rel;
  }

  function classifyAsset(filename) {
    const lower = String(filename || '').toLowerCase();
    if (lower.includes('mac-arm64') && lower.endsWith('.dmg')) {
      return {
        platform: 'mac-arm64',
        os: 'macos',
        arch: 'arm64',
        label: 'Apple 芯片版（M1~M5）',
        desc: '新款苹果电脑首选 · 打开后拖入「应用程序」即用（支持 macOS 11+）',
        priority: 1,
      };
    }
    if (lower.includes('mac-x64') && lower.endsWith('.dmg')) {
      return {
        platform: 'mac-x64',
        os: 'macos',
        arch: 'x64',
        label: 'Intel 芯片版',
        desc: '适用 2020 年及以前 Intel 处理器旧款 Mac · 拖入「应用程序」即用（支持 macOS 11+）',
        priority: 2,
      };
    }
    if (lower.includes('win-setup') && lower.endsWith('.exe')) {
      return {
        platform: 'win-setup',
        os: 'windows',
        arch: 'x64',
        label: '标准安装版（推荐）',
        desc: '个人办公电脑首选 · 自动在桌面创建「出差报销助手 (QDNPC)」图标，下次报销双击即用（Win10/11 64位）',
        priority: 1,
      };
    }
    if (lower.includes('win-portable') && lower.endsWith('.exe')) {
      return {
        platform: 'win-portable',
        os: 'windows',
        arch: 'x64',
        label: '绿色免安装版',
        desc: '机房/公用电脑适用 · 单文件免安装双击即开（建议放桌面保存方便下次查找 · Win10/11 64位）',
        priority: 2,
      };
    }
    if (lower === 'sha256sums.txt') {
      return {
        platform: 'checksums',
        os: 'all',
        arch: 'all',
        label: 'SHA-256 校验表',
        desc: '完整性数字指纹',
        priority: 99,
      };
    }
    return {
      platform: 'other',
      os: 'other',
      arch: 'other',
      label: filename,
      desc: '发行文件',
      priority: 50,
    };
  }

  function showToast(msg, duration = 2600) {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const item = document.createElement('div');
    item.className = 'toast-item';
    item.textContent = msg;
    container.appendChild(item);
    setTimeout(() => {
      item.style.opacity = '0';
      item.style.transition = 'opacity 0.25s';
      setTimeout(() => item.remove(), 260);
    }, duration);
  }

  async function copyText(text, successMsg = '已复制到剪贴板') {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        showToast(successMsg);
        return true;
      }
    } catch {
      // 降级复制
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    showToast(ok ? successMsg : '自动复制受限，请长按手动复制');
    return ok;
  }

  function buildSharePromoText() {
    const pageUrl = window.location.href.split('#')[0];
    return [
      `【推荐一款学院自研免费神器】出差报销助手（${state.latestTag}）`,
      '把杂乱发票、12306 压缩包、出差通知一把拖进去，3 分钟自动核对完毕，一键出齐 5 套标准报销单据直接打印交财务！',
      '✅ 纯本机离线运行，数据不出电脑',
      '✅ 内置 46 号文全国 96 城淡旺季标准',
      '✅ 校内高速下载 + 23 秒演示 + Win/Mac 首次放行图解：',
      pageUrl,
      '（手机看到可先发给「文件传输助手」，在电脑打开直接下载；支持 Win10/11 64位 & macOS 11+）',
    ].join('\n');
  }

  function sendDownloadBeacon(tag, platform, channel) {
    const base = resolveCampusBase();
    if (!base || !tag || !platform) return;
    const url = `${base}/api/apps/trip-expense/metrics/download`;
    const body = JSON.stringify({
      tag: String(tag),
      platform: String(platform),
      channel: channel === 'github' ? 'github' : 'campus',
    });
    try {
      if (navigator.sendBeacon) {
        const blob = new Blob([body], { type: 'application/json' });
        navigator.sendBeacon(url, blob);
        return;
      }
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
      }).catch(() => {});
    } catch {
      // 静默忽略统计失败，绝不干扰下载
    }
  }

  /* ==================== 零依赖安全 Markdown 渲染器（更新日志抽屉专用） ==================== */
  function renderInlineMarkdown(rawText) {
    let s = escapeHtml(rawText);
    // 1. 行内代码 `code`（先替换为占位避免内部 ** 或 URL 被误处理）
    const codeTokens = [];
    s = s.replace(/`([^`]+)`/g, (_, code) => {
      const idx = codeTokens.length;
      codeTokens.push(`<code>${code}</code>`);
      return `@@CODE_${idx}@@`;
    });
    // 2. 加粗 **text**
    s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    // 3. 仅允许安全的 GitHub 链接可点击
    s = s.replace(
      /(https:\/\/github\.com\/[^\s<)]+)/g,
      '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>'
    );
    // 4. 还原行内代码
    s = s.replace(/@@CODE_(\d+)@@/g, (_, idx) => codeTokens[Number(idx)] || '');
    return s;
  }

  function isMarkdownTableRow(line) {
    const t = line.trim();
    return t.startsWith('|') && t.endsWith('|') && t.length > 2;
  }

  function isMarkdownTableDivider(line) {
    const t = line.trim();
    if (!isMarkdownTableRow(t)) return false;
    const cells = t
      .slice(1, -1)
      .split('|')
      .map((c) => c.trim());
    return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
  }

  function parseTableCells(line) {
    return line
      .trim()
      .slice(1, -1)
      .split('|')
      .map((c) => c.trim());
  }

  function renderReleaseMarkdown(raw) {
    const lines = String(raw || '')
      .replace(/\r\n/g, '\n')
      .split('\n');
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i += 1;
        continue;
      }

      // 水平分隔线
      if (/^[-*_]{3,}$/.test(trimmed)) {
        out.push('<hr class="rn-hr" />');
        i += 1;
        continue;
      }

      // 标题 ## / ### / ####
      const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const cls = level <= 2 ? 'rn-h2' : 'rn-h3';
        const tag = level <= 2 ? 'h4' : 'h5';
        out.push(`<${tag} class="${cls}">${renderInlineMarkdown(headingMatch[2])}</${tag}>`);
        i += 1;
        continue;
      }

      // Markdown 表格
      if (
        isMarkdownTableRow(trimmed) &&
        i + 1 < lines.length &&
        isMarkdownTableDivider(lines[i + 1])
      ) {
        const headers = parseTableCells(trimmed);
        i += 2;
        const rows = [];
        while (i < lines.length && isMarkdownTableRow(lines[i])) {
          rows.push(parseTableCells(lines[i]));
          i += 1;
        }
        const thead = `<thead><tr>${headers
          .map((h) => `<th>${renderInlineMarkdown(h)}</th>`)
          .join('')}</tr></thead>`;
        const tbody = `<tbody>${rows
          .map(
            (r) =>
              `<tr>${headers
                .map((_, colIdx) => `<td>${renderInlineMarkdown(r[colIdx] || '')}</td>`)
                .join('')}</tr>`
          )
          .join('')}</tbody>`;
        out.push(`<div class="rn-table-wrap"><table class="rn-table">${thead}${tbody}</table></div>`);
        continue;
      }

      // 引用块 > ...
      if (trimmed.startsWith('>')) {
        const quoteLines = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i += 1;
        }
        out.push(`<blockquote class="rn-quote">${renderReleaseMarkdown(quoteLines.join('\n'))}</blockquote>`);
        continue;
      }

      // 无序列表 - / *
      if (/^[-*]\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
          i += 1;
        }
        out.push(
          `<ul class="rn-list">${items
            .map((item) => `<li>${renderInlineMarkdown(item)}</li>`)
            .join('')}</ul>`
        );
        continue;
      }

      // 有序列表 1.
      if (/^\d+\.\s+/.test(trimmed)) {
        const items = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
          i += 1;
        }
        out.push(
          `<ol class="rn-list rn-olist">${items
            .map((item) => `<li>${renderInlineMarkdown(item)}</li>`)
            .join('')}</ol>`
        );
        continue;
      }

      // 普通段落（合并连续普通文本行）
      const para = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#{1,4}\s+|[-*_]{3,}$|>|[-*]\s+|\d+\.\s+)/.test(lines[i].trim()) &&
        !isMarkdownTableRow(lines[i])
      ) {
        para.push(lines[i].trim());
        i += 1;
      }
      out.push(`<p class="rn-p">${renderInlineMarkdown(para.join(' '))}</p>`);
    }

    return out.join('');
  }

  /* ==================== 丝滑液态滑动指示器（Segmented Thumb） ==================== */
  function positionSegThumb(container) {
    if (!container) return;
    const thumb = container.querySelector('.seg-thumb');
    const activeBtn = container.querySelector('.seg-btn.is-active');
    if (!thumb || !activeBtn) return;
    thumb.style.width = `${activeBtn.offsetWidth}px`;
    thumb.style.transform = `translateX(${activeBtn.offsetLeft - 4}px)`;
  }

  function refreshAllSegThumbs() {
    document.querySelectorAll('.seg-control').forEach(positionSegThumb);
  }

  /* ==================== 顶部阅读进度条 ==================== */
  function initScrollProgress() {
    const bar = document.getElementById('scrollProgressBar');
    if (!bar) return;
    let ticking = false;
    const update = () => {
      const doc = document.documentElement;
      const scrollTop = window.scrollY || doc.scrollTop || 0;
      const maxScroll = Math.max(1, doc.scrollHeight - window.innerHeight);
      const pct = Math.min(100, Math.max(0, (scrollTop / maxScroll) * 100));
      bar.style.width = `${pct.toFixed(1)}%`;
      ticking = false;
    };
    window.addEventListener(
      'scroll',
      () => {
        if (!ticking) {
          ticking = true;
          requestAnimationFrame(update);
        }
      },
      { passive: true }
    );
    update();
  }

  /* ==================== 版本清单加载：100% 校内同源优先，切断浏览器对 api.github.com 的自动轮询 ==================== */
  async function fetchJsonWithTimeout(url, timeoutMs = 8000, headers = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { headers, cache: 'no-store', signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  function normalizeGithubReleases(rawList, campusManifest) {
    const campusByTag = new Map();
    if (campusManifest && Array.isArray(campusManifest.releases)) {
      for (const rel of campusManifest.releases) campusByTag.set(rel.tag, rel);
    }

    const valid = (Array.isArray(rawList) ? rawList : [])
      .filter((r) => r && !r.draft && !r.prerelease && r.tag_name)
      .slice(0, 1);

    const releases = valid.map((rel) => {
      const tag = String(rel.tag_name).trim();
      const campusRel = campusByTag.get(tag);
      const campusAssetMap = new Map();
      if (campusRel && Array.isArray(campusRel.assets)) {
        for (const a of campusRel.assets) campusAssetMap.set(a.name, a);
      }

      const assets = (Array.isArray(rel.assets) ? rel.assets : [])
        .map((a) => {
          const meta = classifyAsset(a.name);
          const campusHit = campusAssetMap.get(a.name);
          return {
            name: a.name,
            size: Number(a.size || campusHit?.size || 0),
            sha256: campusHit?.sha256 || '',
            platform: meta.platform,
            os: meta.os,
            arch: meta.arch,
            label: meta.label,
            desc: meta.desc,
            priority: meta.priority,
            githubUrl: a.browser_download_url,
            campusUrl: buildCampusAssetUrl(tag, a.name, campusHit?.campusUrl),
            campusReady: Boolean(campusHit?.campusReady),
          };
        })
        .sort((a, b) => a.priority - b.priority);

      return {
        tag,
        version: tag.replace(/^v/i, ''),
        name: rel.name || `TripExpense Assistant ${tag}`,
        publishedAt: rel.published_at || rel.created_at,
        htmlUrl: rel.html_url,
        body: String(rel.body || '').trim(),
        isLatest: true,
        assets,
      };
    });

    return {
      source: 'github-fallback',
      syncedAt: campusManifest?.syncedAt || new Date().toISOString(),
      syncIntervalMinutes: campusManifest?.syncIntervalMinutes ?? 15,
      latestTag: releases[0]?.tag || campusManifest?.latestTag || CONFIG.defaultTag || 'v2.5.4',
      releases,
    };
  }

  function enrichCampusManifest(campusData) {
    const latest = campusData.releases?.[0];
    if (!latest) return campusData;
    for (const asset of latest.assets || []) {
      const meta = classifyAsset(asset.name);
      asset.platform = meta.platform;
      asset.os = meta.os;
      asset.arch = meta.arch;
      asset.label = meta.label;
      asset.desc = meta.desc;
      asset.priority = meta.priority;
      asset.campusUrl = buildCampusAssetUrl(latest.tag, asset.name, asset.campusUrl);
    }
    latest.assets = (latest.assets || []).sort((a, b) => (a.priority || 50) - (b.priority || 50));
    return campusData;
  }

  let syncPollTimer = null;

  function scheduleSyncPollIfNeeded(syncState) {
    if (syncPollTimer) {
      clearTimeout(syncPollTimer);
      syncPollTimer = null;
    }
    if (syncState && syncState.syncing) {
      syncPollTimer = setTimeout(() => {
        loadReleases({ manualRefresh: false, silent: true });
      }, 8000);
    }
  }

  async function loadReleases({ manualRefresh = false, silent = false } = {}) {
    const refreshBtn = document.getElementById('refreshReleasesBtn');
    if (refreshBtn && !silent) {
      refreshBtn.disabled = true;
      refreshBtn.textContent = '…';
    }

    let campusData = null;
    let campusReachable = false;
    let campusSyncState = null;
    const campusBase = resolveCampusBase();

    // 1. 严格优先走校内同源 /api/apps/trip-expense/releases，其次同源静态 ./releases.json
    if (campusBase) {
      try {
        campusData = await fetchJsonWithTimeout(`${campusBase}/api/apps/trip-expense/releases`, 4500);
        campusReachable = true;
        state.apiAvailable = true;
        campusSyncState = campusData?.syncState || null;
      } catch {
        try {
          campusData = await fetchJsonWithTimeout('./releases.json', 3500);
          campusReachable = true;
        } catch {
          campusData = null;
        }
      }
    } else {
      try {
        campusData = await fetchJsonWithTimeout('./releases.json', 3500);
        campusReachable = true;
      } catch {
        campusData = null;
      }
    }

    scheduleSyncPollIfNeeded(campusSyncState);

    if (campusData && Array.isArray(campusData.releases) && campusData.releases.length > 0) {
      state.campusManifest = enrichCampusManifest(campusData);
      renderAllReleaseViews(state.campusManifest);
      if (manualRefresh && !silent) {
        const latestAssets = (state.campusManifest.releases[0]?.assets || []).filter(
          (a) => a.platform !== 'checksums'
        );
        const readyCnt = latestAssets.filter((a) => a.campusReady).length;
        const totalCnt = latestAssets.length;
        const interval = state.campusManifest.syncIntervalMinutes || 15;
        if (campusSyncState?.syncing) {
          const curFile = campusSyncState.progress?.currentFile
            ? `，正在拉取 ${campusSyncState.progress.currentFile}`
            : '';
          showToast(
            `校内镜像正在同步 ${state.campusManifest.latestTag}（已就绪 ${readyCnt}/${totalCnt}${curFile}）`,
            3600
          );
        } else if (campusSyncState?.lastError && readyCnt < totalCnt) {
          showToast(
            `校内已就绪 ${readyCnt}/${totalCnt} 个安装包（部分同步受阻：${campusSyncState.lastError}）`,
            4200
          );
        } else {
          showToast(
            `已核对校内镜像最新状态：${state.campusManifest.latestTag}（校内就绪 ${readyCnt}/${totalCnt}，每 ${interval} 分钟自动同步）`,
            3200
          );
        }
      }
    } else {
      // 2. 校内尚无清单（首次同步未完成或上游连接失败）或接口不可达时，兜底查询 GitHub API
      try {
        const ghList = await fetchJsonWithTimeout(GITHUB_RELEASES_API, 7000, {
          Accept: 'application/vnd.github+json',
        });
        const merged = normalizeGithubReleases(ghList, null);
        if (merged.releases.length > 0) {
          merged.syncState = campusSyncState;
          merged.campusReachable = campusReachable;
          renderAllReleaseViews(merged);
          if (manualRefresh && !silent) {
            if (campusReachable && campusSyncState?.syncing) {
              showToast(
                `校内服务器正在首次同步 GitHub 镜像，暂以 GitHub 清单展示：${merged.latestTag}`,
                3800
              );
            } else if (campusReachable && campusSyncState?.lastError) {
              showToast(
                `校内服务器连接 GitHub 失败（${campusSyncState.lastError}），已暂用 GitHub 兜底展示：${merged.latestTag}`,
                4500
              );
            } else if (campusReachable) {
              showToast(
                `校内镜像正在初始化，已暂用 GitHub 清单展示：${merged.latestTag}`,
                3600
              );
            } else {
              showToast(`校内接口暂不可达，已从 GitHub 兜底读取：${merged.latestTag}`);
            }
          }
        }
      } catch {
        if (manualRefresh && !silent) {
          if (campusReachable && campusSyncState?.lastError) {
            showToast(`校内服务器同步 GitHub 失败：${campusSyncState.lastError}`, 4500);
          } else if (campusReachable && campusSyncState?.syncing) {
            showToast('校内服务器正在首次同步 GitHub 清单，请稍候片刻再核对', 3600);
          } else {
            showToast('暂未读取到版本清单，请稍后重试');
          }
        }
      }
    }

    if (refreshBtn && !silent) {
      refreshBtn.disabled = false;
      refreshBtn.textContent = '↻ 核对';
    }
  }

  /* ==================== 渲染焦点下载卡片（每次仅 2 张） ==================== */
  function renderAllReleaseViews(manifest) {
    state.manifest = manifest;
    const latest = manifest.releases?.[0];
    if (!latest) return;

    state.latestTag = latest.tag;

    const latestDisplay = document.getElementById('latestVersionDisplay');
    if (latestDisplay) latestDisplay.textContent = latest.tag;

    // 动态同步页面中 Windows 放行演示区的安装包文件名，彻底消除硬编码旧版本
    const winSetupAsset = (latest.assets || []).find((a) => a.platform === 'win-setup');
    const winSetupName =
      winSetupAsset?.name || `QDNPC-TripExpense-${latest.version || latest.tag.replace(/^v/i, '')}-win-setup.exe`;
    document.querySelectorAll('[data-win-setup-name]').forEach((el) => {
      el.textContent = winSetupName;
    });

    const sourceBadge = document.getElementById('syncSourceBadge');
    const syncTimeDisplay = document.getElementById('syncTimeDisplay');
    const syncIndicator = document.getElementById('syncIndicator');

    const allInstallers = (latest.assets || []).filter((a) => a.platform !== 'checksums');
    const readyCount = allInstallers.filter((a) => a.campusReady).length;
    const totalCount = allInstallers.length;
    const syncState = manifest.syncState || null;
    const isSyncing = Boolean(syncState?.syncing);
    const hasCampusReady = readyCount > 0;
    const allCampusReady = totalCount > 0 && readyCount === totalCount;

    if (allCampusReady) {
      if (sourceBadge) {
        sourceBadge.textContent = '校内高速就绪';
        sourceBadge.className = 'sync-source-tag';
        sourceBadge.title = `全部 ${totalCount} 个安装包已同步至校内服务器`;
      }
      if (syncIndicator) syncIndicator.className = 'sync-indicator';
    } else if (hasCampusReady) {
      if (sourceBadge) {
        sourceBadge.textContent = isSyncing
          ? `校内同步中 (${readyCount}/${totalCount})`
          : `校内部分就绪 (${readyCount}/${totalCount})`;
        sourceBadge.className = 'sync-source-tag';
        sourceBadge.title = syncState?.lastError
          ? `部分安装包暂未同步：${syncState.lastError}`
          : `已有 ${readyCount}/${totalCount} 个安装包可校内高速下载`;
      }
      if (syncIndicator) syncIndicator.className = 'sync-indicator';
    } else {
      if (sourceBadge) {
        if (isSyncing) {
          sourceBadge.textContent = `镜像同步中 (${readyCount}/${totalCount || '…'}) · 备选 GitHub`;
        } else if (syncState?.lastError) {
          sourceBadge.textContent = '校内同步受阻 · 备选 GitHub';
        } else {
          sourceBadge.textContent = '镜像同步中 · 备选 GitHub';
        }
        sourceBadge.className = 'sync-source-tag is-github';
        sourceBadge.title = syncState?.lastError || '校内服务器正在从 GitHub 拉取安装包，可暂用 GitHub 通道';
      }
      if (syncIndicator) syncIndicator.className = 'sync-indicator is-warning';
    }

    if (syncTimeDisplay) {
      const interval = manifest.syncIntervalMinutes || 15;
      if (isSyncing && syncState?.progress?.currentFile) {
        const pct =
          syncState.progress.totalBytes > 0
            ? ` ${Math.min(
                99,
                Math.round((syncState.progress.downloadedBytes / syncState.progress.totalBytes) * 100)
              )}%`
            : '';
        syncTimeDisplay.textContent = `正在同步 ${syncState.progress.currentFile}${pct} · 服务端每 ${interval} 分钟自动同步`;
      } else if (manifest.syncedAt) {
        syncTimeDisplay.textContent = `同步于 ${formatDateTime(manifest.syncedAt)} · 服务端每 ${interval} 分钟同步`;
      } else if (syncState?.lastError) {
        syncTimeDisplay.textContent = `校内同步暂受阻（详见后台日志）· 当前可点 GitHub 下载`;
      } else {
        syncTimeDisplay.textContent = `正在首次同步 GitHub · 服务端每 ${interval} 分钟自动同步`;
      }
    }

    renderLatestCards(latest);
    renderChecksumAndNotes(latest);
  }

  function renderLatestCards(latest) {
    const grid = document.getElementById('latestDownloadsGrid');
    if (!grid) return;

    let installers = (latest.assets || [])
      .filter((a) => a.platform !== 'checksums' && a.os === state.osFilter)
      .sort((a, b) => (a.priority || 50) - (b.priority || 50));

    // macOS 芯片零隐私探测命中时，优先把匹配的架构排到首位
    if (state.osFilter === 'macos' && state.macArch) {
      installers = [...installers].sort((a, b) => {
        const aMatch = a.arch === state.macArch ? 0 : 1;
        const bMatch = b.arch === state.macArch ? 0 : 1;
        if (aMatch !== bMatch) return aMatch - bMatch;
        return (a.priority || 50) - (b.priority || 50);
      });
    }

    // 动态更新底部一句话选包口诀 + 最低系统版本要求
    const tipEl = document.getElementById('osDynamicTip');
    if (tipEl) {
      if (state.osFilter === 'macos') {
        if (state.macArch === 'arm64') {
          tipEl.innerHTML =
            '✨ 已识别您当前为 <strong>Apple 芯片（M1~M5）</strong>，直接下载左侧首选包即可 · 支持 <strong>macOS 11+</strong>';
        } else if (state.macArch === 'x64') {
          tipEl.innerHTML =
            '✨ 已识别您当前为 <strong>Intel 处理器 Mac</strong>，已为您置顶左侧 Intel 芯片版 · 支持 <strong>macOS 11+</strong>';
        } else {
          tipEl.innerHTML =
            '💡 怎么看 Mac 芯片：点左上角 <strong> → 关于本机</strong>，显示 M1~M5 选左侧，Intel 选右侧 · 支持 <strong>macOS 11+</strong>';
        }
      } else {
        tipEl.innerHTML =
          '💡 个人办公电脑首选左侧<strong>标准安装版</strong>（自动建桌面图标） · 仅支持 <strong>Win10 / Win11（64位，不支持 Win7）</strong>';
      }
    }

    if (installers.length === 0) {
      grid.innerHTML = '<div class="download-skeleton">当前系统暂无安装包，请切换另一平台。</div>';
      return;
    }

    grid.innerHTML = installers
      .map((asset, idx) => {
        const isPrimary = idx === 0;
        const isMacMatched =
          state.osFilter === 'macos' &&
          state.macArch &&
          asset.arch === state.macArch;
        const campusBtnClass = asset.campusReady
          ? 'btn-dl-campus-sm'
          : 'btn-dl-campus-sm is-pending';
        const campusBtnLabel = asset.campusReady ? '⚡ 校内高速下载' : '⚡ 校内镜像同步中';

        const absCampusUrl = asset.campusUrl.startsWith('http')
          ? asset.campusUrl
          : `${window.location.origin}${asset.campusUrl}`;

        const shaBtn = asset.sha256
          ? `<button
              type="button"
              class="dl-icon-btn"
              title="复制 SHA-256：${escapeHtml(asset.sha256)}"
              data-copy-text="${escapeHtml(asset.sha256)}"
              data-copy-msg="已复制 SHA-256 校验值"
            >SHA</button>`
          : '';

        const badgesHtml = [
          isPrimary ? '<span class="dl-rec-pill">首选</span>' : '',
          isMacMatched ? '<span class="dl-match-pill">✨ 已匹配您这台 Mac</span>' : '',
        ]
          .filter(Boolean)
          .join('');

        return `
          <article class="dl-item ${isPrimary ? 'is-recommended' : ''}" title="${escapeHtml(asset.name)}">
            <div class="dl-item-top">
              <div class="dl-item-title-wrap">
                <h3 class="dl-item-title">${escapeHtml(asset.label)}</h3>
                ${badgesHtml}
              </div>
              <div class="dl-item-tools">
                <span class="dl-size-tag">${escapeHtml(formatBytes(asset.size))}</span>
                ${shaBtn}
                <button
                  type="button"
                  class="dl-icon-btn"
                  title="复制校内下载链接"
                  data-copy-text="${escapeHtml(absCampusUrl)}"
                  data-copy-msg="已复制校内下载链接，可发给电脑下载"
                >🔗</button>
              </div>
            </div>
            <p class="dl-item-desc">${escapeHtml(asset.desc)}</p>
            <div class="dl-item-actions">
              <a
                href="${escapeHtml(asset.campusUrl)}"
                class="${campusBtnClass}"
                download
                data-dl-installer="1"
                data-dl-tag="${escapeHtml(latest.tag)}"
                data-dl-platform="${escapeHtml(asset.platform)}"
                data-dl-channel="campus"
                data-dl-name="${escapeHtml(asset.name)}"
                data-dl-size="${escapeHtml(formatBytes(asset.size))}"
                data-campus-ready="${asset.campusReady ? '1' : '0'}"
                data-fallback-gh="${escapeHtml(asset.githubUrl)}"
              >${campusBtnLabel}</a>
              <a
                href="${escapeHtml(asset.githubUrl)}"
                class="btn-dl-github-sm"
                target="_blank"
                rel="noopener noreferrer"
                data-dl-installer="1"
                data-dl-tag="${escapeHtml(latest.tag)}"
                data-dl-platform="${escapeHtml(asset.platform)}"
                data-dl-channel="github"
                data-dl-name="${escapeHtml(asset.name)}"
                data-dl-size="${escapeHtml(formatBytes(asset.size))}"
              >🐙 GitHub 下载</a>
            </div>
          </article>
        `;
      })
      .join('');
  }

  function renderChecksumAndNotes(latest) {
    const checksumBar = document.getElementById('checksumBar');
    const checksumAsset = (latest.assets || []).find((a) => a.platform === 'checksums');
    if (checksumBar) {
      if (checksumAsset) {
        checksumBar.hidden = false;
        checksumBar.innerHTML = `
          <span>校验表：</span>
          <a href="${escapeHtml(checksumAsset.campusUrl)}" download>校内</a>
          <span>/</span>
          <a href="${escapeHtml(checksumAsset.githubUrl)}" target="_blank" rel="noopener noreferrer">GitHub</a>
        `;
      } else {
        checksumBar.hidden = true;
      }
    }

    const notesEl = document.getElementById('latestReleaseNotes');
    if (notesEl) {
      const notesText =
        latest.body ||
        CONFIG.defaultChangelog ||
        '本次版本更新详情请前往 GitHub Release 页面查看。';
      const pubText = latest.publishedAt ? ` · 发布于 ${formatDateTime(latest.publishedAt)}` : '';
      notesEl.innerHTML = `
        <div class="rn-meta-line"><strong>当前版本：${escapeHtml(latest.tag)}</strong><span>${escapeHtml(pubText)}</span></div>
        <div class="rn-rendered">${renderReleaseMarkdown(notesText)}</div>
        <div class="rn-footer-link">
          <a href="${escapeHtml(latest.htmlUrl || `${REPO_URL}/releases/latest`)}" target="_blank" rel="noopener noreferrer" class="mini-pill-link">
            前往 GitHub 查看完整 Release 页面 ↗
          </a>
        </div>
      `;
    }
  }

  /* ==================== 系统切换与联动逻辑 ==================== */
  function setDownloadOs(targetOs, syncUnblock = true) {
    state.osFilter = targetOs === 'macos' ? 'macos' : 'windows';
    const seg = document.getElementById('osSegControl');
    if (seg) {
      seg.querySelectorAll('[data-os-filter]').forEach((btn) => {
        const active = btn.getAttribute('data-os-filter') === state.osFilter;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', String(active));
      });
      positionSegThumb(seg);
    }
    if (state.manifest?.releases?.[0]) {
      renderLatestCards(state.manifest.releases[0]);
    }
    // 智能联动下方首次放行指南，做到选啥系统就教啥系统
    if (syncUnblock) {
      switchUnblockTab(state.osFilter);
    }
  }

  function switchUnblockTab(targetOs) {
    const osKey = targetOs === 'macos' ? 'macos' : 'windows';
    const seg = document.getElementById('unblockSegControl');
    if (seg) {
      seg.querySelectorAll('[data-unblock-tab]').forEach((btn) => {
        const active = btn.getAttribute('data-unblock-tab') === osKey;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', String(active));
      });
      positionSegThumb(seg);
    }
    document.querySelectorAll('[data-unblock-panel]').forEach((panel) => {
      const active = panel.getAttribute('data-unblock-panel') === osKey;
      panel.classList.toggle('is-active', active);
      panel.hidden = !active;
    });
  }

  function initEnvironmentHints() {
    const { isMobile, os } = state.osInfo;
    const cleanUrl = window.location.href.split('#')[0];

    const handoffBanner = document.getElementById('mobileHandoffBanner');
    const handoffUrlEl = document.getElementById('handoffUrlDisplay');
    if (handoffUrlEl) {
      handoffUrlEl.textContent = cleanUrl;
    }
    if (handoffBanner && isMobile) {
      handoffBanner.hidden = false;
    }

    // 顶栏按钮：桌面端显示「🔗 分享给同事」，移动端显示「发给电脑」
    const topShareBtn = document.getElementById('copyDesktopLinkBtn');
    if (topShareBtn) {
      if (isMobile) {
        topShareBtn.textContent = '发给电脑';
        topShareBtn.title = '复制网址发到电脑打开下载';
      } else {
        topShareBtn.textContent = '🔗 分享给同事';
        topShareBtn.title = '复制本页链接分享给同事';
      }
    }

    // 注入 FAQ 第 5 问支持信息（方便校内部署时在 config.js 一行配置）
    const faqSupport = document.getElementById('faqSupportText');
    if (faqSupport && CONFIG.supportInfo) {
      faqSupport.textContent = CONFIG.supportInfo;
    }

    // 自动选中访客当前电脑系统（下载舱 + 放行教程同步对齐）
    setDownloadOs(os === 'macos' ? 'macos' : 'windows', true);

    const fbOs = document.getElementById('fbOs');
    if (fbOs) {
      if (os === 'macos') fbOs.value = 'macOS (Apple 芯片)';
      else if (os === 'windows') fbOs.value = 'Windows 11 / 10';
      else if (isMobile) fbOs.value = '尚未安装/先看教程';
    }

    // macOS 异步零隐私探测芯片架构（不阻塞首屏）
    if (os === 'macos') {
      detectMacArch().then((arch) => {
        if (!arch) return;
        state.macArch = arch;
        if (fbOs) {
          fbOs.value = arch === 'x64' ? 'macOS (Intel)' : 'macOS (Apple 芯片)';
        }
        if (state.manifest?.releases?.[0] && state.osFilter === 'macos') {
          renderLatestCards(state.manifest.releases[0]);
        }
      });
    }
  }

  /* ==================== 三合一宽屏大展台 ==================== */
  function initMediaStage() {
    const seg = document.getElementById('mediaSegControl');
    const hintEl = document.getElementById('showcaseHint');
    const video = document.getElementById('guideVideo');

    const HINTS = {
      video: '1080P 高清演示 · 校内高速秒播',
      poster: '一页速览三步流程、五套单据与 46 号文标准 · 点击可全屏放大',
      screenshot: '实机三栏工作台 · 点击画面可全屏放大查看细节',
    };

    function switchMediaTab(target) {
      if (seg) {
        seg.querySelectorAll('[data-media-tab]').forEach((b) => {
          const active = b.getAttribute('data-media-tab') === target;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-selected', String(active));
        });
        positionSegThumb(seg);
      }
      document.querySelectorAll('[data-media-panel]').forEach((panel) => {
        const active = panel.getAttribute('data-media-panel') === target;
        panel.classList.toggle('is-active', active);
        panel.hidden = !active;
      });
      if (hintEl && HINTS[target]) hintEl.textContent = HINTS[target];
      if (target !== 'video' && video && !video.paused) {
        video.pause();
      }
    }

    seg?.querySelectorAll('[data-media-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchMediaTab(btn.getAttribute('data-media-tab'));
      });
    });

    const overlay = document.getElementById('videoPlayOverlay');
    const tipText = document.getElementById('videoTipText');

    if (video && overlay) {
      overlay.addEventListener('click', async () => {
        overlay.classList.add('is-hidden');
        try {
          await video.play();
        } catch {
          overlay.classList.remove('is-hidden');
          if (tipText) {
            tipText.textContent =
              '当前浏览器限制自动播放，请点击播放器左下角播放键，或切至「一页纸上手海报」查看完整流程。';
          }
          showToast('请点击播放器播放键，或切至一页纸海报查看图文流程', 3000);
        }
      });

      video.addEventListener('play', () => overlay.classList.add('is-hidden'));
      video.addEventListener('error', () => {
        if (tipText) {
          tipText.textContent =
            '演示视频暂未加载，可切至「一页纸上手海报」查看完整图文指南，或点右侧直接下载视频。';
        }
      });
    }

    // 极端离线/断图兜底（仅触发 onerror 时启用，正常校内访问绝不发外链请求）
    const posterImg = document.getElementById('posterImg');
    if (posterImg && CONFIG.media?.posterImageFallbackUrl) {
      posterImg.addEventListener(
        'error',
        () => {
          posterImg.src = CONFIG.media.posterImageFallbackUrl;
        },
        { once: true }
      );
    }

    const screenshotImg = document.getElementById('screenshotImg');
    if (screenshotImg && CONFIG.media?.screenshotFallbackUrl) {
      screenshotImg.addEventListener(
        'error',
        () => {
          screenshotImg.src = CONFIG.media.screenshotFallbackUrl;
        },
        { once: true }
      );
    }

    document.getElementById('openPosterFromVideoBtn')?.addEventListener('click', () => {
      openLightbox(
        CONFIG.media?.posterImageUrl || './media/poster.png',
        `出差报销助手（${state.latestTag}）· 一页看懂三步上手高清海报`
      );
    });
  }

  /* ==================== 移动端误点电脑包防呆弹窗 ==================== */
  function openMobileDlModal(info) {
    state.pendingMobileDownload = info;
    const modal = document.getElementById('mobileDlModal');
    const desc = document.getElementById('mobileDlModalDesc');
    if (!modal) return;
    if (desc) {
      const sizePart = info.size ? `（${info.size}）` : '';
      desc.textContent = `您点击的「${info.name}」${sizePart} 是电脑桌面安装包，手机无法直接安装运行。建议先复制链接发到微信「文件传输助手」，在办公电脑打开高速下载。`;
    }
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeMobileDlModal() {
    const modal = document.getElementById('mobileDlModal');
    if (!modal) return;
    modal.hidden = true;
    state.pendingMobileDownload = null;
    document.body.style.overflow = '';
  }

  function triggerInstallerDownload(info) {
    if (!info || !info.url) return;
    if (
      info.channel === 'github' ||
      (info.channel === 'campus' && CONFIG.useNginxDownloadsBeacon)
    ) {
      sendDownloadBeacon(info.tag, info.platform, info.channel);
    }
    if (info.openNewTab) {
      window.open(info.url, '_blank', 'noopener,noreferrer');
    } else {
      const a = document.createElement('a');
      a.href = info.url;
      a.download = info.name || '';
      document.body.appendChild(a);
      a.click();
      a.remove();
    }
  }

  function initMobileDlModal() {
    document.getElementById('mobileDlBackdrop')?.addEventListener('click', closeMobileDlModal);
    document.getElementById('mobileDlCancelBtn')?.addEventListener('click', closeMobileDlModal);
    document.getElementById('mobileDlCopyBtn')?.addEventListener('click', () => {
      const url = window.location.href.split('#')[0];
      copyText(
        `出差报销助手（${state.latestTag}）电脑端下载与上手指引：${url}`,
        '已复制链接！发到微信「文件传输助手」在电脑打开即可高速下载'
      );
      closeMobileDlModal();
    });
    document.getElementById('mobileDlProceedBtn')?.addEventListener('click', () => {
      const info = state.pendingMobileDownload;
      closeMobileDlModal();
      triggerInstallerDownload(info);
    });
  }

  /* ==================== 下载与放行交互 ==================== */
  function initDownloadInteractions() {
    document.querySelectorAll('[data-os-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setDownloadOs(btn.getAttribute('data-os-filter') || 'windows', true);
      });
    });

    document.getElementById('refreshReleasesBtn')?.addEventListener('click', () => {
      loadReleases({ manualRefresh: true });
    });

    document.querySelectorAll('[data-dock-drawer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-dock-drawer');
        const targetId = key === 'upgrade' ? 'dockDrawerUpgrade' : 'dockDrawerNotes';
        const target = document.getElementById(targetId);
        if (!target) return;
        const willOpen = target.hidden;
        ['dockDrawerUpgrade', 'dockDrawerNotes'].forEach((id) => {
          const el = document.getElementById(id);
          if (el) el.hidden = id !== targetId ? true : !willOpen;
        });
        document.querySelectorAll('[data-dock-drawer]').forEach((b) => {
          b.setAttribute('aria-expanded', String(b === btn && willOpen));
          b.classList.toggle('is-open', b === btn && willOpen);
        });
      });
    });

    document.addEventListener('click', (e) => {
      const copyBtn = e.target.closest('[data-copy-text]');
      if (copyBtn) {
        e.preventDefault();
        copyText(
          copyBtn.getAttribute('data-copy-text') || '',
          copyBtn.getAttribute('data-copy-msg') || '已复制'
        );
        return;
      }

      const installerLink = e.target.closest('a[data-dl-installer="1"]');
      if (!installerLink) return;

      const tag = installerLink.getAttribute('data-dl-tag') || state.latestTag;
      const platform = installerLink.getAttribute('data-dl-platform') || 'other';
      const channel = installerLink.getAttribute('data-dl-channel') || 'campus';
      const name = installerLink.getAttribute('data-dl-name') || '安装包';
      const size = installerLink.getAttribute('data-dl-size') || '';
      const isNotReadyCampus = installerLink.getAttribute('data-campus-ready') === '0';
      const fallbackGh = installerLink.getAttribute('data-fallback-gh') || '';

      // B5：任何协议下点击未就绪的校内镜像链接，一律拦截并平滑切换 GitHub 官方通道
      if (isNotReadyCampus) {
        e.preventDefault();
        const targetInfo = {
          url: fallbackGh,
          tag,
          platform,
          channel: 'github',
          name,
          size,
          openNewTab: true,
        };
        if (state.osInfo.isMobile) {
          openMobileDlModal(targetInfo);
        } else {
          showToast('校内镜像包正在同步中，已为您自动切换至 GitHub 官方通道下载', 3200);
          triggerInstallerDownload(targetInfo);
        }
        return;
      }

      // C4：手机端误点电脑安装包时拦截并给出“发给电脑”友好确认弹窗
      if (state.osInfo.isMobile) {
        e.preventDefault();
        openMobileDlModal({
          url: installerLink.getAttribute('href') || '',
          tag,
          platform,
          channel,
          name,
          size,
          openNewTab: channel === 'github',
        });
        return;
      }

      // D2：桌面端直接放行原生下载，GitHub 通道（或 Nginx 直出校内通道）通过 sendBeacon 零隐私计数
      if (channel === 'github' || (channel === 'campus' && CONFIG.useNginxDownloadsBeacon)) {
        sendDownloadBeacon(tag, platform, channel);
      }
    });
  }

  function initUnblockInteractions() {
    document.querySelectorAll('[data-unblock-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        switchUnblockTab(btn.getAttribute('data-unblock-tab'));
      });
    });

    const moreBtn = document.getElementById('winMoreInfoTrigger');
    const details = document.getElementById('winExpandedDetails');
    const runBtn = document.getElementById('winRunAnywayBtn');
    const feedback = document.getElementById('winSimFeedback');
    const resetBtn = document.getElementById('resetWinSimBtn');

    function resetWinSim() {
      if (moreBtn) moreBtn.hidden = false;
      if (details) details.hidden = true;
      if (runBtn) runBtn.hidden = true;
      if (feedback) {
        feedback.className = 'sim-feedback-note';
        feedback.textContent = '👆 试试点击上面蓝窗里的「更多信息」体验真实展开效果';
      }
    }

    moreBtn?.addEventListener('click', () => {
      moreBtn.hidden = true;
      if (details) details.hidden = false;
      if (runBtn) runBtn.hidden = false;
      if (feedback) {
        feedback.className = 'sim-feedback-note';
        feedback.textContent = '👏 展开啦！现在点下面绿框里的「仍要运行」完成放行体验';
      }
    });

    runBtn?.addEventListener('click', () => {
      if (feedback) {
        feedback.className = 'sim-feedback-note is-success';
        feedback.textContent = '🎉 放行成功！真实电脑上就这样点两下，以后再也不会拦您。';
      }
      showToast('真实 Windows 电脑上就这么点两下即可永久放行');
    });

    resetBtn?.addEventListener('click', resetWinSim);

    document.getElementById('copyMacCmdBtn')?.addEventListener('click', () => {
      const cmd = document.getElementById('macXattrCmd')?.textContent?.trim() || '';
      copyText(cmd, '已复制 macOS 放行命令，粘贴到终端回车即可');
    });
  }

  /* ==================== 灯箱 ==================== */
  function openLightbox(src, title) {
    const lb = document.getElementById('lightbox');
    const img = document.getElementById('lightboxImg');
    const titleEl = document.getElementById('lightboxTitle');
    const linkEl = document.getElementById('lightboxOriginLink');
    if (!lb || !img) return;
    img.src = src;
    if (titleEl) titleEl.textContent = title || '图片预览';
    if (linkEl) linkEl.href = src;
    lb.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeLightbox() {
    const lb = document.getElementById('lightbox');
    const img = document.getElementById('lightboxImg');
    if (!lb) return;
    lb.hidden = true;
    if (img) img.removeAttribute('src');
    document.body.style.overflow = '';
  }

  function initLightbox() {
    document.querySelectorAll('[data-lightbox-src]').forEach((trigger) => {
      trigger.addEventListener('click', () => {
        openLightbox(
          trigger.getAttribute('data-lightbox-src') || '',
          trigger.getAttribute('data-lightbox-title') || ''
        );
      });
    });
    document.getElementById('lightboxBackdrop')?.addEventListener('click', closeLightbox);
    document.getElementById('lightboxCloseBtn')?.addEventListener('click', closeLightbox);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeLightbox();
        closeMobileDlModal();
      }
    });
  }

  /* ==================== 反馈收集（C5：去默认好评偏差 + 标签智能联动感受） ==================== */
  async function loadFeedbackStats() {
    const totalEl = document.getElementById('statTotalFeedback');
    const recentEl = document.getElementById('statRecentFeedback');
    const base = resolveCampusBase();
    if (!base) {
      if (totalEl) totalEl.textContent = '首批';
      if (recentEl) recentEl.textContent = '直通';
      return;
    }
    try {
      const data = await fetchJsonWithTimeout(`${base}/api/apps/trip-expense/feedback/stats`, 3500);
      if (data && data.ok) {
        state.apiAvailable = true;
        if (totalEl) totalEl.textContent = `${data.total}`;
        if (recentEl) recentEl.textContent = `${data.recent7d}`;
      }
    } catch {
      if (totalEl) totalEl.textContent = '首批';
      if (recentEl) recentEl.textContent = '直通';
    }
  }

  const TAG_SENTIMENT_MAP = {
    '发票识别有误差': 'bug',
    '首次打开被系统拦截': 'bug',
    '住宿标准/补助核算疑问': 'bug',
    '打印或表格排版问题': 'bug',
    '3分钟出单很省事': 'love',
    '希望支持更多票种或场景': 'idea',
  };

  function initFeedbackForm() {
    const form = document.getElementById('feedbackForm');
    const resultBox = document.getElementById('feedbackResultBox');
    const submitBtn = document.getElementById('submitFeedbackBtn');
    const sentimentGrid = document.getElementById('sentimentGrid');
    if (!form) return;

    let userTouchedSentiment = false;

    form.querySelectorAll('input[name="sentiment"]').forEach((radio) => {
      radio.addEventListener('change', () => {
        userTouchedSentiment = true;
        sentimentGrid?.classList.remove('needs-choice');
      });
    });

    function autoSelectSentiment(sentimentVal) {
      if (!sentimentVal) return;
      const target = form.querySelector(`input[name="sentiment"][value="${sentimentVal}"]`);
      if (target) {
        target.checked = true;
        sentimentGrid?.classList.remove('needs-choice');
      }
    }

    document.getElementById('feedbackTagChips')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.tag-chip');
      if (!btn) return;
      const tag = btn.getAttribute('data-tag');
      if (!tag) return;

      let justAdded = false;
      if (state.selectedTags.has(tag)) {
        state.selectedTags.delete(tag);
        btn.classList.remove('is-selected');
      } else {
        state.selectedTags.add(tag);
        btn.classList.add('is-selected');
        justAdded = true;
      }

      if (!userTouchedSentiment) {
        if (justAdded && TAG_SENTIMENT_MAP[tag]) {
          autoSelectSentiment(TAG_SENTIMENT_MAP[tag]);
        } else if (state.selectedTags.size > 0) {
          // 优先问题 > 建议 > 好评
          const mapped = Array.from(state.selectedTags)
            .map((t) => TAG_SENTIMENT_MAP[t])
            .filter(Boolean);
          const pick = mapped.includes('bug')
            ? 'bug'
            : mapped.includes('idea')
            ? 'idea'
            : mapped[0];
          autoSelectSentiment(pick);
        }
      }
    });

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const sentiment = String(fd.get('sentiment') || '').trim();
      const comment = String(fd.get('comment') || '').trim();
      const os = String(fd.get('os') || '');
      const department = String(fd.get('department') || '').trim();
      const contact = String(fd.get('contact') || '').trim();
      const tags = Array.from(state.selectedTags);

      if (!sentiment) {
        sentimentGrid?.classList.add('needs-choice');
        showToast('请先点选一项整体使用感受哦～');
        sentimentGrid?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }

      if (!comment && tags.length === 0) {
        showToast('请至少点选一个标签或写一句简单感受哦～');
        document.getElementById('fbComment')?.focus();
        return;
      }

      const payload = {
        sentiment,
        tags,
        comment,
        os,
        version: state.latestTag,
        department,
        contact,
      };

      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.textContent = '提交中…';
      }

      const base = resolveCampusBase();
      let saved = false;
      let receiptId = '';

      if (base) {
        try {
          const res = await fetch(`${base}/api/apps/trip-expense/feedback`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          const data = await res.json();
          if (res.ok && data.ok) {
            saved = true;
            receiptId = data.id || '';
          }
        } catch {
          saved = false;
        }
      }

      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = '提交真实反馈';
      }
      if (!resultBox) return;
      resultBox.hidden = false;

      if (saved) {
        resultBox.className = 'feedback-result-box';
        resultBox.innerHTML = `
          <strong>✅ 已收到您的真实反馈！${
            receiptId ? `（编号：<code>${escapeHtml(receiptId)}</code>）` : ''
          }</strong>
          <div style="margin-top:4px;">教育技术与信息中心已收录，感谢您帮助打磨校内工具！</div>
        `;
        form.reset();
        userTouchedSentiment = false;
        state.selectedTags.clear();
        document.querySelectorAll('.tag-chip.is-selected').forEach((el) => {
          el.classList.remove('is-selected');
        });
        loadFeedbackStats();
        showToast('感谢反馈！已提交至校内信息中心');
      } else {
        const summaryText = [
          `【出差报销助手 ${state.latestTag} 真实反馈】`,
          `使用感受：${sentiment}`,
          tags.length ? `标签：${tags.join(' / ')}` : '',
          `电脑系统：${os}`,
          department ? `部门：${department}` : '',
          contact ? `联系方式：${contact}` : '',
          comment ? `具体说明：${comment}` : '',
        ]
          .filter(Boolean)
          .join('\n');

        const issueUrl = `${REPO_URL}/issues/new?title=${encodeURIComponent(
          `[校内反馈 ${state.latestTag}] ${tags[0] || comment.slice(0, 28) || '使用建议'}`
        )}&body=${encodeURIComponent(summaryText)}`;

        resultBox.className = 'feedback-result-box is-fallback';
        resultBox.innerHTML = `
          <strong>📋 当前为离线预览模式，已为您整理好反馈内容：</strong>
          <div class="result-actions">
            <button type="button" class="mini-pill-link" id="copyFallbackFbBtn">📋 一键复制反馈发群里</button>
            <a href="${issueUrl}" target="_blank" rel="noopener noreferrer" class="mini-pill-link">🐙 直达预填好的 GitHub Issue ↗</a>
          </div>
        `;
        document.getElementById('copyFallbackFbBtn')?.addEventListener('click', () => {
          copyText(summaryText, '已复制反馈内容，可直接粘贴发到教职工群');
        });
      }
    });
  }

  /* ==================== 分享与滚入显现 ==================== */
  function initShareButtons() {
    const copyLinkHandler = () => {
      const url = window.location.href.split('#')[0];
      const msg = state.osInfo.isMobile
        ? '已复制链接！发到微信「文件传输助手」在电脑打开即可下载'
        : '已复制推广链接，可直接发给同事或教研室微信群！';
      copyText(`出差报销助手（${state.latestTag}）电脑端下载与上手指引：${url}`, msg);
    };
    document.getElementById('copyDesktopLinkBtn')?.addEventListener('click', copyLinkHandler);
    document.getElementById('handoffCopyBtn')?.addEventListener('click', copyLinkHandler);
    document.getElementById('dockCopyLinkBtn')?.addEventListener('click', copyLinkHandler);

    const copyPromoHandler = () => {
      copyText(buildSharePromoText(), '已复制教职工群推广文案，可直接转发群聊！');
    };
    document.getElementById('copyShareTextBtn')?.addEventListener('click', copyPromoHandler);
    document.getElementById('footerCopyShareBtn')?.addEventListener('click', copyPromoHandler);
  }

  function initReveal() {
    const items = document.querySelectorAll('.reveal');
    if (!('IntersectionObserver' in window)) {
      items.forEach((el) => el.classList.add('is-visible'));
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            io.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.06, rootMargin: '0px 0px -20px 0px' }
    );
    items.forEach((el) => io.observe(el));
  }

  /* ==================== 启动 ==================== */
  function boot() {
    initScrollProgress();
    initEnvironmentHints();
    initMediaStage();
    initMobileDlModal();
    initDownloadInteractions();
    initUnblockInteractions();
    initLightbox();
    initFeedbackForm();
    initShareButtons();
    initReveal();

    // 等首帧排版与字体就绪后精准定位所有滑动滑块
    requestAnimationFrame(refreshAllSegThumbs);
    window.addEventListener('resize', refreshAllSegThumbs, { passive: true });
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(refreshAllSegThumbs);
    }

    loadReleases({ manualRefresh: false, silent: true });
    loadFeedbackStats();

    // 仅定期静默刷新同源校内镜像接口，绝不自动请求 api.github.com
    const mins = Number(CONFIG.clientRefreshMinutes || 10);
    if (mins > 0) {
      setInterval(() => {
        if (document.visibilityState === 'visible') {
          loadReleases({ manualRefresh: false, silent: true });
        }
      }, mins * 60 * 1000);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
