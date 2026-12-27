// ============================================================
// Task D1：外部校内政策更新包 (.json) 严格 Schema 校验、热生效与深拷贝回滚引擎
// 安全红线：
// 1. 严禁联网；仅加载本地经严格校验的 JSON 补丁
// 2. resetPolicyToBuiltin() 必须从 BUILTIN_POLICY_SNAPSHOT 深拷贝 100% 原样覆写回滚
// ============================================================
import {
  POLICY_META,
  MEAL,
  TRANSIT,
  LODGING_IN_PROVINCE,
  LODGING_OUT_PROVINCE,
  BUILTIN_POLICY_SNAPSHOT,
} from './rules.js';

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_LODGING_OVERRIDES = 200;

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function isValidIsoDate(s) {
  if (typeof s !== 'string' || !ISO_DATE_RE.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  if (y < 2020 || y > 2050 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function hasDangerousKeysDeep(val, path = '$', errors = [], depth = 0) {
  if (depth > 15 || !val || typeof val !== 'object') return;
  if (Array.isArray(val)) {
    val.forEach((item, idx) => hasDangerousKeysDeep(item, `${path}[${idx}]`, errors, depth + 1));
    return;
  }
  for (const k of Object.keys(val)) {
    if (DANGEROUS_KEYS.has(k)) {
      errors.push(`${path}.${k}: 检测到非法保留键名`);
      continue;
    }
    hasDangerousKeysDeep(val[k], `${path}.${k}`, errors, depth + 1);
  }
}

function validateStdTriplet(arr, fieldPath, errors) {
  if (!Array.isArray(arr) || arr.length !== 3) {
    errors.push(`${fieldPath}: 必须为包含 3 个数值的数组 [省级, 州级, 县级及以下]`);
    return;
  }
  for (let i = 0; i < 3; i++) {
    const v = arr[i];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 50 || v > 10000) {
      errors.push(`${fieldPath}[${i}]: 住宿标准必须为 50~10000 之间的有限数字`);
    }
  }
}

function validatePeakObj(peak, fieldPath, errors) {
  if (peak === null) return;
  if (!isPlainObject(peak)) {
    errors.push(`${fieldPath}: 必须为对象或 null`);
    return;
  }
  if (typeof peak.label !== 'string' || !peak.label.trim() || peak.label.length > 60) {
    errors.push(`${fieldPath}.label: 必须为 1~60 字符的非空旺季时段说明`);
  }
  if (!Array.isArray(peak.ranges) || peak.ranges.length === 0 || peak.ranges.length > 6) {
    errors.push(`${fieldPath}.ranges: 必须为包含 1~6 个日期区间的非空数组`);
  } else {
    peak.ranges.forEach((r, idx) => {
      if (!Array.isArray(r) || r.length !== 4 || !r.every((x) => Number.isInteger(x))) {
        errors.push(`${fieldPath}.ranges[${idx}]: 必须为 [起月, 起日, 止月, 止日] 4 个整数`);
        return;
      }
      const [m1, d1, m2, d2] = r;
      if (m1 < 1 || m1 > 12 || m2 < 1 || m2 > 12 || d1 < 1 || d1 > 31 || d2 < 1 || d2 > 31) {
        errors.push(`${fieldPath}.ranges[${idx}]: 月份须在 1~12 且日期须在 1~31`);
      }
    });
  }
  validateStdTriplet(peak.std, `${fieldPath}.std`, errors);
}

function findLodgingAreaTarget(override, inProvList, outProvList) {
  if (override.scope === 'inProvince') {
    return inProvList.find((a) => a.name === override.areaName || a.entryName === override.areaName) || null;
  }
  if (override.scope === 'outProvince') {
    const prov = outProvList.find((p) => p.province === override.province);
    if (!prov) return null;
    return prov.areas.find((a) => a.name === override.areaName || a.entryName === override.areaName) || null;
  }
  return null;
}

/**
 * 严格校验外部政策更新包 JSON Schema
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validatePolicyPatch(obj) {
  const errors = [];
  if (!isPlainObject(obj)) {
    return { valid: false, errors: ['$: 政策更新包根节点必须为 JSON 对象'] };
  }
  hasDangerousKeysDeep(obj, '$', errors);

  const allowedTopKeys = new Set(['meta', 'meal', 'transit', 'lodgingOverrides', 'schemaVersion']);
  for (const k of Object.keys(obj)) {
    if (!allowedTopKeys.has(k)) {
      errors.push(`$.${k}: 不支持的顶级配置字段`);
    }
  }

  const hasAnySection = Boolean(obj.meta || obj.meal || obj.transit || obj.lodgingOverrides);
  if (!hasAnySection) {
    errors.push('$: 至少需要包含 meta / meal / transit / lodgingOverrides 之一');
  }

  if (obj.schemaVersion !== undefined && obj.schemaVersion !== 1) {
    errors.push('$.schemaVersion: 仅支持 schemaVersion = 1');
  }

  // 1) meta 校验
  if (obj.meta !== undefined) {
    if (!isPlainObject(obj.meta)) {
      errors.push('$.meta: 必须为对象');
    } else {
      const allowedMeta = new Set(['version', 'verifiedAt', 'effectiveDate', 'sourceDoc', 'label']);
      for (const k of Object.keys(obj.meta)) {
        if (!allowedMeta.has(k)) errors.push(`$.meta.${k}: 不支持的元信息字段`);
      }
      if (obj.meta.version !== undefined && (typeof obj.meta.version !== 'string' || !obj.meta.version.trim() || obj.meta.version.length > 48)) {
        errors.push('$.meta.version: 必须为 1~48 字符的非空版本号字符串');
      }
      if (obj.meta.verifiedAt !== undefined && !isValidIsoDate(obj.meta.verifiedAt)) {
        errors.push('$.meta.verifiedAt: 必须为有效 YYYY-MM-DD 日期');
      }
      if (obj.meta.effectiveDate !== undefined && !isValidIsoDate(obj.meta.effectiveDate)) {
        errors.push('$.meta.effectiveDate: 必须为有效 YYYY-MM-DD 日期');
      }
      if (obj.meta.sourceDoc !== undefined && (typeof obj.meta.sourceDoc !== 'string' || obj.meta.sourceDoc.length > 80)) {
        errors.push('$.meta.sourceDoc: 必须为不超过 80 字符的字符串');
      }
      if (obj.meta.label !== undefined && (typeof obj.meta.label !== 'string' || obj.meta.label.length > 80)) {
        errors.push('$.meta.label: 必须为不超过 80 字符的字符串');
      }
    }
  }

  // 2) meal 校验
  if (obj.meal !== undefined) {
    if (!isPlainObject(obj.meal)) {
      errors.push('$.meal: 必须为对象');
    } else {
      const allowedMeal = new Set(['inState', 'outState', 'westThree']);
      for (const [k, v] of Object.entries(obj.meal)) {
        if (!allowedMeal.has(k)) {
          errors.push(`$.meal.${k}: 不支持的伙食补助字段`);
          continue;
        }
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 1 || v > 2000) {
          errors.push(`$.meal.${k}: 必须为 1~2000 之间的有限数字`);
        }
      }
    }
  }

  // 3) transit 校验
  if (obj.transit !== undefined) {
    if (!isPlainObject(obj.transit)) {
      errors.push('$.transit: 必须为对象');
    } else {
      const allowedTransit = new Set(['inState', 'outState']);
      for (const [k, v] of Object.entries(obj.transit)) {
        if (!allowedTransit.has(k)) {
          errors.push(`$.transit.${k}: 不支持的市内交通字段`);
          continue;
        }
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 2000) {
          errors.push(`$.transit.${k}: 必须为 0~2000 之间的有限数字`);
        }
      }
    }
  }

  // 4) lodgingOverrides 校验
  if (obj.lodgingOverrides !== undefined) {
    if (!Array.isArray(obj.lodgingOverrides)) {
      errors.push('$.lodgingOverrides: 必须为数组');
    } else if (obj.lodgingOverrides.length > MAX_LODGING_OVERRIDES) {
      errors.push(`$.lodgingOverrides: 单次覆盖条目不得超过 ${MAX_LODGING_OVERRIDES} 条`);
    } else {
      obj.lodgingOverrides.forEach((item, idx) => {
        const p = `$.lodgingOverrides[${idx}]`;
        if (!isPlainObject(item)) {
          errors.push(`${p}: 必须为对象`);
          return;
        }
        if (item.scope !== 'inProvince' && item.scope !== 'outProvince') {
          errors.push(`${p}.scope: 必须为 "inProvince" 或 "outProvince"`);
          return;
        }
        if (item.scope === 'outProvince' && (typeof item.province !== 'string' || !item.province.trim())) {
          errors.push(`${p}.province: 省外覆盖项必须提供有效省份名称`);
          return;
        }
        if (typeof item.areaName !== 'string' || !item.areaName.trim()) {
          errors.push(`${p}.areaName: 必须提供有效的标准地区名称`);
          return;
        }
        const target = findLodgingAreaTarget(
          item,
          BUILTIN_POLICY_SNAPSHOT.LODGING_IN_PROVINCE,
          BUILTIN_POLICY_SNAPSHOT.LODGING_OUT_PROVINCE
        );
        if (!target) {
          errors.push(`${p}.areaName: 未在内置 46 号文地区表中找到匹配项（${item.province ? `${item.province} / ` : ''}${item.areaName}）`);
        }
        if (item.std === undefined && item.peak === undefined) {
          errors.push(`${p}: 至少需指定 std（平季标准）或 peak（旺季标准）之一`);
        }
        if (item.std !== undefined) validateStdTriplet(item.std, `${p}.std`, errors);
        if (item.peak !== undefined) validatePeakObj(item.peak, `${p}.peak`, errors);
      });
    }
  }

  return { valid: errors.length === 0, errors };
}

function replaceObjectProps(target, source) {
  for (const k of Object.keys(target)) delete target[k];
  Object.assign(target, source);
}

function replaceArrayItems(target, source) {
  target.length = 0;
  for (const item of source) target.push(item);
}

/**
 * 从冻结只读基准快照 100% 深拷贝原样回滚所有政策标准
 */
export function resetPolicyToBuiltin() {
  const snap = structuredClone(BUILTIN_POLICY_SNAPSHOT);
  replaceObjectProps(POLICY_META, snap.POLICY_META);
  replaceObjectProps(MEAL, snap.MEAL);
  replaceObjectProps(TRANSIT, snap.TRANSIT);
  replaceArrayItems(LODGING_IN_PROVINCE, snap.LODGING_IN_PROVINCE);
  replaceArrayItems(LODGING_OUT_PROVINCE, snap.LODGING_OUT_PROVINCE);
  return { ok: true, meta: { ...POLICY_META } };
}

/**
 * 校验并热生效外部政策更新包（总是先回滚至内置基线再叠加，杜绝多次导入脏叠加）
 */
export function applyPolicyPatch(patch) {
  const check = validatePolicyPatch(patch);
  if (!check.valid) {
    return { ok: false, errors: check.errors, meta: { ...POLICY_META } };
  }

  // 先基于只读基准快照干净复原
  resetPolicyToBuiltin();

  let appliedCount = 0;

  if (patch.meta) {
    if (patch.meta.version) {
      POLICY_META.version = patch.meta.version.trim();
      appliedCount += 1;
    }
    if (patch.meta.verifiedAt) {
      POLICY_META.verifiedAt = patch.meta.verifiedAt;
      appliedCount += 1;
    }
    if (patch.meta.effectiveDate) {
      POLICY_META.effectiveDate = patch.meta.effectiveDate;
      appliedCount += 1;
    }
  }
  POLICY_META.isCustom = true;
  POLICY_META.customSource = (patch.meta?.sourceDoc || patch.meta?.label || '自定义校内政策更新包').trim();

  if (patch.meal) {
    for (const k of ['inState', 'outState', 'westThree']) {
      if (typeof patch.meal[k] === 'number') {
        MEAL[k] = patch.meal[k];
        appliedCount += 1;
      }
    }
  }

  if (patch.transit) {
    for (const k of ['inState', 'outState']) {
      if (typeof patch.transit[k] === 'number') {
        TRANSIT[k] = patch.transit[k];
        appliedCount += 1;
      }
    }
  }

  if (Array.isArray(patch.lodgingOverrides)) {
    for (const ov of patch.lodgingOverrides) {
      const target = findLodgingAreaTarget(ov, LODGING_IN_PROVINCE, LODGING_OUT_PROVINCE);
      if (!target) continue;
      if (Array.isArray(ov.std)) {
        target.std = [...ov.std];
        appliedCount += 1;
      }
      if (ov.peak === null) {
        delete target.peak;
        appliedCount += 1;
      } else if (isPlainObject(ov.peak)) {
        target.peak = {
          label: ov.peak.label.trim(),
          ranges: ov.peak.ranges.map((r) => [...r]),
          std: [...ov.peak.std],
        };
        appliedCount += 1;
      }
      if (patch.meta?.sourceDoc) {
        target.sourceDoc = patch.meta.sourceDoc.trim();
      }
    }
  }

  return { ok: true, errors: [], appliedCount, meta: { ...POLICY_META } };
}

/**
 * 判断内置/当前政策库核验日期是否距今超过 365 天（仅返回温和非阻断提示）
 */
export function isPolicyExpired(nowDate = new Date(), maxDays = 365) {
  const verifiedAt = String(POLICY_META.verifiedAt || BUILTIN_POLICY_SNAPSHOT.POLICY_META.verifiedAt || '2026-12-26');
  const nowMs = nowDate instanceof Date
    ? nowDate.getTime()
    : (typeof nowDate === 'string' && ISO_DATE_RE.test(nowDate)
      ? new Date(`${nowDate}T00:00:00`).getTime()
      : new Date(nowDate).getTime());
  const verMs = new Date(`${verifiedAt}T00:00:00`).getTime();
  if (!Number.isFinite(nowMs) || !Number.isFinite(verMs)) {
    return { expired: false, ageDays: 0, verifiedAt, verifiedMonth: verifiedAt.slice(0, 7), message: '' };
  }
  const ageDays = Math.floor((nowMs - verMs) / 86400000);
  const expired = ageDays > maxDays;
  const verifiedMonth = verifiedAt.slice(0, 7);
  return {
    expired,
    ageDays,
    verifiedAt,
    verifiedMonth,
    message: expired
      ? `当前内置政策库核验于 ${verifiedMonth}，如财务标准有调整可在「帮助」菜单检查更新`
      : '',
  };
}

export function getActivePolicyInfo() {
  return {
    version: POLICY_META.version,
    effectiveDate: POLICY_META.effectiveDate,
    verifiedAt: POLICY_META.verifiedAt,
    isCustom: Boolean(POLICY_META.isCustom),
    customSource: POLICY_META.customSource || '',
    builtinVersion: BUILTIN_POLICY_SNAPSHOT.POLICY_META.version,
  };
}
