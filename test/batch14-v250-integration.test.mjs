import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { computeLedgerStats, filterLedgerRecords } from '../src/ledgerView.js';
import { clusterInboxFiles, buildAnnualLedgerCsv } from '../src/organizer.js';
import { compute } from '../src/compute.js';
import { packTeapkg, unpackTeapkg, resolveImportRecordConflict } from '../src/teapkg.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

test('batch14.ledger: 台账 4 卡统计精度与按年份/状态/发票号毫秒级筛选', () => {
  const records = [
    {
      id: 'rec_01',
      title: '王明 · 贵阳市 · 2026-10-10',
      travelers: '王明',
      destination: '贵州省贵阳市',
      purpose: '专业建设调研',
      fundProject: '双高计划-A',
      reimbStatus: 'draft',
      start: '2026-10-10',
      end: '2026-10-12',
      total: 520.5,
      invoiceCount: 2,
      invoiceNos: ['26520000111100000001'],
    },
    {
      id: 'rec_02',
      title: '王明 · 遵义市 · 2026-10-20',
      travelers: '王明、陈同学',
      destination: '贵州省遵义市',
      purpose: '技能竞赛指导',
      fundProject: '技能竞赛专项',
      reimbStatus: 'pending',
      start: '2026-10-20',
      end: '2026-10-22',
      total: 880.25,
      invoiceCount: 4,
      invoiceNos: ['26520000111100000002'],
    },
    {
      id: 'rec_03',
      title: '李华 · 北京市 · 2026-11-05',
      travelers: '李华',
      destination: '北京市',
      purpose: '骨干教师国培',
      fundProject: '国培项目-2026',
      reimbStatus: 'submitted',
      start: '2026-11-05',
      end: '2026-11-09',
      total: 3650.8,
      invoiceCount: 6,
      invoiceNos: ['26110000888899990001', '26110000888899990002'],
    },
    {
      id: 'rec_04',
      title: '赵敏 · 上海市 · 2026-11-12',
      travelers: '赵敏',
      destination: '上海市',
      purpose: '产教融合论坛',
      fundProject: '教改课题-03',
      reimbStatus: 'returned',
      returnNote: '缺少分管院领导签字',
      start: '2026-11-12',
      end: '2026-11-14',
      total: 5280,
      invoiceCount: 5,
      invoiceNos: ['26310000777766665555'],
    },
    {
      id: 'rec_05',
      title: '王明 · 成都市 · 2026-09-01',
      travelers: '王明',
      destination: '四川省成都市',
      purpose: '实训室考察',
      fundProject: '实训建设',
      reimbStatus: 'paid',
      start: '2026-09-01',
      end: '2026-09-03',
      total: 1940.4,
      invoiceCount: 4,
      invoiceNos: ['26510000333322221111'],
    },
    {
      id: 'rec_06',
      title: '王明 · 贵阳市 · 2025-12-01',
      travelers: '王明',
      destination: '贵州省贵阳市',
      purpose: '年度总结会',
      fundProject: '行政经费',
      reimbStatus: 'paid',
      start: '2025-12-01',
      end: '2025-12-02',
      total: 660,
      invoiceCount: 2,
      invoiceNos: ['25520000999988887777'],
    },
  ];

  // 1) 4 张核心统计卡（指定 2026 年）
  const st2026 = computeLedgerStats(records, '2026');
  assert.equal(st2026.pendingCount, 2);
  assert.equal(st2026.pendingTotal, 1400.75, '待提交总额 = draft(520.5) + pending(880.25)');
  assert.equal(st2026.submittedCount, 1);
  assert.equal(st2026.submittedTotal, 3650.8, '在外垫付未回款应精确等于 submitted 总额');
  assert.equal(st2026.returnedCount, 1);
  assert.equal(st2026.returnedTotal, 5280);
  assert.equal(st2026.paidYearCount, 1);
  assert.equal(st2026.paidYearTotal, 1940.4, '2026 年度已到账仅统计 2026 年 paid 记录');

  // 2) 按年份 / 状态 / 发票号搜索过滤
  assert.equal(filterLedgerRecords(records, { year: '2025' }).length, 1);
  assert.equal(filterLedgerRecords(records, { status: 'returned' })[0].id, 'rec_04');
  assert.equal(filterLedgerRecords(records, { query: '26110000888899990002' })[0].id, 'rec_03', '必须支持按 invoiceNos 发票号搜索');
  assert.equal(filterLedgerRecords(records, { query: '分管院领导' })[0].id, 'rec_04', '支持按退单备注搜索');
  assert.equal(filterLedgerRecords(records, { query: '双高计划' })[0].id, 'rec_01', '支持按经费项目搜索');
});

test('batch14.e2e.pipeline: 混票聚类 → 快速出单平账 → .teapkg.zip 跨机导入 → 台账汇总与 CSV 闭环', async () => {
  const pdfRaw = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x31, 0x32, 0x33]);
  const files = [
    { id: 'f1', kind: 'train', name: 'go.pdf', status: 'done', hash: 'h1', data: { date: '2026-10-10', time: '08:00', from: '凯里南', to: '贵阳北', amount: 63, passenger: '陈老师', seatClass: '二等座', invoiceNo: '26520000101000000001' } },
    { id: 'f2', kind: 'lodging', name: 'hotel.pdf', status: 'done', hash: 'h2', data: { checkIn: '2026-10-10', checkOut: '2026-10-11', nights: 1, city: '贵阳', hotel: '贵阳南明示例酒店', amount: 340, invoiceNo: '26520000101000000002' } },
    { id: 'f3', kind: 'train', name: 'back.pdf', status: 'done', hash: 'h3', data: { date: '2026-10-11', time: '17:00', from: '贵阳北', to: '凯里南', amount: 63, passenger: '陈老师', seatClass: '二等座', invoiceNo: '26520000101000000003' } },
    { id: 'f4', kind: 'invoice-other', subType: 'daily-expense', name: 'paper.pdf', status: 'done', hash: 'h4', data: { date: '2026-10-12', item: '办公用品·打印纸', seller: '凯里文具店', buyer: '黔东南理工职业学院', amount: 180, isDailyExpense: true, invoiceNo: '26520000101000000004' } },
  ];

  // 1) Inbox 聚类拆出 1 趟贵阳差旅 + 1 张日常票
  const cl = clusterInboxFiles(files, []);
  assert.equal(cl.trips.length, 1);
  assert.equal(cl.dailyFiles.length, 1);
  const trip = cl.trips[0];

  // 2) 转入快速出单核算
  const quickState = {
    recordId: 'rec_e2e_01',
    travelers: trip.travelers[0],
    level: 'lecturer',
    destination: '贵州省贵阳市',
    purpose: '教学研讨',
    start: trip.start,
    end: trip.end,
    fillDate: trip.end,
    fundProject: '教改专项-2026',
    reimbStatus: 'submitted',
    legs: [
      { id: 'l1', fileId: 'f1', mode: 'train', date: '2026-10-10', from: '凯里南', to: '贵阳北', seatClass: '二等座', amount: 63, invoiceNo: '26520000101000000001' },
      { id: 'l2', fileId: 'f3', mode: 'train', date: '2026-10-11', from: '贵阳北', to: '凯里南', seatClass: '二等座', amount: 63, invoiceNo: '26520000101000000003' },
    ],
    lodging: [
      { id: 'h1', fileId: 'f2', hotel: '贵阳南明示例酒店', city: '贵阳', checkIn: '2026-10-10', checkOut: '2026-10-11', nights: 1, amount: 340, invoiceNo: '26520000101000000002' },
    ],
    misc: [],
    files: trip.files,
  };
  const c = compute(quickState);
  assert.equal(c.canExport, true);
  // 2天贵阳（州外省内）：交通 126 + 伙食 200 + 市内交通 160 + 住宿 340 = 826
  assert.equal(c.total, 826);

  // 3) 打包 .teapkg.zip 并跨电脑解包还原
  const rec = {
    id: quickState.recordId,
    title: '陈老师 · 贵州省贵阳市 · 2026-10-10',
    reimbStatus: 'submitted',
    fundProject: '教改专项-2026',
    total: c.total,
    invoiceCount: c.invoiceCount,
    state: quickState,
  };
  const packed = await packTeapkg(rec, [{ fileId: 'f1', originalName: 'go.pdf', bytes: pdfRaw }]);
  const unpacked = await unpackTeapkg(packed.zipBytes);
  assert.equal(unpacked.record.total, 826);
  assert.equal(unpacked.record.reimbStatus, 'submitted');
  assert.deepEqual(Array.from(unpacked.attachments[0].bytes), Array.from(pdfRaw));

  // 同机导回保留原 recordId 防止被自己跨单查重锁死
  const resolved = resolveImportRecordConflict(unpacked.record, ['rec_e2e_01'], 'keep');
  assert.equal(resolved.resolvedId, 'rec_e2e_01');

  // 4) 台账统计与年度 CSV 导出闭合
  const ledgerRows = [{
    id: unpacked.record.id,
    start: unpacked.record.state.start,
    end: unpacked.record.state.end,
    travelers: unpacked.record.state.travelers,
    destination: unpacked.record.state.destination,
    purpose: unpacked.record.state.purpose,
    fundProject: unpacked.record.fundProject,
    reimbStatus: unpacked.record.reimbStatus,
    total: unpacked.record.total,
    invoiceCount: unpacked.record.invoiceCount,
    invoiceNos: ['26520000101000000001', '26520000101000000002', '26520000101000000003'],
  }];
  assert.equal(computeLedgerStats(ledgerRows, '2026').submittedTotal, 826);
  const { csvText } = buildAnnualLedgerCsv(ledgerRows);
  assert.ok(csvText.startsWith('\uFEFF') && csvText.includes('教改专项-2026') && csvText.includes('826.00'));
});

test('batch14.architectureAndWiring: 双模 UI、主进程物理隔离、帮助菜单最新仓库链接、版本 2.5.0 与零裸 fflate 校验', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const html = fs.readFileSync(path.join(ROOT, 'src', 'index.html'), 'utf8');
  const mainJs = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf8');
  const preloadJs = fs.readFileSync(path.join(ROOT, 'electron', 'preload.js'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');

  // 1) 版本号与品牌一致
  assert.match(pkg.version, /^2\.5\.\d+$/);
  assert.equal(pkg.productName, 'QDNPC-TripExpense');
  assert.ok(html.includes(`id="ver">v${pkg.version}</span>`), `index.html 默认版本号应同步为 v${pkg.version}`);

  // 2) 双模 UI 与默认首屏保护
  assert.ok(html.includes('id="btnModeQuick" class="mode-btn on"'), '默认应进入「快速报销出单」');
  assert.ok(html.includes('id="hubWorkspace" class="hub-workspace hidden"'), '「票夹与台账管家」默认隐藏不干扰首屏');
  assert.ok(html.includes('id="multiTripBanner"'));
  assert.ok(html.includes('id="inboxView"') && html.includes('id="ledgerView"'));

  // 3) 主进程 Inbox 物理目录隔离（userData/inbox/）、invoiceNos 索引、Help 菜单与新仓库 URL
  assert.ok(mainJs.includes("path.join(app.getPath('userData'), 'inbox')"), 'Inbox 必须独立托管在 userData/inbox/');
  assert.ok(mainJs.includes("ipcMain.handle('inbox:gcFiles'"));
  assert.ok(mainJs.includes("ipcMain.handle('records:updateMeta'"));
  assert.ok(mainJs.includes('invoiceNos: extractInvoiceNosFromState'));
  assert.ok(mainJs.includes("ipcMain.handle('teapkg:export'"));
  assert.ok(mainJs.includes("ipcMain.handle('teapkg:importBase64'"));
  assert.ok(mainJs.includes("ipcMain.handle('policy:importFile'"));
  assert.ok(mainJs.includes("ipcMain.handle('policy:reset'"));
  assert.ok(mainJs.includes('https://github.com/platxuanpu/TripExpense-Assistant/releases/latest'), '更新链接必须指向新仓库 TripExpense-Assistant');
  assert.ok(!mainJs.includes('platxuanpu/travel-expense-assistant'), '严禁残留旧仓库 URL');

  // 4) Preload 桥接与 App 模块化委托
  for (const api of ['loadInbox', 'saveInbox', 'gcInboxFiles', 'updateRecordMeta', 'exportTeapkg', 'importTeapkgBase64', 'importPolicyPack', 'resetPolicyPack', 'exportOrganizerFolder', 'exportCsv']) {
    assert.ok(preloadJs.includes(api), `preload.js 必须暴露 ${api}`);
  }
  assert.ok(appJs.includes("from './inboxView.js'") && appJs.includes("from './ledgerView.js'") && appJs.includes("from './policyLoader.js'"));

  // 5) 全仓 src/ 与 electron/ 零裸 import 'fflate'
  for (const dir of ['src', 'electron']) {
    for (const f of fs.readdirSync(path.join(ROOT, dir))) {
      if (!f.endsWith('.js')) continue;
      const content = fs.readFileSync(path.join(ROOT, dir, f), 'utf8');
      assert.ok(!/^\s*import\b.*\bfrom\s+['"]fflate['"]/m.test(content), `${dir}/${f} 严禁裸 import fflate`);
    }
  }
});

test('batch14.blindtestFixes: P1-1~P1-5 与 P2 交互/边界收口守卫', () => {
  const stylesCss = fs.readFileSync(path.join(ROOT, 'src', 'styles.css'), 'utf8');
  const mainJs = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf8');
  const ledgerJs = fs.readFileSync(path.join(ROOT, 'src', 'ledgerView.js'), 'utf8');
  const inboxJs = fs.readFileSync(path.join(ROOT, 'src', 'inboxView.js'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'src', 'app.js'), 'utf8');

  // P1-1：顶栏折行断点上调至 1480px 且 .mode-switch 禁止拖拽
  assert.ok(stylesCss.includes('@media (max-width: 1480px)'), '1280×800 顶栏必须纳入折行适配');
  assert.ok(stylesCss.includes('#topbar .mode-switch') && stylesCss.includes('no-drag'), '.mode-switch 必须设为 no-drag');

  // P1-2：.teapkg.zip 导入冲突策略 UI 不再硬编码 return 'keep'，且支持 keep / overwrite / clone
  assert.ok(!/async function pickConflictStrategy\([^)]*\)\s*\{\s*(?:\/\/[^\n]*\n\s*)*return 'keep';/.test(ledgerJs), 'pickConflictStrategy 禁止硬编码直接 return keep');
  assert.ok(
    ledgerJs.includes('data-strategy="keep"')
      && ledgerJs.includes('data-strategy="overwrite"')
      && ledgerJs.includes('data-strategy="clone"'),
    'ledgerView 必须暴露 keep / overwrite / clone 三选一冲突弹窗'
  );

  // P1-3 + P2-2：票夹转入必须先确认后拷贝，且提供 先归档 / 直接覆盖 / 取消 3 选 1 弹窗
  const transferFn = inboxJs.slice(inboxJs.indexOf('async function transferClusterToQuickMode'), inboxJs.indexOf('async function exportClusterOriginals'));
  assert.ok(transferFn.includes('const prepareFiles = async () =>'), 'transferClusterToQuickMode 必须将拷贝延迟至回调');
  assert.ok(transferFn.indexOf('copyInboxRawToDraft') < transferFn.indexOf('ctx.loadClusterIntoQuickMode'), 'prepareFiles 定义应在 loadClusterIntoQuickMode 之前');
  assert.ok(transferFn.includes('loadClusterIntoQuickMode?.(cl, prepareFiles)'), '必须把延迟拷贝回调传给 loadClusterIntoQuickMode');
  assert.ok(
    appJs.includes('data-choice="archive"')
      && appJs.includes('data-choice="overwrite"')
      && appJs.includes('data-choice="cancel"'),
    'app.js 必须提供先归档/覆盖/取消 3 选 1 弹窗'
  );
  const loadClusterFn = appJs.slice(appJs.indexOf('async function loadClusterIntoQuickMode'), appJs.indexOf('async function handleImportPolicyPack'));
  assert.ok(loadClusterFn.indexOf('askTransferConflictChoice') < loadClusterFn.indexOf('prepareFilesFn()'), '必须先弹出确认并在取消时零磁盘写入，再执行 prepareFilesFn()');

  // P1-4：主进程 syncPolicyMetaFromDisk 必须调用 validatePolicyPatch 并在异常/非法时重置 activePolicyMeta
  const syncFn = mainJs.slice(mainJs.indexOf('async function syncPolicyMetaFromDisk'), mainJs.indexOf('function atomicWriteJson'));
  assert.ok(syncFn.includes('mod.validatePolicyPatch(parsed)'), 'syncPolicyMetaFromDisk 必须校验 Schema');
  assert.ok((syncFn.match(/resetActivePolicyMeta\(\)/g) || []).length >= 3, '缺失/Schema非法/JSON损坏三分支均必须重置 activePolicyMeta');
  assert.ok(syncFn.includes('fallback: true'), '回退时应向渲染进程返回明确 fallback 标记');

  // P1-5：尊重 --user-data-dir 命令行参数
  assert.ok(mainJs.includes("if (!app.commandLine.hasSwitch('user-data-dir'))"), '主进程必须尊重 --user-data-dir 参数');

  // P2-3 / P2-4 / P2-5
  assert.ok(ledgerJs.includes('compositionstart') && ledgerJs.includes('compositionend'), '台账搜索框必须含中文 IME 组词保护');
  assert.ok(stylesCss.includes('.ld-inv-cnt') && stylesCss.includes('white-space: nowrap'), 'N张票标签必须禁止单字换行');
  assert.ok(inboxJs.includes('跳过 ${totalSkipped} 个不支持/读取失败文件'), '票夹导入 Toast 必须精准统计成功与跳过数量');
});

test('batch14.teapkgKeepNoOverwrite: 同 ID 冲突选 keep 必须早退跳过磁盘写入，零覆写本地 record.json 与附件', async () => {
  const mainJs = fs.readFileSync(path.join(ROOT, 'electron', 'main.js'), 'utf8');
  const ledgerJs = fs.readFileSync(path.join(ROOT, 'src', 'ledgerView.js'), 'utf8');

  // 1) 静态结构守卫：keep 早退分支必须位于所有磁盘写操作之前
  const persistStart = mainJs.indexOf('function persistImportedTeapkgItem(');
  const persistEnd = mainJs.indexOf("ipcMain.handle('teapkg:export'");
  const persistSrc = mainJs.slice(persistStart, persistEnd);
  assert.ok(persistSrc.includes("if (resolved.hasConflict && resolved.action === 'keep')"), 'persistImportedTeapkgItem 必须具备 keep 冲突早退分支');
  assert.ok(persistSrc.includes('skipped: true'), 'keep 冲突早退必须返回 skipped: true');
  assert.ok(
    persistSrc.indexOf("if (resolved.hasConflict && resolved.action === 'keep')") < persistSrc.indexOf('fs.writeFileSync'),
    'keep 冲突早退必须早于附件与 record.json 写入'
  );

  const importBufStart = mainJs.indexOf('async function importTeapkgBuffer(');
  const importBufEnd = mainJs.indexOf("ipcMain.handle('teapkg:pickAndImport'");
  const importBufSrc = mainJs.slice(importBufStart, importBufEnd);
  assert.ok(importBufSrc.includes('if (res.skipped) skipped.push(res.summary)'), 'importTeapkgBuffer 必须将 skipped 独立计数而非计入 imported');
  assert.ok(ledgerJs.includes('已跳过 ${skipCnt} 笔冲突记录，保留本地现有数据'), '前端 Toast 必须如实区分导入数与跳过保留数');

  // 2) 实盘回归执行：在临时目录直接运行 electron/main.js 中的 persistImportedTeapkgItem 与 importTeapkgBuffer
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tea-keep-test-'));
  try {
    const existingId = 'rec_keep_001';
    const recDir = path.join(tmpDir, existingId);
    const filesDir = path.join(recDir, 'files');
    fs.mkdirSync(filesDir, { recursive: true });

    const origAttBytes = Buffer.from('%PDF-1.4\n% ORIGINAL_LOCAL_ATTACHMENT_DO_NOT_TOUCH\n');
    const origAttPath = path.join(filesDir, 'f1_orig.pdf');
    fs.writeFileSync(origAttPath, origAttBytes);

    const origRec = {
      id: existingId,
      title: '本地原始记录 · 贵阳',
      reimbStatus: 'submitted',
      total: 1234.56,
      storedFiles: { f1: 'f1_orig.pdf' },
      state: { recordId: existingId, travelers: '林老师', destination: '贵州省贵阳市', start: '2026-10-01', end: '2026-10-03', files: [{ id: 'f1', name: 'orig.pdf' }] },
      updatedAt: '2026-10-05T00:00:00.000Z',
    };
    const origRecPath = path.join(recDir, 'record.json');
    fs.writeFileSync(origRecPath, JSON.stringify(origRec, null, 2), 'utf-8');
    const origRecText = fs.readFileSync(origRecPath, 'utf-8');

    const origIndex = [{
      id: existingId,
      title: origRec.title,
      reimbStatus: 'submitted',
      total: 1234.56,
      updatedAt: origRec.updatedAt,
    }];
    const indexPath = path.join(tmpDir, 'index.json');
    fs.writeFileSync(indexPath, JSON.stringify(origIndex, null, 2), 'utf-8');
    const origIndexText = fs.readFileSync(indexPath, 'utf-8');

    // 构造同 ID 但内容和附件均不同的新工程包
    const incomingAttBytes = Uint8Array.from(Buffer.from('%PDF-1.4\n% INCOMING_NEW_PAYLOAD_OVERWRITE\n'));
    const incomingRec = {
      id: existingId,
      title: '外部导入覆盖版本 · 北京',
      reimbStatus: 'paid',
      total: 9999.99,
      state: { recordId: existingId, travelers: '周老师', destination: '北京市', start: '2026-11-01', end: '2026-11-05', files: [{ id: 'f1', name: 'orig.pdf' }] },
    };
    const packed = await packTeapkg(incomingRec, [{ fileId: 'f1', storedFileName: 'f1_orig.pdf', originalName: 'orig.pdf', bytes: incomingAttBytes }]);

    const sandbox = {
      fs,
      path,
      Buffer,
      Uint8Array,
      Map,
      Array,
      Date,
      JSON,
      getRecordsDir: () => tmpDir,
      safeId: (id) => String(id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64),
      sanitizeFilename: (name) => String(name || '未命名').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_'),
      atomicWriteJson: (p, data) => fs.writeFileSync(p, JSON.stringify(data, null, 2), 'utf-8'),
      buildRecordSummary: (full, id, st, now) => ({ id, title: full.title, reimbStatus: full.reimbStatus, total: full.total, updatedAt: now }),
      upsertRecordSummary: (dir, summary) => {
        const ip = path.join(dir, 'index.json');
        const list = fs.existsSync(ip) ? JSON.parse(fs.readFileSync(ip, 'utf-8')) : [];
        const next = [summary, ...list.filter((x) => x.id !== summary.id)];
        fs.writeFileSync(ip, JSON.stringify(next, null, 2), 'utf-8');
      },
      loadTeapkgMod: async () => ({ unpackTeapkg, resolveImportRecordConflict }),
    };
    vm.createContext(sandbox);
    vm.runInContext(`${persistSrc}\n${importBufSrc}\nthis.__importTeapkgBuffer = importTeapkgBuffer;`, sandbox);

    // A) 选 keep：跳过写入，本地 record.json / 附件 / index.json 100% 原样保留
    const keepRes = await sandbox.__importTeapkgBuffer(Buffer.from(packed.zipBytes), 'keep');
    assert.equal(keepRes.ok, true);
    assert.equal(keepRes.imported.length, 0, 'keep 冲突时 imported 应为 0');
    assert.equal(keepRes.skipped.length, 1, 'keep 冲突时 skipped 应为 1');
    assert.equal(keepRes.skipped[0].id, existingId);
    assert.equal(keepRes.conflicts[0].skipped, true);
    assert.equal(fs.readFileSync(origRecPath, 'utf-8'), origRecText, 'keep 绝不可修改原 record.json');
    assert.deepEqual(fs.readFileSync(origAttPath), origAttBytes, 'keep 绝不可修改原附件字节');
    assert.equal(fs.readFileSync(indexPath, 'utf-8'), origIndexText, 'keep 绝不可修改原 index.json');

    // B) 选 overwrite：正常覆盖更新
    const overRes = await sandbox.__importTeapkgBuffer(Buffer.from(packed.zipBytes), 'overwrite');
    assert.equal(overRes.ok, true);
    assert.equal(overRes.imported.length, 1);
    assert.equal(overRes.skipped.length, 0);
    const updatedRec = JSON.parse(fs.readFileSync(origRecPath, 'utf-8'));
    assert.equal(updatedRec.total, 9999.99, 'overwrite 应更新 record.json');
    const updatedAttPath = path.join(filesDir, updatedRec.storedFiles.f1);
    assert.deepEqual(Array.from(fs.readFileSync(updatedAttPath)), Array.from(incomingAttBytes), 'overwrite 应更新附件字节');

    // C) 选 clone：另存新 ID 副本
    const cloneRes = await sandbox.__importTeapkgBuffer(Buffer.from(packed.zipBytes), 'clone');
    assert.equal(cloneRes.ok, true);
    assert.equal(cloneRes.imported.length, 1);
    assert.equal(cloneRes.skipped.length, 0);
    assert.notEqual(cloneRes.imported[0].id, existingId, 'clone 必须生成新 ID');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
