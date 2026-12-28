(function () {
  'use strict';

  const pathMatch = window.location.pathname.match(/^\/apps\/([a-z0-9-]+)/);
  const APP_ID = pathMatch ? pathMatch[1] : new URLSearchParams(window.location.search).get('id') || '';

  const state = {
    app: null,
    releases: null,
    osFilter: /Mac/i.test(navigator.platform || navigator.userAgent) && !/iPhone|iPad/i.test(navigator.userAgent)
      ? 'macos'
      : 'windows',
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(n) {
    const v = Number(n || 0);
    if (!v) return '';
    if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
    return `${(v / 1024 / 1024).toFixed(1)} MB`;
  }

  function showToast(text) {
    const wrap = document.getElementById('toastWrap');
    if (!wrap) return;
    wrap.innerHTML = `<div class="toast-msg">${escapeHtml(text)}</div>`;
    setTimeout(() => {
      wrap.innerHTML = '';
    }, 2600);
  }

  function sendDownloadBeacon(tag, platform, channel) {
    try {
      const payload = JSON.stringify({ tag, platform, channel });
      const url = `/api/apps/${encodeURIComponent(APP_ID)}/metrics/download`;
      if (navigator.sendBeacon) {
        navigator.sendBeacon(url, new Blob([payload], { type: 'application/json' }));
      } else {
        fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: payload, keepalive: true });
      }
    } catch {
      // ignore
    }
  }

  function renderHeaderAndHero(app) {
    document.title = `${app.name} · 黔东南理工职业学院应用软件共创平台`;
    if (app.themeColor) {
      document.documentElement.style.setProperty('--app-accent', app.themeColor);
    }
    document.getElementById('crumbAppName').textContent = app.name;
    document.getElementById('appTitle').textContent = app.name;
    document.getElementById('appSubtitle').textContent = app.subtitle;

    const iconWrap = document.getElementById('appIconWrap');
    if (app.iconUrl) {
      iconWrap.innerHTML = `<img src="${escapeHtml(app.iconUrl)}" alt="${escapeHtml(app.name)} 图标" />`;
    } else {
      iconWrap.innerHTML = `<div class="app-icon-fallback">${escapeHtml(app.name.slice(0, 1))}</div>`;
    }

    const badges = [
      app.certification === 'official'
        ? '<span class="badge-pill">教育技术与信息中心自研</span>'
        : '<span class="badge-pill teal">师生共创 · 官方认证</span>',
      ...(app.badges || []).map((b) => `<span class="badge-pill green">${escapeHtml(b)}</span>`),
    ];
    document.getElementById('appBadgesLine').innerHTML = badges.join('');

    const devItems = [`开发单位 / 作者：${escapeHtml(app.developer)}`];
    if (app.runtime?.latestTag) devItems.push(`当前版本：${escapeHtml(app.runtime.latestTag)}`);
    if (app.distribution?.type === 'github-release' && app.distribution.github) {
      const ghUrl = `https://github.com/${app.distribution.github.owner}/${app.distribution.github.repo}`;
      devItems.push(`<a href="${escapeHtml(ghUrl)}" target="_blank" rel="noopener noreferrer">🐙 GitHub 开源仓库 ↗</a>`);
    }
    document.getElementById('appDevRow').innerHTML = devItems.join(' · ');

    const hlGrid = document.getElementById('highlightsGrid');
    if (Array.isArray(app.highlights) && app.highlights.length > 0) {
      hlGrid.hidden = false;
      hlGrid.innerHTML = app.highlights
        .map((h) => `<div class="hl-chip">✦ ${escapeHtml(h)}</div>`)
        .join('');
    }

    const discEl = document.getElementById('appDisclaimer');
    if (discEl) {
      discEl.textContent = `免责声明：${
        app.disclaimer ||
        '本软件为教育技术与信息中心自研或经认证的校内公益工具，使用结果请以学院相关部门审核为准，并请妥善保管个人数据。'
      }`;
    }
  }

  function renderDistributionDock() {
    const dock = document.getElementById('distDock');
    const app = state.app;
    if (!dock || !app) return;

    const dist = app.distribution || {};

    // 模式 1：Web 在线工具
    if (dist.type === 'web-app') {
      const web = dist.web || {};
      dock.innerHTML = `
        <div class="web-launch-body">
          <div>
            <h3 style="margin:0 0 6px;font-size:21px;">🌐 校内在线直达 · 免下载安装</h3>
            <div style="color:var(--ink-secondary);font-size:15.5px;">${escapeHtml(
              web.networkHint || '浏览器直接打开即可使用'
            )}</div>
          </div>
          <div style="display:flex;gap:12px;flex-wrap:wrap;">
            <a href="${escapeHtml(web.entryUrl)}" target="_blank" rel="noopener noreferrer" class="btn-web-open" id="webLaunchBtn">
              🚀 ${escapeHtml(web.buttonText || '立即打开使用')} ↗
            </a>
            ${
              web.repoUrl
                ? `<a href="${escapeHtml(web.repoUrl)}" target="_blank" rel="noopener noreferrer" class="btn-github" style="height:52px;">🐙 查看源码 ↗</a>`
                : ''
            }
          </div>
        </div>
      `;
      document.getElementById('webLaunchBtn')?.addEventListener('click', () => {
        sendDownloadBeacon(web.version || 'web', 'web', 'web');
      });
      return;
    }

    // 模式 2：校内本地上传安装包
    if (dist.type === 'local-file') {
      const local = dist.local || {};
      const files = Array.isArray(local.files) ? local.files : [];
      dock.innerHTML = `
        <div class="dist-bar">
          <strong style="font-size:18px;">⚡ 校内高速直下 · ${escapeHtml(local.version || 'v1.0.0')}</strong>
          <span style="color:var(--ink-muted);font-size:14px;">由教育技术与信息中心托管发布</span>
        </div>
        <div class="dl-cards">
          ${
            files.length === 0
              ? '<div class="loading-box" style="grid-column:1/-1;">管理员尚未上传安装包文件。</div>'
              : files
                  .map(
                    (f, idx) => `
                  <article class="dl-card ${idx === 0 ? 'is-primary' : ''}">
                    <div class="dl-card-head">
                      <h3>${escapeHtml(f.label || f.name)}</h3>
                      <span style="font-family:var(--font-mono);font-size:13px;color:var(--ink-muted);">${escapeHtml(
                        formatBytes(f.size)
                      )}</span>
                    </div>
                    <p class="dl-card-desc">${escapeHtml(f.desc || f.name)}</p>
                    ${
                      f.sha256
                        ? `<div class="dl-sha-row">
                             <span class="dl-sha-text" title="${escapeHtml(f.sha256)}">SHA-256: ${escapeHtml(
                             f.sha256.slice(0, 16)
                           )}…</span>
                             <button type="button" class="btn-copy-sha" data-copy-sha="${escapeHtml(f.sha256)}">复制 SHA-256</button>
                           </div>`
                        : ''
                    }
                    <div class="dl-btns" style="grid-template-columns:1fr;">
                      <a href="${escapeHtml(f.url)}" download="${escapeHtml(f.name || '')}" class="btn-campus" data-dl-local="${escapeHtml(f.os || 'other')}">
                        ⚡ 校内高速下载
                      </a>
                    </div>
                  </article>`
                  )
                  .join('')
          }
        </div>
      `;
      dock.querySelectorAll('[data-dl-local]').forEach((a) => {
        a.addEventListener('click', () => {
          sendDownloadBeacon(local.version || 'local', a.getAttribute('data-dl-local') || 'other', 'campus');
        });
      });
      dock.querySelectorAll('[data-copy-sha]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const val = btn.getAttribute('data-copy-sha') || '';
          try {
            await navigator.clipboard.writeText(val);
            showToast('已复制 SHA-256 校验值');
          } catch {
            showToast(`SHA-256: ${val}`);
          }
        });
      });
      return;
    }

    // 模式 3：GitHub 开源自动定时镜像（双通道）
    const latest = state.releases?.releases?.[0];
    if (!latest) {
      const gh = dist.github || {};
      const ghRelUrl = `https://github.com/${gh.owner}/${gh.repo}/releases/latest`;
      dock.innerHTML = `
        <div class="web-launch-body">
          <div>
            <h3 style="margin:0 0 6px;font-size:20px;">⏳ 校内镜像正在首次同步 GitHub 最新版本…</h3>
            <div style="color:var(--ink-muted);font-size:15px;">通常 1~2 分钟即可完成，也可先直达 GitHub 官方发布页下载。</div>
          </div>
          <a href="${escapeHtml(ghRelUrl)}" target="_blank" rel="noopener noreferrer" class="btn-web-open">
            🐙 前往 GitHub Releases ↗
          </a>
        </div>
      `;
      return;
    }

    const installers = (latest.assets || []).filter((a) => a.platform !== 'checksums');
    const checksumAsset = (latest.assets || []).find((a) => a.platform === 'checksums');
    const osList = Array.from(new Set(installers.map((a) => a.os))).filter((o) => o && o !== 'other');
    if (osList.length > 0 && !osList.includes(state.osFilter)) {
      state.osFilter = osList[0];
    }

    const shown =
      osList.length > 1
        ? installers.filter((a) => a.os === state.osFilter)
        : installers;

    const OS_NAMES = { windows: '🪟 Windows 电脑', macos: '🍎 macOS 苹果电脑', linux: '🐧 Linux', android: '📱 Android' };

    dock.innerHTML = `
      <div class="dist-bar">
        <div class="os-tabs" id="tplOsTabs">
          ${osList
            .map(
              (os) => `
              <button type="button" class="os-tab ${os === state.osFilter ? 'is-active' : ''}" data-tpl-os="${escapeHtml(
                os
              )}">${OS_NAMES[os] || escapeHtml(os)}</button>`
            )
            .join('')}
        </div>
        <div class="dist-status">
          <strong>最新版本：${escapeHtml(latest.tag)}</strong>
          <span class="badge-pill green">${
            shown.some((a) => a.campusReady) ? '⚡ 校内高速镜像已就绪' : '🐙 GitHub 官方源可用'
          }</span>
        </div>
      </div>
      <div class="dl-cards">
        ${shown
          .map(
            (a, idx) => `
          <article class="dl-card ${idx === 0 ? 'is-primary' : ''}">
            <div class="dl-card-head">
              <h3>${escapeHtml(a.label)}</h3>
              <span style="font-family:var(--font-mono);font-size:13.5px;color:var(--ink-muted);">${escapeHtml(
                formatBytes(a.size)
              )}</span>
            </div>
            <p class="dl-card-desc">${escapeHtml(a.desc || a.name)}</p>
            ${
              a.sha256
                ? `<div class="dl-sha-row">
                     <span class="dl-sha-text" title="${escapeHtml(a.sha256)}">SHA-256: ${escapeHtml(
                     a.sha256.slice(0, 16)
                   )}…</span>
                     <button type="button" class="btn-copy-sha" data-copy-sha="${escapeHtml(a.sha256)}">复制 SHA-256</button>
                   </div>`
                : ''
            }
            <div class="dl-btns">
              <a
                href="${escapeHtml(a.campusUrl)}"
                download="${escapeHtml(a.name || '')}"
                class="btn-campus ${a.campusReady ? '' : 'is-pending'}"
              >${a.campusReady ? '⚡ 校内高速下载' : '⚡ 校内同步中'}</a>
              <a
                href="${escapeHtml(a.githubUrl)}"
                target="_blank"
                rel="noopener noreferrer"
                class="btn-github"
                data-gh-dl="${escapeHtml(a.platform)}"
              >🐙 GitHub 下载</a>
            </div>
          </article>`
          )
          .join('')}
      </div>
      <div class="dist-foot">
        <span>每 ${escapeHtml(state.releases.syncIntervalMinutes || 15)} 分钟自动与 GitHub 保持一致并校验 SHA-256</span>
        <div style="display:flex;gap:14px;flex-wrap:wrap;">
          ${
            checksumAsset
              ? `<a href="${escapeHtml(checksumAsset.campusUrl || checksumAsset.githubUrl)}" target="_blank" rel="noopener noreferrer">🔐 下载 SHA256SUMS.txt</a>`
              : ''
          }
          <a href="${escapeHtml(latest.htmlUrl)}" target="_blank" rel="noopener noreferrer">查看 Release 更新日志 ↗</a>
        </div>
      </div>
    `;

    dock.querySelectorAll('[data-tpl-os]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.osFilter = btn.getAttribute('data-tpl-os');
        renderDistributionDock();
      });
    });

    dock.querySelectorAll('[data-gh-dl]').forEach((a) => {
      a.addEventListener('click', () => {
        sendDownloadBeacon(latest.tag, a.getAttribute('data-gh-dl'), 'github');
      });
    });

    dock.querySelectorAll('[data-copy-sha]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const val = btn.getAttribute('data-copy-sha') || '';
        try {
          await navigator.clipboard.writeText(val);
          showToast('已复制 SHA-256 校验值');
        } catch {
          showToast(`SHA-256: ${val}`);
        }
      });
    });
  }

  function renderMediaAndSteps(app) {
    const media = app.media || {};
    const items = [];
    if (media.videoUrl) items.push({ key: 'video', label: '🎬 演示视频', url: media.videoUrl, cover: media.videoCoverUrl });
    if (media.posterUrl) items.push({ key: 'poster', label: '📄 一页纸海报', url: media.posterUrl });
    if (media.screenshotUrl) items.push({ key: 'screenshot', label: '🖥️ 实机界面', url: media.screenshotUrl });

    if (items.length > 0) {
      const sec = document.getElementById('mediaSection');
      const tabs = document.getElementById('mediaTabs');
      const stage = document.getElementById('mediaStage');
      sec.hidden = false;

      const showMedia = (key) => {
        const hit = items.find((i) => i.key === key) || items[0];
        tabs.querySelectorAll('.media-tab-btn').forEach((b) => {
          b.classList.toggle('is-active', b.getAttribute('data-mkey') === hit.key);
        });
        if (hit.key === 'video') {
          stage.innerHTML = `<video controls playsinline preload="metadata" ${
            hit.cover ? `poster="${escapeHtml(hit.cover)}"` : ''
          }><source src="${escapeHtml(hit.url)}" type="video/mp4" /></video>`;
        } else {
          stage.innerHTML = `<img src="${escapeHtml(hit.url)}" alt="${escapeHtml(hit.label)}" data-zoom-img="${escapeHtml(
            hit.url
          )}" />`;
          stage.querySelector('[data-zoom-img]')?.addEventListener('click', () => openLightbox(hit.url));
        }
      };

      tabs.innerHTML = items
        .map(
          (it, idx) =>
            `<button type="button" class="media-tab-btn ${idx === 0 ? 'is-active' : ''}" data-mkey="${it.key}">${it.label}</button>`
        )
        .join('');
      tabs.addEventListener('click', (e) => {
        const btn = e.target.closest('.media-tab-btn');
        if (btn) showMedia(btn.getAttribute('data-mkey'));
      });
      showMedia(items[0].key);
    }

    if (Array.isArray(app.steps) && app.steps.length > 0) {
      const sec = document.getElementById('stepsSection');
      const grid = document.getElementById('stepsGrid');
      sec.hidden = false;
      grid.innerHTML = app.steps
        .map(
          (s, i) => `
          <article class="step-card">
            <span class="step-num">${String(i + 1).padStart(2, '0')}</span>
            <h3>${escapeHtml(s.title)}</h3>
            <p>${escapeHtml(s.desc)}</p>
          </article>`
        )
        .join('');
    }

    if (app.unblockGuide?.enabled) {
      document.getElementById('unblockSection').hidden = false;
      const macCli = document.getElementById('tplMacCli');
      if (macCli && app.unblockGuide.macAppName) {
        macCli.textContent = `xattr -cr /Applications/${app.unblockGuide.macAppName}`;
      }
    }
  }

  function openLightbox(src) {
    const lb = document.getElementById('tplLightbox');
    const img = document.getElementById('tplLbImg');
    if (!lb || !img) return;
    img.src = src;
    lb.hidden = false;
  }

  function bindStaticInteractions() {
    document.getElementById('copyPageUrlBtn')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(window.location.href);
        showToast('已复制本软件网址，发到微信「文件传输助手」在电脑打开即可！');
      } catch {
        showToast('请手动复制浏览器地址栏链接');
      }
    });

    document.getElementById('unblockTabs')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.ub-tab');
      if (!btn) return;
      const key = btn.getAttribute('data-ub');
      document.querySelectorAll('.ub-tab').forEach((b) => b.classList.toggle('is-active', b === btn));
      document.querySelectorAll('[data-ub-panel]').forEach((p) => {
        p.hidden = p.getAttribute('data-ub-panel') !== key;
      });
    });

    document.getElementById('tplWinMoreBtn')?.addEventListener('click', () => {
      document.getElementById('tplWinExpanded').hidden = false;
      document.getElementById('tplWinRunBtn').hidden = false;
    });
    document.getElementById('tplWinRunBtn')?.addEventListener('click', () => {
      showToast('🎉 放行成功！真实电脑上就这样点两下即可永久放行');
    });

    const closeLb = () => {
      const lb = document.getElementById('tplLightbox');
      const img = document.getElementById('tplLbImg');
      if (lb) lb.hidden = true;
      if (img) img.removeAttribute('src');
    };
    document.getElementById('tplLbBg')?.addEventListener('click', closeLb);
    document.getElementById('tplLbClose')?.addEventListener('click', closeLb);

    // 反馈提交
    document.getElementById('tplFeedbackForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.currentTarget;
      const sentiment = form.querySelector('input[name="sentiment"]:checked')?.value || 'love';
      const comment = document.getElementById('tplFbComment').value.trim();
      const os = document.getElementById('tplFbOs').value;
      const department = document.getElementById('tplFbDept').value.trim();
      const contact = document.getElementById('tplFbContact').value.trim();
      const msgEl = document.getElementById('tplFbMsg');

      if (!comment) {
        showToast('请简单写一句您的使用体验或建议哦～');
        return;
      }

      const btn = document.getElementById('tplFbSubmitBtn');
      btn.disabled = true;
      try {
        const res = await fetch(`/api/apps/${encodeURIComponent(APP_ID)}/feedback`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            sentiment,
            comment,
            os,
            version: state.app?.runtime?.latestTag || '',
            department,
            contact,
          }),
        });
        const data = await res.json();
        if (res.ok && data.ok) {
          msgEl.textContent = `✅ 反馈已收到（编号 ${data.id}），感谢支持！`;
          form.reset();
          loadFeedbackStats();
        } else {
          msgEl.textContent = `⚠️ ${data.error || '提交失败'}`;
        }
      } catch {
        msgEl.textContent = '⚠️ 网络连接异常，请稍后重试';
      } finally {
        btn.disabled = false;
      }
    });
  }

  async function loadFeedbackStats() {
    try {
      const res = await fetch(`/api/apps/${encodeURIComponent(APP_ID)}/feedback/stats`, {
        cache: 'no-store',
      });
      const data = await res.json();
      if (data.ok) {
        document.getElementById('fbStatsPill').textContent = `已收 ${data.total} 条真实反馈`;
      }
    } catch {
      // ignore
    }
  }

  async function boot() {
    bindStaticInteractions();
    if (!APP_ID) {
      document.getElementById('appTitle').textContent = '未指定软件 ID';
      return;
    }
    try {
      const res = await fetch(`/api/apps/${encodeURIComponent(APP_ID)}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        document.getElementById('appTitle').textContent = data.error || '未找到该软件';
        return;
      }
      state.app = data.app;
      state.releases = data.releases;
      renderHeaderAndHero(data.app);
      renderDistributionDock();
      renderMediaAndSteps(data.app);
      loadFeedbackStats();
    } catch {
      document.getElementById('appTitle').textContent = '加载失败，请刷新重试';
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
