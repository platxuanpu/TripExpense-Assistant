import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getFflate,
  packTeapkg,
  packTeapkgBundle,
  unpackTeapkg,
  validateZipEntryPath,
  resolveImportRecordConflict,
  TEAPKG_FORMAT,
} from '../src/teapkg.js';
import {
  POLICY_META,
  MEAL,
  TRANSIT,
  LODGING_IN_PROVINCE,
  LODGING_OUT_PROVINCE,
  BUILTIN_POLICY_SNAPSHOT,
  locate,
  getLodgingStandardForDate,
} from '../src/rules.js';
import { compute } from '../src/compute.js';
import {
  validatePolicyPatch,
  applyPolicyPatch,
  resetPolicyToBuiltin,
  isPolicyExpired,
  getActivePolicyInfo,
} from '../src/policyLoader.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const fflate = await getFflate();

test('batch13.teapkg.isomorphicAndRoundtrip: 同构加载 fflate（无裸导入）、单单/批量无损打包解包与同ID冲突衔接', async () => {
  // 1) 静态红线检查：src/teapkg.js 严禁裸 import 'fflate'
  const srcText = fs.readFileSync(path.join(__dirname, '..', 'src', 'teapkg.js'), 'utf8');
  assert.ok(!/^\s*import\b.*\bfrom\s+['"]fflate['"]/m.test(srcText), 'src/teapkg.js 严禁裸 import fflate');

  // 2) 单笔报销记录 + 二进制原票无损打包 & 解包
  const pdfBytes = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0xde, 0xad, 0xbe, 0xef, 0x00, 0x42]);
  const pngBytes = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02, 0x03, 0x04]);

  const record = {
    id: 'rec_20261120_guiyang',
    savedAt: '2026-11-22T09:00:00.000Z',
    reimbStatus: 'submitted',
    fundProject: '双高建设计划-2026',
    returnNote: '',
    total: 1286,
    invoiceCount: 2,
    state: {
      travelers: '林老师',
      companions: '',
      students: '陈同学',
      department: '教务处',
      level: 'lecturer',
      destination: '贵州省贵阳市',
      start: '2026-11-20',
      end: '2026-11-22',
      purpose: '专题培训',
      legs: [{ id: 'l1', fileId: 'f1', mode: 'train', date: '2026-11-20', from: '凯里南', to: '贵阳北', amount: 63 }],
      lodging: [{ id: 'h1', fileId: 'f2', hotel: '贵阳示例酒店', checkIn: '2026-11-20', checkOut: '2026-11-22', nights: 2, amount: 680 }],
      misc: [],
      files: [
        { id: 'f1', kind: 'train', name: 'train.pdf', status: 'done', data: { invoiceNo: '26520000111100000001' } },
        { id: 'f2', kind: 'lodging', name: 'hotel.png', status: 'done', data: { invoiceNo: '26520000111100000002' } },
      ],
    },
  };

  const packed = await packTeapkg(record, [
    { fileId: 'f1', originalName: 'train.pdf', bytes: pdfBytes },
    { fileId: 'f2', originalName: 'hotel.png', bytes: pngBytes },
  ]);
  assert.ok(packed.zipBytes instanceof Uint8Array && packed.zipBytes.length > 100);
  assert.equal(packed.manifest.format, TEAPKG_FORMAT);
  assert.equal(packed.manifest.recordCount, 1);

  const unpacked = await unpackTeapkg(packed.zipBytes, { includeBase64: true });
  assert.equal(unpacked.bundleType, 'single');
  assert.equal(unpacked.record.id, 'rec_20261120_guiyang');
  assert.equal(unpacked.record.reimbStatus, 'submitted');
  assert.equal(unpacked.record.fundProject, '双高建设计划-2026');
  assert.equal(unpacked.record.state.students, '陈同学');
  assert.equal(unpacked.attachments.length, 2);

  const att1 = unpacked.attachments.find((a) => a.fileId === 'f1');
  const att2 = unpacked.attachments.find((a) => a.fileId === 'f2');
  assert.deepEqual(Array.from(att1.bytes), Array.from(pdfBytes), 'PDF 原票二进制必须字节级 100% 一致');
  assert.deepEqual(Array.from(att2.bytes), Array.from(pngBytes), 'PNG 原票二进制必须字节级 100% 一致');

  // 3) 多笔批量打包 & 解包
  const rec2 = { ...record, id: 'rec_20261128_zunyi', state: { ...record.state, destination: '贵州省遵义市' } };
  const bundle = await packTeapkgBundle([
    { record, attachments: [{ fileId: 'f1', originalName: 'train.pdf', bytes: pdfBytes }] },
    { record: rec2, attachments: [{ fileId: 'f2', originalName: 'hotel.png', bytes: pngBytes }] },
  ]);
  const unBundle = await unpackTeapkg(bundle.zipBytes);
  assert.equal(unBundle.bundleType, 'multi');
  assert.equal(unBundle.items.length, 2);
  assert.equal(unBundle.items[0].record.id, 'rec_20261120_guiyang');
  assert.equal(unBundle.items[1].record.id, 'rec_20261128_zunyi');
  assert.deepEqual(Array.from(unBundle.items[1].attachments[0].bytes), Array.from(pngBytes));

  // 4) 同机导回相同 record.id 冲突衔接策略
  const keepRes = resolveImportRecordConflict(unpacked.record, ['rec_20261120_guiyang'], 'keep');
  assert.equal(keepRes.hasConflict, true);
  assert.equal(keepRes.resolvedId, 'rec_20261120_guiyang');
  const cloneRes = resolveImportRecordConflict(unpacked.record, ['rec_20261120_guiyang'], 'clone');
  assert.equal(cloneRes.hasConflict, true);
  assert.notEqual(cloneRes.resolvedId, 'rec_20261120_guiyang');
});

test('batch13.teapkg.security: 拦截 Zip-Slip 路径穿越、非法扩展名、超限条目/体积与 SHA-256 篡改', async () => {
  // 1) 路径校验器单元测试
  assert.equal(validateZipEntryPath('../evil.txt').ok, false);
  assert.equal(validateZipEntryPath('attachments/../../evil.pdf').ok, false);
  assert.equal(validateZipEntryPath('attachments\\..\\evil.pdf').ok, false);
  assert.equal(validateZipEntryPath('/etc/passwd').ok, false);
  assert.equal(validateZipEntryPath('C:/Windows/win.ini').ok, false);
  assert.equal(validateZipEntryPath('attachments/malware.exe').ok, false);
  assert.equal(validateZipEntryPath('attachments/ok.pdf').ok, true);

  // 2) 真实恶意 Zip-Slip 压缩包必须被 unpackTeapkg 拒绝
  const maliciousZip = fflate.zipSync({
    'manifest.json': fflate.strToU8(JSON.stringify({ format: TEAPKG_FORMAT, schemaVersion: 1, entries: [] })),
    '../escape.pdf': fflate.strToU8('malicious'),
  });
  await assert.rejects(() => unpackTeapkg(maliciousZip), /Zip-Slip|穿越/);

  // 3) 非白名单扩展名（.exe）必须被拒绝
  const exeZip = fflate.zipSync({
    'manifest.json': fflate.strToU8(JSON.stringify({ format: TEAPKG_FORMAT, schemaVersion: 1, entries: [] })),
    'attachments/dropper.exe': fflate.strToU8('MZ'),
  });
  await assert.rejects(() => unpackTeapkg(exeZip), /白名单/);

  // 4) 条目数超限拦截
  const manyEntries = {
    'manifest.json': fflate.strToU8(JSON.stringify({ format: TEAPKG_FORMAT, schemaVersion: 1, entries: [] })),
  };
  for (let i = 0; i < 12; i++) {
    manyEntries[`attachments/f_${i}.pdf`] = fflate.strToU8('x');
  }
  const overEntriesZip = fflate.zipSync(manyEntries);
  await assert.rejects(() => unpackTeapkg(overEntriesZip, { maxEntries: 5 }), /条目数量超限/);

  // 5) 解压总字节超限拦截
  const bigZip = fflate.zipSync({
    'manifest.json': fflate.strToU8(JSON.stringify({ format: TEAPKG_FORMAT, schemaVersion: 1, entries: [] })),
    'attachments/big.pdf': new Uint8Array(4096),
  });
  await assert.rejects(() => unpackTeapkg(bigZip, { maxUnpackBytes: 1024 }), /体积超限/);

  // 6) SHA-256 篡改校验拦截
  const tamperedZip = fflate.zipSync({
    'manifest.json': fflate.strToU8(JSON.stringify({
      format: TEAPKG_FORMAT,
      schemaVersion: 1,
      entries: [{ path: 'record.json', size: 2, sha256: '0000000000000000000000000000000000000000000000000000000000000000' }],
    })),
    'record.json': fflate.strToU8('{}'),
  });
  await assert.rejects(() => unpackTeapkg(tamperedZip), /SHA-256/);
});

test('batch13.policyLoader: 严格 Schema 校验拒绝非法补丁、合法热生效、100% 深拷贝回滚与 365 天有效期', () => {
  try {
    // 1) 非法政策 JSON 必须被拒绝并指明错误字段，且绝不污染运行态
    const origOutMeal = MEAL.outState;
    const badPatch = {
      unknownField: 123,
      meta: { version: '', verifiedAt: '2026-13-45' },
      meal: { outState: -50 },
      transit: { outState: 'abc' },
      lodgingOverrides: [
        { scope: 'outProvince', province: '北京', areaName: '不存在的地区', std: [100, 200] },
      ],
    };
    const vBad = validatePolicyPatch(badPatch);
    assert.equal(vBad.valid, false);
    assert.ok(vBad.errors.some((e) => e.includes('$.unknownField')));
    assert.ok(vBad.errors.some((e) => e.includes('$.meta.version')));
    assert.ok(vBad.errors.some((e) => e.includes('$.meta.verifiedAt')));
    assert.ok(vBad.errors.some((e) => e.includes('$.meal.outState')));
    assert.ok(vBad.errors.some((e) => e.includes('$.transit.outState')));
    assert.ok(vBad.errors.some((e) => e.includes('$.lodgingOverrides[0].areaName')));
    assert.ok(vBad.errors.some((e) => e.includes('$.lodgingOverrides[0].std')));

    const applyBad = applyPolicyPatch(badPatch);
    assert.equal(applyBad.ok, false);
    assert.equal(MEAL.outState, origOutMeal, '非法补丁绝不能修改运行态政策');

    // 2) 合法政策包热生效，compute() 与 locate() 立即生效
    const goodPatch = {
      schemaVersion: 1,
      meta: {
        version: 'QDNPC-2027.01-custom',
        verifiedAt: '2027-01-15',
        sourceDoc: '学院2027年差旅补充通知',
      },
      meal: { outState: 110, inState: 90 },
      transit: { outState: 90 },
      lodgingOverrides: [
        {
          scope: 'outProvince',
          province: '北京',
          areaName: '北京市',
          std: [1200, 700, 550],
        },
        {
          scope: 'outProvince',
          province: '海南',
          areaName: '海口市、文昌市、澄迈县',
          peak: {
            label: '11-2月（调增）',
            ranges: [[11, 1, 12, 31], [1, 1, 2, 29]],
            std: [1100, 680, 480],
          },
        },
      ],
    };
    const applyOk = applyPolicyPatch(goodPatch);
    assert.equal(applyOk.ok, true);
    assert.equal(POLICY_META.version, 'QDNPC-2027.01-custom');
    assert.equal(POLICY_META.isCustom, true);
    assert.equal(MEAL.outState, 110);
    assert.equal(TRANSIT.outState, 90);

    const bjLoc = locate('北京市');
    assert.equal(getLodgingStandardForDate(bjLoc, 2, '2027-03-10').rate, 550);
    const hkLoc = locate('海南省海口市');
    assert.equal(getLodgingStandardForDate(hkLoc, 2, '2027-12-10').rate, 480);

    const cPatched = compute({
      travelers: '王明',
      purpose: '出差调研',
      level: 'lecturer',
      destination: '北京市',
      start: '2027-03-10',
      end: '2027-03-11',
      fillDate: '2027-03-12',
      legs: [],
      lodging: [{ id: 'h1', hotel: '北京示例酒店', checkIn: '2027-03-10', checkOut: '2027-03-11', nights: 1, amount: 550 }],
      misc: [],
      files: [],
    });
    assert.equal(cPatched.meal, 220, '2天 × 110元伙食标准应即时热生效');
    assert.equal(cPatched.transit, 180, '2天 × 90元市内交通标准应即时热生效');
    assert.equal(cPatched.lodgingLimit, 550, '北京新住宿标准 550 元应即时热生效');

    // 3) resetPolicyToBuiltin() 必须 100% 从只读快照深拷贝原样回滚
    const resetRes = resetPolicyToBuiltin();
    assert.equal(resetRes.ok, true);
    assert.deepEqual(POLICY_META, BUILTIN_POLICY_SNAPSHOT.POLICY_META);
    assert.deepEqual(MEAL, BUILTIN_POLICY_SNAPSHOT.MEAL);
    assert.deepEqual(TRANSIT, BUILTIN_POLICY_SNAPSHOT.TRANSIT);
    assert.deepEqual(LODGING_IN_PROVINCE, BUILTIN_POLICY_SNAPSHOT.LODGING_IN_PROVINCE);
    assert.deepEqual(LODGING_OUT_PROVINCE, BUILTIN_POLICY_SNAPSHOT.LODGING_OUT_PROVINCE);
    assert.equal(getActivePolicyInfo().isCustom, false);
    assert.equal(getLodgingStandardForDate(locate('北京市'), 2, '2027-03-10').rate, 500);

    // 4) 365 天政策库有效期判断（非阻断温和提醒）
    const freshCheck = isPolicyExpired('2027-12-26'); // 距 2026-12-26 恰好 365 天 → 未过期
    assert.equal(freshCheck.expired, false);
    assert.equal(freshCheck.message, '');

    const expiredCheck = isPolicyExpired('2027-12-27'); // 366 天 → 温和提示
    assert.equal(expiredCheck.expired, true);
    assert.ok(expiredCheck.message.includes('2026-12') && expiredCheck.message.includes('帮助'));
  } finally {
    // 兜底确保任何异常都不污染后续单测
    resetPolicyToBuiltin();
  }
});
