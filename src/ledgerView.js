// ============================================================
// Task C3：报销与垫付台账（Ledger）独立视图模块
// 顶部 4 张核心指标卡 + 按年份/状态/发票号毫秒级筛选 + 行内状态/经费项目编辑 + .teapkg.zip 便携包导入导出
// ============================================================
import { buildAnnualLedgerCsv } from './organizer.js';
import { toCents, fromCents } from './compute.js';
import { yuan } from './forms.js';

const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

export const LEDGER_STATUS_OPTIONS = [
  { key: 'draft', label: '待补票/草稿' },
  { key: 'pending', label: '待交财务' },
  { key: 'submitted', label: '已交财务(垫付中)' },
  { key: 'returned', label: '财务退回待改' },
  { key: 'paid', label: '已报销到账' },
];

export function recordYearOf(rec) {
  const s = String(rec?.start || rec?.updatedAt || '').slice(0, 4);
  return /^\d{4}$/.test(s) ? s : '';
}

/**
 * 纯函数：计算台账顶部 4 张核心统计卡数据（整数分无漂移）
 */
export function computeLedgerStats(records, targetYear = '') {
  const list = Array.isArray(records) ? records.filter(Boolean) : [];
  const yr = targetYear || String(new Date().getFullYear());
  const out = {
    pendingCount: 0,
    pendingCents: 0,
    submittedCount: 0,
    submittedCents: 0,
    returnedCount: 0,
    returnedCents: 0,
    paidYearCount: 0,
    paidYearCents: 0,
    paidYearLabel: yr,
  };
  for (const r of list) {
    const st = r.reimbStatus || 'pending';
    const c = Math.max(0, toCents(r.total));
    if (st === 'draft' || st === 'pending') {
      out.pendingCount += 1;
      out.pendingCents += c;
    } else if (st === 'submitted') {
      out.submittedCount += 1;
      out.submittedCents += c;
    } else if (st === 'returned') {
      out.returnedCount += 1;
      out.returnedCents += c;
    } else if (st === 'paid') {
      const rYear = recordYearOf(r);
      if (!targetYear || rYear === targetYear || (!targetYear && rYear === yr)) {
        out.paidYearCount += 1;
        out.paidYearCents += c;
      }
    }
  }
  return {
    pendingCount: out.pendingCount,
    pendingTotal: fromCents(out.pendingCents),
    submittedCount: out.submittedCount,
    submittedTotal: fromCents(out.submittedCents),
    returnedCount: out.returnedCount,
    returnedTotal: fromCents(out.returnedCents),
    paidYearCount: out.paidYearCount,
    paidYearTotal: fromCents(out.paidYearCents),
    paidYearLabel: targetYear || `${yr}年`,
  };
}

/**
 * 纯函数：按年份、状态与关键词（目的地/姓名/事由/经费项目/退单备注/发票号）过滤台账记录
 */
export function filterLedgerRecords(records, { year = '', status = '', query = '' } = {}) {
  const list = Array.isArray(records) ? records.filter(Boolean) : [];
  const q = String(query || '').trim().toLowerCase();
  return list.filter((r) => {
    if (year && recordYearOf(r) !== year) return false;
    if (status && (r.reimbStatus || 'pending') !== status) return false;
    if (q) {
      const invStr = Array.isArray(r.invoiceNos) ? r.invoiceNos.join(' ') : '';
      const haystack = [
        r.id,
        r.title,
        r.travelers,
        r.destination,
        r.purpose,
        r.fundProject,
        r.returnNote,
        r.start,
        r.end,
        invStr,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

function fileToBase64(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || '');
      const idx = s.indexOf(',');
      resolve(idx >= 0 ? s.slice(idx + 1) : '');
    };
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}

export function createLedgerView(ctx) {
  let records = [];
  let filterYear = '';
  let filterStatus = '';
  let filterQuery = '';
  const selectedIds = new Set();

  const getRoot = () => document.getElementById('ledgerView');

  async function refresh() {
    if (window.desk?.listRecords) {
      records = (await window.desk.listRecords().catch(() => [])) || [];
    }
    // 清理已删除记录的选中状态
    const validIds = new Set(records.map((r) => r.id));
    for (const id of [...selectedIds]) {
      if (!validIds.has(id)) selectedIds.delete(id);
    }
    render();
    ctx.onBadgeChange?.();
    return records;
  }

  async function handleUpdateMeta(id, patch) {
    if (!window.desk?.updateRecordMeta) return;
    const updated = await window.desk.updateRecordMeta(id, patch);
    if (updated) {
      const pos = records.findIndex((r) => r.id === id);
      if (pos >= 0) records[pos] = updated;
      await ctx.onRecordsMutated?.();
      render();
    }
  }

  async function handleExportAnnualCsv() {
    const rows = filterLedgerRecords(records, { year: filterYear, status: filterStatus, query: filterQuery });
    if (!rows.length) {
      ctx.showToast?.('当前筛选条件下无可导出的台账记录');
      return;
    }
    const { csvName, csvText } = buildAnnualLedgerCsv(rows);
    const outName = filterYear ? `${filterYear}年_${csvName}` : csvName;
    if (window.desk?.exportCsv) {
      const outPath = await window.desk.exportCsv(outName, csvText);
      if (outPath) {
        ctx.showToast?.(`已导出 ${rows.length} 条台账至 CSV`, '打开所在文件夹', () => window.desk.showItem(outPath), 6000);
      }
    }
  }

  async function handleExportTeapkg(ids) {
    const targetIds = Array.isArray(ids) && ids.length ? ids : [...selectedIds];
    if (!targetIds.length) {
      ctx.showToast?.('请先勾选至少 1 笔报销记录，或点击行内「工程包」按钮导出单笔');
      return;
    }
    if (!window.desk?.exportTeapkg) return;
    const res = await window.desk.exportTeapkg(targetIds);
    if (res?.path) {
      ctx.showToast?.(`已导出 ${res.count} 笔报销便携工程包 (.teapkg.zip)`, '打开所在文件夹', () => window.desk.showItem(res.path), 6500);
    }
  }

  let isComposingQuery = false;

  async function pickConflictStrategy(contextLabel = '') {
    if (!records.length) return 'keep';
    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'drawer-overlay std-overlay';
      const labelHtml = contextLabel ? `<b>「${esc(contextLabel)}」</b>` : '所选工程包';
      overlay.innerHTML = `
        <div class="reset-modal" role="dialog" aria-modal="true" aria-label="选择工程包导入冲突策略">
          <div class="drawer-head">
            <b>导入 .teapkg.zip 冲突处理方式</b>
            <button type="button" class="mini-btn" data-strategy="">关闭</button>
          </div>
          <div class="reset-body">
            <p>即将导入 ${labelHtml}。若本地台账中已存在相同 ID 的报销记录，请选择处理方式：</p>
            <div class="choice-list">
              <button type="button" class="choice-btn is-primary" data-strategy="keep">
                <b>跳过保留现有（keep）</b>
                <span>保留现有记录与原 ID，安全衔接并避免跨单查重指纹自锁</span>
              </button>
              <button type="button" class="choice-btn" data-strategy="overwrite">
                <b>覆盖更新现有（overwrite）</b>
                <span>使用工程包内的最新内容与附件覆盖本地同 ID 记录</span>
              </button>
              <button type="button" class="choice-btn" data-strategy="clone">
                <b>另存为新副本（clone）</b>
                <span>自动生成新 ID 独立保存，保留原有与导入两份记录</span>
              </button>
            </div>
          </div>
          <div class="reset-foot">
            <button type="button" class="ghost" data-strategy="">取消</button>
          </div>
        </div>
      `;
      const finish = (strategy) => {
        document.removeEventListener('keydown', onKey);
        overlay.remove();
        resolve(strategy || null);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') finish(null);
      };
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) { finish(null); return; }
        const btn = e.target.closest?.('[data-strategy]');
        if (btn) finish(btn.dataset.strategy || null);
      });
      document.addEventListener('keydown', onKey);
      document.body.appendChild(overlay);
    });
  }

  function strategySummaryLabel(strategy) {
    if (strategy === 'overwrite') return '已覆盖更新同 ID 记录';
    if (strategy === 'clone') return '已另存为新副本';
    return '已跳过保留现有记录';
  }

  function formatTeapkgImportToast(res, strategy, fileName = '') {
    const impCnt = res.imported?.length || 0;
    const skipCnt = res.skipped?.length || 0;
    const srcTag = fileName ? `（${fileName}）` : '';
    if (impCnt === 0 && skipCnt > 0) {
      return `已跳过 ${skipCnt} 笔冲突记录，保留本地现有数据${srcTag}`;
    }
    if (impCnt > 0 && skipCnt > 0) {
      return `已无损导入 ${impCnt} 笔工程包，跳过 ${skipCnt} 笔冲突记录（保留本地现有数据）${srcTag}`;
    }
    const prefix = fileName ? `已拖入导入 ${impCnt} 笔工程包` : `已无损导入 ${impCnt} 笔报销工程包`;
    const suffix = res.conflicts?.length
      ? `（${fileName ? `${fileName}，` : ''}${strategySummaryLabel(strategy)}）`
      : srcTag;
    return `${prefix}${suffix}`;
  }

  async function handlePickImportTeapkg() {
    if (!window.desk?.pickAndImportTeapkg) return;
    const strategy = await pickConflictStrategy('');
    if (!strategy) return;
    const res = await window.desk.pickAndImportTeapkg(strategy);
    if (!res) return;
    if (!res.ok) {
      alert(`工程包导入失败（已触发安全拦截或文件损坏）：\n\n${res.error || '未知错误'}`);
      return;
    }
    if (res.imported?.length) await ctx.onRecordsMutated?.();
    await refresh();
    const first = res.imported?.[0];
    ctx.showToast?.(
      formatTeapkgImportToast(res, strategy, ''),
      first ? '立即打开编辑' : '',
      first ? () => ctx.openRecordInQuickMode?.(first.id) : null,
      6500
    );
  }

  async function importTeapkgFromFile(file) {
    if (!file || !window.desk?.importTeapkgBase64) return;
    const b64 = await fileToBase64(file);
    if (!b64) {
      ctx.showToast?.('读取工程包文件失败');
      return;
    }
    const strategy = await pickConflictStrategy(file.name);
    if (!strategy) return;
    const res = await window.desk.importTeapkgBase64(b64, strategy);
    if (!res?.ok) {
      alert(`工程包导入失败（已触发安全拦截或文件损坏）：\n\n${res?.error || '未知错误'}`);
      return;
    }
    if (res.imported?.length) await ctx.onRecordsMutated?.();
    await refresh();
    const first = res.imported?.[0];
    ctx.showToast?.(
      formatTeapkgImportToast(res, strategy, file.name),
      first ? '立即打开编辑' : '',
      first ? () => ctx.openRecordInQuickMode?.(first.id) : null,
      6500
    );
  }

  function ensureShell(root) {
    if (root.querySelector('#ledgerDynamicKpis') && root.querySelector('#ledgerTableRegion')) return;
    root.innerHTML = `
      <div id="ledgerDynamicKpis" class="ledger-kpis"></div>
      <div class="ledger-toolbar">
        <select id="ledgerYear" title="按出差年份筛选"></select>
        <select id="ledgerStatus" title="按报销状态筛选">
          <option value="">全部状态</option>
          ${LEDGER_STATUS_OPTIONS.map((o) => `<option value="${o.key}">${o.label}</option>`).join('')}
        </select>
        <input id="ledgerQuery" class="ledger-search" value="${esc(filterQuery)}" placeholder="搜索目的地 / 姓名 / 事由 / 经费项目 / 发票号…">
        <span class="grow"></span>
        <button type="button" id="btnLedgerImportPkg" class="ghost" title="导入跨电脑便携工程包 (.teapkg.zip)">导入 .teapkg.zip</button>
        <button type="button" id="btnLedgerExportPkg" class="ghost" disabled title="将勾选的记录打包为跨电脑便携工程包">打包工程包 (0)</button>
        <button type="button" id="btnLedgerExportCsv" class="primary accent" disabled>导出年度台账 CSV</button>
      </div>
      <div id="ledgerTableRegion"></div>
    `;

    root.querySelector('#ledgerYear')?.addEventListener('change', (e) => {
      filterYear = e.target.value;
      renderDynamic();
    });
    root.querySelector('#ledgerStatus')?.addEventListener('change', (e) => {
      filterStatus = e.target.value;
      renderDynamic();
    });
    const searchEl = root.querySelector('#ledgerQuery');
    if (searchEl) {
      // P2-3：中文拼音 IME 组合保护，组词期间跳过重绘，仅局部刷新 KPI 与表格容器不重建搜索框 DOM
      searchEl.addEventListener('compositionstart', () => {
        isComposingQuery = true;
      });
      searchEl.addEventListener('compositionend', (e) => {
        isComposingQuery = false;
        filterQuery = e.target.value;
        renderDynamic();
      });
      searchEl.addEventListener('input', (e) => {
        if (isComposingQuery || e.isComposing) return;
        filterQuery = e.target.value;
        renderDynamic();
      });
    }

    root.querySelector('#btnLedgerExportCsv')?.addEventListener('click', handleExportAnnualCsv);
    root.querySelector('#btnLedgerImportPkg')?.addEventListener('click', handlePickImportTeapkg);
    root.querySelector('#btnLedgerExportPkg')?.addEventListener('click', () => handleExportTeapkg());
  }

  function renderDynamic() {
    const root = getRoot();
    if (!root) return;
    ensureShell(root);

    const stats = computeLedgerStats(records, filterYear);
    const years = [...new Set(records.map(recordYearOf).filter(Boolean))].sort((a, b) => b.localeCompare(a));
    const filtered = filterLedgerRecords(records, { year: filterYear, status: filterStatus, query: filterQuery });
    const allFilteredChecked = filtered.length > 0 && filtered.every((r) => selectedIds.has(r.id));

    const kpisEl = root.querySelector('#ledgerDynamicKpis');
    if (kpisEl) {
      kpisEl.innerHTML = `
        <div class="kpi-card kpi-pending" data-quick-status="pending">
          <div class="kpi-label">待提交报销（含待补票）</div>
          <div class="kpi-val">¥ ${yuan(stats.pendingTotal)}</div>
          <div class="kpi-sub">共 <b>${stats.pendingCount}</b> 笔待整理/待交账</div>
        </div>
        <div class="kpi-card kpi-submitted" data-quick-status="submitted">
          <div class="kpi-label">已交财务审批中 · 在外垫付未回款</div>
          <div class="kpi-val">¥ ${yuan(stats.submittedTotal)}</div>
          <div class="kpi-sub">共 <b>${stats.submittedCount}</b> 笔垫付审批中（重点追踪）</div>
        </div>
        <div class="kpi-card kpi-returned ${stats.returnedCount ? 'has-alert' : ''}" data-quick-status="returned">
          <div class="kpi-label">财务退回待改</div>
          <div class="kpi-val">${stats.returnedCount} 笔</div>
          <div class="kpi-sub">${stats.returnedCount ? `涉及 ¥ ${yuan(stats.returnedTotal)}，请优先重开修改` : '当前无退单'}</div>
        </div>
        <div class="kpi-card kpi-paid" data-quick-status="paid">
          <div class="kpi-label">${esc(stats.paidYearLabel)}累计已报销到账</div>
          <div class="kpi-val">¥ ${yuan(stats.paidYearTotal)}</div>
          <div class="kpi-sub">共 <b>${stats.paidYearCount}</b> 笔已核销入账</div>
        </div>
      `;
      kpisEl.querySelectorAll('.kpi-card[data-quick-status]').forEach((card) => {
        card.addEventListener('click', () => {
          const target = card.dataset.quickStatus;
          filterStatus = filterStatus === target ? '' : target;
          renderDynamic();
        });
      });
    }

    const yearSel = root.querySelector('#ledgerYear');
    if (yearSel) {
      yearSel.innerHTML = `<option value="">全部年份</option>${years.map((y) => `<option value="${esc(y)}" ${filterYear === y ? 'selected' : ''}>${esc(y)} 年</option>`).join('')}`;
      yearSel.value = filterYear;
    }
    const statusSel = root.querySelector('#ledgerStatus');
    if (statusSel) statusSel.value = filterStatus;
    const searchEl = root.querySelector('#ledgerQuery');
    if (searchEl && document.activeElement !== searchEl && searchEl.value !== filterQuery) {
      searchEl.value = filterQuery;
    }
    const exportPkgBtn = root.querySelector('#btnLedgerExportPkg');
    if (exportPkgBtn) {
      exportPkgBtn.disabled = selectedIds.size === 0;
      exportPkgBtn.textContent = `打包工程包 (${selectedIds.size})`;
    }
    const exportCsvBtn = root.querySelector('#btnLedgerExportCsv');
    if (exportCsvBtn) exportCsvBtn.disabled = filtered.length === 0;

    const tableRegion = root.querySelector('#ledgerTableRegion');
    if (!tableRegion) return;
    tableRegion.innerHTML = filtered.length ? `
      <div class="ledger-table-wrap">
        <table class="hub-table ledger-table">
          <thead>
            <tr>
              <th style="width:32px"><input type="checkbox" id="ledgerCheckAll" ${allFilteredChecked ? 'checked' : ''}></th>
              <th>出差日期 / 目的地</th>
              <th>出差人与事由</th>
              <th style="width:155px">经费项目</th>
              <th style="width:142px">报销状态</th>
              <th style="width:165px">退单 / 备注</th>
              <th style="width:96px">金额(元)</th>
              <th style="width:165px">操作</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.map((r) => {
              const st = r.reimbStatus || 'pending';
              return `<tr class="ledger-row st-${esc(st)}" data-id="${esc(r.id)}">
                <td><input type="checkbox" class="ledger-chk" value="${esc(r.id)}" ${selectedIds.has(r.id) ? 'checked' : ''}></td>
                <td>
                  <div class="ld-dest"><b>${esc(r.destination || '未填目的地')}</b></div>
                  <div class="ld-date small">${esc(r.start || '?')}${r.end && r.end !== r.start ? ` ~ ${esc(r.end)}` : ''}</div>
                </td>
                <td>
                  <div class="ld-traveler-line"><b>${esc(r.travelers || '未填人')}</b> <span class="small ld-inv-cnt">· ${r.invoiceCount || r.fileCount || 0}张票</span></div>
                  <div class="small ld-purpose" title="${esc(r.purpose || '')}">${esc(r.purpose || '未填事由')}</div>
                </td>
                <td>
                  <input class="ld-inline-input ld-fund" value="${esc(r.fundProject || '')}" placeholder="填写经费/课题号">
                </td>
                <td>
                  <select class="ld-status-sel st-${esc(st)}">
                    ${LEDGER_STATUS_OPTIONS.map((o) => `<option value="${o.key}" ${st === o.key ? 'selected' : ''}>${o.label}</option>`).join('')}
                  </select>
                </td>
                <td>
                  <input class="ld-inline-input ld-note" value="${esc(r.returnNote || '')}" placeholder="退单原因/回款备注">
                </td>
                <td class="num"><b>¥ ${yuan(r.total)}</b></td>
                <td class="ld-ops">
                  <button type="button" class="mini-btn primary-lite btn-ld-open">打开修改</button>
                  <button type="button" class="mini-btn btn-ld-pkg" title="导出单笔 .teapkg.zip 跨电脑工程包">工程包</button>
                  <button type="button" class="mini-btn danger btn-ld-del">删</button>
                </td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    ` : `<div class="hub-empty">${records.length ? '没有符合当前筛选条件的报销记录。' : '还没有历史报销记录。在「快速报销出单」中导出或保存后，所有垫付追踪与年度台账将自动汇集于此；也可以点击右上角导入 .teapkg.zip 工程包。'}</div>`;

    tableRegion.querySelector('#ledgerCheckAll')?.addEventListener('change', (e) => {
      if (e.target.checked) filtered.forEach((r) => selectedIds.add(r.id));
      else filtered.forEach((r) => selectedIds.delete(r.id));
      renderDynamic();
    });

    tableRegion.querySelectorAll('.ledger-row').forEach((row) => {
      const id = row.dataset.id;
      row.querySelector('.ledger-chk')?.addEventListener('change', (e) => {
        if (e.target.checked) selectedIds.add(id);
        else selectedIds.delete(id);
        if (exportPkgBtn) {
          exportPkgBtn.disabled = selectedIds.size === 0;
          exportPkgBtn.textContent = `打包工程包 (${selectedIds.size})`;
        }
      });
      row.querySelector('.ld-status-sel')?.addEventListener('change', (e) => {
        handleUpdateMeta(id, { reimbStatus: e.target.value });
      });
      row.querySelector('.ld-fund')?.addEventListener('change', (e) => {
        handleUpdateMeta(id, { fundProject: e.target.value.trim() });
      });
      row.querySelector('.ld-note')?.addEventListener('change', (e) => {
        handleUpdateMeta(id, { returnNote: e.target.value.trim() });
      });
      row.querySelector('.btn-ld-open')?.addEventListener('click', () => {
        ctx.openRecordInQuickMode?.(id);
      });
      row.querySelector('.btn-ld-pkg')?.addEventListener('click', () => {
        handleExportTeapkg([id]);
      });
      row.querySelector('.btn-ld-del')?.addEventListener('click', async () => {
        if (!confirm('确定删除这条报销记录及其保存的原票附件吗？')) return;
        await window.desk?.deleteRecord?.(id);
        selectedIds.delete(id);
        await ctx.onRecordsMutated?.(id);
        await refresh();
      });
    });
  }

  function render() {
    renderDynamic();
  }

  function getReturnedCount() {
    return records.filter((r) => r.reimbStatus === 'returned').length;
  }

  return {
    refresh,
    render,
    importTeapkgFromFile,
    getReturnedCount,
  };
}
