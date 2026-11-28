import { normalizeResponseCurve, responseChanges } from './wave-response.js';
/** Member demand is participant behavior, never a lottery threshold.
 * Existing demandRates supplies the starting arrivals. Popularity reweights its
 * shares; simultaneous transfers conserve that total; explicit growth adds to it.
 * Published reports activate bounded future windows, without reading winners or
 * future events. All counts here are expected entries/minute, not people. */
const DIMENSIONS = ["memberIds", "poolIds", "prizeIds", "venues", "groupIds"];
const BAD_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const has = (object, key) => Object.hasOwn(object, key);
const fail = (message) => { throw new Error(message); };
const numeric = (value, fallback, min, max, name, integer = false) => {
  const n = value === undefined ? fallback : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n < min || n > max || (integer && !Number.isSafeInteger(n)))
    fail(`Invalid member behavior ${name}`);
  return n;
};
const identifier = (value, fallback, name) => {
  const id = value === undefined ? fallback : value;
  if (typeof id !== "string" || !id || id.length > 160 || BAD_KEYS.has(id)) fail(`Invalid member behavior ${name}`);
  return id;
};
const constrained = (selector) => DIMENSIONS.some((key) => selector[key]?.length);
function normalizeSelector(raw = {}, name, required = false) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail(`Invalid member behavior ${name}`);
  if (Object.keys(raw).some((key) => !DIMENSIONS.includes(key) && key !== "includeGroups"))
    fail(`Unknown member behavior ${name} selector field`);
  const result = {};
  for (const key of DIMENSIONS) {
    const values = raw[key] ?? [];
    if (!Array.isArray(values) || values.length > 200) fail(`Invalid member behavior ${name}.${key}`);
    result[key] = [...new Set(values.map((value) => identifier(value, undefined, `${name}.${key}`)))];
  }
  if (raw.includeGroups !== undefined && typeof raw.includeGroups !== "boolean") fail(`Invalid member behavior ${name}.includeGroups`);
  result.includeGroups = raw.includeGroups === true;
  if (required && !constrained(result)) fail(`Member behavior ${name} requires a target`);
  return result;
}
function normalizeMode(value) {
  if (value !== "redistribute" && value !== "growth") fail("Member behavior mode must be redistribute or growth");
  return value;
}

export function normalizeMemberBehavior(raw, pools, durationMinutes) {
  if (raw === undefined || raw === null) raw = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) fail("Invalid member behavior");
  if (!Array.isArray(pools) || !pools.length) fail("Member behavior requires pools");
  numeric(durationMinutes, undefined, 1, 86400, "duration", true);
  if (raw.enabled !== undefined && typeof raw.enabled !== "boolean") fail("Invalid member behavior enabled");
  const groupAttribution = raw.groupAttribution ?? "split";
  if (!["split", "separate"].includes(groupAttribution)) fail("Invalid member behavior group attribution");
  const weights = raw.baseMemberWeights ?? {};
  if (!weights || typeof weights !== "object" || Array.isArray(weights) || Object.keys(weights).length > 200)
    fail("Invalid member base weights");
  const baseMemberWeights = Object.fromEntries(Object.entries(weights).map(([id, weight]) => [
    identifier(id, undefined, "member ID"), numeric(weight, 1, 0, 100, "base member weight"),
  ]));
  const normalizeRows = (name, transform) => {
    const rows = raw[name] ?? [];
    if (!Array.isArray(rows) || rows.length > 100) fail(`At most 100 member behavior ${name} are allowed`);
    const seen = new Set();
    return rows.map((row, index) => {
      if (!row || typeof row !== "object" || Array.isArray(row)) fail(`Invalid member behavior ${name} row`);
      const id = identifier(row.id, `${name}-${index + 1}`, `${name} ID`);
      if (seen.has(id)) fail(`Duplicate member behavior ${name} ID`);
      seen.add(id);
      if (row.enabled !== undefined && typeof row.enabled !== "boolean") fail(`Invalid member behavior ${name} enabled`);
      return { id, enabled: row.enabled !== false, mode: normalizeMode(row.mode ?? "redistribute"),
        from: normalizeSelector(row.from, "from"), to: normalizeSelector(row.to, "to", true), ...transform(row) };
    });
  };
  const plans = normalizeRows("plans", (row) => {
    const start = numeric(row.start, 0, 0, durationMinutes - 1, "plan start", true);
    const end = numeric(row.end, durationMinutes, 1, durationMinutes, "plan end", true);
    if (end <= start) fail("Member behavior plan end must follow its start");
    return { start, end, fraction: numeric(row.fraction, 0.5, 0, 1, "plan fraction") };
  });
  const followRules = normalizeRows("followRules", (row) => {
    const durationSeconds = numeric(row.durationSeconds, 1800, 1, 86400 * 60, "report response duration", true);
    const responseCurve = normalizeResponseCurve(row.responseCurve,durationSeconds);
    return {
      source: normalizeSelector(row.source, "report source", true),
      fractionPerReport: numeric(row.fractionPerReport, 0.02, 0, 1, "fraction per report"),
      maxFraction: numeric(row.maxFraction, 0.5, 0, 1, "maximum fraction"),
      delaySeconds: numeric(row.delaySeconds, 60, 0, durationMinutes * 60, "report response delay", true),
      durationSeconds,
      ...(responseCurve ? {responseCurve} : {}),
    };
  });
  return { enabled: raw.enabled === true, groupAttribution, baseMemberWeights, plans, followRules };
}

/** Empty from={} means the whole activity. Explicit pool/group selection wins
 * over the associated-group opt-in. Group report credit is split, never cloned. */
export function memberBehaviorSelectorWeight(pool, selector, attribution = "split", { report = false } = {}) {
  if (!constrained(selector)) return 1;
  if (selector.poolIds.length && !selector.poolIds.includes(pool.id)) return 0;
  if (selector.prizeIds.length && !selector.prizeIds.includes(pool.prizeId)) return 0;
  if (selector.venues.length && !selector.venues.includes(pool.venue)) return 0;
  if (selector.groupIds.length && (!pool.isGroup || !selector.groupIds.includes(pool.groupId))) return 0;
  const explicitGroup = selector.poolIds.includes(pool.id) || (pool.isGroup && selector.groupIds.includes(pool.groupId));
  if (pool.isGroup && !explicitGroup && !selector.includeGroups) return 0;
  if (!selector.memberIds.length) return 1;
  const members = [...new Set(pool.memberIds || [])];
  const matched = members.filter((id) => selector.memberIds.includes(id)).length;
  if (!matched) return 0;
  if (!pool.isGroup || explicitGroup) return 1;
  if (attribution === "separate" && report) return 0;
  return matched / members.length;
}
const behaviorOf = (config) => {
  const member = config.memberWave;
  return member?.enabled !== false && member?.behavior?.enabled ? member.behavior : null;
};
export function createMemberBehaviorState(behavior) {
  return { active: Object.fromEntries((behavior?.followRules || []).map((rule) => [rule.id, 0])), changes: {} };
}

export function memberBehaviorOnReport(config, state, second, poolId, count) {
  const behavior = behaviorOf(config);
  if (!behavior || config.memberWave.herdingEnabled === false || !state) return [];
  numeric(second, undefined, 0, 86400 * 60, "report second", true);
  numeric(count, undefined, 0, 20000000, "report count", true);
  if (count === 0) return [];
  const pool = config.pools.find((item) => item.id === poolId);
  if (!pool) fail("Unknown member behavior report pool");
  const boundaries = new Set();
  for (const rule of behavior.followRules) {
    if (!rule.enabled) continue;
    const attribution = memberBehaviorSelectorWeight(pool, rule.source, behavior.groupAttribution, { report: true });
    if (!attribution || !rule.fractionPerReport || !rule.maxFraction) continue;
    const start = second + Math.max(1, rule.delaySeconds);
    if (start >= config.durationMinutes * 60) continue;
    const end = start + rule.durationSeconds;
    const changes = rule.responseCurve
      ? responseChanges(rule.responseCurve,rule.durationSeconds,count*attribution).map(change => [start+change.offsetSeconds,change.delta])
      : [[start,count*attribution],[end,-count*attribution]];
    for (const [at, delta] of changes) {
      if (!state.changes[at]) state.changes[at] = {};
      state.changes[at][rule.id] = (has(state.changes[at], rule.id) ? state.changes[at][rule.id] : 0) + delta;
      boundaries.add(at);
    }
  }
  return [...boundaries].sort((a, b) => a - b);
}

export function advanceMemberBehavior(state, second) {
  if (!state) return;
  numeric(second, undefined, 0, 86400 * 60, "advance second", true);
  const due = Object.keys(state.changes).map(Number).filter((at) => at <= second).sort((a, b) => a - b);
  for (const at of due) {
    for (const [id, delta] of Object.entries(state.changes[at])) {
      const value = (has(state.active, id) ? state.active[id] : 0) + delta;
      state.active[id] = Math.abs(value) < 1e-10 ? 0 : Math.max(0, value);
    }
    delete state.changes[at];
  }
}

export function nextMemberBehaviorBoundary(behavior, state, second) {
  if (!behavior?.enabled) return null;
  let next = Infinity;
  for (const plan of behavior.plans) if (plan.enabled) {
    for (const at of [plan.start * 60, plan.end * 60]) if (at > second && at < next) next = at;
  }
  for (const key of Object.keys(state?.changes || {})) {
    const at = Number(key);
    if (at > second && at < next) next = at;
  }
  return Number.isFinite(next) ? next : null;
}

export function memberBehaviorGrowthBound(behavior, flags = {}, { sequential = false } = {}) {
  if (!behavior?.enabled) return 1;
  const planned = flags.demandEnabled === false ? 0 : behavior.plans.filter((rule) => rule.enabled && rule.mode === "growth").reduce((sum, rule) => sum + rule.fraction, 0);
  const followed = flags.herdingEnabled === false ? 0 : behavior.followRules.filter((rule) => rule.enabled && rule.mode === "growth").reduce((sum, rule) => sum + rule.maxFraction, 0);
  return sequential ? (1 + planned) * (1 + followed) : 1 + planned + followed;
}

export function memberBehaviorRates(config, second, inputDemand, state, { phase = "all" } = {}) {
  const behavior = behaviorOf(config);
  if (!behavior) return inputDemand;
  numeric(second, undefined, 0, config.durationMinutes * 60, "rate second", true);
  const pools = config.pools;
  const inputRates = Object.fromEntries(pools.map((pool) => [pool.id,
    numeric(inputDemand.rates[pool.id], 0, 0, 1e15, "input rate"),
  ]));
  const baseTotalRate = Object.values(inputRates).reduce((sum, value) => sum + value, 0);
  const rawWeights = Object.fromEntries(pools.map((pool) => {
    const members = [...new Set(pool.memberIds || [])];
    const popularity = has(config, "baselineDemand") || !members.length || (pool.isGroup && behavior.groupAttribution === "separate") ? 1 :
      members.reduce((sum, id) => sum + (has(behavior.baseMemberWeights, id) ? behavior.baseMemberWeights[id] : 1), 0) / members.length;
    return [pool.id, inputRates[pool.id] * popularity];
  }));
  const weightSum = Object.values(rawWeights).reduce((sum, value) => sum + value, 0);
  if (baseTotalRate > 0 && weightSum <= 0) fail("Member popularity weights cannot remove all active demand");
  const weightedRates = has(config, "baselineDemand") ? { ...inputRates } :
    Object.fromEntries(pools.map((pool) => [pool.id, weightSum ? rawWeights[pool.id] * baseTotalRate / weightSum : 0]));
  const activeEffects = [
    ...behavior.plans.filter((rule) => phase !== "reports" && config.memberWave.demandEnabled !== false && rule.enabled && second >= rule.start * 60 && second < rule.end * 60)
      .map((rule) => ({ ...rule, origin: "plan" })),
    ...behavior.followRules.filter((rule) => phase !== "plans" && config.memberWave.herdingEnabled !== false && rule.enabled)
      .map((rule) => ({ ...rule, origin: "report", activeReports: state?.active?.[rule.id] || 0,
        fraction: Math.min(rule.maxFraction, (state?.active?.[rule.id] || 0) * rule.fractionPerReport) })),
  ].filter((rule) => rule.fraction > 0);
  const outgoing = Object.fromEntries(pools.map((pool) => [pool.id, 0]));
  const effects = [];
  for (const effect of activeEffects) {
    const source = Object.fromEntries(pools.map((pool) => [pool.id,
      weightedRates[pool.id] * effect.fraction * memberBehaviorSelectorWeight(pool, effect.from, behavior.groupAttribution),
    ]));
    let targets = pools.map((pool) => ({ id: pool.id, weight: weightedRates[pool.id] * memberBehaviorSelectorWeight(pool, effect.to, behavior.groupAttribution) }));
    let targetTotal = targets.reduce((sum, target) => sum + target.weight, 0);
    if (!targetTotal) {
      targets = pools.map((pool) => ({ id: pool.id, weight: (pool.weight > 0 ? pool.weight : 1) * memberBehaviorSelectorWeight(pool, effect.to, behavior.groupAttribution) }));
      targetTotal = targets.reduce((sum, target) => sum + target.weight, 0);
    }
    // No matching active target means no transfer and no loss of donor demand.
    if (!targetTotal) continue;
    if (effect.mode === "redistribute") for (const pool of pools) outgoing[pool.id] += source[pool.id];
    effects.push({ ...effect, source, targets, targetTotal });
  }
  const transferRates = Object.fromEntries(pools.map((pool) => [pool.id, 0]));
  const growthRates = { ...transferRates };
  const reportFollowRates = { ...transferRates };
  const plannedDemandRates = { ...transferRates };
  let transferredRate = 0, growthRate = 0, reportFollowRate = 0, plannedDemandRate = 0;
  const details = [];
  for (const effect of effects) {
    const requestedRate = Object.values(effect.source).reduce((sum, value) => sum + value, 0);
    let appliedRate = 0;
    const actualSources = {};
    for (const pool of pools) {
      const requested = effect.source[pool.id];
      const amount = effect.mode === "redistribute" && outgoing[pool.id] > weightedRates[pool.id]
        ? requested * weightedRates[pool.id] / outgoing[pool.id] : requested;
      appliedRate += amount;
      actualSources[pool.id] = amount;
      if (effect.mode === "redistribute") transferRates[pool.id] -= amount;
    }
    let crossPoolRate = 0;
    for (const target of effect.targets) {
      const amount = appliedRate * target.weight / effect.targetTotal;
      if (effect.mode === "redistribute") transferRates[target.id] += amount;
      else growthRates[target.id] += amount;
      // A ticket reallocated to its own pool did not move to another pool.
      const attributed = effect.mode === "redistribute"
        ? Math.max(0, (appliedRate - actualSources[target.id]) * target.weight / effect.targetTotal) : amount;
      crossPoolRate += attributed;
      if (effect.origin === "report") reportFollowRates[target.id] += attributed;
      else plannedDemandRates[target.id] += attributed;
    }
    if (effect.mode === "redistribute") transferredRate += crossPoolRate;
    else growthRate += appliedRate;
    if (effect.origin === "report") reportFollowRate += crossPoolRate;
    else plannedDemandRate += crossPoolRate;
    details.push({ id: effect.id, origin: effect.origin, mode: effect.mode, fraction: effect.fraction,
      activeReports: effect.activeReports ?? null, requestedRate, allocatedRate: appliedRate,
      appliedRate: crossPoolRate });
  }
  const rates = Object.fromEntries(pools.map((pool) => [pool.id,
    Math.max(0, weightedRates[pool.id] + transferRates[pool.id] + growthRates[pool.id]),
  ]));
  const totalRate = Object.values(rates).reduce((sum, value) => sum + value, 0);
  const shares = Object.fromEntries(pools.map((pool) => [pool.id, totalRate ? rates[pool.id] / totalRate : 0]));
  return { ...inputDemand, rates, totalRate, shares,
    ...(has(config, "baselineDemand") ? { finalRates: { ...rates } } : {}),
    memberBehavior: { baseTotalRate, weightedRates, transferRates, growthRates, transferredRate, growthRate,
      reportFollowRate, reportFollowRates, plannedDemandRate, plannedDemandRates,
      activeReportWeights: { ...(state?.active || {}) }, effects: details } };
}
