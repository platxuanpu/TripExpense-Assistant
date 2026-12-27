// ============================================================
// Task C3：.teapkg.zip 跨电脑便携工程包无损打包与安全解包引擎
// 关键约束：
// 1. 严禁裸 `import ... from 'fflate'`（app.asar 打包后无 node_modules/fflate），
//    必须同构优先读取 globalThis.fflate，Node/Electron 环境下通过 createRequire 加载 ./vendor/fflate.js
// 2. 解包强制 Zip-Slip 路径穿越拦截、单包解压体积上限 <= 150MB、文件条目上限 <= 200、白名单路径、SHA-256 校验与字段清洗
// ============================================================

export const TEAPKG_FORMAT = 'QDNPC-TEAPKG';
export const TEAPKG_SCHEMA_VERSION = 1;
export const TEAPKG_MAX_UNPACK_BYTES = 150 * 1024 * 1024; // 150MB
export const TEAPKG_MAX_ENTRY_COUNT = 200;

const ALLOWED_REIMB_STATUSES = new Set(['draft', 'pending', 'submitted', 'returned', 'paid']);
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ALLOWED_ATTACHMENT_EXT_RE = /\.(pdf|ofd|png|jpe?g|webp|bmp|gif|docx?|xlsx?|txt|zip|bin)$/i;

let _fflateCache = null;

export async function getFflate() {
  if (_fflateCache) return _fflateCache;
  if (globalThis.fflate && typeof globalThis.fflate.zipSync === 'function' && typeof globalThis.fflate.unzipSync === 'function') {
    _fflateCache = globalThis.fflate;
    return _fflateCache;
  }
  // Node / Electron 主进程回退：读取随 app.asar 打包的 UMD 文件 ./vendor/fflate.js
  // 使用 CJS 沙盒调用执行 UMD 分支，兼容 src/package.json("type":"module") 且不污染 globalThis
  const [{ createRequire }, fsMod, urlMod] = await Promise.all([
    import('node:module'),
    import('node:fs'),
    import('node:url'),
  ]);
  const req = createRequire(import.meta.url);
  const fflatePath = urlMod.fileURLToPath(new URL('./vendor/fflate.js', import.meta.url));
  const code = fsMod.readFileSync(fflatePath, 'utf8');
  const mod = { exports: {} };
  const runner = new Function('module', 'exports', 'require', code);
  runner(mod, mod.exports, req);
  const resolved = mod.exports?.zipSync ? mod.exports : globalThis.fflate;
  if (!resolved || typeof resolved.zipSync !== 'function' || typeof resolved.unzipSync !== 'function') {
    throw new Error('内置 fflate 压缩引擎不可用');
  }
  _fflateCache = resolved;
  return _fflateCache;
}

async function sha256Hex(u8) {
  const bytes = u8 instanceof Uint8Array ? u8 : new Uint8Array(u8);
  if (globalThis.crypto?.subtle?.digest) {
    const buf = await globalThis.crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
  }
  const { createHash } = await import('node:crypto');
  return createHash('sha256').update(bytes).digest('hex');
}

function toU8(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  if (typeof input === 'string') {
    // base64
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(input, 'base64'));
    const bin = atob(input);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(0);
}

function u8ToBase64(u8) {
  if (typeof Buffer !== 'undefined') return Buffer.from(u8).toString('base64');
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    s += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  }
  return btoa(s);
}

function sanitizeSegment(raw, fallback = 'item', maxLen = 64) {
  const cleaned = String(raw || '')
    .replace(/[<>:"/\\|?*\u0000-\u001F]+/g, '_')
    .replace(/\.{2,}/g, '_')
    .replace(/^\.+|\.+$/g, '')
    .trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function stripDangerousKeys(val, depth = 0) {
  if (depth > 20 || val === null || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map((x) => stripDangerousKeys(x, depth + 1));
  const out = {};
  for (const [k, v] of Object.entries(val)) {
    if (DANGEROUS_KEYS.has(k)) continue;
    out[k] = stripDangerousKeys(v, depth + 1);
  }
  return out;
}

/**
 * 严格 Zip-Slip 路径安全与白名单校验
 * 白名单：
 *   - manifest.json
 *   - record.json
 *   - attachments/<safeFileName>
 *   - records/<safeFolder>/record.json
 *   - records/<safeFolder>/attachments/<safeFileName>
 */
export function validateZipEntryPath(entryPath) {
  const p = String(entryPath || '');
  if (!p || p.length > 240) {
    return { ok: false, reason: `非法路径长度：${p.slice(0, 40)}` };
  }
  if (p.includes('\0') || p.includes('\\') || p.startsWith('/') || /^[A-Za-z]:/.test(p)) {
    return { ok: false, reason: `检测到危险路径字符或绝对路径（Zip-Slip 拦截）：${p}` };
  }
  const segs = p.split('/');
  if (segs.some((seg) => !seg || seg === '.' || seg === '..' || seg.includes('..'))) {
    return { ok: false, reason: `检测到目录穿越路径（Zip-Slip 拦截）：${p}` };
  }

  if (p === 'manifest.json' || p === 'record.json') {
    return { ok: true, role: p === 'manifest.json' ? 'manifest' : 'record' };
  }
  if (segs.length === 2 && segs[0] === 'attachments') {
    if (!ALLOWED_ATTACHMENT_EXT_RE.test(segs[1])) {
      return { ok: false, reason: `附件扩展名不在白名单内：${p}` };
    }
    return { ok: true, role: 'attachment' };
  }
  if (segs.length === 3 && segs[0] === 'records' && segs[2] === 'record.json') {
    return { ok: true, role: 'bundle-record', group: segs[1] };
  }
  if (segs.length === 4 && segs[0] === 'records' && segs[2] === 'attachments') {
    if (!ALLOWED_ATTACHMENT_EXT_RE.test(segs[3])) {
      return { ok: false, reason: `附件扩展名不在白名单内：${p}` };
    }
    return { ok: true, role: 'bundle-attachment', group: segs[1] };
  }
  return { ok: false, reason: `文件不在工程包白名单目录内：${p}` };
}

/**
 * 清洗并规范化导入的 record.json 对象（兼容历史版本字段缺失）
 */
export function sanitizeImportedRecord(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('record.json 格式无效：根节点必须是对象');
  }
  const clean = stripDangerousKeys(raw);
  const st = clean.state && typeof clean.state === 'object' && !Array.isArray(clean.state) ? clean.state : {};
  const status = ALLOWED_REIMB_STATUSES.has(clean.reimbStatus) ? clean.reimbStatus : 'pending';

  const normalizedState = {
    ...st,
    travelers: String(st.travelers || ''),
    companions: String(st.companions || ''),
    students: String(st.students || ''),
    department: String(st.department || ''),
    level: String(st.level || 'section'),
    destination: String(st.destination || ''),
    start: String(st.start || ''),
    end: String(st.end || ''),
    purpose: String(st.purpose || ''),
    fundProject: String(clean.fundProject ?? st.fundProject ?? ''),
    reimbStatus: status,
    returnNote: String(clean.returnNote ?? st.returnNote ?? ''),
    legs: Array.isArray(st.legs) ? st.legs : [],
    lodging: Array.isArray(st.lodging) ? st.lodging : [],
    misc: Array.isArray(st.misc) ? st.misc : [],
    files: Array.isArray(st.files) ? st.files : [],
  };

  return {
    id: sanitizeSegment(clean.id || `rec_imp_${Date.now()}`, `rec_imp_${Date.now()}`, 64),
    savedAt: String(clean.savedAt || new Date().toISOString()),
    reimbStatus: status,
    fundProject: normalizedState.fundProject,
    returnNote: normalizedState.returnNote,
    total: Number.isFinite(Number(clean.total)) ? Number(clean.total) : 0,
    invoiceCount: Number.isFinite(Number(clean.invoiceCount)) ? Number(clean.invoiceCount) : 0,
    state: normalizedState,
  };
}

function normalizeAttachmentsList(record, attachmentsInput = []) {
  // 支持外部传入 [{ fileId, storedFileName, originalName, bytes/b64 }]，也支持从 record.state.files[].rawB64 自动提取
  const byFileId = new Map();
  for (const att of Array.isArray(attachmentsInput) ? attachmentsInput : []) {
    if (!att) continue;
    const bytes = att.bytes ? toU8(att.bytes) : (att.b64 ? toU8(att.b64) : new Uint8Array(0));
    if (!bytes.length) continue;
    const fid = String(att.fileId || att.id || '');
    byFileId.set(fid || `att_${byFileId.size + 1}`, {
      fileId: fid,
      originalName: String(att.originalName || att.name || 'attachment.bin'),
      storedFileName: String(att.storedFileName || ''),
      bytes,
    });
  }
  const files = Array.isArray(record?.state?.files) ? record.state.files : [];
  for (const f of files) {
    if (!f || !f.id || byFileId.has(f.id)) continue;
    if (f.rawB64) {
      const bytes = toU8(f.rawB64);
      if (bytes.length) {
        byFileId.set(f.id, {
          fileId: f.id,
          originalName: String(f.name || 'attachment.bin'),
          storedFileName: String(f.storedFileName || ''),
          bytes,
        });
      }
    }
  }
  return [...byFileId.values()];
}

function buildSafeAttachmentFileName(att, idx, used) {
  const orig = String(att.storedFileName || att.originalName || 'file.bin');
  const extM = orig.match(/\.([A-Za-z0-9]{1,8})$/);
  const ext = extM && ALLOWED_ATTACHMENT_EXT_RE.test(`.${extM[1]}`) ? `.${extM[1].toLowerCase()}` : '.bin';
  const stem = sanitizeSegment(att.fileId || orig.replace(/\.[^.]+$/, ''), `att_${idx + 1}`, 40);
  let name = `${String(idx + 1).padStart(2, '0')}_${stem}${ext}`;
  let dup = 2;
  while (used.has(name.toLowerCase())) {
    name = `${String(idx + 1).padStart(2, '0')}_${stem}_${dup}${ext}`;
    dup += 1;
  }
  used.add(name.toLowerCase());
  return name;
}

/**
 * 将单笔报销记录与原始票据二进制无损打包为 .teapkg.zip (Uint8Array)
 */
export async function packTeapkg(record, attachments = [], opts = {}) {
  const fflate = await getFflate();
  const cleanRec = sanitizeImportedRecord(record);
  const attList = normalizeAttachmentsList(cleanRec, attachments);

  // record.json 中剥离内联 rawB64（原始字节统一存入 attachments/ 避免双重膨胀）
  const attMapForFiles = new Map();
  const zipEntries = {};
  const manifestEntries = [];
  const usedNames = new Set();

  for (let i = 0; i < attList.length; i++) {
    const att = attList[i];
    const safeName = buildSafeAttachmentFileName(att, i, usedNames);
    const entryPath = `attachments/${safeName}`;
    zipEntries[entryPath] = [att.bytes, { level: 0 }]; // PDF/PNG 等已压缩二进制直接无损存储，速度快且不耗内存
    const digest = await sha256Hex(att.bytes);
    manifestEntries.push({
      path: entryPath,
      size: att.bytes.byteLength,
      sha256: digest,
      fileId: att.fileId,
      originalName: att.originalName,
    });
    if (att.fileId) attMapForFiles.set(att.fileId, safeName);
  }

  const slimRecord = {
    ...cleanRec,
    state: {
      ...cleanRec.state,
      files: cleanRec.state.files.map((f) => {
        if (!f) return f;
        const { rawB64: _drop, ...rest } = f;
        return {
          ...rest,
          storedFileName: attMapForFiles.get(f.id) || rest.storedFileName || '',
        };
      }),
    },
  };

  const recBytes = fflate.strToU8(JSON.stringify(slimRecord, null, 2));
  zipEntries['record.json'] = [recBytes, { level: 6 }];
  manifestEntries.unshift({
    path: 'record.json',
    size: recBytes.byteLength,
    sha256: await sha256Hex(recBytes),
  });

  const manifest = {
    format: TEAPKG_FORMAT,
    schemaVersion: TEAPKG_SCHEMA_VERSION,
    appVersion: String(opts.appVersion || '2.5.0'),
    createdAt: new Date().toISOString(),
    bundleType: 'single',
    recordCount: 1,
    entries: manifestEntries,
  };
  zipEntries['manifest.json'] = [fflate.strToU8(JSON.stringify(manifest, null, 2)), { level: 6 }];

  return {
    zipBytes: fflate.zipSync(zipEntries),
    manifest,
  };
}

/**
 * 将多笔报销记录批量打包为单个 .teapkg.zip 便携工程包
 * @param {Array<{ record: object, attachments?: Array }>} bundleItems
 */
export async function packTeapkgBundle(bundleItems, opts = {}) {
  const list = Array.isArray(bundleItems) ? bundleItems.filter((x) => x && x.record) : [];
  if (!list.length) throw new Error('批量打包至少需要 1 笔报销记录');
  if (list.length === 1 && !opts.forceBundle) {
    return packTeapkg(list[0].record, list[0].attachments || [], opts);
  }

  const fflate = await getFflate();
  const zipEntries = {};
  const manifestEntries = [];
  const usedFolders = new Set();

  for (let rIdx = 0; rIdx < list.length; rIdx++) {
    const cleanRec = sanitizeImportedRecord(list[rIdx].record);
    const attList = normalizeAttachmentsList(cleanRec, list[rIdx].attachments || []);
    let folder = `${String(rIdx + 1).padStart(2, '0')}_${sanitizeSegment(cleanRec.id, `rec_${rIdx + 1}`, 32)}`;
    while (usedFolders.has(folder.toLowerCase())) folder += '_x';
    usedFolders.add(folder.toLowerCase());

    const usedNames = new Set();
    const attMapForFiles = new Map();

    for (let i = 0; i < attList.length; i++) {
      const att = attList[i];
      const safeName = buildSafeAttachmentFileName(att, i, usedNames);
      const entryPath = `records/${folder}/attachments/${safeName}`;
      zipEntries[entryPath] = [att.bytes, { level: 0 }];
      manifestEntries.push({
        path: entryPath,
        size: att.bytes.byteLength,
        sha256: await sha256Hex(att.bytes),
        group: folder,
        fileId: att.fileId,
        originalName: att.originalName,
      });
      if (att.fileId) attMapForFiles.set(att.fileId, safeName);
    }

    const slimRecord = {
      ...cleanRec,
      state: {
        ...cleanRec.state,
        files: cleanRec.state.files.map((f) => {
          if (!f) return f;
          const { rawB64: _drop, ...rest } = f;
          return {
            ...rest,
            storedFileName: attMapForFiles.get(f.id) || rest.storedFileName || '',
          };
        }),
      },
    };
    const recPath = `records/${folder}/record.json`;
    const recBytes = fflate.strToU8(JSON.stringify(slimRecord, null, 2));
    zipEntries[recPath] = [recBytes, { level: 6 }];
    manifestEntries.push({
      path: recPath,
      size: recBytes.byteLength,
      sha256: await sha256Hex(recBytes),
      group: folder,
    });
  }

  const manifest = {
    format: TEAPKG_FORMAT,
    schemaVersion: TEAPKG_SCHEMA_VERSION,
    appVersion: String(opts.appVersion || '2.5.0'),
    createdAt: new Date().toISOString(),
    bundleType: 'multi',
    recordCount: list.length,
    entries: manifestEntries,
  };
  zipEntries['manifest.json'] = [fflate.strToU8(JSON.stringify(manifest, null, 2)), { level: 6 }];

  return {
    zipBytes: fflate.zipSync(zipEntries),
    manifest,
  };
}

/**
 * 安全解包 .teapkg.zip（强制 Zip-Slip 拦截、体积与条目上限、白名单路径、SHA-256 校验与字段清洗）
 */
export async function unpackTeapkg(zipInput, opts = {}) {
  const maxBytes = Number(opts.maxUnpackBytes) > 0 ? Number(opts.maxUnpackBytes) : TEAPKG_MAX_UNPACK_BYTES;
  const maxEntries = Number(opts.maxEntries) > 0 ? Number(opts.maxEntries) : TEAPKG_MAX_ENTRY_COUNT;
  const fflate = await getFflate();
  const zipBytes = toU8(zipInput);
  if (!zipBytes.length) {
    throw new Error('工程包文件内容为空');
  }

  let seenCount = 0;
  let declaredTotalBytes = 0;
  let securityError = null;

  const files = fflate.unzipSync(zipBytes, {
    filter(fileInfo) {
      if (securityError) return false;
      seenCount += 1;
      if (seenCount > maxEntries) {
        securityError = new Error(`工程包条目数量超限（上限 ${maxEntries} 个文件）`);
        return false;
      }
      const check = validateZipEntryPath(fileInfo.name);
      if (!check.ok) {
        securityError = new Error(check.reason);
        return false;
      }
      declaredTotalBytes += Number(fileInfo.originalSize || 0);
      if (declaredTotalBytes > maxBytes) {
        securityError = new Error(`工程包解压体积超限（上限 ${Math.round(maxBytes / 1024 / 1024)}MB）`);
        return false;
      }
      return true;
    },
  });

  if (securityError) throw securityError;

  // 二次核验真实解压后总字节数，防止伪造 Central Directory originalSize
  let actualTotalBytes = 0;
  for (const [entryPath, data] of Object.entries(files)) {
    const check = validateZipEntryPath(entryPath);
    if (!check.ok) throw new Error(check.reason);
    actualTotalBytes += data.byteLength;
    if (actualTotalBytes > maxBytes) {
      throw new Error(`工程包实际解压体积超限（上限 ${Math.round(maxBytes / 1024 / 1024)}MB）`);
    }
  }

  if (!files['manifest.json']) {
    throw new Error('无效的 .teapkg.zip 工程包：缺少 manifest.json');
  }

  let manifest;
  try {
    manifest = stripDangerousKeys(JSON.parse(fflate.strFromU8(files['manifest.json'])));
  } catch {
    throw new Error('manifest.json 解析失败：JSON 格式损坏');
  }
  if (manifest.format !== TEAPKG_FORMAT) {
    throw new Error(`不支持的工程包格式标识：${manifest.format || '未知'}`);
  }
  if (!Array.isArray(manifest.entries)) {
    throw new Error('manifest.json 缺少有效的 entries 校验清单');
  }

  // 逐条校验 SHA-256 完整性
  const manifestByPath = new Map();
  for (const me of manifest.entries) {
    if (!me || typeof me.path !== 'string') continue;
    const pCheck = validateZipEntryPath(me.path);
    if (!pCheck.ok) throw new Error(pCheck.reason);
    const bytes = files[me.path];
    if (!bytes) throw new Error(`工程包完整性受损：缺少清单中声明的文件 ${me.path}`);
    if (me.sha256) {
      const actualHash = await sha256Hex(bytes);
      if (actualHash !== me.sha256) {
        throw new Error(`工程包文件校验失败（SHA-256 不一致）：${me.path}`);
      }
    }
    manifestByPath.set(me.path, me);
  }

  const parsedItems = [];

  if (files['record.json']) {
    const rawRec = JSON.parse(fflate.strFromU8(files['record.json']));
    const record = sanitizeImportedRecord(rawRec);
    const attachments = [];
    for (const [entryPath, bytes] of Object.entries(files)) {
      if (!entryPath.startsWith('attachments/')) continue;
      const storedFileName = entryPath.slice('attachments/'.length);
      const me = manifestByPath.get(entryPath) || {};
      attachments.push({
        fileId: me.fileId || '',
        storedFileName,
        originalName: me.originalName || storedFileName,
        bytes,
        b64: opts.includeBase64 ? u8ToBase64(bytes) : '',
      });
    }
    parsedItems.push({ record, attachments });
  } else {
    // 批量包 records/<folder>/record.json
    const groups = new Map();
    for (const [entryPath, bytes] of Object.entries(files)) {
      const mRec = entryPath.match(/^records\/([^/]+)\/record\.json$/);
      if (mRec) {
        const g = mRec[1];
        if (!groups.has(g)) groups.set(g, { recBytes: null, attachments: [] });
        groups.get(g).recBytes = bytes;
        continue;
      }
      const mAtt = entryPath.match(/^records\/([^/]+)\/attachments\/([^/]+)$/);
      if (mAtt) {
        const g = mAtt[1];
        const storedFileName = mAtt[2];
        if (!groups.has(g)) groups.set(g, { recBytes: null, attachments: [] });
        const me = manifestByPath.get(entryPath) || {};
        groups.get(g).attachments.push({
          fileId: me.fileId || '',
          storedFileName,
          originalName: me.originalName || storedFileName,
          bytes,
          b64: opts.includeBase64 ? u8ToBase64(bytes) : '',
        });
      }
    }
    for (const g of [...groups.keys()].sort()) {
      const entry = groups.get(g);
      if (!entry.recBytes) continue;
      const record = sanitizeImportedRecord(JSON.parse(fflate.strFromU8(entry.recBytes)));
      parsedItems.push({ record, attachments: entry.attachments });
    }
  }

  if (!parsedItems.length) {
    throw new Error('工程包内未包含可还原的报销记录（record.json）');
  }

  return {
    manifest,
    bundleType: parsedItems.length > 1 || manifest.bundleType === 'multi' ? 'multi' : 'single',
    items: parsedItems,
    // 单笔便捷属性
    record: parsedItems[0].record,
    attachments: parsedItems[0].attachments,
    totalUnpackedBytes: actualTotalBytes,
  };
}

/**
 * 同机导回相同 record.id 时的 ID 衔接策略：
 * - keep / overwrite：保留原 record.id，避免被原记录的跨单查重指纹自己锁死自己
 * - clone：分配新 recordId 作为独立副本另存
 */
export function resolveImportRecordConflict(importedRecord, existingIds = [], strategy = 'keep') {
  const existingSet = new Set(Array.isArray(existingIds) ? existingIds : []);
  const id = String(importedRecord?.id || '');
  const hasConflict = Boolean(id && existingSet.has(id));
  if (!hasConflict) {
    return { record: importedRecord, hasConflict: false, action: 'import', resolvedId: id };
  }
  if (strategy === 'clone') {
    let newId = `${id}_copy_${Date.now().toString(36)}`;
    let seq = 2;
    while (existingSet.has(newId)) {
      newId = `${id}_copy_${seq++}`;
    }
    return {
      record: { ...importedRecord, id: newId },
      hasConflict: true,
      action: 'clone',
      resolvedId: newId,
    };
  }
  return {
    record: importedRecord,
    hasConflict: true,
    action: strategy === 'overwrite' ? 'overwrite' : 'keep',
    resolvedId: id,
  };
}
