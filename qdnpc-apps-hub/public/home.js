(function () {
  'use strict';

  const PLATFORM_LABELS = {
    windows: '🪟 Windows',
    macos: '🍎 macOS',
    linux: '🐧 Linux',
    web: '🌐 Web 在线',
    android: '📱 Android',
    ios: '📱 iOS',
  };

  const state = {
    site: null,
    apps: [],
    category: 'all',
    cert: 'all',
    query: '',
    page: 1,
    pageSize: 6,
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function initScrollProgress() {
    const bar = document.getElementById('scrollProgressBar');
    if (!bar) return;
    let ticking = false;
    const update = () => {
      const doc = document.documentElement;
      const top = window.scrollY || doc.scrollTop || 0;
      const max = Math.max(1, doc.scrollHeight - window.innerHeight);
      bar.style.width = `${Math.min(100, Math.max(0, (top / max) * 100)).toFixed(1)}%`;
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
      { threshold: 0.06, rootMargin: '0px 0px -16px 0px' }
    );
    items.forEach((el) => io.observe(el));
  }

  function bindCardSpotlightGlow(rootEl) {
    if (!rootEl) return;
    rootEl.querySelectorAll('.spotlight-stage, .app-card').forEach((card) => {
      card.addEventListener('pointermove', (e) => {
        const rect = card.getBoundingClientRect();
        const x = ((e.clientX - rect.left) / rect.width) * 100;
        const y = ((e.clientY - rect.top) / rect.height) * 100;
        card.style.setProperty('--mx', `${x.toFixed(1)}%`);
        card.style.setProperty('--my', `${y.toFixed(1)}%`);
      });
    });
  }

  function renderAppIcon(app, sizeClass = 'app-icon-lg') {
    if (app.iconUrl) {
      return `<img src="${escapeHtml(app.iconUrl)}" alt="${escapeHtml(app.name)} 图标" class="${sizeClass}" loading="lazy" />`;
    }
    const ch = escapeHtml((app.name || 'A').slice(0, 1));
    return `<div class="${sizeClass} app-icon-fallback" style="background:linear-gradient(135deg,${escapeHtml(
      app.themeColor || '#0A62C4'
    )},#003a8c)">${ch}</div>`;
  }

  function renderStatusPill(app) {
    if (app.distribution?.type === 'github-release') {
      if (app.runtime?.campusReady) {
        const ready = app.runtime.readyCount || 0;
        const total = app.runtime.totalCount || 0;
        if (app.runtime.syncing && total > 0 && ready < total) {
          return `<span class="status-green-pill">校内镜像同步中 ${ready}/${total}</span>`;
        }
        return '<span class="status-green-pill">校内高速镜像就绪</span>';
      }
      if (app.runtime?.syncing) {
        return '<span class="ver-badge">正在同步镜像…</span>';
      }
      return '<span class="ver-badge">GitHub 开源</span>';
    }
    if (app.distribution?.type === 'local-file') {
      return '<span class="status-green-pill">校内高速直下</span>';
    }
    return '<span class="status-green-pill">在线直达</span>';
  }

  function formatPlatformsText(app) {
    return (app.platforms || []).map((p) => PLATFORM_LABELS[p] || p).join(' · ');
  }

  function matchesQuery(app, queryStr) {
    const q = String(queryStr || '').trim().toLowerCase();
    if (!q) return true;
    const hay = [
      app.name,
      app.enName,
      app.subtitle,
      app.developer,
      ...(app.badges || []),
      ...(app.highlights || []),
    ]
      .join(' ')
      .toLowerCase();
    return hay.includes(q);
  }

  function getFilteredApps(overrides = {}) {
    const category = overrides.category ?? state.category;
    const cert = overrides.cert ?? state.cert;
    const query = overrides.query ?? state.query;
    return state.apps.filter((app) => {
      if (category !== 'all' && app.category !== category) return false;
      if (cert !== 'all' && app.certification !== cert) return false;
      if (!matchesQuery(app, query)) return false;
      return true;
    });
  }

  function getCategoryLabel(catId) {
    if (catId === 'all') return '全部应用';
    const found = (state.site?.categories || []).find((c) => c.id === catId);
    return found ? found.label : catId;
  }

  function getCertLabel(certId) {
    if (certId === 'official') return '信息中心自研';
    if (certId === 'certified') return '师生共创';
    return '全部来源';
  }

  function updateFilterCounts() {
    // 各分类数量（随当前搜索词与研发来源同步更新）
    document.querySelectorAll('#categoryPills .seg-btn').forEach((btn) => {
      const cat = btn.getAttribute('data-cat') || 'all';
      const count = getFilteredApps({ category: cat, cert: state.cert }).length;
      const numEl = btn.querySelector('.seg-num');
      if (numEl) numEl.textContent = String(count);
    });

    // 各来源数量（随当前分类与搜索词同步更新）
    ['all', 'official', 'certified'].forEach((cert) => {
      const count = getFilteredApps({ category: state.category, cert }).length;
      const numEl = document.querySelector(`[data-cert-count="${cert}"]`);
      if (numEl) numEl.textContent = String(count);
    });
  }

  function renderSpotlight(app) {
    const previewImg = app.media?.screenshotUrl || app.media?.posterUrl || app.media?.videoCoverUrl;
    const specs = (app.badges || [])
      .slice(0, 4)
      .map((b) => `<span class="clean-spec">${escapeHtml(b)}</span>`)
      .join('');
    const ctaText =
      app.distribution?.type === 'web-app' ? '进入详情并打开 →' : '进入专属页并下载 →';

    return `
      <a href="${escapeHtml(app.detailUrl)}" class="spotlight-stage">
        <div class="spotlight-copy">
          <div class="spotlight-head">
            ${renderAppIcon(app, 'app-icon-xl')}
            <div class="spotlight-head-meta">
              <div class="tag-row-clean">
                <span class="rec-badge">★ 推荐</span>
                ${
                  app.runtime?.latestTag
                    ? `<span class="ver-badge">${escapeHtml(app.runtime.latestTag)}</span>`
                    : ''
                }
                ${renderStatusPill(app)}
              </div>
              <h3 class="spotlight-name">${escapeHtml(app.name)}</h3>
            </div>
          </div>

          <p class="spotlight-desc">${escapeHtml(app.subtitle)}</p>

          ${specs ? `<div class="clean-spec-list">${specs}</div>` : ''}

          <div class="spotlight-cta-row">
            <span class="btn-dark-pill">${ctaText}</span>
            <span class="spotlight-meta-foot">
              ${escapeHtml(app.developer)} · ${escapeHtml(formatPlatformsText(app))}
            </span>
          </div>
        </div>

        ${
          previewImg
            ? `
          <div class="spotlight-mockup">
            <div class="mockup-chrome" aria-hidden="true">
              <span class="chrome-dot"></span>
              <span class="chrome-dot"></span>
              <span class="chrome-dot"></span>
              <span class="chrome-title">${escapeHtml(app.name)} · 实机界面预览</span>
            </div>
            <img src="${escapeHtml(previewImg)}" alt="${escapeHtml(app.name)} 界面预览" loading="lazy" />
          </div>`
            : ''
        }
      </a>
    `;
  }

  function renderAppCard(app) {
    const previewImg = app.media?.screenshotUrl || app.media?.videoCoverUrl || app.media?.posterUrl;
    const certHtml =
      app.certification === 'official'
        ? '<span class="cert-inline-official">教育技术与信息中心自研</span>'
        : '<span class="cert-inline-certified">师生共创 · 官方认证</span>';

    return `
      <a href="${escapeHtml(app.detailUrl)}" class="app-card">
        <div class="app-card-top">
          ${renderAppIcon(app, 'app-icon-lg')}
          <div class="app-card-head-info">
            <h3 class="app-card-name">${escapeHtml(app.name)}</h3>
            <div class="app-card-meta-line">
              ${certHtml}
              ${
                app.runtime?.latestTag
                  ? `<span class="ver-badge">${escapeHtml(app.runtime.latestTag)}</span>`
                  : ''
              }
              ${renderStatusPill(app)}
            </div>
          </div>
        </div>

        <p class="app-card-desc">${escapeHtml(app.subtitle)}</p>

        ${
          previewImg
            ? `<div class="app-card-preview"><img src="${escapeHtml(previewImg)}" alt="${escapeHtml(
                app.name
              )} 预览" loading="lazy" /></div>`
            : ''
        }

        <div class="app-card-foot">
          <div class="card-foot-left">
            <span>${escapeHtml(app.developer)}</span>
            <span>·</span>
            <span>${escapeHtml(formatPlatformsText(app))}</span>
          </div>
          <span class="card-enter-pill">
            ${app.distribution?.type === 'web-app' ? '进入使用 →' : '查看与下载 →'}
          </span>
        </div>
      </a>
    `;
  }

  function buildPageNumbers(current, total) {
    if (total <= 7) {
      return Array.from({ length: total }, (_, i) => i + 1);
    }
    const pages = [1];
    if (current > 3) pages.push('…');
    const start = Math.max(2, current - 1);
    const end = Math.min(total - 1, current + 1);
    for (let p = start; p <= end; p += 1) pages.push(p);
    if (current < total - 2) pages.push('…');
    pages.push(total);
    return pages;
  }

  function renderPagination(totalPages, totalGridItems, startIdx, shownCount, hasSpotlight) {
    const nav = document.getElementById('appsPagination');
    if (!nav) return;
    const totalAllCount = hasSpotlight ? totalGridItems + 1 : totalGridItems;
    if (totalAllCount === 0) {
      nav.hidden = true;
      nav.innerHTML = '';
      return;
    }

    const pages = buildPageNumbers(state.page, totalPages);
    const pageButtons = pages
      .map((p) => {
        if (p === '…') {
          return '<span class="page-ellipsis" aria-hidden="true">…</span>';
        }
        return `<button type="button" class="page-btn ${p === state.page ? 'is-active' : ''}" data-page="${p}" ${
          p === state.page ? 'aria-current="page"' : ''
        }>${p}</button>`;
      })
      .join('');

    let rangeText = `共 <strong>${totalAllCount}</strong> 款应用`;
    if (hasSpotlight && state.page === 1) {
      rangeText =
        shownCount > 0
          ? `含顶部推荐 1 款 + 列表第 1–${shownCount} 款，共 <strong>${totalAllCount}</strong> 款`
          : `共 <strong>${totalAllCount}</strong> 款应用`;
    } else if (shownCount > 0) {
      const from = startIdx + 1 + (hasSpotlight ? 1 : 0);
      const to = startIdx + shownCount + (hasSpotlight ? 1 : 0);
      rangeText = `显示第 ${from}–${to} 款，共 <strong>${totalAllCount}</strong> 款`;
    }

    nav.hidden = false;
    nav.innerHTML = `
      <div class="pagination-info">
        第 <strong>${state.page}</strong> / ${totalPages} 页 · ${rangeText}
      </div>
      <div class="pagination-controls">
        <button type="button" class="page-btn" data-page="${state.page - 1}" ${state.page <= 1 ? 'disabled' : ''}>
          ‹ 上一页
        </button>
        ${pageButtons}
        <button type="button" class="page-btn" data-page="${state.page + 1}" ${
          state.page >= totalPages ? 'disabled' : ''
        }>
          下一页 ›
        </button>
        <label class="page-size-group">
          <span>每页</span>
          <select class="page-size-select" id="pageSizeSelect" aria-label="每页显示数量">
            <option value="6" ${state.pageSize === 6 ? 'selected' : ''}>6 款</option>
            <option value="12" ${state.pageSize === 12 ? 'selected' : ''}>12 款</option>
          </select>
        </label>
      </div>
    `;
  }

  function renderApps() {
    updateFilterCounts();
    const filtered = getFilteredApps();
    const spotlightWrap = document.getElementById('featuredSpotlightWrap');
    const grid = document.getElementById('appsGrid');
    const emptyState = document.getElementById('emptyState');
    const countBadge = document.getElementById('resultCountBadge');
    const heroCountPill = document.getElementById('heroCountPill');
    const headingEl = document.getElementById('sectionHeading');
    const inlineResetBtn = document.getElementById('inlineResetBtn');

    const hasActiveFilter =
      state.category !== 'all' || state.cert !== 'all' || Boolean(state.query.trim());

    if (headingEl) {
      const parts = [getCategoryLabel(state.category)];
      if (state.cert !== 'all') parts.push(getCertLabel(state.cert));
      if (state.query.trim()) parts.push(`搜索「${state.query.trim()}」`);
      headingEl.textContent = parts.join(' · ');
    }
    if (inlineResetBtn) {
      inlineResetBtn.hidden = !hasActiveFilter;
    }
    if (countBadge) countBadge.textContent = `共 ${filtered.length} 款`;
    if (heroCountPill) {
      heroCountPill.textContent = `已认证上架 ${state.apps.length} 款 · 校内高速镜像`;
    }

    if (filtered.length === 0) {
      if (spotlightWrap) spotlightWrap.innerHTML = '';
      if (grid) grid.innerHTML = '';
      if (emptyState) emptyState.hidden = false;
      renderPagination(0, 0, 0, 0, false);
      return;
    }

    if (emptyState) emptyState.hidden = true;

    const isDefaultAll = !hasActiveFilter;
    const spotlightApp = isDefaultAll ? filtered.find((a) => a.featured) || filtered[0] : null;
    const restApps = spotlightApp ? filtered.filter((a) => a.id !== spotlightApp.id) : filtered;

    const totalPages = Math.max(1, Math.ceil(restApps.length / state.pageSize));
    if (state.page > totalPages) state.page = totalPages;
    if (state.page < 1) state.page = 1;

    const startIdx = (state.page - 1) * state.pageSize;
    const pageApps = restApps.slice(startIdx, startIdx + state.pageSize);

    if (spotlightWrap) {
      spotlightWrap.innerHTML = spotlightApp && state.page === 1 ? renderSpotlight(spotlightApp) : '';
      bindCardSpotlightGlow(spotlightWrap);
    }
    if (grid) {
      grid.innerHTML = pageApps.map(renderAppCard).join('');
      bindCardSpotlightGlow(grid);
    }

    renderPagination(totalPages, restApps.length, startIdx, pageApps.length, Boolean(spotlightApp));
  }

  function renderSiteConfig(site) {
    if (!site) return;
    state.site = site;
    const catWrap = document.getElementById('categoryPills');
    if (catWrap && Array.isArray(site.categories)) {
      catWrap.innerHTML = site.categories
        .map(
          (c, i) => `
          <button type="button" class="seg-btn ${i === 0 ? 'is-active' : ''}" data-cat="${escapeHtml(c.id)}">
            <span>${escapeHtml(c.label)}</span>
            <span class="seg-num">0</span>
          </button>`
        )
        .join('');
    }

    const sub = site.submissionGuide || {};
    const modalTitle = document.getElementById('modalTitle');
    const modalSummary = document.getElementById('modalSummary');
    const modalReqList = document.getElementById('modalReqList');
    const modalContact = document.getElementById('modalContact');

    if (modalTitle && sub.title) modalTitle.textContent = sub.title;
    if (modalSummary && sub.summary) modalSummary.textContent = sub.summary;
    if (modalReqList && Array.isArray(sub.requirements)) {
      modalReqList.innerHTML = sub.requirements.map((r) => `<li>${escapeHtml(r)}</li>`).join('');
    }
    if (modalContact && sub.contact) modalContact.textContent = sub.contact;
    if (site.defaultDisclaimer) {
      const fd = document.getElementById('footerDisclaimer');
      if (fd) fd.textContent = `免责声明：${site.defaultDisclaimer}`;
    }
  }

  function bindEvents() {
    const input = document.getElementById('appSearchInput');
    const clearBtn = document.getElementById('searchClearBtn');

    const resetAllFilters = () => {
      state.category = 'all';
      state.cert = 'all';
      state.query = '';
      state.page = 1;
      if (input) input.value = '';
      if (clearBtn) clearBtn.hidden = true;
      document.querySelectorAll('#categoryPills .seg-btn').forEach((b, i) => b.classList.toggle('is-active', i === 0));
      document.querySelectorAll('.src-chip').forEach((b, i) => b.classList.toggle('is-active', i === 0));
      renderApps();
    };

    document.getElementById('categoryPills')?.addEventListener('click', (e) => {
      const btn = e.target.closest('.seg-btn');
      if (!btn) return;
      state.category = btn.getAttribute('data-cat') || 'all';
      state.page = 1;
      document.querySelectorAll('#categoryPills .seg-btn').forEach((b) => {
        b.classList.toggle('is-active', b === btn);
      });
      renderApps();
    });

    document.querySelectorAll('.src-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.cert = btn.getAttribute('data-cert') || 'all';
        state.page = 1;
        document.querySelectorAll('.src-chip').forEach((b) => b.classList.toggle('is-active', b === btn));
        renderApps();
      });
    });

    if (input) {
      input.addEventListener('input', () => {
        state.query = input.value;
        state.page = 1;
        if (clearBtn) clearBtn.hidden = !input.value;
        renderApps();
      });
    }
    clearBtn?.addEventListener('click', () => {
      if (input) input.value = '';
      state.query = '';
      state.page = 1;
      clearBtn.hidden = true;
      renderApps();
      input?.focus();
    });

    document.getElementById('searchFocusBtn')?.addEventListener('click', () => {
      if (input) {
        state.query = input.value;
        state.page = 1;
        renderApps();
        document.querySelector('.apps-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });

    const pagNav = document.getElementById('appsPagination');
    pagNav?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-page]');
      if (!btn || btn.disabled) return;
      const targetPage = Number.parseInt(btn.getAttribute('data-page'), 10);
      if (!Number.isFinite(targetPage) || targetPage === state.page) return;
      state.page = targetPage;
      renderApps();
      document.querySelector('.apps-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    pagNav?.addEventListener('change', (e) => {
      const sel = e.target.closest('#pageSizeSelect');
      if (!sel) return;
      const nextSize = Number.parseInt(sel.value, 10);
      if (nextSize === 6 || nextSize === 12) {
        state.pageSize = nextSize;
        state.page = 1;
        renderApps();
      }
    });

    document.getElementById('resetFilterBtn')?.addEventListener('click', resetAllFilters);
    document.getElementById('inlineResetBtn')?.addEventListener('click', resetAllFilters);

    const modal = document.getElementById('submitModal');
    const openModal = () => {
      if (!modal) return;
      modal.hidden = false;
      document.body.style.overflow = 'hidden';
    };
    const closeModal = () => {
      if (!modal) return;
      modal.hidden = true;
      document.body.style.overflow = '';
    };

    document.getElementById('openSubmitGuideBtn')?.addEventListener('click', openModal);
    document.getElementById('bannerSubmitGuideBtn')?.addEventListener('click', openModal);
    document.getElementById('footerSubmitGuideBtn')?.addEventListener('click', openModal);
    document.getElementById('modalBackdrop')?.addEventListener('click', closeModal);
    document.getElementById('modalCloseBtn')?.addEventListener('click', closeModal);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeModal();
    });
  }

  async function boot() {
    initScrollProgress();
    initReveal();
    bindEvents();
    try {
      const [siteRes, appsRes] = await Promise.all([
        fetch('/api/site', { cache: 'no-store' }),
        fetch('/api/apps', { cache: 'no-store' }),
      ]);
      if (siteRes.ok) {
        const sData = await siteRes.json();
        if (sData.ok) renderSiteConfig(sData.site);
      }
      if (appsRes.ok) {
        const aData = await appsRes.json();
        if (aData.ok && Array.isArray(aData.apps)) {
          state.apps = aData.apps;
        }
      }
    } catch {
      // ignore
    }
    renderApps();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
