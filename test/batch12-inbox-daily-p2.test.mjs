import test from 'node:test';
import assert from 'node:assert/strict';
import { compute } from '../src/compute.js';
import { analyzeText, extractDoc, extractGeneric, checkBuyerCompliance } from '../src/parse.js';
import {
  buildTravelOriginalArchivePlan,
  buildDailyExpenseArchivePlan,
  buildAnnualLedgerCsv,
  buildUtf8BomCsv,
  escapeCsvCell,
  clusterInboxFiles,
  detectMultiTripInQuickMode,
} from '../src/organizer.js';

test('batch12.p2_4.archiveNaming: 同城换乘回退站点名、无日期住宿空档日与纯城市酒店名兜底', () => {
  const state = {
    travelers: '王明',
    purpose: '专题调研',
    level: 'lecturer',
    destination: '海南省海口市',
    start: '2026-12-07',
    end: '2026-12-11',
    fillDate: '2026-12-12',
    routeNameMode: 'city',
    legs: [
      { id: 'l1', fileId: 'f_l1', mode: 'train', date: '2026-12-07', time: '08:10', from: '凯里南站', to: '贵阳北站', trainNo: 'G2982', passenger: '王明', seatClass: '二等座', amount: 63, invoiceNo: '26520000000010000001' },
      // 同城换乘：贵阳北站 -> 贵阳东站（city 模式下同为贵阳，必须回退票面站点名 贵阳北-贵阳东）
      { id: 'l2', fileId: 'f_l2', mode: 'train', date: '2026-12-07', time: '09:05', from: '贵阳北站', to: '贵阳东站', trainNo: 'C6002', passenger: '王明', seatClass: '二等座', amount: 12, invoiceNo: '26520000000010000002' },
    ],
    lodging: [
      // 酒店 A 有显式入住日期 12-07 ~ 12-09 (2晚)
      { id: 'h1', fileId: 'f_h1', hotel: '海口蓝湾宾馆', city: '海口', checkIn: '2026-12-07', checkOut: '2026-12-09', nights: 2, amount: 700, invoiceDate: '2026-12-09', invoiceNo: '26460000000010000011' },
      // 酒店 B 无入离店日期，开票日 12-12，且 hotel 仅剩城市名“海口市”，应从 calc.lodgingAssignedDates 取空档日 2026-12-09，并从销方提取字号“海南明珠大酒店”
      { id: 'h2', fileId: 'f_h2', hotel: '海口市', city: '海口', checkIn: '', checkOut: '', nights: 2, amount: 760, invoiceDate: '2026-12-12', invoiceNo: '26460000000010000012' },
    ],
    misc: [],
    files: [
      { id: 'f_l1', kind: 'train', name: 'leg1.pdf', status: 'done', data: { invoiceNo: '26520000000010000001' } },
      { id: 'f_l2', kind: 'train', name: 'leg2.pdf', status: 'done', data: { invoiceNo: '26520000000010000002' } },
      { id: 'f_h1', kind: 'lodging', name: 'hotelA.pdf', status: 'done', data: { hotel: '海口蓝湾宾馆', city: '海口', invoiceNo: '26460000000010000011' } },
      { id: 'f_h2', kind: 'lodging', name: 'hotelB.pdf', status: 'done', data: { hotel: '海口市', city: '海口', seller: '海南明珠大酒店有限公司', invoiceNo: '26460000000010000012' } },
    ],
  };

  const calc = compute(state);
  assert.equal(calc.lodgingAssignedDates.h1, '2026-12-07');
  assert.equal(calc.lodgingAssignedDates.h2, '2026-12-09', '无日期住宿票应导出实际分配的行程空档起始日 2026-12-09');
  assert.equal(calc.lodgingAssignedDates.f_h2, '2026-12-09');

  const plan = buildTravelOriginalArchivePlan(state, calc);
  const transferItem = plan.items.find((it) => it.fileId === 'f_l2');
  assert.ok(transferItem, '同城换乘车票必须归档');
  assert.ok(transferItem.targetName.includes('贵阳北-贵阳东'), `同城换乘应回退站点名，实际：${transferItem.targetName}`);
  assert.ok(!transferItem.targetName.includes('贵阳-贵阳'), '绝不能出现 贵阳-贵阳');

  const undatedHotelItem = plan.items.find((it) => it.fileId === 'f_h2');
  assert.ok(undatedHotelItem, '无日期住宿票必须归档');
  assert.ok(undatedHotelItem.targetName.includes('2026-12-09'), `应优先使用分配的入住空档日 2026-12-09 而非开票日 12-12，实际：${undatedHotelItem.targetName}`);
  assert.ok(undatedHotelItem.targetName.includes('海南明珠大酒店'), `纯城市酒店名应回退提取销方核心字号，实际：${undatedHotelItem.targetName}`);
});

test('batch12.p2_5.docSignatureDate: 公函单日/会期活动锚点准确提取且彻底隔离文末无前缀落款成文日', () => {
  const singleDayDoc = [
    '贵州省教育厅办公室文件',
    '关于召开2026年全省职业院校教育信息化工作推进会的通知',
    '各高职院校：',
    '经研究，拟于2026年6月14日在贵阳市召开全省职业院校教育信息化工作推进会，请各单位派员参会。',
    '费用回原单位报销。',
    '贵州省教育厅办公室',
    '2026年6月12日',
  ].join('\n');

  const d1 = extractDoc(singleDayDoc);
  assert.equal(d1.start, '2026-06-14', '单日会议不得被文末落款成文日 2026-06-12 向前拉长');
  assert.equal(d1.end, '2026-06-14');
  assert.ok(!d1.dates.some((x) => x.iso === '2026-06-12'), '文末紧跟发文机关署名的无前缀落款成文日应被剔除');

  const multiDayByDurationDoc = [
    '关于举办2026年数字校园骨干教师研修班的通知',
    '定于2026年7月10日在遵义市举办专题培训，会期3天，食宿费用自理。',
    '贵州省职业教育学会秘书处',
    '2026年7月1日',
  ].join('\n');

  const d2 = extractDoc(multiDayByDurationDoc);
  assert.equal(d2.start, '2026-07-10');
  assert.equal(d2.end, '2026-07-12', '会期3天应自动推算结束日期为 2026-07-12');

  const fallbackDoc = [
    '关于参加全州职业教育交流活动的通知',
    '请于2026年8月20日上午报到，地点：凯里市外某县。',
    '黔东南州教育局',
    '2026年8月15日',
  ].join('\n');
  const d3 = extractDoc(fallbackDoc);
  assert.equal(d3.start, '2026-08-20');
  assert.equal(d3.end, '2026-08-20');
});

test('batch12.dailyAndCsv: 日常普票抬头预警、不误杀差旅会务票、去重重命名与 CSV 公式注入防护', () => {
  // 1) 正规日常办公耗材票（抬头正确）
  const officeOkText = '电子发票（普通发票） 发票号码: 26520000999900000001 开票日期: 2026年10月08日 购买方信息 名称: 黔东南理工职业学院 销售方信息 名称: 凯里示例文具商贸有限公司 *办公用品*A4打印纸 合计 ¥320.00 ¥41.60 价税合计(小写) ¥361.60';
  const officeOk = analyzeText(officeOkText, 'office_ok.pdf');
  assert.equal(officeOk.kind, 'invoice-other');
  assert.equal(officeOk.subType, 'daily-expense');
  assert.equal(officeOk.data.isDailyExpense, true);
  assert.equal(officeOk.data.buyerCheck.ok, true);
  assert.equal(officeOk.data.seller, '凯里示例文具商贸有限公司');
  assert.equal(officeOk.data.taxAmount, 41.6);

  // 2) 日常图书/印刷票（抬头开成个人 → 预警）
  const personalWrongText = '电子发票（普通发票） 发票号码: 26520000999900000002 开票日期: 2026年10月10日 购买方信息 名称: 张三 销售方信息 名称: 示例图文印刷有限公司 *印刷品*教材讲义印制 税额 ¥12.00 价税合计(小写) ¥212.00';
  const personalWrong = analyzeText(personalWrongText, 'print_personal.pdf');
  assert.equal(personalWrong.data.isDailyExpense, true);
  assert.equal(personalWrong.data.buyerCheck.ok, false);
  assert.equal(personalWrong.data.buyerCheck.status, 'personal');

  // 3) 抬头开成外单位 & 缺失抬头校验
  assert.equal(checkBuyerCompliance('某外部科技有限公司').status, 'external');
  assert.equal(checkBuyerCompliance('').status, 'missing');

  // 4) 差旅关联会议注册费绝不能被误杀为日常非差旅票！
  const confRegText = '电子发票（普通发票） 发票号码: 26520000999900000003 开票日期: 2026年11月05日 购买方信息 名称: 黔东南理工职业学院 销售方信息 名称: 示例会展服务有限公司 *会展服务*会议注册费 价税合计(小写) ¥800.00';
  const confReg = analyzeText(confRegText, 'meeting_reg.pdf');
  assert.equal(confReg.kind, 'invoice-other');
  assert.equal(confReg.subType, '', '会议注册费必须保留为差旅关联票，绝不误判为日常非差旅票');
  assert.equal(confReg.data.isDailyExpense, false);

  // 5) 日常票据归档方案：自动去重 + 排序 + 规范重命名 + UTF-8 BOM CSV
  const plan = buildDailyExpenseArchivePlan([
    { id: 'd2', name: 'b.pdf', kind: 'invoice-other', status: 'done', data: personalWrong.data },
    { id: 'd1', name: 'a.pdf', kind: 'invoice-other', status: 'done', data: officeOk.data },
    { id: 'd1_dup', name: 'a_copy.pdf', kind: 'invoice-other', status: 'done', data: officeOk.data }, // 同发票号去重
  ]);
  assert.equal(plan.items.length, 2);
  assert.equal(plan.duplicates.length, 1);
  assert.equal(plan.warnings.length, 1, '抬头开成个人必须输出 1 条预警');
  assert.equal(plan.totalAmount, 573.6);
  assert.ok(plan.items[0].targetName.startsWith('01_日常_2026-10-08_'), `首条应按日期升序：${plan.items[0].targetName}`);
  assert.ok(plan.items[0].targetName.endsWith('_00000001.pdf'));
  assert.ok(plan.csvText.startsWith('\uFEFF'), 'CSV 必须带 UTF-8 BOM 防 Excel 乱码');
  assert.ok(plan.csvText.includes('异常:疑似个人(张三)'));

  // 6) CSV 公式注入安全防御（= + - @ \t \r 前置单引号）与特殊字符转义
  assert.equal(escapeCsvCell('=SUM(A1:A2)'), `"'=SUM(A1:A2)"`);
  assert.equal(escapeCsvCell(' +1+2'), `"' +1+2"`);
  assert.equal(escapeCsvCell('-cmd|calc'), `"'-cmd|calc"`);
  assert.equal(escapeCsvCell('@evil'), `"'@evil"`);
  assert.equal(escapeCsvCell('\t=1'), `"'\t=1"`);
  assert.equal(escapeCsvCell('含,逗号与"引号"'), `"含,逗号与""引号"""`);

  const ledgerCsv = buildAnnualLedgerCsv([
    { id: 'rec_1', start: '2026-10-10', end: '2026-10-12', travelers: '王明', destination: '贵阳市', purpose: '=HYPERLINK("http://x")', fundProject: '@PROJ', reimbStatus: 'submitted', total: 1200, invoiceCount: 3 },
  ]);
  assert.ok(ledgerCsv.csvText.startsWith('\uFEFF'));
  assert.ok(ledgerCsv.csvText.includes(`"'=HYPERLINK(""http://x"")"`), '年度台账 CSV 必须拦截公式注入');
  assert.ok(ledgerCsv.csvText.includes(`"'@PROJ"`));

  const customCsv = buildUtf8BomCsv(['列A', '列B'], [['普通文本', '=1+1']]);
  assert.ok(customCsv.startsWith('\uFEFF列A,列B\r\n普通文本,"\'=1+1"\r\n'));
});

test('batch12.clusterInbox: 16 文件混票精准拆分为 3 差旅簇 + 1 日常票夹 + 1 剔除箱，且不误拆长培训', () => {
  // 构造 16 个高度贴近真实场景的脱敏混合文件：
  // Trip 1（10月遵义往返 10-08 ~ 10-10，3文件）：去程 + 住宿 + 返程回凯里
  // Trip 2（10月间隔7天贵阳往返 10-17 ~ 10-19，4文件）：去程 + 住宿 + 水单 + 返程回凯里
  // Trip 3（11月北京四段联程 11-03 ~ 11-06，5文件）：凯里南→贵阳北 + 贵阳→北京 + 北京住宿 + 会议注册费 + 北京→贵阳（再接回凯里或同日）
  // Daily（2文件）：办公耗材 + 图书发票
  // Rejected（2文件）：市内滴滴打车票 + 1张跨单已报销重复票
  // 合计：3 + 4 + 5 + 2 + 2 = 16 文件
  const mkFile = (id, kind, name, data, extra = {}) => ({
    id,
    kind,
    name,
    status: 'done',
    hash: `hash_${id}`,
    data,
    ...extra,
  });

  const mixed16 = [
    // Trip 1：10 月遵义往返（3）
    mkFile('t1_go', 'train', 'zunyi_go.pdf', { date: '2026-10-08', time: '08:20', from: '凯里南', to: '遵义', amount: 112, passenger: '李华', invoiceNo: '26520000100100000001' }),
    mkFile('t1_hotel', 'lodging', 'zunyi_hotel.pdf', { checkIn: '2026-10-08', checkOut: '2026-10-10', nights: 2, city: '遵义', hotel: '遵义汇川酒店', amount: 560, invoiceNo: '26520000100100000002' }),
    mkFile('t1_back', 'train', 'zunyi_back.pdf', { date: '2026-10-10', time: '16:30', from: '遵义', to: '凯里南', amount: 112, passenger: '李华', invoiceNo: '26520000100100000003' }),

    // Trip 2：10 月间隔 7 天贵阳往返（4）
    mkFile('t2_go', 'train', 'gy_go.pdf', { date: '2026-10-17', time: '09:00', from: '凯里南', to: '贵阳北', amount: 63, passenger: '李华', invoiceNo: '26520000100200000001' }),
    mkFile('t2_hotel', 'lodging', 'gy_hotel.pdf', { checkIn: '2026-10-17', checkOut: '2026-10-19', nights: 2, city: '贵阳', hotel: '贵阳观山湖酒店', amount: 680, invoiceNo: '26520000100200000002' }),
    mkFile('t2_folio', 'lodging-folio', 'gy_folio.pdf', { checkIn: '2026-10-17', checkOut: '2026-10-19', nights: 2, city: '贵阳', hotel: '贵阳观山湖酒店', amount: 680 }),
    mkFile('t2_back', 'train', 'gy_back.pdf', { date: '2026-10-19', time: '17:10', from: '贵阳北', to: '凯里南', amount: 63, passenger: '李华', invoiceNo: '26520000100200000003' }),

    // Trip 3：11 月北京联程（5）
    mkFile('t3_leg1', 'train', 'bj_leg1.pdf', { date: '2026-11-03', time: '07:30', from: '凯里南', to: '贵阳北', amount: 63, passenger: '李华', invoiceNo: '26520000100300000001' }),
    mkFile('t3_leg2', 'plane', 'bj_leg2.pdf', { date: '2026-11-03', time: '11:20', from: '贵阳龙洞堡', to: '北京首都', amount: 980, fee: 70, passenger: '李华', invoiceNo: '26520000100300000002' }),
    mkFile('t3_hotel', 'lodging', 'bj_hotel.pdf', { checkIn: '2026-11-03', checkOut: '2026-11-06', nights: 3, city: '北京', hotel: '北京朝阳宾馆', amount: 1380, invoiceNo: '26520000100300000003' }),
    mkFile('t3_reg', 'invoice-other', 'bj_conf.pdf', { date: '2026-11-04', item: '会展服务·会议注册费', amount: 800, cities: ['北京'], isDailyExpense: false, invoiceNo: '26520000100300000004' }),
    mkFile('t3_leg3', 'plane', 'bj_back.pdf', { date: '2026-11-06', time: '15:00', from: '北京首都', to: '贵阳龙洞堡', amount: 950, fee: 70, passenger: '李华', invoiceNo: '26520000100300000005' }),

    // Daily：2 张办公/图书日常发票
    mkFile('daily_1', 'invoice-other', 'office_paper.pdf', { date: '2026-10-12', item: '办公用品·复印纸', seller: '凯里示例文具店', buyer: '黔东南理工职业学院', amount: 260, isDailyExpense: true, dailyCategory: '办公耗材', invoiceNo: '26520000200100000001' }, { subType: 'daily-expense' }),
    mkFile('daily_2', 'invoice-other', 'books.pdf', { date: '2026-11-01', item: '图书·专业教材', seller: '示例书店有限公司', buyer: '黔东南理工职业学院', amount: 420, isDailyExpense: true, dailyCategory: '图书期刊', invoiceNo: '26520000200100000002' }, { subType: 'daily-expense' }),

    // Rejected：1 张滴滴市内打车 + 1 张跨单已报销重复票
    mkFile('rej_taxi', 'non-reimbursable', 'didi_taxi.pdf', { date: '2026-10-18', amount: 35, invoiceNo: '26520000300100000001' }, { subType: 'local-taxi', reason: '市内网约车/出租车费不予报销' }),
    mkFile('rej_claimed', 'train', 'already_claimed.pdf', { date: '2026-09-10', from: '凯里南', to: '贵阳北', amount: 63, invoiceNo: '26520000999999999999' }),
  ];

  assert.equal(mixed16.length, 16);

  const claimedIndex = [
    { invoiceNo: '26520000999999999999', kind: 'train', recordId: 'rec_old_09', recordTitle: '李华 · 贵阳市 · 2026-09-10', reimbStatus: 'paid' },
  ];

  const clustered = clusterInboxFiles(mixed16, claimedIndex);
  assert.equal(clustered.trips.length, 3, '必须精准拆分为 3 个独立差旅簇（绝不把10月两次短差揉成一个假长差）');
  assert.equal(clustered.dailyFiles.length, 2, '日常报销票夹应有 2 张发票');
  assert.equal(clustered.rejected.length, 2, '剔除箱应有 2 份（滴滴打车 + 跨单重复票）');

  // 校验 3 个差旅簇按时间顺序与内容精确匹配
  assert.equal(clustered.trips[0].destination, '遵义');
  assert.equal(clustered.trips[0].start, '2026-10-08');
  assert.equal(clustered.trips[0].end, '2026-10-10');
  assert.equal(clustered.trips[0].days, 3);
  assert.equal(clustered.trips[0].fileCount, 3);

  assert.equal(clustered.trips[1].destination, '贵阳');
  assert.equal(clustered.trips[1].start, '2026-10-17');
  assert.equal(clustered.trips[1].end, '2026-10-19');
  assert.equal(clustered.trips[1].days, 3);
  assert.equal(clustered.trips[1].fileCount, 4, '贵阳水单应自动吸附到贵阳簇');

  assert.equal(clustered.trips[2].destination, '北京');
  assert.equal(clustered.trips[2].start, '2026-11-03');
  assert.equal(clustered.trips[2].end, '2026-11-06');
  assert.equal(clustered.trips[2].days, 4);
  assert.equal(clustered.trips[2].fileCount, 5, '北京会议注册费应自动吸附到北京簇');

  assert.ok(clustered.rejected.some((r) => r.rejectType === 'cross-dup' && r.file.id === 'rej_claimed'));
  assert.ok(clustered.rejected.some((r) => r.rejectType === 'non-reimbursable' && r.file.id === 'rej_taxi'));

  // 快速报销模式多行程预警检测
  const quickDetect = detectMultiTripInQuickMode(mixed16);
  assert.equal(quickDetect.isMultiTrip, true);
  assert.ok(quickDetect.tripCount >= 3);

  // 正常单次 7 天长培训（去程 10-01、返程 10-07 间隔 6 天，但有 10-01~10-07 通知/住宿桥接）绝不能被误拆！
  const longTraining = [
    mkFile('lt_doc', 'doc', 'notice.docx', { title: '全省骨干培训班通知', start: '2026-10-01', end: '2026-10-07', cities: ['成都'] }),
    mkFile('lt_go', 'train', 'go.pdf', { date: '2026-10-01', from: '凯里南', to: '成都东', amount: 310, invoiceNo: '26520000400100000001' }),
    mkFile('lt_back', 'train', 'back.pdf', { date: '2026-10-07', from: '成都东', to: '凯里南', amount: 310, invoiceNo: '26520000400100000002' }),
  ];
  const longRes = clusterInboxFiles(longTraining, []);
  assert.equal(longRes.trips.length, 1, '有覆盖区间的长培训通知桥接时绝不能误拆为两趟出差');
  assert.equal(detectMultiTripInQuickMode(longTraining).isMultiTrip, false);
});
