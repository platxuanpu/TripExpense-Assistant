// ============================================================
// 票据整理、规范归档、安全 CSV 台账与待整理票夹（Inbox）多场次聚类引擎
// 纯函数模块：不直接读写磁盘，供渲染层与主进程共享复用
// ============================================================
import { sortAndChainLegs, toCents, fromCents, checkCrossRecordDuplicates } from './compute.js';
import { extractCleanCity } from './rules.js';
import {
  KIND_LABEL,
  daysBetween,
  checkBuyerCompliance,
  classifyDailyExpenseItem,
  extractSellerName,
} from './parse.js';

const INVALID_FILENAME_RE = /[<>:"/\\|?*\u0000-\u001F]+/g;
const CSV_FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const REJECTED_KINDS = new Set(['non-reimbursable', 'dining', 'void-red', 'reference']);
const TRAVEL_CORE_KINDS = new Set(['train', 'plane', 'ship', 'transport-other', 'lodging']);
const TRAVEL_ATTACH_KINDS = new Set(['doc', 'lodging-folio']);

export function sanitizeFileToken(raw, maxLen = 20) {
  const s = String(raw || '')
    .replace(INVALID_FILENAME_RE, '')
    .replace(/\s+/g, '')
    .replace(/\.+$/g, '')
    .trim();
  if (!s) return '';
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function fileExtensionOf(file) {
  const name = String(file?.name || '').trim();
  const m = name.match(/\.([A-Za-z0-9]{1,8})$/);
  if (m) return `.${m[1].toLowerCase()}`;
  const ext = String(file?.ext || '').replace(/^\./, '').toLowerCase();
  return ext && /^[a-z0-9]{1,8}$/.test(ext) ? `.${ext}` : '';
}

function fmtAmountToken(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return '';
  const fixed = n.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
  return `${fixed}元`;
}

function fmtPointToken(raw, mode = 'city') {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (mode === 'city') {
    return sanitizeFileToken(extractCleanCity(s) || s.replace(/(?:国际机场|机场|站)$/, ''), 10);
  }
  return sanitizeFileToken(s.replace(/(?:国际机场|机场|站)$/, ''), 10);
}

function invTail8(invNo) {
  const s = String(invNo || '').replace(/[^A-Za-z0-9]/g, '');
  if (!s) return '';
  return s.length > 8 ? s.slice(-8) : s;
}

function uniqTargetName(baseName, ext, usedSet) {
  const cleanBase = sanitizeFileToken(baseName, 96) || '原票附件';
  let candidate = `${cleanBase}${ext}`;
  let seq = 2;
  while (usedSet.has(candidate.toLowerCase())) {
    candidate = `${cleanBase}_${seq}${ext}`;
    seq += 1;
  }
  usedSet.add(candidate.toLowerCase());
  return candidate;
}

function shortenSellerName(raw, maxLen = 14) {
  const s = String(raw || '')
    .replace(/\s+/g, '')
    .replace(/(?:股份)?有限责任公司|有限公司|责任公司|酒店管理(?:分)?公司|科技(?:发展)?(?:分)?公司|商贸(?:分)?公司|文化传播(?:分)?公司|分公司|经营部/g, '')
    .trim();
  const clean = sanitizeFileToken(s || raw, maxLen);
  return clean || '销方';
}

function isPureCityToken(token, cityHint = '') {
  const t = String(token || '').replace(/(?:省|市|州|县|区|自治区|特别行政区)$/g, '').trim();
  if (!t) return true;
  const c1 = String(cityHint || '').replace(/(?:省|市|州|县|区)$/g, '').trim();
  const c2 = extractCleanCity(t);
  if (c1 && t === c1) return true;
  if (c2 && t === c2) return true;
  return false;
}

function pickLodgingNameToken(l, f) {
  const cityHint = l.city || f?.data?.city || '';
  const rawHotel = String(l.hotel || f?.data?.hotel || '').trim();
  let token = sanitizeFileToken(rawHotel, 18);

  // P2-4：当酒店名清洗后仅剩纯城市名（如“海口”“贵阳市”）时，回退提取销方核心字号或保留原简称
  if (!token || isPureCityToken(token, cityHint)) {
    const sellerRaw = f?.data?.seller || (f?.text ? extractSellerName(f.text) : '') || rawHotel;
    const sellerShort = shortenSellerName(sellerRaw, 18);
    if (sellerShort && !isPureCityToken(sellerShort, cityHint)) {
      token = sellerShort;
    } else if (sellerRaw) {
      const fallbackRaw = sanitizeFileToken(sellerRaw, 18);
      if (fallbackRaw && !isPureCityToken(fallbackRaw, cityHint)) {
        token = fallbackRaw;
      }
    }
    if (!token || isPureCityToken(token, cityHint)) {
      const fileStem = sanitizeFileToken((f?.name || '').replace(/\.[^.]+$/, '').replace(/\d{4}[-_/.]?\d{2}[-_/.]?\d{2}/g, ''), 16);
      if (fileStem && !isPureCityToken(fileStem, cityHint) && !/^(?:发票|住宿|住宿发票|电子发票)$/.test(fileStem)) {
        token = fileStem;
      }
    }
  }
  return token || sanitizeFileToken(cityHint || '住宿发票', 18) || '住宿发票';
}

function buildPayload(file, targetName, category, summary) {
  return {
    fileId: file.id,
    rawFileId: file.rawFileId || '',
    sourceRecordId: file.sourceRecordId || '',
    storedFileName: file.storedFileName || '',
    b64: file.rawB64 || '',
    originalName: file.name || '',
    targetName,
    category,
    summary,
  };
}

// ============================================================
// 一、安全 UTF-8 BOM CSV 生成器（防御 Excel CSV 公式注入）
// ============================================================
export function escapeCsvCell(value) {
  let str = String(value ?? '').replace(/\r\n/g, ' ').replace(/[\r\n]/g, ' ');
  const trimmedStart = str.trimStart();
  if (CSV_FORMULA_PREFIX_RE.test(str) || CSV_FORMULA_PREFIX_RE.test(trimmedStart)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str) || str.startsWith("'")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildUtf8BomCsv(headers, rows) {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows || []) {
    lines.push((row || []).map(escapeCsvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

// ============================================================
// 二、单次出差原票规范归档（P2-4 增强：同城换乘回退站点名 + 无日期住宿空档日 + 酒店字号兜底）
// ============================================================
export function buildTravelOriginalArchivePlan(state, calc = null) {
  const files = Array.isArray(state?.files) ? state.files : [];
  const fileById = Object.fromEntries(files.filter(Boolean).map((f) => [f.id, f]));
  const usedNames = new Set();
  const seenFileIds = new Set();
  const items = [];
  const routeNameMode = state?.routeNameMode || 'city';
  const defaultWho = sanitizeFileToken((state?.travelers || '').split(/[,，、;；\s]+/)[0] || '', 10);

  const canArchiveFile = (f) => {
    if (!f || f.ignored || f.duplicateOf || f.status === 'error') return false;
    if (seenFileIds.has(f.id)) return false;
    return true;
  };

  let seq = 0;
  const nextSeq = () => String(++seq).padStart(2, '0');

  // 1) 城市间交通（按 sortAndChainLegs 顺序）
  if (!state?.officialCar) {
    const orderedLegs = sortAndChainLegs((state?.legs || []).filter((l) => l && ((Number(l.amount) || 0) > 0 || (Number(l.fee) || 0) > 0)));
    for (const l of orderedLegs) {
      const f = l.fileId ? fileById[l.fileId] : null;
      if (!canArchiveFile(f)) continue;
      seenFileIds.add(f.id);
      const ext = fileExtensionOf(f);
      const totalAmt = fromCents(toCents(l.amount) + toCents(l.fee));
      let fromT = fmtPointToken(l.from, routeNameMode);
      let toT = fmtPointToken(l.to, routeNameMode);
      // P2-4：同城换乘（如 贵阳北→贵阳东 清洗后同为 贵阳）自动回退票面站点名
      if (routeNameMode === 'city' && fromT && toT && fromT === toT) {
        const rawFrom = fmtPointToken(l.from, 'raw');
        const rawTo = fmtPointToken(l.to, 'raw');
        if (rawFrom && rawTo && rawFrom !== rawTo) {
          fromT = rawFrom;
          toT = rawTo;
        }
      }
      const routeT = fromT && toT ? `${fromT}-${toT}` : (fromT || toT || '行程');
      const codeT = sanitizeFileToken(l.flight || l.trainNo || '', 12);
      const whoT = sanitizeFileToken(l.passenger || defaultWho, 10);
      const amtT = fmtAmountToken(totalAmt);
      const tailT = invTail8(l.invoiceNo || f.data?.invoiceNo);
      const parts = [nextSeq(), '交通', l.date || l.invoiceDate || '无日期', routeT, codeT, whoT, amtT, tailT].filter(Boolean);
      const targetName = uniqTargetName(parts.join('_'), ext, usedNames);
      items.push(buildPayload(f, targetName, '城市间交通', `${l.date || ''} ${routeT} ${amtT}`.trim()));
    }
  }

  // 2) 住宿费（P2-4：优先采用 compute 分配到的实际核算入住日，再按日期升序）
  const resolveLodgingArchiveDate = (l) => {
    if (l.checkIn) return l.checkIn;
    if (l.id && calc?.lodgingAssignedDates?.[l.id]) return calc.lodgingAssignedDates[l.id];
    if (l.fileId && calc?.lodgingAssignedDates?.[l.fileId]) return calc.lodgingAssignedDates[l.fileId];
    if (Array.isArray(calc?.lodgingDetails)) {
      const hit = calc.lodgingDetails.find((d) => d.id === l.id);
      const d0 = hit?.assignedDates?.find(Boolean);
      if (d0) return d0;
    }
    return l.invoiceDate || '';
  };

  const orderedLodging = [...(state?.lodging || [])]
    .filter((l) => l && (Number(l.amount) || 0) > 0)
    .sort((a, b) => (resolveLodgingArchiveDate(a) || '9999-99-99').localeCompare(resolveLodgingArchiveDate(b) || '9999-99-99'));

  for (const l of orderedLodging) {
    const f = l.fileId ? fileById[l.fileId] : null;
    if (!canArchiveFile(f)) continue;
    seenFileIds.add(f.id);
    const ext = fileExtensionOf(f);
    const dateT = resolveLodgingArchiveDate(l) || '无日期';
    const hotelT = pickLodgingNameToken(l, f);
    const nightsT = Number(l.nights) > 0 ? `${l.nights}晚` : '';
    const amtT = fmtAmountToken(l.amount);
    const tailT = invTail8(l.invoiceNo || f.data?.invoiceNo);
    const parts = [nextSeq(), '住宿', dateT, hotelT, nightsT, amtT, tailT].filter(Boolean);
    const targetName = uniqTargetName(parts.join('_'), ext, usedNames);
    items.push(buildPayload(f, targetName, '住宿费', `${dateT} ${hotelT} ${nightsT} ${amtT}`.trim()));
  }

  // 3) 其他合规费用（按发生日期升序）
  const orderedMisc = [...(state?.misc || [])]
    .filter((m) => m && (Number(m.amount) || 0) > 0)
    .sort((a, b) => (a.date || '9999-99-99').localeCompare(b.date || '9999-99-99'));
  for (const m of orderedMisc) {
    const f = m.fileId ? fileById[m.fileId] : null;
    if (!canArchiveFile(f)) continue;
    seenFileIds.add(f.id);
    const ext = fileExtensionOf(f);
    const dateT = m.date || f.data?.date || '无日期';
    const itemT = sanitizeFileToken(m.item || f.data?.item || '其他费用', 16);
    const amtT = fmtAmountToken(m.amount);
    const tailT = invTail8(m.invoiceNo || f.data?.invoiceNo);
    const parts = [nextSeq(), '其他', dateT, itemT, amtT, tailT].filter(Boolean);
    const targetName = uniqTargetName(parts.join('_'), ext, usedNames);
    items.push(buildPayload(f, targetName, '其他费用', `${dateT} ${itemT} ${amtT}`.trim()));
  }

  // 4) 附带通知文件（doc）与酒店水单附单（lodging-folio）
  for (const f of files) {
    if (!canArchiveFile(f)) continue;
    const ext = fileExtensionOf(f);
    if (f.kind === 'doc') {
      seenFileIds.add(f.id);
      const titleT = sanitizeFileToken(f.data?.title || f.name.replace(/\.[^.]+$/, ''), 26) || '出差通知';
      const targetName = uniqTargetName(`附件_通知_${titleT}`, ext, usedNames);
      items.push(buildPayload(f, targetName, '出差依据文件', titleT));
    } else if (f.kind === 'lodging-folio') {
      seenFileIds.add(f.id);
      const hotelT = sanitizeFileToken(f.data?.hotel || f.name.replace(/\.[^.]+$/, ''), 20) || '住宿明细';
      const targetName = uniqTargetName(`附单_酒店水单_${hotelT}`, ext, usedNames);
      items.push(buildPayload(f, targetName, '住宿消费附单（不重复计费）', hotelT));
    }
  }

  // 5) 整理被排除/未归档的文件说明
  const skipped = [];
  for (const f of files) {
    if (!f || seenFileIds.has(f.id)) continue;
    let reason = '未计入本单报销';
    if (f.status === 'error') reason = `解析失败：${f.error || '文件异常'}`;
    else if (f.duplicateOf) reason = '重复票据已自动拦截';
    else if (f.ignored) reason = '已手动忽略';
    else if (calc?.crossDupMap?.[f.id]) reason = `跨单重复报销拦截（${calc.crossDupMap[f.id].recordTitle}）`;
    else if (['non-reimbursable', 'dining', 'void-red'].includes(f.kind)) {
      reason = `${KIND_LABEL[f.kind] || '不予报销'}：${f.reason || '按差旅费管理办法不予报销'}`;
    }
    skipped.push({ name: f.name || '', kind: f.kind || '', reason });
  }

  const headerLines = [
    '============================================================',
    '差旅报销原始票据规范归档清单',
    '============================================================',
    `出差人：${[state?.travelers, state?.companions, state?.students ? `${state.students}(学生)` : ''].filter(Boolean).join('、') || '未填'}`,
    `目的地：${state?.destination || '未填'}`,
    `出差日期：${state?.start || '?'} 至 ${state?.end || '?'}`,
    `出差事由：${state?.purpose || '未填'}`,
    `归档有效原票与附件：共 ${items.length} 份`,
    '',
    '一、已归档原票与附件明细（按报销明细顺序排列）',
  ];
  if (!items.length) {
    headerLines.push('  （暂无可归档的原始文件）');
  } else {
    items.forEach((it, idx) => {
      headerLines.push(`  ${String(idx + 1).padStart(2, '0')}. [${it.category}] ${it.targetName}`);
      headerLines.push(`      原文件名：${it.originalName}${it.summary ? ` ｜ 摘要：${it.summary}` : ''}`);
    });
  }
  if (skipped.length) {
    headerLines.push('', '二、本单未归入报销原票的文件说明（供自查/核对）');
    skipped.forEach((sk, idx) => {
      headerLines.push(`  ${String(idx + 1).padStart(2, '0')}. ${sk.name} —— ${sk.reason}`);
    });
  }
  headerLines.push('', '注：所有原票均保留原始电子文件字节（PDF/OFD/图片/文档），未压缩或篡改数字签名。');

  return {
    subDir: '原票归档',
    items,
    skipped,
    manifestName: '归档清单说明.txt',
    manifestText: headerLines.join('\n') + '\n',
  };
}

// ============================================================
// 三、纯日常非差旅票据批量整理器（Task C1 后半段）
// ============================================================
export function buildDailyExpenseArchivePlan(files) {
  const list = Array.isArray(files) ? files.filter(Boolean) : [];
  const usedNames = new Set();
  const seenInv = new Set();
  const seenHash = new Set();
  const validFiles = [];
  const duplicates = [];

  for (const f of list) {
    if (f.ignored || f.status === 'error' || f.kind === 'void-red') continue;
    const invNo = String(f.data?.invoiceNo || '').trim();
    const hash = String(f.hash || '').trim();
    if ((invNo && invNo.length >= 8 && seenInv.has(invNo)) || (hash && seenHash.has(hash))) {
      duplicates.push({ fileId: f.id, name: f.name || '', invoiceNo: invNo, reason: '重复发票已自动去重' });
      continue;
    }
    if (invNo && invNo.length >= 8) seenInv.add(invNo);
    if (hash) seenHash.add(hash);
    validFiles.push(f);
  }

  validFiles.sort((a, b) => {
    const da = a.data?.date || a.data?.invoiceDate || '9999-99-99';
    const db = b.data?.date || b.data?.invoiceDate || '9999-99-99';
    return da.localeCompare(db)
      || String(a.data?.invoiceNo || '').localeCompare(String(b.data?.invoiceNo || ''))
      || String(a.name || '').localeCompare(String(b.name || ''));
  });

  const items = [];
  const warnings = [];
  const csvRows = [];
  let totalCents = 0;

  validFiles.forEach((f, idx) => {
    const d = f.data || {};
    const seqStr = String(idx + 1).padStart(2, '0');
    const dateT = d.date || d.invoiceDate || '无日期';
    const itemRaw = d.item || d.dailyCategory || '日常费用';
    const itemT = sanitizeFileToken(itemRaw, 16) || '日常费用';
    const sellerRaw = d.seller || '';
    const sellerT = sellerRaw ? shortenSellerName(sellerRaw, 14) : '';
    const amt = Number(d.amount) || 0;
    const amtT = fmtAmountToken(amt);
    const tailT = invTail8(d.invoiceNo);
    const ext = fileExtensionOf(f);

    const parts = [seqStr, '日常', dateT, itemT, sellerT, amtT, tailT].filter(Boolean);
    const targetName = uniqTargetName(parts.join('_'), ext, usedNames);

    const buyerCheck = d.buyerCheck && typeof d.buyerCheck.status === 'string'
      ? d.buyerCheck
      : checkBuyerCompliance(d.buyer);
    const dailyInfo = d.dailyCategory
      ? { isDailyExpense: true, dailyCategory: d.dailyCategory }
      : classifyDailyExpenseItem(f.text || '', d.item || '', f.name || '');
    const category = dailyInfo.dailyCategory || '日常报销';

    totalCents += Math.max(0, toCents(amt));

    if (!buyerCheck.ok) {
      warnings.push({
        fileId: f.id,
        name: f.name || '',
        status: buyerCheck.status,
        buyer: buyerCheck.buyer,
        msg: `${f.name || targetName}：${buyerCheck.warning}`,
      });
    }

    const buyerStatusText = buyerCheck.ok
      ? '合规'
      : buyerCheck.status === 'missing'
        ? '未识别抬头(需核对)'
        : buyerCheck.status === 'personal'
          ? `异常:疑似个人(${buyerCheck.buyer})`
          : `异常:非本学院(${buyerCheck.buyer})`;

    items.push({
      ...buildPayload(f, targetName, category, `${dateT} ${itemT} ${amtT}`.trim()),
      seq: idx + 1,
      date: dateT,
      seller: sellerRaw,
      item: itemRaw,
      amount: amt,
      taxAmount: Number(d.taxAmount) || 0,
      invoiceNo: d.invoiceNo || '',
      buyer: buyerCheck.buyer,
      buyerCheck,
    });

    csvRows.push([
      seqStr,
      dateT === '无日期' ? '' : dateT,
      category,
      sellerRaw,
      itemRaw,
      amt ? amt.toFixed(2) : '',
      d.taxAmount ? Number(d.taxAmount).toFixed(2) : '',
      d.invoiceNo || '',
      buyerCheck.buyer || '',
      buyerStatusText,
      f.name || '',
      targetName,
    ]);
  });

  const csvHeaders = [
    '序号',
    '开票日期',
    '费用类别',
    '销售方',
    '项目品名',
    '价税合计(元)',
    '税额(元)',
    '发票号码',
    '购买方抬头',
    '抬头校验',
    '原文件名',
    '规范文件名',
  ];

  return {
    subDir: '日常票据归档',
    items,
    duplicates,
    warnings,
    totalAmount: fromCents(totalCents),
    totalCents,
    csvName: '票据汇总台账.csv',
    csvText: buildUtf8BomCsv(csvHeaders, csvRows),
  };
}

// ============================================================
// 四、年度报销台账 CSV 导出（Task C3）
// ============================================================
const REIMB_STATUS_LABELS = {
  draft: '待补票/草稿',
  pending: '待交财务',
  submitted: '已交财务(垫付中)',
  returned: '财务退回待改',
  paid: '已报销到账',
};

export function buildAnnualLedgerCsv(records) {
  const list = Array.isArray(records) ? records.filter(Boolean) : [];
  const headers = [
    '单据ID',
    '出差日期',
    '结束日期',
    '出差人',
    '随行人员',
    '随行学生',
    '目的地',
    '出差事由',
    '经费项目',
    '报销状态',
    '报销总额(元)',
    '发票张数',
    '退单/备注',
    '最后更新',
  ];
  const rows = list.map((r) => [
    r.id || '',
    r.start || '',
    r.end || '',
    r.travelers || '',
    r.companions || '',
    r.students || '',
    r.destination || '',
    r.purpose || '',
    r.fundProject || '',
    REIMB_STATUS_LABELS[r.reimbStatus] || r.reimbStatus || '待交财务',
    Number.isFinite(Number(r.total)) ? Number(r.total).toFixed(2) : '0.00',
    Number.isFinite(Number(r.invoiceCount)) ? String(r.invoiceCount) : '0',
    r.returnNote || '',
    r.savedAt || '',
  ]);
  return {
    csvName: '年度报销台账.csv',
    csvText: buildUtf8BomCsv(headers, rows),
  };
}

// ============================================================
// 五、待整理票夹（Inbox）多场次自动聚类拆单算法（Task C2）
// ============================================================
function isDailyInvoiceFile(f) {
  if (!f || f.kind !== 'invoice-other') return false;
  if (f.subType === 'daily-expense' || f.data?.isDailyExpense === true) return true;
  const info = classifyDailyExpenseItem(f.text || '', f.data?.item || '', f.name || '');
  return info.isDailyExpense;
}

function isHomeCity(city) {
  return /凯里/.test(String(city || ''));
}

function fileCitiesOf(f) {
  const d = f?.data || {};
  const set = new Set();
  const add = (raw) => {
    const c = extractCleanCity(raw) || String(raw || '').replace(/(?:国际机场|机场|站|市|州|县|区)$/, '').trim();
    if (c && c.length >= 2) set.add(c);
  };
  if (d.from) add(d.from);
  if (d.to) add(d.to);
  if (d.city) add(d.city);
  if (d.place) add(d.place);
  for (const c of d.cities || []) add(c);
  return [...set];
}

function coreMetaOf(f) {
  const d = f?.data || {};
  const isLeg = f.kind === 'train' || f.kind === 'plane' || f.kind === 'ship' || f.kind === 'transport-other';
  const fromCity = isLeg ? (extractCleanCity(d.from) || String(d.from || '').replace(/(?:国际机场|机场|站)$/, '').trim()) : '';
  const toCity = isLeg ? (extractCleanCity(d.to) || String(d.to || '').replace(/(?:国际机场|机场|站)$/, '').trim()) : '';
  let eventStart = '';
  let eventEnd = '';
  if (isLeg) {
    eventStart = d.date || d.invoiceDate || '';
    eventEnd = eventStart;
  } else if (f.kind === 'lodging') {
    eventStart = d.checkIn || d.invoiceDate || '';
    eventEnd = d.checkOut || d.checkIn || d.invoiceDate || '';
  }
  const hasExplicitStay = f.kind === 'lodging' && Boolean(d.checkIn);
  const isReturnHome = isLeg && isHomeCity(toCity) && !isHomeCity(fromCity);
  const isDepartHome = isLeg && isHomeCity(fromCity) && !isHomeCity(toCity);
  const time = String(d.time || '');
  return {
    file: f,
    isLeg,
    fromCity,
    toCity,
    cities: fileCitiesOf(f),
    eventStart,
    eventEnd,
    hasExplicitStay,
    isReturnHome,
    isDepartHome,
    time,
    amountCents: Math.max(0, toCents(d.amount)) + (f.kind === 'plane' ? Math.max(0, toCents(d.fee)) : 0),
  };
}

function calendarGapDays(a, b) {
  if (!a || !b) return 0;
  const ms = new Date(b.slice(0, 10) + 'T00:00:00') - new Date(a.slice(0, 10) + 'T00:00:00');
  return Math.round(ms / 86400000);
}

function summarizeTripCluster(clusterFiles, idx) {
  const ordered = [...clusterFiles];
  const dateCandidates = [];
  const cityCounts = new Map();
  const travelerSet = new Set();
  let totalCents = 0;
  let billableCount = 0;
  let hasDoc = false;
  let coreCount = 0;

  for (const f of ordered) {
    const d = f.data || {};
    if (f.kind === 'doc') {
      hasDoc = true;
      if (d.start) dateCandidates.push(d.start);
      if (d.end) dateCandidates.push(d.end);
    } else if (TRAVEL_CORE_KINDS.has(f.kind)) {
      coreCount += 1;
      billableCount += 1;
      totalCents += Math.max(0, toCents(d.amount)) + (f.kind === 'plane' ? Math.max(0, toCents(d.fee)) : 0);
      if (d.date) dateCandidates.push(d.date);
      if (d.checkIn) dateCandidates.push(d.checkIn);
      if (d.checkOut) dateCandidates.push(d.checkOut);
      if (!d.date && !d.checkIn && d.invoiceDate) dateCandidates.push(d.invoiceDate);
    } else if (f.kind === 'invoice-other') {
      billableCount += 1;
      totalCents += Math.max(0, toCents(d.amount));
      if (d.date || d.invoiceDate) dateCandidates.push(d.date || d.invoiceDate);
    } else if (f.kind === 'lodging-folio') {
      if (d.checkIn) dateCandidates.push(d.checkIn);
      if (d.checkOut) dateCandidates.push(d.checkOut);
    }

    if (d.passenger) {
      const p = String(d.passenger).trim();
      if (p && p.length <= 16) travelerSet.add(p);
    }
    for (const c of fileCitiesOf(f)) {
      if (!isHomeCity(c)) {
        // 住宿与出差通知所在城市权重更高，防止中转城市抢占目的地
        const weight = f.kind === 'lodging' || f.kind === 'doc' ? 3 : 1;
        cityCounts.set(c, (cityCounts.get(c) || 0) + weight);
      }
    }
  }

  dateCandidates.sort();
  const start = dateCandidates[0] || '';
  const end = dateCandidates[dateCandidates.length - 1] || start;
  const days = start && end && end >= start ? daysBetween(start, end) : 0;

  let destination = '';
  let bestScore = -1;
  for (const [city, sc] of cityCounts.entries()) {
    if (sc > bestScore) {
      bestScore = sc;
      destination = city;
    }
  }
  const docTitle = ordered.find((f) => f.kind === 'doc')?.data?.title || '';

  return {
    id: `trip_${String(idx + 1).padStart(2, '0')}`,
    destination: destination || '待确认目的地',
    cities: [...cityCounts.keys()],
    start,
    end,
    days,
    travelers: [...travelerSet],
    purpose: docTitle,
    fileCount: ordered.length,
    billableCount,
    totalAmount: fromCents(totalCents),
    totalCents,
    hasDoc,
    isPreApprovalOnly: coreCount === 0 && hasDoc,
    files: ordered,
  };
}

export function clusterInboxFiles(files, claimedIndex = []) {
  const list = Array.isArray(files) ? files.filter(Boolean) : [];
  const crossDup = checkCrossRecordDuplicates(list, claimedIndex, '');

  const rejected = [];
  const daily = [];
  const travelCore = [];
  const attachments = []; // doc, lodging-folio, 差旅关联 invoice-other（如会务注册费）

  const seenInv = new Set();
  const seenHash = new Set();

  // 第一步：剔除跨单重复、本批重复、不予报销废票，分流非差旅日常发票
  for (const f of list) {
    if (f.status === 'error') {
      rejected.push({ file: f, rejectType: 'error', reason: `解析失败：${f.error || '文件异常'}` });
      continue;
    }
    if (REJECTED_KINDS.has(f.kind)) {
      rejected.push({
        file: f,
        rejectType: f.kind,
        reason: f.reason || `${KIND_LABEL[f.kind] || '不予报销'}（按差旅费管理办法不予报销）`,
      });
      continue;
    }
    if (crossDup.map[f.id]) {
      const hit = crossDup.map[f.id];
      rejected.push({
        file: f,
        rejectType: 'cross-dup',
        reason: `跨单重复报销拦截：已在「${hit.recordTitle || hit.recordId}」中申报`,
        hit,
      });
      continue;
    }
    const invNo = String(f.data?.invoiceNo || '').trim();
    const hash = String(f.hash || '').trim();
    const isBillableKind = TRAVEL_CORE_KINDS.has(f.kind) || f.kind === 'invoice-other';
    if (isBillableKind && ((invNo && invNo.length >= 8 && seenInv.has(invNo)) || (hash && seenHash.has(hash)))) {
      rejected.push({
        file: f,
        rejectType: 'batch-dup',
        reason: invNo ? `本批重复发票（发票号 ${invNo}）` : '本批重复文件',
      });
      continue;
    }
    if (isBillableKind) {
      if (invNo && invNo.length >= 8) seenInv.add(invNo);
      if (hash) seenHash.add(hash);
    }

    if (isDailyInvoiceFile(f)) {
      daily.push(f);
    } else if (TRAVEL_CORE_KINDS.has(f.kind)) {
      travelCore.push(coreMetaOf(f));
    } else if (TRAVEL_ATTACH_KINDS.has(f.kind) || f.kind === 'invoice-other') {
      attachments.push(f);
    } else {
      rejected.push({ file: f, rejectType: 'unknown', reason: f.reason || '未能识别的票据或附件' });
    }
  }

  // 收集覆盖长区间的桥接跨度（长住宿票 / 长培训通知），避免合法长出差被误切
  const bridges = [];
  for (const m of travelCore) {
    if (m.file.kind === 'lodging' && m.eventStart && m.eventEnd && calendarGapDays(m.eventStart, m.eventEnd) >= 4) {
      bridges.push({ start: m.eventStart, end: m.eventEnd });
    }
  }
  for (const att of attachments) {
    if (att.kind === 'doc' && att.data?.start && att.data?.end && calendarGapDays(att.data.start, att.data.end) >= 4) {
      bridges.push({ start: att.data.start, end: att.data.end });
    }
  }
  const hasCoveringBridge = (d1, d2) => bridges.some((b) => b.start <= d1 && b.end >= d2);

  // 第二步：对核心差旅凭证按发生日期排序并执行行程边界切分
  const datedCore = travelCore.filter((m) => m.eventStart);
  const undatedCore = travelCore.filter((m) => !m.eventStart);

  datedCore.sort((a, b) => {
    const dc = a.eventStart.localeCompare(b.eventStart);
    if (dc !== 0) return dc;
    // 同日：去程优先于返程，早时刻优先于晚时刻
    if (a.isReturnHome !== b.isReturnHome) return a.isReturnHome ? 1 : -1;
    return (a.time || '99:99').localeCompare(b.time || '99:99');
  });

  const rawClusters = [];
  let cur = null;

  for (const m of datedCore) {
    if (!cur) {
      cur = {
        items: [m],
        minStart: m.eventStart,
        maxEnd: m.eventEnd || m.eventStart,
        returnedHome: m.isReturnHome,
        returnDate: m.isReturnHome ? m.eventStart : '',
        cities: new Set(m.cities),
      };
      rawClusters.push(cur);
      continue;
    }

    const gapFromMax = calendarGapDays(cur.maxEnd, m.eventStart);
    const gapFromReturn = cur.returnedHome && cur.returnDate ? calendarGapDays(cur.returnDate, m.eventStart) : -1;

    // 边界判定 1：已返程回凯里且新票据间隔 >= 1 天（排除紧随返程后 1-2 天补开的同城无入住日住宿发票）
    const isPostTripLodgingInvoice =
      m.file.kind === 'lodging' &&
      !m.hasExplicitStay &&
      gapFromReturn >= 0 &&
      gapFromReturn <= 2 &&
      m.cities.some((c) => !isHomeCity(c) && cur.cities.has(c));

    const splitByHomeReturn =
      cur.returnedHome &&
      gapFromReturn >= 1 &&
      !isPostTripLodgingInvoice &&
      !(m.file.kind === 'lodging' && m.hasExplicitStay && m.eventStart <= cur.returnDate);

    // 边界判定 2：相邻有效差旅票日期断层 > 4 天，且无覆盖该区间的长住宿票或长培训通知
    const splitByDateGap = gapFromMax > 4 && !hasCoveringBridge(cur.maxEnd, m.eventStart);

    if (splitByHomeReturn || splitByDateGap) {
      cur = {
        items: [m],
        minStart: m.eventStart,
        maxEnd: m.eventEnd || m.eventStart,
        returnedHome: m.isReturnHome,
        returnDate: m.isReturnHome ? m.eventStart : '',
        cities: new Set(m.cities),
      };
      rawClusters.push(cur);
    } else {
      cur.items.push(m);
      if (m.eventStart < cur.minStart) cur.minStart = m.eventStart;
      const itemEnd = m.eventEnd || m.eventStart;
      if (itemEnd > cur.maxEnd) cur.maxEnd = itemEnd;
      if (m.isReturnHome && (!cur.returnDate || m.eventStart >= cur.returnDate)) {
        cur.returnedHome = true;
        cur.returnDate = m.eventStart;
      }
      for (const c of m.cities) cur.cities.add(c);
    }
  }

  // 将无日期差旅票吸附到城市最吻合的簇（若无簇则新建一簇）
  for (const m of undatedCore) {
    let best = rawClusters.find((c) => m.cities.some((city) => !isHomeCity(city) && c.cities.has(city)));
    if (!best && rawClusters.length) best = rawClusters[rawClusters.length - 1];
    if (best) {
      best.items.push(m);
      for (const c of m.cities) best.cities.add(c);
    } else {
      rawClusters.push({
        items: [m],
        minStart: '',
        maxEnd: '',
        returnedHome: false,
        returnDate: '',
        cities: new Set(m.cities),
      });
    }
  }

  const clusterFileLists = rawClusters.map((c) => ({
    minStart: c.minStart,
    maxEnd: c.maxEnd,
    cities: c.cities,
    files: c.items.map((x) => x.file),
  }));

  // 第三步：将通知（doc）、酒店水单（lodging-folio）和差旅会务注册费自动吸附到对应差旅簇
  for (const att of attachments) {
    const d = att.data || {};
    const attStart = d.start || d.checkIn || d.date || d.invoiceDate || '';
    const attEnd = d.end || d.checkOut || attStart;
    const attCities = fileCitiesOf(att).filter((c) => !isHomeCity(c));

    let bestCluster = null;
    let bestScore = 0;

    for (const cl of clusterFileLists) {
      let score = 0;
      if (attStart && cl.minStart && cl.maxEnd) {
        const overlaps = attStart <= cl.maxEnd && attEnd >= cl.minStart;
        if (overlaps) {
          score += 10;
        } else {
          const dist = Math.min(
            Math.abs(calendarGapDays(attStart, cl.minStart)),
            Math.abs(calendarGapDays(attStart, cl.maxEnd)),
            Math.abs(calendarGapDays(attEnd, cl.minStart)),
            Math.abs(calendarGapDays(attEnd, cl.maxEnd))
          );
          if (dist <= 3) score += 6 - dist;
        }
      }
      if (attCities.some((c) => cl.cities.has(c))) {
        score += 5;
      }
      if (score > bestScore) {
        bestScore = score;
        bestCluster = cl;
      }
    }

    if (bestCluster && bestScore > 0) {
      bestCluster.files.push(att);
    } else if (att.kind === 'doc') {
      // 独立事前审批通知（尚无车票/住宿）单独形成一簇，支持一键进事前审批
      clusterFileLists.push({
        minStart: attStart,
        maxEnd: attEnd,
        cities: new Set(attCities),
        files: [att],
      });
    } else if (clusterFileLists.length === 1) {
      clusterFileLists[0].files.push(att);
    } else if (att.kind === 'invoice-other') {
      // 无对应差旅簇的普票转入日常票夹兜底，避免凭空丢失
      daily.push(att);
    } else {
      rejected.push({ file: att, rejectType: 'unmatched-folio', reason: '未匹配到对应差旅簇的酒店水单附单' });
    }
  }

  clusterFileLists.sort((a, b) => (a.minStart || '9999-99-99').localeCompare(b.minStart || '9999-99-99'));
  const trips = clusterFileLists.map((cl, idx) => summarizeTripCluster(cl.files, idx));
  const dailyPlan = buildDailyExpenseArchivePlan(daily);

  return {
    trips,
    dailyFiles: daily,
    dailyPlan,
    rejected,
    stats: {
      totalFiles: list.length,
      tripCount: trips.length,
      dailyCount: daily.length,
      rejectedCount: rejected.length,
    },
  };
}

/**
 * 供「快速报销出单」模式快速检测用户是否误拖入了 >= 2 次独立出差混票
 */
export function detectMultiTripInQuickMode(files) {
  const active = (Array.isArray(files) ? files : []).filter((f) => f && !f.ignored && !f.duplicateOf && f.status !== 'error');
  const res = clusterInboxFiles(active, []);
  const datedTrips = res.trips.filter((t) => !t.isPreApprovalOnly && t.start);
  const isMultiTrip = datedTrips.length >= 2;
  return {
    isMultiTrip,
    tripCount: datedTrips.length,
    trips: datedTrips,
    summary: isMultiTrip
      ? datedTrips.map((t) => `${t.destination}(${t.start}${t.end && t.end !== t.start ? `~${t.end}` : ''})`).join(' + ')
      : '',
  };
}
