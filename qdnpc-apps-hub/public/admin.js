(function () {
  'use strict';

  const TOKEN_KEY = 'qdnpc_hub_admin_token';
  const ADMIN_PAGE_SIZE = 8;
  const state = {
    token: sessionStorage.getItem(TOKEN_KEY) || '',
    apps: [],
    appsPage: 1,
    stats: null,
    editingLocalFiles: [],
    syncPollTimer: null,
  };

  function formatSyncProgress(app) {
    const rt = app.runtime || {};
    if (!rt.syncing) return '';
    const prog = rt.progress || {};
    const ready = Number.isFinite(prog.readyFiles) ? prog.readyFiles : rt.readyCount || 0;
    const total = Number.isFinite(prog.totalFiles) ? prog.totalFiles : rt.totalCount || 0;
    if (prog.stage === 'fetching-api' || prog.stage === 'starting') {
      return '🔄 同步中：正在连接 GitHub 获取 Release 清单…';
    }
    if (prog.currentFile) {
      const pct =
        prog.totalBytes > 0
          ? ` (${Math.min(99, Math.round((prog.downloadedBytes / prog.totalBytes) * 100))}%)`
          : '';
      return `🔄 同步中：已就绪 ${ready}/${total || '?'} · 正在拉取 ${prog.currentFile}${pct}`;
    }
    return `🔄 同步中：已就绪 ${ready}/${total || '?'}…`;
  }

  function scheduleAdminSyncPollIfNeeded() {
    if (state.syncPollTimer) {
      clearTimeout(state.syncPollTimer);
      state.syncPollTimer = null;
    }
    const anySyncing = state.apps.some((a) => a.runtime?.syncing);
    if (anySyncing && state.token) {
      state.syncPollTimer = setTimeout(() => {
        loadDashboard().catch(() => {});
      }, 3000);
    }
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg) {
    const wrap = document.getElementById('adminToast');
    if (!wrap) return;
    wrap.innerHTML = `<div class="toast-msg">${escapeHtml(msg)}</div>`;
    setTimeout(() => {
      wrap.innerHTML = '';
    }, 2800);
  }

  function fmtTime(iso) {
    if (!iso) return '未同步';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const p = (v) => String(v).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }

  async function apiFetch(url, options = {}) {
    const headers = {
      Authorization: `Bearer ${state.token}`,
      ...(options.headers || {}),
    };
    const res = await fetch(url, { ...options, headers, cache: 'no-store' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || '请求未完成，请稍后重试');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('文件读取失败'));
      reader.readAsDataURL(file);
    });
  }

  async function loadDashboard() {
    const [appsData, statsData] = await Promise.all([
      apiFetch('/api/admin/apps'),
      apiFetch('/api/admin/stats'),
    ]);
    state.apps = appsData.apps || [];
    state.stats = statsData;

    const pubCount = state.apps.filter((a) => a.status === 'published').length;
    document.getElementById('stAppsCount').textContent = `${pubCount} / ${state.apps.length}`;
    document.getElementById('stDownloadsTotal').textContent = String(
      statsData.downloads?.totalDownloads || 0
    );
    document.getElementById('stFeedbackTotal').textContent = String(
      statsData.feedback?.total || 0
    );
    document.getElementById('stFeedbackRecent').textContent = String(
      statsData.feedback?.recent7d || 0
    );

    renderAppsList();
    renderFeedbackFilterOptions();
    scheduleAdminSyncPollIfNeeded();
  }

  function renderAdminAppsPagination(totalPages) {
    const nav = document.getElementById('adminAppsPagination');
    if (!nav) return;
    if (totalPages <= 1) {
      nav.hidden = true;
      nav.innerHTML = '';
      return;
    }
    const nums = Array.from({ length: totalPages }, (_, i) => i + 1)
      .map(
        (p) =>
          `<button type="button" class="admin-page-btn ${p === state.appsPage ? 'is-active' : ''}" data-apage="${p}">${p}</button>`
      )
      .join('');
    nav.hidden = false;
    nav.innerHTML = `
      <span class="admin-page-info">第 ${state.appsPage} / ${totalPages} 页 · 共 ${state.apps.length} 款软件</span>
      <div class="admin-page-btns">
        <button type="button" class="admin-page-btn" data-apage="${state.appsPage - 1}" ${state.appsPage <= 1 ? 'disabled' : ''}>‹ 上一页</button>
        ${nums}
        <button type="button" class="admin-page-btn" data-apage="${state.appsPage + 1}" ${state.appsPage >= totalPages ? 'disabled' : ''}>下一页 ›</button>
      </div>
    `;
  }

  function renderAppsList() {
    const wrap = document.getElementById('adminAppsList');
    if (!wrap) return;
    if (state.apps.length === 0) {
      wrap.innerHTML = '<div class="admin-app-row">暂无软件，请点击右上角「➕ 上架新软件」。</div>';
      renderAdminAppsPagination(0);
      return;
    }

    const totalPages = Math.max(1, Math.ceil(state.apps.length / ADMIN_PAGE_SIZE));
    if (state.appsPage > totalPages) state.appsPage = totalPages;
    if (state.appsPage < 1) state.appsPage = 1;
    const startIdx = (state.appsPage - 1) * ADMIN_PAGE_SIZE;
    const pageItems = state.apps.slice(startIdx, startIdx + ADMIN_PAGE_SIZE);

    const DIST_LABEL = {
      'github-release': '🐙 GitHub 开源镜像',
      'local-file': '📦 校内本地安装包',
      'web-app': '🌐 Web 在线工具',
    };

    wrap.innerHTML = pageItems
      .map((app) => {
        const statusClass =
          app.status === 'published'
            ? 'pill-pub'
            : app.status === 'draft'
              ? 'pill-draft'
              : 'pill-arch';
        const statusText =
          app.status === 'published' ? '已上架' : app.status === 'draft' ? '草稿' : '已下架';
        const dlCount = state.stats?.downloads?.byApp?.[app.id]?.total || 0;
        const fbCount = state.stats?.feedback?.byApp?.[app.id] || 0;
        const iconHtml = app.iconUrl
          ? `<img src="${escapeHtml(app.iconUrl)}" class="row-icon" alt="" />`
          : `<div class="row-icon">${escapeHtml(app.name.slice(0, 1))}</div>`;

        return `
          <div class="admin-app-row">
            <div class="row-main">
              ${iconHtml}
              <div>
                <div class="row-title-line">
                  <strong>${escapeHtml(app.name)}</strong>
                  <code>${escapeHtml(app.id)}</code>
                  <span class="pill ${statusClass}">${statusText}</span>
                  <span class="pill pill-blue">${DIST_LABEL[app.distribution?.type] || ''}</span>
                  ${app.featured ? '<span class="pill pill-draft">推荐</span>' : ''}
                </div>
                <div class="row-meta">
                  开发：${escapeHtml(app.developer)} · 当前版本：<strong>${escapeHtml(
                    app.runtime?.latestTag || '待同步'
                  )}</strong>
                  ${
                    app.distribution?.type === 'github-release'
                      ? ` · 校内镜像：<strong>${app.runtime?.readyCount || 0}/${app.runtime?.totalCount || 0}</strong> · 最近同步：${escapeHtml(fmtTime(app.runtime?.syncedAt))}`
                      : ''
                  }
                  · 下载/访问：<strong>${dlCount}</strong> · 反馈：<strong>${fbCount}</strong>
                </div>
                ${
                  app.runtime?.syncing
                    ? `<div class="row-meta" style="color:#0a62c4;font-weight:600;margin-top:4px;">${escapeHtml(
                        formatSyncProgress(app)
                      )}</div>`
                    : ''
                }
                ${
                  app.runtime?.lastError
                    ? `<div class="row-err">⚠️ 最近同步报错：${escapeHtml(app.runtime.lastError)}</div>`
                    : ''
                }
              </div>
            </div>
            <div class="row-actions">
              <a href="/apps/${encodeURIComponent(app.id)}/" target="_blank" class="btn-outline">预览 ↗</a>
              ${
                app.distribution?.type === 'github-release'
                  ? `<button type="button" class="btn-outline" data-sync-app="${escapeHtml(app.id)}" ${
                      app.runtime?.syncing ? 'disabled' : ''
                    }>${app.runtime?.syncing ? '⏳ 同步中…' : '🔄 同步'}</button>`
                  : ''
              }
              <button type="button" class="btn-outline" data-edit-app="${escapeHtml(app.id)}">✏️ 编辑</button>
              <button type="button" class="btn-outline" data-toggle-status="${escapeHtml(app.id)}">
                ${app.status === 'published' ? '下架' : '上架'}
              </button>
              <button type="button" class="btn-danger-sm" data-delete-app="${escapeHtml(app.id)}">删除</button>
            </div>
          </div>
        `;
      })
      .join('');
    renderAdminAppsPagination(totalPages);
  }

  function renderFeedbackFilterOptions() {
    const sel = document.getElementById('fbAppFilter');
    if (!sel) return;
    const prev = sel.value;
    sel.innerHTML =
      '<option value="">全部软件</option>' +
      state.apps
        .map((a) => `<option value="${escapeHtml(a.id)}">${escapeHtml(a.name)} (${escapeHtml(a.id)})</option>`)
        .join('');
    sel.value = prev;
  }

  async function loadFeedbackTable() {
    const appId = document.getElementById('fbAppFilter')?.value || '';
    const q = appId ? `?appId=${encodeURIComponent(appId)}` : '';
    const data = await apiFetch(`/api/admin/feedback${q}`);
    const tbody = document.getElementById('fbTableBody');
    const list = data.records || [];
    if (list.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">暂无反馈记录</td></tr>';
      return;
    }
    tbody.innerHTML = list
      .map(
        (r) => `
      <tr>
        <td style="white-space:nowrap;">${escapeHtml(fmtTime(r.createdAt))}<br/><code>${escapeHtml(r.id)}</code></td>
        <td><strong>${escapeHtml(r.appName || r.appId)}</strong><br/><span style="color:#64748b;font-size:12px;">${escapeHtml(r.version || '')}</span></td>
        <td>${escapeHtml(r.sentimentLabel)}<br/><span style="color:#64748b;font-size:12px;">${escapeHtml(r.os || '')}</span></td>
        <td>${escapeHtml(r.department || '-')}<br/><span style="color:#64748b;font-size:12px;">${escapeHtml(r.contact || '')}</span></td>
        <td>${escapeHtml(r.comment || '')}${
          r.tags?.length ? `<div style="margin-top:4px;color:#0a62c4;font-size:12px;">标签：${escapeHtml(r.tags.join(' / '))}</div>` : ''
        }</td>
      </tr>`
      )
      .join('');
  }

  /* ==================== 在线新增 / 编辑软件表单 ==================== */
  function toggleDistSubboxes(type) {
    document.getElementById('distBoxGithub').hidden = type !== 'github-release';
    document.getElementById('distBoxLocal').hidden = type !== 'local-file';
    document.getElementById('distBoxWeb').hidden = type !== 'web-app';
  }

  function renderLocalFilesList() {
    const wrap = document.getElementById('edLocalFilesList');
    if (state.editingLocalFiles.length === 0) {
      wrap.textContent = '暂未上传本地安装包';
      return;
    }
    wrap.innerHTML = state.editingLocalFiles
      .map(
        (f, i) => `
      <div class="local-file-item">
        <span><strong>[${escapeHtml(f.os)}]</strong> ${escapeHtml(f.name)} (${(f.size / 1024 / 1024).toFixed(2)} MB)</span>
        <button type="button" class="btn-danger-sm" style="height:28px;padding:0 10px;" data-rm-local="${i}">移除</button>
      </div>`
      )
      .join('');
  }

  function openEditor(app = null) {
    const isEdit = Boolean(app);
    document.getElementById('edIsEdit').value = isEdit ? '1' : '0';
    document.getElementById('editorTitle').textContent = isEdit
      ? `编辑软件：${app.name}`
      : '上架新软件（无需改配置文件）';

    const idInput = document.getElementById('edId');
    idInput.value = app?.id || '';
    idInput.readOnly = isEdit;

    document.getElementById('edName').value = app?.name || '';
    document.getElementById('edSubtitle').value = app?.subtitle || '';
    document.getElementById('edCategory').value = app?.category || 'tools';
    document.getElementById('edDeveloper').value = app?.developer || '教育技术与信息中心';
    document.getElementById('edCertification').value = app?.certification || 'certified';
    document.getElementById('edStatus').value = app?.status || 'published';
    document.getElementById('edPageMode').value = app?.pageMode || 'template';
    document.getElementById('edSortOrder').value = app?.sortOrder ?? 50;
    document.getElementById('edThemeColor').value = app?.themeColor || '#0a62c4';
    document.getElementById('edBadges').value = (app?.badges || []).join(', ');
    document.getElementById('edFeatured').checked = Boolean(app?.featured);
    document.getElementById('edUnblockEnabled').checked = Boolean(app?.unblockGuide?.enabled ?? true);

    const platSet = new Set(app?.platforms || ['windows']);
    document.querySelectorAll('#edPlatforms input[type="checkbox"]').forEach((cb) => {
      cb.checked = platSet.has(cb.value);
    });

    document.getElementById('edIconUrl').value = app?.iconUrl || '';
    document.getElementById('edScreenshotUrl').value = app?.media?.screenshotUrl || '';

    const distType = app?.distribution?.type || 'github-release';
    document.querySelectorAll('input[name="edDistType"]').forEach((r) => {
      r.checked = r.value === distType;
    });
    toggleDistSubboxes(distType);

    document.getElementById('edGhOwner').value = app?.distribution?.github?.owner || '';
    document.getElementById('edGhRepo').value = app?.distribution?.github?.repo || '';
    document.getElementById('edGhKeep').value = app?.distribution?.github?.keepReleases || 1;
    document.getElementById('edGhInterval').value = app?.distribution?.github?.syncIntervalMinutes ?? 15;
    document.getElementById('edGhExclude').value = (
      app?.distribution?.github?.excludePatterns || []
    ).join(', ');

    document.getElementById('edLocalVersion').value = app?.distribution?.local?.version || 'v1.0.0';
    state.editingLocalFiles = [...(app?.distribution?.local?.files || [])];
    renderLocalFilesList();

    document.getElementById('edWebUrl').value = app?.distribution?.web?.entryUrl || '';
    document.getElementById('edWebBtnText').value = app?.distribution?.web?.buttonText || '立即打开使用';
    document.getElementById('edWebHint').value =
      app?.distribution?.web?.networkHint || '校园网 / 互联网浏览器直接打开即可使用';
    document.getElementById('edWebRepo').value = app?.distribution?.web?.repoUrl || '';

    document.getElementById('edHighlights').value = (app?.highlights || []).join('\n');
    document.getElementById('edDisclaimer').value = app?.disclaimer || '';

    document.getElementById('appEditorModal').hidden = false;
  }

  function closeEditor() {
    document.getElementById('appEditorModal').hidden = true;
  }

  async function uploadAsset(file, kind) {
    const appId = document.getElementById('edId').value.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,47}$/.test(appId)) {
      throw new Error('请先填写合法的「软件 ID」（小写字母/数字/连字符）后再上传文件');
    }
    const dataBase64 = await fileToBase64(file);
    return apiFetch(`/api/admin/apps/${encodeURIComponent(appId)}/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, filename: file.name, dataBase64 }),
    });
  }

  function bindEvents() {
    // 登录
    document.getElementById('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const inputEl = document.getElementById('adminTokenInput');
      const token = inputEl.value.trim();
      const errEl = document.getElementById('loginError');
      errEl.hidden = true;
      if (!token) {
        errEl.textContent = '请输入管理凭证后再试';
        errEl.hidden = false;
        return;
      }
      state.token = token;
      try {
        await loadDashboard();
        sessionStorage.setItem(TOKEN_KEY, token);
        inputEl.value = '';
        document.getElementById('loginGate').hidden = true;
        document.getElementById('adminApp').hidden = false;
        showToast('登录成功');
      } catch (err) {
        state.token = '';
        inputEl.value = '';
        errEl.textContent =
          err && (err.status === 401 || err.status === 403)
            ? '身份验证失败，请核对凭证后重试'
            : '服务暂不可用，请稍后重试';
        errEl.hidden = false;
      }
    });

    document.getElementById('logoutBtn').addEventListener('click', () => {
      sessionStorage.removeItem(TOKEN_KEY);
      state.token = '';
      location.reload();
    });

    // 页签切换
    document.querySelectorAll('[data-atab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.getAttribute('data-atab');
        document.querySelectorAll('[data-atab]').forEach((b) => b.classList.toggle('is-active', b === btn));
        document.querySelectorAll('[data-apanel]').forEach((p) => {
          p.hidden = p.getAttribute('data-apanel') !== key;
        });
        if (key === 'feedback') loadFeedbackTable().catch((e) => showToast(e.message));
      });
    });

    document.getElementById('createAppBtn').addEventListener('click', () => openEditor(null));
    document.getElementById('editorCloseBtn').addEventListener('click', closeEditor);
    document.getElementById('editorCancelBtn').addEventListener('click', closeEditor);
    document.getElementById('editorBackdrop').addEventListener('click', closeEditor);

    document.getElementById('syncAllBtn').addEventListener('click', async () => {
      showToast('已触发全站开源软件后台同步，进度将自动刷新…');
      try {
        await apiFetch('/api/admin/sync?async=1', { method: 'POST' });
        await loadDashboard();
      } catch (err) {
        showToast(`触发同步失败：${err.message}`);
      }
    });

    document.getElementById('exportConfigBtn').addEventListener('click', async () => {
      try {
        const res = await fetch('/api/admin/export-config', {
          headers: { Authorization: `Bearer ${state.token}` },
        });
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'qdnpc-apps-hub-config.json';
        a.click();
        URL.revokeObjectURL(url);
      } catch (err) {
        showToast(`导出失败：${err.message}`);
      }
    });

    // 列表行操作委托
    document.getElementById('adminAppsList').addEventListener('click', async (e) => {
      const editBtn = e.target.closest('[data-edit-app]');
      if (editBtn) {
        const app = state.apps.find((a) => a.id === editBtn.getAttribute('data-edit-app'));
        if (app) openEditor(app);
        return;
      }

      const syncBtn = e.target.closest('[data-sync-app]');
      if (syncBtn) {
        const id = syncBtn.getAttribute('data-sync-app');
        syncBtn.disabled = true;
        showToast(`已触发 ${id} 后台同步，进度将每 3 秒自动刷新…`);
        try {
          await apiFetch(`/api/admin/sync/${encodeURIComponent(id)}?async=1`, { method: 'POST' });
          await loadDashboard();
        } catch (err) {
          showToast(`触发同步失败：${err.message}`);
          syncBtn.disabled = false;
        }
        return;
      }

      const toggleBtn = e.target.closest('[data-toggle-status]');
      if (toggleBtn) {
        const id = toggleBtn.getAttribute('data-toggle-status');
        const app = state.apps.find((a) => a.id === id);
        if (!app) return;
        const nextStatus = app.status === 'published' ? 'draft' : 'published';
        try {
          await apiFetch(`/api/admin/apps/${encodeURIComponent(id)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: nextStatus }),
          });
          await loadDashboard();
          showToast(nextStatus === 'published' ? `已上架 ${app.name}` : `已下架 ${app.name}`);
        } catch (err) {
          showToast(err.message);
        }
        return;
      }

      const delBtn = e.target.closest('[data-delete-app]');
      if (delBtn) {
        const id = delBtn.getAttribute('data-delete-app');
        if (!confirm(`确定删除软件「${id}」吗？（已收集的历史反馈 CSV 文件仍会保留在磁盘）`)) return;
        try {
          await apiFetch(`/api/admin/apps/${encodeURIComponent(id)}`, { method: 'DELETE' });
          await loadDashboard();
          showToast(`已删除 ${id}`);
        } catch (err) {
          showToast(err.message);
        }
      }
    });

    // 分发类型切换
    document.querySelectorAll('input[name="edDistType"]').forEach((r) => {
      r.addEventListener('change', () => toggleDistSubboxes(r.value));
    });

    // 上传图标 / 截图 / 安装包
    document.getElementById('edIconFile').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        showToast('正在上传图标…');
        const up = await uploadAsset(f, 'icon');
        document.getElementById('edIconUrl').value = up.url;
        showToast('✅ 图标上传成功');
      } catch (err) {
        showToast(`上传失败：${err.message}`);
      }
      e.target.value = '';
    });

    document.getElementById('edScreenshotFile').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        showToast('正在上传截图…');
        const up = await uploadAsset(f, 'media');
        document.getElementById('edScreenshotUrl').value = up.url;
        showToast('✅ 截图上传成功');
      } catch (err) {
        showToast(`上传失败：${err.message}`);
      }
      e.target.value = '';
    });

    document.getElementById('edLocalPkgFile').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      try {
        showToast('正在上传安装包并计算 SHA-256…');
        const up = await uploadAsset(f, 'package');
        const os = document.getElementById('edLocalOs').value;
        state.editingLocalFiles.push({
          name: up.name,
          label: `${os.toUpperCase()} 安装包`,
          os,
          desc: up.name,
          size: up.size,
          sha256: up.sha256,
          url: up.url,
        });
        renderLocalFilesList();
        showToast('✅ 安装包上传成功');
      } catch (err) {
        showToast(`上传失败：${err.message}`);
      }
      e.target.value = '';
    });

    document.getElementById('edLocalFilesList').addEventListener('click', (e) => {
      const rm = e.target.closest('[data-rm-local]');
      if (!rm) return;
      state.editingLocalFiles.splice(Number(rm.getAttribute('data-rm-local')), 1);
      renderLocalFilesList();
    });

    // 保存表单
    document.getElementById('appEditorForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const isEdit = document.getElementById('edIsEdit').value === '1';
      const id = document.getElementById('edId').value.trim().toLowerCase();
      const distType = document.querySelector('input[name="edDistType"]:checked')?.value || 'github-release';
      const platforms = Array.from(
        document.querySelectorAll('#edPlatforms input[type="checkbox"]:checked')
      ).map((cb) => cb.value);

      const distribution = { type: distType };
      if (distType === 'github-release') {
        distribution.github = {
          owner: document.getElementById('edGhOwner').value.trim(),
          repo: document.getElementById('edGhRepo').value.trim(),
          keepReleases: Number(document.getElementById('edGhKeep').value) || 1,
          syncIntervalMinutes: Number(document.getElementById('edGhInterval').value) || 15,
          excludePatterns: document.getElementById('edGhExclude').value,
        };
      } else if (distType === 'local-file') {
        distribution.local = {
          version: document.getElementById('edLocalVersion').value.trim() || 'v1.0.0',
          files: state.editingLocalFiles,
        };
      } else {
        distribution.web = {
          entryUrl: document.getElementById('edWebUrl').value.trim(),
          buttonText: document.getElementById('edWebBtnText').value.trim(),
          networkHint: document.getElementById('edWebHint').value.trim(),
          repoUrl: document.getElementById('edWebRepo').value.trim(),
        };
      }

      const payload = {
        id,
        name: document.getElementById('edName').value.trim(),
        subtitle: document.getElementById('edSubtitle').value.trim(),
        category: document.getElementById('edCategory').value,
        developer: document.getElementById('edDeveloper').value.trim(),
        certification: document.getElementById('edCertification').value,
        status: document.getElementById('edStatus').value,
        pageMode: document.getElementById('edPageMode').value,
        sortOrder: Number(document.getElementById('edSortOrder').value) || 50,
        themeColor: document.getElementById('edThemeColor').value,
        badges: document.getElementById('edBadges').value,
        featured: document.getElementById('edFeatured').checked,
        platforms,
        iconUrl: document.getElementById('edIconUrl').value.trim(),
        media: {
          screenshotUrl: document.getElementById('edScreenshotUrl').value.trim(),
        },
        distribution,
        highlights: document.getElementById('edHighlights').value,
        unblockGuide: {
          enabled: document.getElementById('edUnblockEnabled').checked,
          windows: document.getElementById('edUnblockEnabled').checked,
          macos: document.getElementById('edUnblockEnabled').checked,
        },
        disclaimer: document.getElementById('edDisclaimer').value.trim(),
      };

      const saveBtn = document.getElementById('editorSaveBtn');
      saveBtn.disabled = true;
      try {
        if (isEdit) {
          await apiFetch(`/api/admin/apps/${encodeURIComponent(id)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
        } else {
          await apiFetch('/api/admin/apps', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
        }
        closeEditor();
        await loadDashboard();
        showToast(isEdit ? '✅ 软件信息已更新并实时生效' : '✅ 新软件已成功上架！');
      } catch (err) {
        showToast(`保存失败：${err.message}`);
      } finally {
        saveBtn.disabled = false;
      }
    });

    // 后台软件列表分页切换
    document.getElementById('adminAppsPagination')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-apage]');
      if (!btn || btn.disabled) return;
      const targetPage = Number.parseInt(btn.getAttribute('data-apage'), 10);
      if (!Number.isFinite(targetPage) || targetPage === state.appsPage) return;
      state.appsPage = targetPage;
      renderAppsList();
      document.getElementById('adminAppsList')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    // 反馈筛选与导出 CSV
    document.getElementById('fbAppFilter').addEventListener('change', () => {
      loadFeedbackTable().catch((e) => showToast(e.message));
    });
    document.getElementById('refreshFbBtn').addEventListener('click', () => {
      loadFeedbackTable().catch((e) => showToast(e.message));
    });
    document.getElementById('exportFbCsvBtn').addEventListener('click', async () => {
      const appId = document.getElementById('fbAppFilter')?.value || '';
      const q = appId ? `?format=csv&appId=${encodeURIComponent(appId)}` : '?format=csv';
      try {
        const res = await fetch(`/api/admin/feedback${q}`, {
          headers: { Authorization: `Bearer ${state.token}` },
        });
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = appId ? `qdnpc-feedback-${appId}.csv` : 'qdnpc-feedback-all.csv';
        a.click();
        URL.revokeObjectURL(url);
      } catch (err) {
        showToast(`导出失败：${err.message}`);
      }
    });
  }

  async function boot() {
    bindEvents();
    if (state.token) {
      try {
        await loadDashboard();
        document.getElementById('loginGate').hidden = true;
        document.getElementById('adminApp').hidden = false;
      } catch {
        sessionStorage.removeItem(TOKEN_KEY);
        state.token = '';
      }
    }
  }

  boot();
})();
