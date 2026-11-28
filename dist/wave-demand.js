/** Exogenous demand shocks change arrival intensity, never a pool's win parameter.
 * Layers: traffic -> baseline allocation -> demand growth -> redistribution ->
 * endogenous per-pool follow-on demand. All intervals are [start,end). */
const DIMENSIONS = ["poolIds", "memberIds", "groupIds", "prizeIds", "venues"];
const BAD_KEYS = new Set(["__proto__", "prototype", "constructor"]);
const copy = (v) => JSON.parse(JSON.stringify(v));
const fail = (m) => {
  throw new Error(m);
};
const num = (v, fallback, min, max, name) => {
  const n = v === undefined ? fallback : v;
  if (typeof n !== "number" || !Number.isFinite(n) || n < min || n > max)
    fail(`Invalid ${name}`);
  return n;
};
const integer = (v, fallback, min, max, name) => {
  const n = num(v, fallback, min, max, name);
  if (!Number.isInteger(n)) fail(`Invalid ${name}`);
  return n;
};
const text = (v, fallback, name, max = 4000) => {
  const s = v === undefined || v === null ? fallback : v;
  if (typeof s !== "string" || s.length > max) fail(`Invalid ${name}`);
  return s;
};
function strings(v, name) {
  if (v === undefined) return [];
  if (
    !Array.isArray(v) ||
    v.length > 200 ||
    v.some(
      (x) => typeof x !== "string" || !x || x.length > 200 || BAD_KEYS.has(x),
    )
  )
    fail(`Invalid ${name}`);
  return [...new Set(v)];
}
/** Occurrence is evidence metadata; arrival effects use start/end only. */
function occurrenceDate(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") fail("Invalid demand occurrence date");
  const m =
    /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/.exec(
      value,
    );
  if (!m) fail("Invalid demand occurrence date");
  const y = Number(m[1]),
    month = Number(m[2]),
    day = Number(m[3]),
    hour = Number(m[4] || 0),
    minute = Number(m[5] || 0),
    second = Number(m[6] || 0);
  const d = new Date(0);
  d.setUTCFullYear(y, month - 1, day);
  d.setUTCHours(hour, minute, second, 0);
  if (
    y < 1900 ||
    y > 2200 ||
    d.getUTCFullYear() !== y ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    fail("Invalid demand occurrence date");
  if (m[7] && m[7] !== "Z") {
    const h = Number(m[7].slice(1, 3)),
      min = Number(m[7].slice(4));
    if (h > 14 || min > 59 || (h === 14 && min))
      fail("Invalid demand occurrence offset");
  }
  return value;
}
function poolMembers(pool) {
  return Array.isArray(pool.memberIds) ? pool.memberIds : [];
}
function matches(shock, pool) {
  const t = shock.targets;
  if (t.poolIds.length && !t.poolIds.includes(pool.id)) return false;
  if (t.prizeIds.length && !t.prizeIds.includes(pool.prizeId)) return false;
  if (t.venues.length && !t.venues.includes(pool.venue)) return false;
  if (
    t.groupIds.length &&
    (!pool.isGroup || !t.groupIds.includes(pool.groupId))
  )
    return false;
  if (t.memberIds.length) {
    if (!poolMembers(pool).some((id) => t.memberIds.includes(id))) return false;
    const explicitlyTargeted =
      t.poolIds.includes(pool.id) ||
      (pool.isGroup && t.groupIds.includes(pool.groupId));
    if (pool.isGroup && !shock.spreadToGroups && !explicitlyTargeted)
      return false;
  }
  return true;
}
export function normalizeDemandShocks(raw, pools, duration) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 100)
    fail("At most 100 demand shocks are supported");
  if (!Array.isArray(pools) || !pools.length)
    fail("Demand shocks require simulated pools");
  integer(duration, undefined, 1, 86400, "demand duration");
  const seen = new Set(),
    out = raw.map((s, index) => {
      if (!s || typeof s !== "object" || Array.isArray(s))
        fail("Invalid demand shock");
      const id = text(s.id, `demand-${index + 1}`, "demand shock id", 160);
      if (!id || BAD_KEYS.has(id) || seen.has(id))
        fail("Duplicate or invalid demand shock id");
      seen.add(id);
      const targets = {};
      if (
        !s.targets ||
        typeof s.targets !== "object" ||
        Array.isArray(s.targets)
      )
        fail("Demand shock requires targets");
      for (const key of DIMENSIONS)
        targets[key] = strings(s.targets[key], `demand targets.${key}`);
      if (DIMENSIONS.every((key) => !targets[key].length))
        fail("Demand shock requires at least one target dimension");
      const source = s.source ?? {};
      if (!source || typeof source !== "object" || Array.isArray(source))
        fail("Invalid demand evidence");
      const evidenceStatus = source.evidenceStatus ?? "assumption";
      if (!["assumption", "reported", "verified"].includes(evidenceStatus))
        fail("Invalid demand evidence status");
      const url = text(source.url, "", "demand evidence URL", 2000);
      if (url) {
        let u;
        try {
          u = new URL(url);
        } catch {
          fail("Invalid demand evidence URL");
        }
        if (!["https:", "http:"].includes(u.protocol))
          fail("Invalid demand evidence URL");
      }
      const mode = s.mode ?? "growth";
      if (!["growth", "redistribute"].includes(mode))
        fail("Invalid demand shock mode");
      const r = {
        id,
        label: text(s.label, id, "demand label", 400),
        occurredAt: occurrenceDate(s.occurredAt),
        start: integer(s.start, 0, 0, duration - 1, "demand start"),
        end: integer(s.end, duration, 1, duration, "demand end"),
        multiplier: num(s.multiplier, 1, 0, 100, "demand multiplier"),
        mode,
        spreadToGroups: s.spreadToGroups === true,
        enabled: s.enabled !== false,
        targets,
        source: {
          ...copy(source),
          url,
          title: text(source.title, "", "demand evidence title", 1000),
          evidenceStatus,
          published:
            source.published === null || source.published === undefined
              ? null
              : text(source.published, "", "demand evidence publication", 100),
          notes: text(source.notes, "", "demand evidence notes", 8000),
        },
      };
      if (r.end <= r.start) fail("Demand shock end must follow start");
      if (!pools.some((p) => matches(r, p)))
        fail(`Demand shock ${id} matches no simulated pool`);
      return r;
    });
  // Validate every boundary: there is no silent clipping of overlapping effects.
  const boundaries = [
    ...new Set(out.filter((s) => s.enabled).flatMap((s) => [s.start, s.end])),
  ].filter((t) => t < duration);
  for (const minute of boundaries)
    for (const pool of pools) {
      let growth = 1,
        redistribution = 1;
      for (const s of out) {
        if (
          !s.enabled ||
          minute < s.start ||
          minute >= s.end ||
          !matches(s, pool)
        )
          continue;
        if (s.mode === "growth") growth *= s.multiplier;
        else redistribution *= s.multiplier;
      }
      if (
        growth > 100 + 1e-10 ||
        redistribution > 100 + 1e-10 ||
        growth * redistribution > 100 + 1e-10
      )
        fail(`Overlapping demand multipliers exceed 100 for pool ${pool.id}`);
    }
  return out;
}

/** Workload growth bound. With pools, take the maximum active pool effect;
 * without them, retain the conservative product for backward compatibility. */
export function shockGrowthBound(shocks = [], pools) {
  if (!Array.isArray(shocks)) fail("Demand shocks must be an array");
  const growth = shocks.filter(
    (s) => s.enabled !== false && (s.mode ?? "growth") === "growth",
  );
  if (pools === undefined) {
    return growth.reduce(
      (product, s) =>
        product *
        Math.max(1, num(s.multiplier, 1, 0, 100, "demand multiplier")),
      1,
    );
  }
  if (!Array.isArray(pools)) fail("Demand bound requires a pool array");
  const boundaries = [
    ...new Set([0, ...growth.flatMap((s) => [s.start, s.end])]),
  ];
  let bound = 1;
  for (const minute of boundaries)
    for (const pool of pools) {
      let product = 1;
      for (const s of growth)
        if (minute >= s.start && minute < s.end && matches(s, pool))
          product *= num(s.multiplier, 1, 0, 100, "demand multiplier");
      bound = Math.max(bound, product);
    }
  return bound;
}
export const demandGrowthBound = shockGrowthBound;

export function demandRates(config, minute, poolFollowMultipliers = {}) {
  if (!config || !Array.isArray(config.pools) || !config.pools.length)
    fail("Demand rates require pools");
  if (
    !Number.isInteger(minute) ||
    minute < 0 ||
    minute >= config.durationMinutes
  )
    fail("Demand minute is outside the simulation");
  const pools = config.pools,
    totalWeight = pools.reduce(
      (sum, p) => sum + num(p.weight, 1, 0, 1000000, "pool weight"),
      0,
    );
  const traffic = config.traffic?.find(
      (r) => minute >= r.start && minute < r.end,
    ),
    trafficMultiplier = traffic
      ? num(traffic.multiplier, 1, 0, 100, "traffic multiplier")
      : 1;
  const baseline =
    num(config.baseEntriesPerMinute, 10, 0, 100000, "entry rate") *
    trafficMultiplier;
  const shocks = config.demandShocks ?? [],
    growthMultipliers = {},
    redistributionMultipliers = {},
    shockMultipliers = {},
    followMultipliers = {},
    grownRates = {};
  let grownTotal = 0,
    redistributedRawTotal = 0;
  for (const p of pools) {
    if (BAD_KEYS.has(p.id)) fail("Invalid pool id");
    let growth = 1,
      redistribution = 1;
    for (const s of shocks) {
      if (!s.enabled || minute < s.start || minute >= s.end || !matches(s, p))
        continue;
      if (s.mode === "growth") growth *= s.multiplier;
      else redistribution *= s.multiplier;
    }
    if (
      growth > 100 + 1e-10 ||
      redistribution > 100 + 1e-10 ||
      growth * redistribution > 100 + 1e-10
    )
      fail("Overlapping demand multipliers exceed 100");
    growthMultipliers[p.id] = growth;
    redistributionMultipliers[p.id] = redistribution;
    shockMultipliers[p.id] = growth * redistribution;
    const follow = Object.hasOwn(poolFollowMultipliers, p.id)
      ? poolFollowMultipliers[p.id]
      : 1;
    followMultipliers[p.id] = num(follow, 1, 0, 100, "pool follow multiplier");
    const lambda = totalWeight
      ? ((baseline * (p.weight ?? 1)) / totalWeight) * growth
      : 0;
    grownRates[p.id] = lambda;
    grownTotal += lambda;
    redistributedRawTotal += lambda * redistribution;
  }
  const rates = {},
    shares = {};
  let totalRate = 0;
  // If every redistribution weight is zero, retaining the grown allocation is
  // the only way to preserve its total; reject the undefined allocation instead.
  if (grownTotal > 0 && redistributedRawTotal === 0)
    fail("Redistribution cannot zero every active pool");
  for (const p of pools) {
    const redistributed = redistributedRawTotal
      ? (grownRates[p.id] * redistributionMultipliers[p.id] * grownTotal) /
        redistributedRawTotal
      : 0;
    rates[p.id] = redistributed * followMultipliers[p.id];
    totalRate += rates[p.id];
  }
  for (const p of pools) shares[p.id] = totalRate ? rates[p.id] / totalRate : 0;
  return {
    rates,
    totalRate,
    shares,
    shockMultipliers,
    growthMultipliers,
    redistributionMultipliers,
    followMultipliers,
    trafficMultiplier,
    preFollowTotalRate: grownTotal,
  };
}
