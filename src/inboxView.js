// ============================================================
// Task C2：待整理票夹（Inbox）独立视图模块
// 原件二进制与元数据完全托管在主进程 userData/inbox/，与草稿区严格隔离
// ============================================================
import { processFile, expandZipFile, SUPPORTED_EXT_RE, KIND_LABEL } from './parse.js';
import { collectDroppedEntries } from './folderDrop.js';
import {
  clusterInboxFiles,
  buildTravelOriginalArchivePlan,
  sanitizeFileToken,
} from './organizer.js';
import { yuan } from './forms.js';

const uid = () => `inb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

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

function buildClusterQuickState(cluster) {
  const legs = [];
  const lodging = [];
  const misc = [];
  for (const f of cluster.files || []) {
    const d = f.data || {};
    if (f.kind === 'train' || f.kind === 'plane' || f.kind === 'ship' || f.kind === 'transport-other') {
      legs.push({
        id: `cl_${f.id}`,
        fileId: f.id,
        mode: f.kind === 'transport-other' ? 'car' : f.kind,
        date: d.date || d.invoiceDate || '',
        time: d.time || '',
        from: d.from || '',
        to: d.to || '',
        trainNo: d.trainNo || '',
        flight: d.flight || '',
        passenger: d.passenger || '',
        amount: Number(d.amount) || 0,
        fee: Number(d.fee) || 0,
        invoiceNo: d.invoiceNo || '',
      });
    } else if (f.kind === 'lodging') {
      lodging.push({
        id: `ch_${f.id}`,
        fileId: f.id,
        hotel: d.hotel || '',
        city: d.city || '',
        checkIn: d.checkIn || '',
        checkOut: d.checkOut || '',
        nights: Number(d.nights) || 0,
        amount: Number(d.amount) || 0,
        invoiceDate: d.invoiceDate || '',
        invoiceNo: d.invoiceNo || '',
      });
    } else if (f.kind === 'invoice-other') {
      misc.push({
        id: `cm_${f.id}`,
        fileId: f.id,
        item: d.item || '其他费用',
        amount: Number(d.amount) || 0,
        date: d.date || d.invoiceDate || '',
        invoiceNo: d.invoiceNo || '',
      });
    }
  }
  return {
    travelers: (cluster.travelers || []).join('、'),
    destination: cluster.destination || '',
    start: cluster.start || '',
    end: cluster.end || '',
    purpose: cluster.purpose || '',
    routeNameMode: 'city',
    legs,
    lodging,
    misc,
    files: cluster.files || [],
  };
}

export function createInboxView(ctx) {
  let files = [];
  let clustered = null;
  let busy = false;
  let lastProgress = '';

  const getRoot = () => document.getElementById('inboxView');

  function collectActiveInboxRawIds() {
    return files.map((f) => f && f.inboxRawFileId).filter(Boolean);
  }

  async function persistAndGc() {
    if (window.desk?.saveInbox) {
      await window.desk.saveInbox({ files: files.map((f) => ({ ...f, rawB64: '' })) }).catch(() => {});
    }
    if (window.desk?.gcInboxFiles) {
      await window.desk.gcInboxFiles(collectActiveInboxRawIds()).catch(() => {});
    }
    ctx.onBadgeChange?.();
  }

  function recomputeCluster() {
    const claimed = ctx.getClaimedFingerprints ? ctx.getClaimedFingerprints() : [];
    clustered = clusterInboxFiles(files, claimed);
    return clustered;
  }

  async function addRawFiles(rawList) {
    const incoming = [...(rawList || [])].filter(Boolean);
    if (!incoming.length) return;
    if (busy) {
      ctx.showToast?.('票夹正在识别中，请稍候…');
      return;
    }

    const queue = [];
    let skippedCount = 0;
    for (const f of incoming) {
      if (!f.name) {
        skippedCount += 1;
        continue;
      }
      if (/\.teapkg\.zip$/i.test(f.name)) {
        await ctx.onTeapkgDrop?.(f);
        continue;
      }
      if (/\.zip$/i.test(f.name)) {
        try {
          const { extracted } = await expandZipFile(f);
          if (extracted.length) queue.push(...extracted);
          else skippedCount += 1;
        } catch {
          skippedCount += 1;
          ctx.showToast?.(`压缩包 ${f.name} 解压失败`);
        }
        continue;
      }
      if (!SUPPORTED_EXT_RE.test(f.name)) {
        skippedCount += 1;
        continue;
      }
      queue.push(f);
    }
    if (!queue.length) {
      if (skippedCount > 0) {
        ctx.showToast?.(`未导入有效文件（跳过 ${skippedCount} 个不支持/读取失败文件）`);
      }
      return;
    }

    busy = true;
    render();
    let doneCount = 0;
    let addedCount = 0;
    let failedCount = 0;

    try {
      for (const f of queue) {
        doneCount += 1;
        lastProgress = `正在识别 (${doneCount}/${queue.length})：${f.name}`;
        renderProgressOnly();
        const b64 = await fileToBase64(f);
        const rawId = uid();
        let managedRawId = '';
        if (b64 && window.desk?.saveInboxRaw) {
          const saved = await window.desk.saveInboxRaw(rawId, b64).catch(() => null);
          if (saved?.ok) managedRawId = rawId;
        }

        try {
          const res = await processFile(f, {
            onProgress: (m) => {
              if (m?.status) {
                lastProgress = `正在识别 (${doneCount}/${queue.length})：${f.name} · ${m.status}`;
                renderProgressOnly();
              }
            },
          });
          const entries = res?.multi && Array.isArray(res.items) && res.items.length ? res.items : [res];
          let gotAny = false;
          for (const item of entries) {
            if (!item) continue;
            gotAny = true;
            if (item.status === 'error') failedCount += 1;
            else addedCount += 1;
            files.push({
              id: uid(),
              name: item.name || f.name,
              ext: (item.name || f.name).split('.').pop()?.toLowerCase() || '',
              size: f.size || 0,
              kind: item.kind || 'unknown',
              subType: item.subType || '',
              reason: item.reason || '',
              data: item.data || {},
              text: item.text || '',
              hash: item.hash || '',
              bizKey: item.bizKey || '',
              bizKeyStrength: item.bizKeyStrength || 'none',
              status: item.status === 'error' ? 'error' : 'done',
              error: item.error || '',
              inboxRawFileId: managedRawId,
              previewUrl: '',
              rawB64: '',
            });
          }
          if (!gotAny) failedCount += 1;
        } catch (err) {
          failedCount += 1;
          files.push({
            id: uid(),
            name: f.name,
            ext: f.name.split('.').pop()?.toLowerCase() || '',
            size: f.size || 0,
            kind: 'unknown',
            status: 'error',
            error: err?.message || '解析失败',
            data: {},
            text: '',
            inboxRawFileId: managedRawId,
          });
        }
      }
    } finally {
      busy = false;
      lastProgress = '';
      await persistAndGc();
      recomputeCluster();
      render();
      const totalSkipped = skippedCount + failedCount;
      const skipText = totalSkipped > 0 ? `（跳过 ${totalSkipped} 个不支持/读取失败文件）` : '';
      ctx.showToast?.(`已入夹 ${addedCount} 个文件${skipText}，已自动聚类为 ${clustered.trips.length} 趟差旅与 ${clustered.dailyFiles.length} 张日常票`);
    }
  }

  /**
   * 接收「快速报销出单」误拖多行程后一键拆单转入的已识别文件（直接复用解析结果并由主进程零拷贝原始字节）
   */
  async function receiveQuickModeFiles(quickFiles) {
    const incoming = (Array.isArray(quickFiles) ? quickFiles : []).filter(Boolean);
    if (!incoming.length) return;
    for (const f of incoming) {
      const newRawId = uid();
      let copied = false;
      if (f.rawFileId && window.desk?.copyDraftRawToInbox) {
        copied = await window.desk.copyDraftRawToInbox(f.rawFileId, newRawId).catch(() => false);
      } else if (f.rawB64 && window.desk?.saveInboxRaw) {
        const res = await window.desk.saveInboxRaw(newRawId, f.rawB64).catch(() => null);
        copied = Boolean(res?.ok);
      }
      files.push({
        ...f,
        id: uid(),
        inboxRawFileId: copied ? newRawId : '',
        rawFileId: '',
        rawB64: '',
        previewUrl: '',
        hasDiskPreview: false,
      });
    }
    await persistAndGc();
    recomputeCluster();
    render();
  }

  async function transferClusterToQuickMode(clusterId) {
    const cl = clustered?.trips?.find((t) => t.id === clusterId);
    if (!cl || !cl.files.length) return;

    const movedIds = new Set(cl.files.map((f) => f.id));
    // P1-3：将 copyInboxRawToDraft 延迟到用户明确确认允许转入之后执行，取消操作保证零磁盘写入
    const prepareFiles = async () => {
      const preparedFiles = [];
      for (const f of cl.files) {
        const draftRawId = `dr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
        let hasDraftRaw = false;
        if (f.inboxRawFileId && window.desk?.copyInboxRawToDraft) {
          hasDraftRaw = await window.desk.copyInboxRawToDraft(f.inboxRawFileId, draftRawId).catch(() => false);
        }
        preparedFiles.push({
          ...f,
          rawFileId: hasDraftRaw ? draftRawId : '',
          inboxRawFileId: '',
          rawB64: '',
        });
      }
      return preparedFiles;
    };

    const ok = await ctx.loadClusterIntoQuickMode?.(cl, prepareFiles);
    if (ok === false) return;

    files = files.filter((f) => !movedIds.has(f.id));
    await persistAndGc();
    recomputeCluster();
    render();
  }

  async function exportClusterOriginals(clusterId) {
    const cl = clustered?.trips?.find((t) => t.id === clusterId);
    if (!cl || !cl.files.length || !window.desk?.exportOrganizerFolder) return;
    const plan = buildTravelOriginalArchivePlan(buildClusterQuickState(cl), null);
    const items = plan.items.map((it) => {
      const src = cl.files.find((f) => f.id === it.fileId);
      return { ...it, inboxRawFileId: src?.inboxRawFileId || '' };
    });
    const folderName = `${sanitizeFileToken(cl.start || '差旅', 12)}_${sanitizeFileToken(cl.destination || '原票', 10)}_原票归档`;
    const res = await window.desk.exportOrganizerFolder(folderName, {
      items,
      manifestName: plan.manifestName,
      manifestText: plan.manifestText,
    });
    if (res?.dir) {
      ctx.showToast?.(`已导出 ${res.files.length} 份规范原票`, '打开文件夹', () => window.desk.openPath(res.dir), 6000);
    }
  }

  async function exportDailyFolderAndCsv() {
    const plan = clustered?.dailyPlan;
    if (!plan || !plan.items.length || !window.desk?.exportOrganizerFolder) {
      ctx.showToast?.('当前日常报销票夹为空');
      return;
    }
    const items = plan.items.map((it) => {
      const src = files.find((f) => f.id === it.fileId);
      return { ...it, inboxRawFileId: src?.inboxRawFileId || '' };
    });
    const d = new Date();
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const res = await window.desk.exportOrganizerFolder(`日常报销票据整理_${ym}`, {
      items,
      csvName: plan.csvName,
      csvText: plan.csvText,
    });
    if (res?.dir) {
      ctx.showToast?.(`已导出 ${res.files.length} 份日常原票及《${plan.csvName}》`, '打开文件夹', () => window.desk.openPath(res.dir), 6500);
    }
  }

  async function removeFile(fileId) {
    files = files.filter((f) => f.id !== fileId);
    await persistAndGc();
    recomputeCluster();
    render();
  }

  async function clearAllInbox() {
    if (!files.length) return;
    if (!confirm('确定清空待整理票夹内的全部暂存文件吗？（不会影响已保存的历史报销记录与当前出单草稿）')) return;
    files = [];
    if (window.desk?.clearInbox) await window.desk.clearInbox().catch(() => {});
    recomputeCluster();
    render();
    ctx.onBadgeChange?.();
    ctx.showToast?.('已清空待整理票夹并释放本地缓存');
  }

  function renderProgressOnly() {
    const el = document.getElementById('inboxProgress');
    if (!el) return;
    el.classList.toggle('hidden', !busy);
    el.textContent = lastProgress;
  }

  function render() {
    const root = getRoot();
    if (!root) return;
    const c = clustered || recomputeCluster();
    const dailyWarnCnt = c.dailyPlan?.warnings?.length || 0;

    root.innerHTML = `
      <div class="hub-top-bar">
        <div id="inboxDrop" class="inbox-drop ${busy ? 'is-busy' : ''}">
          <div class="inbox-drop-main">
            <b>📥 把跨月积压的杂乱票据文件夹 / 压缩包 / 散票直接拖进来</b>
            <span class="small">自动拆分多趟出差行程、分流日常办公/图书/耗材普票、剔除跨单重复票与不予报销废票（独立托管，绝不干扰快速出单草稿）</span>
          </div>
          <div class="inbox-drop-ops">
            <button type="button" id="btnInboxPickFiles" class="primary">添加文件</button>
            <button type="button" id="btnInboxPickFolder" class="ghost">选文件夹</button>
            <button type="button" id="btnInboxClear" class="ghost danger" ${files.length ? '' : 'disabled'}>清空票夹</button>
          </div>
        </div>
        <div id="inboxProgress" class="inbox-progress ${busy ? '' : 'hidden'}">${esc(lastProgress)}</div>
        <div class="inbox-summary-strip">
          <span class="sum-chip c-blue">差旅簇 <b>${c.trips.length}</b> 趟</span>
          <span class="sum-chip c-green">日常报销票 <b>${c.dailyFiles.length}</b> 张</span>
          <span class="sum-chip c-amber">已剔除 / 重复 <b>${c.rejected.length}</b> 份</span>
          <span class="small" style="margin-left:auto">共暂存 ${c.stats.totalFiles} 个文件（独立存储于 userData/inbox/）</span>
        </div>
      </div>

      <div class="inbox-sections">
        <section class="inbox-sec">
          <div class="inbox-sec-head">
            <h3>✈️ 自动聚类差旅簇（按返程回凯里与日期断层精准分箱）</h3>
          </div>
          ${c.trips.length ? `<div class="trip-cluster-grid">${c.trips.map((t) => `
            <article class="trip-card">
              <div class="trip-card-top">
                <div>
                  <b class="trip-dest">${esc(t.destination)}</b>
                  <span class="trip-dates">${esc(t.start || '待定')}${t.end && t.end !== t.start ? ` ~ ${esc(t.end)}` : ''}${t.days ? `（${t.days}天）` : ''}</span>
                </div>
                <span class="trip-amt">¥ ${yuan(t.totalAmount)}</span>
              </div>
              <div class="trip-card-meta">
                <span>出差人：${esc(t.travelers.join('、') || '待补')}</span>
                <span>票据：${t.billableCount} 张${t.hasDoc ? ' · 含通知' : ''}${t.isPreApprovalOnly ? ' · 仅事前通知' : ''}</span>
              </div>
              ${t.purpose ? `<div class="trip-purpose">${esc(t.purpose)}</div>` : ''}
              <div class="trip-file-pills">
                ${t.files.map((f) => `<span class="tf-pill" title="${esc(f.name)}">${esc(KIND_LABEL[f.kind] || f.kind)} · ${esc(f.name.slice(0, 18))}<button type="button" class="tf-del" data-remove-id="${esc(f.id)}" title="移除">×</button></span>`).join('')}
              </div>
              <div class="trip-card-ops">
                <button type="button" class="primary btn-transfer-trip" data-cluster-id="${esc(t.id)}">转入报销单出表 →</button>
                <button type="button" class="ghost btn-export-trip" data-cluster-id="${esc(t.id)}">仅整理导出原票夹</button>
              </div>
            </article>
          `).join('')}</div>` : '<div class="hub-empty">暂无待整理的差旅行程簇。拖入跨月票据文件夹后，将自动按每趟出差智能分箱。</div>'}
        </section>

        <section class="inbox-sec">
          <div class="inbox-sec-head">
            <h3>🧾 日常非差旅报销票夹（办公耗材 / 印刷 / 图书 / 版面费 / 维修等）</h3>
            <div class="inbox-sec-ops">
              ${dailyWarnCnt ? `<span class="warn-pill">⚠️ ${dailyWarnCnt} 张抬头异常</span>` : ''}
              <span class="small">合计 <b>¥ ${yuan(c.dailyPlan?.totalAmount || 0)}</b></span>
              <button type="button" id="btnExportDaily" class="primary accent" ${c.dailyPlan?.items?.length ? '' : 'disabled'}>规范重命名导出文件夹 + 台账 CSV</button>
            </div>
          </div>
          ${c.dailyPlan?.items?.length ? `
            <div class="daily-table-wrap">
              <table class="hub-table">
                <thead>
                  <tr><th>序号</th><th>开票日期</th><th>类别</th><th>项目品名</th><th>销售方</th><th>金额(元)</th><th>购买方抬头校验</th><th>规范文件名</th><th></th></tr>
                </thead>
                <tbody>
                  ${c.dailyPlan.items.map((it) => `<tr>
                    <td>${String(it.seq).padStart(2, '0')}</td>
                    <td>${esc(it.date)}</td>
                    <td><span class="tag-lite">${esc(it.category)}</span></td>
                    <td>${esc(it.item)}</td>
                    <td>${esc(it.seller || '-')}</td>
                    <td class="num">${it.amount ? it.amount.toFixed(2) : '-'}</td>
                    <td>${it.buyerCheck?.ok
                      ? '<span class="st-ok">✅ 合规</span>'
                      : `<span class="st-warn" title="${esc(it.buyerCheck?.warning || '')}">⚠️ ${esc(it.buyerCheck?.status === 'personal' ? `个人(${it.buyer})` : it.buyerCheck?.status === 'missing' ? '未识别' : `外单位(${it.buyer})`)}</span>`}</td>
                    <td class="mono-sm" title="${esc(it.targetName)}">${esc(it.targetName)}</td>
                    <td><button type="button" class="mini-btn danger btn-rm-inbox" data-remove-id="${esc(it.fileId)}">移除</button></td>
                  </tr>`).join('')}
                </tbody>
              </table>
            </div>
          ` : '<div class="hub-empty">暂无非差旅日常普票。差旅关联的会务费/注册费会自动留在上方对应差旅簇，不会被误分流到此。</div>'}
        </section>

        <section class="inbox-sec">
          <div class="inbox-sec-head">
            <h3>🚫 跨单重复与不予报销剔除区</h3>
            <span class="small">已自动隔离跨历史单重复发票、本批重复票、餐饮/市内打车/退改签/保险与红冲负数票</span>
          </div>
          ${c.rejected.length ? `<div class="rejected-list">${c.rejected.map((r) => `
            <div class="rej-row">
              <span class="rej-tag ${r.rejectType === 'cross-dup' ? 'is-red' : ''}">${esc(r.rejectType === 'cross-dup' ? '跨单重复' : r.rejectType === 'batch-dup' ? '本批重复' : KIND_LABEL[r.file.kind] || '已剔除')}</span>
              <b class="rej-name">${esc(r.file.name)}</b>
              <span class="rej-reason">${esc(r.reason)}</span>
              <button type="button" class="mini-btn btn-rm-inbox" data-remove-id="${esc(r.file.id)}">移除</button>
            </div>
          `).join('')}</div>` : '<div class="hub-empty">暂无被剔除的重复票或废票。</div>'}
        </section>
      </div>
    `;

    // 绑定事件
    const drop = root.querySelector('#inboxDrop');
    if (drop) {
      ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); e.stopPropagation(); drop.classList.add('over'); }));
      ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); e.stopPropagation(); drop.classList.remove('over'); }));
      drop.addEventListener('drop', async (e) => {
        const { files: dropped, truncated } = await collectDroppedEntries(e.dataTransfer);
        if (truncated) ctx.showToast?.('单次最多导入 200 个文件，已截取前 200 个');
        if (dropped.length) addRawFiles(dropped);
      });
    }

    root.querySelector('#btnInboxPickFiles')?.addEventListener('click', async () => {
      if (!window.desk?.pickFiles) return;
      const paths = await window.desk.pickFiles();
      if (paths?.length) {
        const picked = await Promise.all(paths.map((p) => ctx.toNativeFile(p)));
        addRawFiles(picked);
      }
    });
    root.querySelector('#btnInboxPickFolder')?.addEventListener('click', async () => {
      if (!window.desk?.pickFolder) return;
      const entries = await window.desk.pickFolder();
      if (entries?.length) {
        const picked = await Promise.all(entries.map((ent) => ctx.toNativeFile(ent.path)));
        addRawFiles(picked);
      }
    });
    root.querySelector('#btnInboxClear')?.addEventListener('click', clearAllInbox);
    root.querySelector('#btnExportDaily')?.addEventListener('click', exportDailyFolderAndCsv);

    root.querySelectorAll('.btn-transfer-trip').forEach((btn) => {
      btn.addEventListener('click', () => transferClusterToQuickMode(btn.dataset.clusterId));
    });
    root.querySelectorAll('.btn-export-trip').forEach((btn) => {
      btn.addEventListener('click', () => exportClusterOriginals(btn.dataset.clusterId));
    });
    root.querySelectorAll('[data-remove-id]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        removeFile(btn.dataset.removeId);
      });
    });
  }

  async function init() {
    if (window.desk?.loadInbox) {
      const saved = await window.desk.loadInbox().catch(() => null);
      if (saved && Array.isArray(saved.files)) files = saved.files;
    }
    recomputeCluster();
    render();
  }

  function refresh() {
    recomputeCluster();
    render();
  }

  function getCount() {
    return files.length;
  }

  return {
    init,
    refresh,
    render,
    addRawFiles,
    receiveQuickModeFiles,
    getCount,
  };
}
