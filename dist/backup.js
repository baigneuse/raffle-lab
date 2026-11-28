import { MODELS, replay } from "./engine.js";
const copy = (x) => JSON.parse(JSON.stringify(x));
const fail = (message) => {
  throw new Error(message);
};
const record = (x, label) => {
  if (!x || typeof x !== "object" || Array.isArray(x)) fail(label + "格式无效");
  return x;
};
const finite = (x, min, max, label) => {
  if (typeof x !== "number" || !Number.isFinite(x) || x < min || x > max)
    fail(label + "超出范围");
  return x;
};
const integer = (x, min, max, label) => {
  finite(x, min, max, label);
  if (!Number.isInteger(x)) fail(label + "必须为整数");
  return x;
};
const str = (x, label, max = 200) => {
  if (typeof x !== "string" || !x.trim() || x.length > max)
    fail(label + "格式无效");
  return x;
};
const id = (x, label) => {
  str(x, label, 160);
  if (
    !/^[a-zA-Z0-9_-]+$/.test(x) ||
    ["__proto__", "prototype", "constructor"].includes(x)
  )
    fail(label + "含无效字符");
  return x;
};
const date = (x, label) => {
  if (x === null || x === undefined) return null;
  if (typeof x !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(x))
    fail(label + "须为 YYYY-MM-DD 或 null");
  return x;
};
function mapValues(value, allowed, validate, label) {
  const result = {};
  if (value === undefined) return result;
  for (const [k, v] of Object.entries(record(value, label))) {
    if (!allowed.has(k)) fail(label + "包含未知键 " + k);
    result[k] = validate(v, k);
  }
  return result;
}

/** Import is a manual claim, never an automatic evidence verification. */
export function validateCustomEvent(raw, existingEvents = []) {
  const e = copy(record(raw, "活动"));
  id(e.id, "活动 id");
  if (existingEvents.some((x) => x.id === e.id)) fail("活动 id 已存在");
  for (const k of ["artist", "album"]) str(e[k], k);
  for (const k of ["description", "mechanism"]) str(e[k], k, 4000);
  finite(e.sales, 1, 100000000, "销量");
  integer(e.year, 1900, 2200, "年份");
  if (!Array.isArray(e.pools) || !e.pools.length || e.pools.length > 2000)
    fail("奖池数量无效");
  if (!Array.isArray(e.sources) || !e.sources.length || e.sources.length > 30)
    fail("来源数量无效");
  const ids = new Set(existingEvents.flatMap((x) => x.pools.map((p) => p.id)));
  const combinations = new Set();
  e.pools = e.pools.map((p) => {
    record(p, "奖池");
    id(p.id, "奖池 id");
    id(p.prizeId, "奖项 id");
    if (ids.has(p.id)) fail("奖池 id 重复");
    ids.add(p.id);
    for (const k of ["prizeName", "member", "venue"]) str(p[k], k);
    p.date = date(p.date, "场次日期");
    if (
      p.memberIds !== undefined &&
      (!Array.isArray(p.memberIds) ||
        p.memberIds.length > 100 ||
        p.memberIds.some(
          (v) => typeof v !== "string" || !v.trim() || v.length > 200,
        ))
    )
      fail("成员关联格式无效");
    if (p.isGroup !== undefined && typeof p.isGroup !== "boolean")
      fail("成员关联格式无效");
    if (
      p.groupId !== undefined &&
      (typeof p.groupId !== "string" || p.groupId.length > 200)
    )
      fail("成员关联格式无效");
    integer(p.seats, 0, 100000000, "名额");
    finite(p.demandWeight, 0, 100, "需求权重");
    finite(p.prizeShare, 0, 100, "奖项份额");
    const combination = [p.prizeId, p.member, p.venue].join("\u0000");
    if (combinations.has(combination)) fail("奖项、成员与会场组合重复");
    combinations.add(combination);
    return { ...p, seatsEvidence: "manual" };
  });
  e.sources = e.sources.map((s) => {
    record(s, "来源");
    str(s.title, "来源标题");
    str(s.url, "来源 URL", 2000);
    let u;
    try {
      u = new URL(s.url);
    } catch {
      fail("来源 URL 无效");
    }
    if (!["https:", "http:"].includes(u.protocol)) fail("来源 URL 协议无效");
    if (s.note !== undefined && typeof s.note !== "string")
      fail("来源备注格式无效");
    return {
      ...s,
      published: date(s.published, "来源发布日期"),
      updated: date(s.updated, "来源更新日期"),
      status: "unverified",
      checked: null,
    };
  });
  if (e.assumptionsNote !== undefined && typeof e.assumptionsNote !== "string")
    fail("假设备注格式无效");
  return e;
}
function defaults(e) {
  return {
    mode: "estimated",
    sales: e.sales,
    validRate: 0.9,
    useRate: 0.7,
    uniformP: 0.01,
    fulfillment: 1,
    prizeRates: {},
    poolRates: {},
    weights: {},
    prizeShares: {},
  };
}
function validateAssumptions(raw, e) {
  const a = { ...defaults(e), ...record(raw, "概率假设") };
  if (!["estimated", "uniform", "prize", "pool"].includes(a.mode))
    fail("概率模式无效");
  finite(a.sales, 1, 100000000, "销量假设");
  for (const k of ["validRate", "useRate", "uniformP", "fulfillment"])
    finite(a[k], 0, 1, k);
  const prizes = new Set(e.pools.map((p) => p.prizeId)),
    pools = new Set(e.pools.map((p) => p.id));
  a.prizeRates = mapValues(
    a.prizeRates,
    prizes,
    (v) => finite(v, 0, 1, "奖项概率"),
    "奖项概率",
  );
  a.poolRates = mapValues(
    a.poolRates,
    pools,
    (v) => finite(v, 0, 1, "奖池概率"),
    "奖池概率",
  );
  a.prizeShares = mapValues(
    a.prizeShares,
    prizes,
    (v) => finite(v, 0, 100, "需求份额"),
    "需求份额",
  );
  a.weights = mapValues(
    a.weights,
    pools,
    (v) => finite(v, 0, 100, "需求权重"),
    "需求权重",
  );
  return a;
}
function validateModel(raw, snapshot = false) {
  const m = copy(record(raw, "模型"));
  if (!MODELS.includes(m.model)) fail("抽选模型无效");
  for (const k of ["p"]) if (m[k] !== undefined) finite(m[k], 0, 1, "模型概率");
  if (m.seats !== undefined)
    integer(m.seats, 0, Number.MAX_SAFE_INTEGER, "模型名额");
  if (m.windowSize !== undefined)
    integer(m.windowSize, 1, 100000, "模拟时段大小");
  if (m.windowQuota !== undefined)
    integer(m.windowQuota, 0, 100000, "模拟时段配额");
  if (m.drift !== undefined) finite(m.drift, -10, 10, "动态漂移");
  if (m.winningNumbers !== undefined) {
    if (!Array.isArray(m.winningNumbers) || m.winningNumbers.length > 10000)
      fail("预设序号无效");
    m.winningNumbers.forEach((n) =>
      integer(n, 1, Number.MAX_SAFE_INTEGER, "中奖序号"),
    );
  }
  if (m.winningCodes !== undefined) {
    if (!Array.isArray(m.winningCodes) || m.winningCodes.length > 10000)
      fail("预设代码无效");
    m.winningCodes.forEach((s) => str(s, "中奖代码", 120));
  }
  if (snapshot && m.p === undefined) fail("历史缺少概率快照");
  return m;
}
function validateSession(raw) {
  const s = copy(record(raw, "会话"));
  str(s.seed, "随机种子", 200);
  if (!Array.isArray(s.history) || s.history.length > 50000)
    fail("单池历史超过 50,000 条或格式无效");
  for (const h of s.history) {
    record(h, "历史记录");
    validateModel(h.config, true);
    if (h.input) {
      record(h.input, "历史输入");
      if (
        h.input.code !== undefined &&
        (typeof h.input.code !== "string" || h.input.code.length > 120)
      )
        fail("历史代码无效");
      if (
        h.input.slot !== undefined &&
        (typeof h.input.slot !== "string" || h.input.slot.length > 100)
      )
        fail("历史时段无效");
    }
  }
  if (!replay(s).valid) fail("记录回放验证失败");
  return s;
}

/** Validate everything before returning. Caller commits this result atomically. */
export function restoreBackup(data, currentState, baseEvents) {
  record(data, "备份");
  if (data.version !== 1) fail("不支持的备份版本");
  if (data.type === "raffle-session") {
    const state = copy(currentState),
      events = [...baseEvents, ...(state.customEvents || [])],
      known = new Set(events.flatMap((e) => e.pools.map((p) => p.id)));
    if (!known.has(data.poolId)) fail("未知奖池，请先导入活动配置");
    const session = validateSession(data.session);
    state.sessions = { ...state.sessions, [data.poolId]: session };
    return { state, events, count: 1 };
  }
  if (data.type !== "raffle-backup") fail("不是受支持的实验备份");
  const raw = record(data.state, "备份状态");
  const customEvents = [];
  if (raw.customEvents !== undefined && !Array.isArray(raw.customEvents))
    fail("自定义活动格式无效");
  if ((raw.customEvents || []).length > 50) fail("自定义活动超过 50 个");
  for (const e of raw.customEvents || [])
    customEvents.push(validateCustomEvent(e, [...baseEvents, ...customEvents]));
  const events = [...baseEvents, ...customEvents],
    eventMap = new Map(events.map((e) => [e.id, e])),
    eventIds = new Set(eventMap.keys()),
    pools = new Set(events.flatMap((e) => e.pools.map((p) => p.id)));
  if (!eventIds.has(raw.eventId)) fail("备份所选活动不存在");
  const poolIds = mapValues(
    raw.poolIds,
    eventIds,
    (v, k) => {
      if (!eventMap.get(k).pools.some((p) => p.id === v))
        fail("所选奖池不属于活动");
      return v;
    },
    "奖池选择",
  );
  const assumptions = mapValues(
    raw.assumptions,
    eventIds,
    (v, k) => validateAssumptions(v, eventMap.get(k)),
    "活动假设",
  );
  const models = mapValues(
    raw.models,
    pools,
    (v) => validateModel(v),
    "奖池模型",
  );
  const sessions = mapValues(
    raw.sessions,
    pools,
    (v) => validateSession(v),
    "奖池记录",
  );
  const state = {
    eventId: raw.eventId,
    poolIds,
    assumptions,
    sessions,
    models,
    customEvents,
  };
  return { state, events, count: Object.keys(sessions).length };
}
