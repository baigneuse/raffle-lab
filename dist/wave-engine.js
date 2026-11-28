/** Population-time research engine. This module contains no artist-specific facts.
 * The clock uses integer seconds; chart rows remain minute aggregates. Boundary
 * controls (releases, due reports and feedback) precede arrivals in the following
 * second. A manual entry at that boundary never advances population by itself.
 * Empty seconds are skipped using exact Poisson occupancy probabilities.
 * Random helpers are shared with the original per-ticket engine. */
import { hashSeed, nextRandom, randomSeed } from "./engine.js";
import { normalizeResponseCurve, responseChanges } from "./wave-response.js";
import {
  normalizeDemandShocks,
  demandRates,
  shockGrowthBound,
  normalizeBaselineDemand,
  baselineGrowthBound,
} from "./wave-demand.js";
import { replayWave as replayLegacyWave } from "./wave-engine-v1.js";
import { normalizeMemberWave, memberWaveEnabled, compileMemberReleases, memberPoolPolicy } from "./wave-member-rules.js";
import {
  normalizeMemberBehavior, createMemberBehaviorState, memberBehaviorOnReport,
  advanceMemberBehavior, memberBehaviorRates, nextMemberBehaviorBoundary, memberBehaviorGrowthBound,
} from "./wave-member-behavior.js";
export const WAVE_VERSION = 2;
export const WAVE_MODELS = ["A", "B", "C", "D"];
export const WAVE_LIMITS = Object.freeze({
  durationMinutes: 86400,
  pools: 200,
  poolMinutes: 200000,
  expectedEntries: 10000000,
  actualEntries: 20000000,
  manualEntries: 100000,
});
const copy = (x) => JSON.parse(JSON.stringify(x));
const has = (o, k) => Object.hasOwn(o, k);
const fail = (m) => {
  throw new Error(m);
};
const numeric = (v, d, min, max, name, integer = false) => {
  const n = v === undefined ? d : Number(v);
  if (
    !Number.isFinite(n) ||
    n < min ||
    n > max ||
    (integer && !Number.isInteger(n))
  )
    fail(`Invalid ${name}`);
  return n;
};
const int = (v, d, min, max, name) => numeric(v, d, min, max, name, true);
const prob = (v, d, name) => numeric(v, d, 0, 1, name);
const identifier = (v, name) => {
  if (
    typeof v !== "string" ||
    !v ||
    v.length > 160 ||
    ["__proto__", "prototype", "constructor"].includes(v)
  )
    fail(`Invalid ${name}`);
  return v;
};
const sortedIntervals = (raw, duration, kind) => {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > 200) fail(`Invalid ${kind} schedule`);
  const out = raw
    .map((row) => ({
      start: int(row.start, 0, 0, duration - 1, `${kind} start`),
      end: int(row.end, duration, 1, duration, `${kind} end`),
      ...(kind === "probability"
        ? { p: prob(row.p, 0, "scheduled probability") }
        : {
            multiplier: numeric(
              row.multiplier,
              1,
              0,
              100,
              "traffic multiplier",
            ),
          }),
    }))
    .sort((a, b) => a.start - b.start);
  let end = 0;
  for (const r of out) {
    if (r.end <= r.start || r.start < end)
      fail(`Overlapping or reversed ${kind} schedule`);
    end = r.end;
  }
  return out;
};
export function normalizeWaveConfig(raw = {}) {
  const durationMinutes = int(
    raw.durationMinutes,
    360,
    1,
    WAVE_LIMITS.durationMinutes,
    "duration",
  );
  if (!WAVE_MODELS.includes(raw.model ?? "A")) fail("Invalid wave model");
  if (
    !Array.isArray(raw.pools) ||
    !raw.pools.length ||
    raw.pools.length > WAVE_LIMITS.pools
  )
    fail("Invalid wave pools");
  if (raw.pools.length * durationMinutes > WAVE_LIMITS.poolMinutes)
    fail("Too many pool-minutes");
  const ids = new Set();
  const pools = raw.pools.map((p) => {
    const id = identifier(p.id, "pool id");
    if (ids.has(id)) fail("Duplicate pool id");
    ids.add(id);
    const capacity = int(p.capacity, p.seats ?? 0, 0, 1000000, "capacity");
    const releaseMap = new Map();
    if (p.releases !== undefined && !Array.isArray(p.releases))
      fail("Invalid releases");
    for (const r of p.releases ?? []) {
      const minute = int(r.minute, 0, 0, durationMinutes - 1, "release minute");
      releaseMap.set(
        minute,
        (releaseMap.get(minute) || 0) +
          int(r.amount, 0, 0, capacity, "release amount"),
      );
    }
    const releases = [...releaseMap]
      .sort((a, b) => a[0] - b[0])
      .map(([minute, amount]) => ({ minute, amount }));
    if (releases.reduce((s, r) => s + r.amount, 0) > capacity)
      fail("Releases exceed pool capacity");
    if (p.winningPositions !== undefined && !Array.isArray(p.winningPositions))
      fail("Invalid winning positions");
    const winningPositions = [
      ...new Set(
        (p.winningPositions ?? []).map((v) =>
          int(v, undefined, 1, Number.MAX_SAFE_INTEGER, "winning position"),
        ),
      ),
    ].sort((a, b) => a - b);
    if (winningPositions.length > 100000) fail("Too many winning positions");
    if (
      p.memberIds !== undefined &&
      (!Array.isArray(p.memberIds) ||
        p.memberIds.length > 64 ||
        p.memberIds.some(
          (member) =>
            typeof member !== "string" || !member || member.length > 160,
        ))
    )
      fail("Invalid member metadata");
    return {
      id,
      memberIds: [...new Set(p.memberIds ?? [])],
      isGroup: Boolean(p.isGroup),
      groupId: String(p.groupId ?? ""),
      prizeId: String(p.prizeId ?? ""),
      venue: String(p.venue ?? ""),
      label: String(p.label ?? id),
      p: prob(p.p, 0.01, "pool probability"),
      capacity,
      weight: numeric(p.weight, 1, 0, 1000000, "pool weight"),
      releases,
      probabilitySchedule: sortedIntervals(
        p.probabilitySchedule,
        durationMinutes,
        "probability",
      ),
      winningPositions,
      rollover:
        p.rollover === undefined ? raw.rollover !== false : Boolean(p.rollover),
      ...(p.reportProbability !== undefined ? {reportProbability:prob(p.reportProbability, 0.5, "pool report probability")} : {}),
    };
  });
  const followRaw = raw.follow ?? {};
  const config = {
    durationMinutes,
    eventId: String(raw.eventId ?? ""),
    eventLabel: String(raw.eventLabel ?? ""),
    startDateTime:
      raw.startDateTime === undefined ? "" : String(raw.startDateTime),
    utcOffsetMinutes: int(raw.utcOffsetMinutes, 0, -840, 840, "UTC offset"),
    model: raw.model ?? "A",
    pools,
    baseEntriesPerMinute: numeric(
      raw.baseEntriesPerMinute,
      10,
      0,
      100000,
      "entry rate",
    ),
    traffic: sortedIntervals(raw.traffic, durationMinutes, "traffic"),
    demandShocks: normalizeDemandShocks(
      raw.demandShocks,
      pools,
      durationMinutes,
    ),
    reportProbability: prob(raw.reportProbability, 0.5, "report probability"),
    reportDelayMin: int(raw.reportDelayMin, 0, 0, 1440, "minimum report delay"),
    reportDelayMax: int(raw.reportDelayMax, 5, 0, 1440, "maximum report delay"),
    follow: {
      enabled: Boolean(followRaw.enabled),
      growthPerReport: numeric(
        followRaw.growthPerReport,
        0.05,
        0,
        100,
        "follow growth",
      ),
      delayMinutes: int(followRaw.delayMinutes, 1, 0, 1440, "follow delay"),
      durationMinutes: int(
        followRaw.durationMinutes,
        30,
        1,
        1440,
        "follow duration",
      ),
      maxMultiplier: numeric(
        followRaw.maxMultiplier,
        5,
        1,
        100,
        "maximum follow multiplier",
      ),
    },
    rollover: raw.rollover !== false,
  };
  if (raw.baselineDemand !== undefined)
    config.baselineDemand = normalizeBaselineDemand(raw.baselineDemand, pools);
  if (followRaw.responseCurve !== undefined)
    config.follow.responseCurve = normalizeResponseCurve(followRaw.responseCurve,config.follow.durationMinutes*60);
  if (raw.temporal !== undefined) {
    if (!raw.temporal || typeof raw.temporal !== 'object' || Array.isArray(raw.temporal)) fail('Invalid temporal configuration');
    const signals = raw.temporal.reportSignals ?? [];
    if (!Array.isArray(signals) || signals.length > 1000) fail('Invalid assumed report signals');
    const signalIds = new Set();
    config.temporal = {enabled:raw.temporal.enabled === true,reportSignals:signals.map((row,index) => {
      if (!row || typeof row !== 'object' || Array.isArray(row)) fail('Invalid assumed report signal');
      const id = identifier(row.id ?? `report-signal-${index+1}`,'report signal id');
      if (signalIds.has(id)) fail('Duplicate report signal id');
      signalIds.add(id);
      const poolId = identifier(row.poolId,'report signal pool');
      if (!ids.has(poolId)) fail('Unknown report signal pool');
      return {id,second:int(row.second,0,0,durationMinutes*60-1,'report signal second'),poolId,
        count:int(row.count,1,1,100000,'report signal count'),
        source:String(row.source ?? 'scenario-assumption').slice(0,400),label:String(row.label ?? '').slice(0,400)};
    }).sort((a,b) => a.second-b.second)};
  }
  if (raw.memberWave !== undefined && raw.memberWave !== null) {
    config.memberWave = normalizeMemberWave(raw.memberWave, pools, durationMinutes);
    config.memberWave.behavior = normalizeMemberBehavior(raw.memberWave.behavior, pools, durationMinutes);
    if (memberWaveEnabled(config) && config.memberWave.probabilityEnabled && config.model === "C" &&
      config.memberWave.rules.some(r => r.enabled && r.kind === "probability"))
      fail("Sequence model C has no probability parameter; disable member probability rules or choose A, B or D");
  }
  if (config.reportDelayMax < config.reportDelayMin)
    fail("Report delay bounds reversed");
  if (config.startDateTime) {
    const date = new Date(config.startDateTime + "Z");
    if (
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(config.startDateTime) ||
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 16) !== config.startDateTime
    )
      fail("Invalid start date/time");
  }
  if (config.baseEntriesPerMinute > 0 && pools.every((p) => p.weight === 0))
    fail("Positive arrival rate requires a pool weight");
  let weightedMinutes = durationMinutes;
  for (const r of config.traffic)
    weightedMinutes += (r.end - r.start) * (r.multiplier - 1);
  const expected =
    config.baseEntriesPerMinute *
    weightedMinutes *
    baselineGrowthBound(config) *
    (memberWaveEnabled(config) && !config.memberWave.demandEnabled ? 1 : shockGrowthBound(config.demandShocks, config.pools)) *
    (config.follow.enabled && (!memberWaveEnabled(config) || config.memberWave.herdingEnabled) ? config.follow.maxMultiplier : 1) *
    (memberWaveEnabled(config) ? memberBehaviorGrowthBound(config.memberWave.behavior,config.memberWave,
      {sequential:has(config,"baselineDemand")}) : 1);
  if (expected > WAVE_LIMITS.expectedEntries)
    fail("Wave workload exceeds 10 million expected applications");
  return config;
}
function rngValue(state, poolId, stream) {
  const entry = state.rng[poolId];
  const result = nextRandom(entry[stream]);
  entry[stream] = result.state;
  return result.random;
}
function logFactorial(k) {
  if (k < 2) return 0;
  if (k < 32) {
    let s = 0;
    for (let i = 2; i <= k; i++) s += Math.log(i);
    return s;
  }
  const x = k;
  return (
    (x + 0.5) * Math.log(x) -
    x +
    0.9189385332046727 +
    1 / (12 * x) -
    1 / (360 * x * x * x) +
    1 / (1260 * x ** 5)
  );
}
/** Exact Poisson sampler: inversion for small rates, PTRS rejection for large.
 * The rejection acceptance uses the Poisson PMF (not a Gaussian surrogate). */
function poisson(lambda, uniform) {
  if (lambda <= 0) return 0;
  if (lambda < 30) {
    const limit = Math.exp(-lambda);
    let product = 1,
      n = 0;
    do {
      n++;
      product *= 1 - uniform();
    } while (product > limit);
    return n - 1;
  }
  const root = Math.sqrt(lambda),
    b = 0.931 + 2.53 * root,
    a = -0.059 + 0.02483 * b,
    inverseAlpha = 1.1239 + 1.1328 / (b - 3.4),
    vr = 0.9277 - 3.6224 / (b - 2),
    logLambda = Math.log(lambda);
  for (;;) {
    const u = uniform() - 0.5,
      v = 1 - uniform(),
      us = 0.5 - Math.abs(u);
    if (us <= 0) continue;
    const k = Math.floor(((2 * a) / us + b) * u + lambda + 0.43);
    if (us >= 0.07 && v <= vr && k >= 0) return k;
    if (k < 0 || (us < 0.013 && v > us)) continue;
    if (
      Math.log((v * inverseAlpha) / (a / (us * us) + b)) <=
      -lambda + k * logLambda - logFactorial(k)
    )
      return k;
  }
}
function poolLedger(p, model, memberReleases = false) {
  const scheduled = model === "B" || memberReleases;
  const available = scheduled ? 0 : p.capacity;
  return {
    entries: 0,
    wins: 0,
    reports: 0,
    remaining: p.capacity,
    available,
    discarded: 0,
    released: scheduled ? 0 : p.capacity,
    unreleased: scheduled ? p.capacity : 0,
    exhaustedAt: p.capacity === 0 ? 0 : null,
    emptyAt: [],
    manualEntries: 0,
    manualWins: 0,
  };
}
function newMinutePool(p) {
  return {
    entries: 0,
    wins: 0,
    reports: 0,
    remaining: p.remaining,
    available: p.available,
    manualEntries: 0,
    manualWins: 0,
  };
}
function rowFor(state, minute) {
  if (!state.series[minute]) {
    const pools = Object.fromEntries(
      state.config.pools.map((p) => [p.id, newMinutePool(state.pools[p.id])]),
    );
    state.series[minute] = {
      minute,
      entries: 0,
      wins: 0,
      reports: 0,
      remaining: 0,
      available: 0,
      manualEntries: 0,
      manualWins: 0,
      pools,
    };
    if (memberWaveEnabled(state.config)) for (const p of state.config.pools)
      Object.assign(state.series[minute].pools[p.id], {releasedSlots:0,expiredSlots:0,probabilityEntrySum:0,reportProbabilityWinSum:0,probabilityRange:null});
    syncBalances(state, minute);
  }
  return state.series[minute];
}
function syncBalances(state, minute) {
  const row = state.series[minute];
  if (!row) return;
  row.remaining = 0;
  row.available = 0;
  for (const p of state.config.pools) {
    const ledger = state.pools[p.id];
    row.pools[p.id].remaining = ledger.remaining;
    row.pools[p.id].available = ledger.available;
    row.remaining += ledger.remaining;
    row.available += ledger.available;
  }
}
function memberMinuteMetrics(state,poolId,minute) {
  const row = rowFor(state,Math.min(minute,state.config.durationMinutes-1)).pools[poolId];
  if (row.releasedSlots === undefined) Object.assign(row, {releasedSlots:0,expiredSlots:0,
    probabilityEntrySum:0,reportProbabilityWinSum:0,probabilityRange:null});
  return row;
}
function recordMemberProbability(state,p,second,chance,count) {
  if (!memberWaveEnabled(state.config) || !count || chance === null) return;
  const row = memberMinuteMetrics(state,p.id,Math.floor(second/60));
  row.probabilityEntrySum += chance*count;
  row.probabilityRange = row.probabilityRange ? {
    min:Math.min(row.probabilityRange.min,chance),max:Math.max(row.probabilityRange.max,chance),
  } : {min:chance,max:chance};
}
function memberReleaseBoundary(state,second) {
  const changes = state.memberReleaseChanges?.[second];
  if (!changes) return;
  // Expiring lots are removed before new lots at this boundary become available.
  for (const change of [...changes].sort((a,b) => (a.type === 'end' ? 0 : 1) - (b.type === 'end' ? 0 : 1))) {
    const lot = state.memberReleaseLots[change.poolId][change.index];
    const ledger = state.pools[change.poolId];
    const metrics = memberMinuteMetrics(state,change.poolId,Math.floor(second/60));
    if (change.type === 'end' && lot.started && !lot.expired) {
      const amount = lot.remaining;
      ledger.available -= amount; ledger.remaining -= amount; ledger.discarded += amount;
      metrics.expiredSlots += amount; lot.remaining = 0; lot.expired = true;
    } else if (change.type === 'start' && !lot.started) {
      ledger.available += lot.amount; ledger.released += lot.amount; ledger.unreleased -= lot.amount;
      metrics.releasedSlots += lot.amount; lot.remaining = lot.amount; lot.started = true;
    }
    if (ledger.remaining === 0 && ledger.exhaustedAt === null) ledger.exhaustedAt = second/60;
  }
  delete state.memberReleaseChanges[second];
  syncBalances(state,Math.min(Math.floor(second/60),state.config.durationMinutes-1));
}
function memberAvailableLots(state,poolId) {
  return (state.memberReleaseLots?.[poolId] ?? []).filter(r => r.started && !r.expired && r.remaining > 0)
    .map(r => ({id:r.id,remaining:r.remaining,end:r.end,rollover:r.rollover,carried:state.now >= r.end}));
}
function consumeMemberLot(lots) {
  let chosen = null;
  for (const lot of lots) {
    if (!lot.started || lot.expired || lot.remaining <= 0) continue;
    const expiry = lot.rollover ? Infinity : lot.end;
    if (!chosen || expiry < (chosen.rollover ? Infinity : chosen.end)) chosen = lot;
  }
  if (!chosen) fail('Member quota accounting mismatch');
  chosen.remaining--;
}
export function inspectWavePool(state,poolId) {
  const p = state.config.pools.find(p => p.id === poolId);
  if (!p) fail('Unknown wave pool');
  const policy = memberPoolPolicy(state.config,p,state.now);
  const ledger = state.pools[poolId];
  return {...policy,effectiveP:state.config.model === 'C' ? null : ledger.available > 0 ? policy.configuredP : 0,
    available:ledger.available,unreleased:ledger.unreleased,wins:ledger.wins,
    ...(memberWaveEnabled(state.config) ? {availableReleaseLots:memberAvailableLots(state,poolId),
      carriedReleaseRuleIds:memberAvailableLots(state,poolId).filter(r=>r.carried).map(r=>r.id)} : {}),
    activeReleaseRuleIds:(state.memberReleaseLots?.[poolId] ?? []).filter(r => r.started && state.now >= r.start && state.now < r.end).map(r=>r.id)};
}
function shortenContext(state, second) {
  if (state.populationContext && second > state.nowSeconds)
    state.populationContext.until = Math.min(state.populationContext.until, second);
}
function activateFollowers(state, second, poolId, count) {
  const f = state.config.follow;
  if (f.enabled && (!memberWaveEnabled(state.config) || state.config.memberWave.herdingEnabled)) {
    // Legacy square windows retain their historical minimum one-minute delay.
    // New response curves start no earlier than the next second, preventing recursive feedback.
    const starts = second + Math.max(f.responseCurve ? 1 : 60, f.delayMinutes*60);
    const changes = f.responseCurve ? responseChanges(f.responseCurve,f.durationMinutes*60,count)
      : [{offsetSeconds:0,delta:count},{offsetSeconds:f.durationMinutes*60,delta:-count}];
    for (const {offsetSeconds,delta} of changes) {
      const at = starts+offsetSeconds;
      if (!state.followChanges[at]) state.followChanges[at] = {};
      state.followChanges[at][poolId] = (has(state.followChanges[at],poolId) ? state.followChanges[at][poolId] : 0)+delta;
      shortenContext(state,at);
    }
  }
  if (memberWaveEnabled(state.config) && state.config.memberWave.herdingEnabled)
    for (const at of memberBehaviorOnReport(state.config,state.memberBehavior,second,poolId,count)) shortenContext(state,at);
}
const temporalFields = ['entries','wins','reports','actualWins','visibleReports','reportSignals','unknownReportOrigins'];
const emptyTemporalCounts = () => Object.fromEntries(temporalFields.map(key => [key,0]));
function enableTemporalMutable(state) {
  if (state.temporalActivity) return false;
  state.temporalActivity = {fromSecond:Math.max(state.nowSeconds,state.populationSkipUntilSeconds || 0),buckets:{},pendingManualReports:{},
    pendingUnknownReports:copy(state.pendingReports)};
  return true;
}
function recordTemporal(state,second,poolId,values) {
  const activity = state.temporalActivity;
  if (!activity) return;
  const bucket = activity.buckets[second] ||= {};
  const counts = bucket[poolId] ||= emptyTemporalCounts();
  for (const key of temporalFields) counts[key] += values[key] || 0;
}
function pruneTemporal(state,second) {
  if (!state.temporalActivity) return;
  const cutoff = second-1800;
  for (const at of Object.keys(state.temporalActivity.buckets))
    if (Number(at) < cutoff) delete state.temporalActivity.buckets[at];
}
/** Exact past windows are half-open [max(0, now-window), now). Events already
 * visible at the current boundary are deliberately excluded, as is this ticket.
 * entries/wins/reports describe background participants; actualWins/visibleReports
 * also include earlier manual origins. Unknown legacy report origins stay unknown. */
export function inspectWaveRecent(state,poolId) {
  assertState(state);
  if (!state.config.pools.some(pool => pool.id === poolId)) fail('Unknown wave pool');
  const activity = state.temporalActivity;
  const now = state.nowSeconds;
  const windows = [5,15,30].map(minutes => {
    const start = Math.max(0,now-minutes*60), end=now;
    const all=emptyTemporalCounts(),pool=emptyTemporalCounts();
    if (activity) for (const [at,byPool] of Object.entries(activity.buckets)) {
      if (Number(at) < start || Number(at) >= end) continue;
      for (const [id,counts] of Object.entries(byPool)) for (const key of temporalFields) {
        all[key] += counts[key]; if (id === poolId) pool[key] += counts[key];
      }
    }
    const complete = !!activity && activity.fromSecond <= start;
    const presented = counts => !complete ? Object.fromEntries(temporalFields.map(key => [key,null]))
      : {...counts,reports:counts.unknownReportOrigins ? null : counts.reports};
    return {minutes,startSecond:start,endSecond:end,
      coverageSeconds:activity ? Math.max(0,end-Math.max(start,activity.fromSecond)) : 0,
      complete,pool:presented(pool),all:presented(all)};
  });
  return {tracked:!!activity,nowSeconds:now,poolId,trackedFromSecond:activity?.fromSecond ?? null,
    windowConvention:'[startSecond,endSecond)',windows};
}
function publish(state, second, poolId, count, manualCount=0, unknownCount=0) {
  if (!count) return;
  const row = rowFor(state,Math.floor(second/60));
  row.reports += count; row.pools[poolId].reports += count;
  state.pools[poolId].reports += count; state.totalReports += count;
  recordTemporal(state,second,poolId,{visibleReports:count,reports:Math.max(0,count-manualCount-unknownCount),unknownReportOrigins:unknownCount});
  activateFollowers(state,second,poolId,count);
}
function scheduleReport(state,second,poolId,manual=false) {
  const pool=state.config.pools.find(p => p.id === poolId);
  if (rngValue(state,poolId,'report') >= (pool.reportProbability ?? state.config.reportProbability)) return;
  const lo=state.config.reportDelayMin,hi=state.config.reportDelayMax;
  const delay=(lo+Math.floor(rngValue(state,poolId,'delay')*(hi-lo+1)))*60;
  const at=second+delay;
  if (delay === 0) { publish(state,second,poolId,1,manual ? 1 : 0); return; }
  if (!state.pendingReports[at]) state.pendingReports[at]={};
  state.pendingReports[at][poolId]=(has(state.pendingReports[at],poolId) ? state.pendingReports[at][poolId] : 0)+1;
  if (manual && state.temporalActivity) {
    const pending=state.temporalActivity.pendingManualReports;
    (pending[at] ||= {})[poolId]=(pending[at][poolId] || 0)+1;
  }
  shortenContext(state,at);
}
/** Boundary controls precede arrivals in [second, second + 1). Manual entries
 * at the boundary occur before advancing that interval. Nothing arrives merely
 * because another zero-second manual entry was submitted. */
function boundary(state, second) {
  if (state.boundarySecondThrough >= second) return;
  if (memberWaveEnabled(state.config)) {
    memberReleaseBoundary(state,second);
    if (state.config.memberWave.herdingEnabled) advanceMemberBehavior(state.memberBehavior,second);
  }
  if (second >= state.config.durationMinutes * 60) return;
  const minute = Math.floor(second / 60);
  rowFor(state, minute);
  for (const [id,delta] of Object.entries(state.followChanges[second] || {})) {
    state.followActive[id] += delta;
    if (state.config.follow.responseCurve && Math.abs(state.followActive[id]) < 1e-10) state.followActive[id]=0;
  }
  delete state.followChanges[second];
  if (state.boundaryThrough < minute) {
    pruneTemporal(state,second);
    for (const p of state.config.pools) {
      const ledger = state.pools[p.id];
      if (state.config.model === "B" && !state.memberReleaseLots?.[p.id]) {
        const release = p.releases.find((r) => r.minute === minute);
        if (release) {
          if (!p.rollover) {
            ledger.discarded += ledger.available;
            ledger.remaining -= ledger.available;
            ledger.available = 0;
          }
          ledger.released += release.amount;
          ledger.unreleased -= release.amount;
          ledger.available += release.amount;
        }
      }
      if (ledger.remaining === 0 && ledger.exhaustedAt === null) ledger.exhaustedAt = second / 60;
    }
    state.boundaryThrough = minute;
  }
  for (const signal of state.reportSignalQueue?.[second] || []) {
    state.reportSignalsSeen.push({...signal});
    recordTemporal(state,second,signal.poolId,{reportSignals:signal.count});
    activateFollowers(state,second,signal.poolId,signal.count);
  }
  if (state.reportSignalQueue) delete state.reportSignalQueue[second];
  for (const [id,count] of Object.entries(state.pendingReports[second] || {}))
    publish(state,second,id,count,state.temporalActivity?.pendingManualReports[second]?.[id] || 0,
      state.temporalActivity?.pendingUnknownReports[second]?.[id] || 0);
  delete state.pendingReports[second];
  if (state.temporalActivity) {
    delete state.temporalActivity.pendingManualReports[second];
    delete state.temporalActivity.pendingUnknownReports[second];
  }
  state.boundarySecondThrough = second;
  syncBalances(state, minute);
}
function effectiveProbability(state, p, minute) {
  const ledger = state.pools[p.id];
  if (ledger.available <= 0 || ledger.remaining <= 0) return 0;
  if (memberWaveEnabled(state.config)) return memberPoolPolicy(state.config,p,minute).configuredP;
  if (state.config.model === "D") {
    const scheduled = p.probabilitySchedule.find(
      (r) => minute >= r.start && minute < r.end,
    );
    return scheduled ? scheduled.p : p.p;
  }
  return p.p;
}
function win(state, p, second, manual = false) {
  const minute = Math.floor(second / 60);
  const ledger = state.pools[p.id];
  const row = rowFor(state, minute);
  if (state.memberReleaseLots?.[p.id]) consumeMemberLot(state.memberReleaseLots[p.id]);
  if (memberWaveEnabled(state.config)) {
    const metrics = memberMinuteMetrics(state,p.id,minute);
    metrics.reportProbabilityWinSum += p.reportProbability ?? state.config.reportProbability;
  }
  ledger.wins++;
  ledger.remaining--;
  ledger.available--;
  state.totalWins++;
  row.wins++;
  row.pools[p.id].wins++;
  if (manual) {
    ledger.manualWins++;
    row.manualWins++;
    row.pools[p.id].manualWins++;
  }
  if (ledger.available === 0 && ledger.emptyAt.at(-1) !== second / 60)
    ledger.emptyAt.push(second / 60);
  if (ledger.remaining === 0 && ledger.exhaustedAt === null)
    ledger.exhaustedAt = second / 60;
  recordTemporal(state,second,p.id,{actualWins:1,wins:manual ? 0 : 1});
  scheduleReport(state,second,p.id,manual);
}
function lowerBound(values, target) {
  let low = 0,
    high = values.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (values[middle] < target) low = middle + 1;
    else high = middle;
  }
  return low;
}
function populationPool(state, p, second, entries) {
  const minute = Math.floor(second / 60);
  const ledger = state.pools[p.id];
  const row = rowFor(state, minute);
  const previous = ledger.entries;
  ledger.entries += entries;
  state.totalEntries += entries;
  row.entries += entries;
  row.pools[p.id].entries += entries;
  if (!entries) return;
  recordTemporal(state,second,p.id,{entries});
  if (ledger.available <= 0) { recordMemberProbability(state,p,second,state.config.model === "C" ? null : 0,entries); return; }
  if (state.config.model === "C") {
    let i = lowerBound(p.winningPositions, previous + 1);
    while (
      i < p.winningPositions.length &&
      p.winningPositions[i] <= ledger.entries &&
      ledger.available > 0
    ) {
      win(state, p, second);
      i++;
    }
    return;
  }
  const chance = effectiveProbability(state, p, second / 60);
  if (chance <= 0) { recordMemberProbability(state,p,second,0,entries); return; }
  // Geometric failure gaps are an exact Bernoulli process, aggregated within a
  // second. There is no authored winner list or compulsory quota filling.
  if (chance === 1) {
    const eligible = Math.min(entries,ledger.available);
    recordMemberProbability(state,p,second,1,eligible);
    recordMemberProbability(state,p,second,0,entries-eligible);
    for (let i = 0, n = eligible; i < n; i++)
      win(state, p, second);
    return;
  }
  const logFailure = Math.log1p(-chance);
  let position = 0;
  while (ledger.available > 0) {
    const u = rngValue(state, p.id, "draw");
    position += Math.floor(Math.log1p(-u) / logFailure) + 1;
    if (position > entries) break;
    win(state, p, second);
  }
  const eligible = ledger.available > 0 ? entries : Math.min(entries,position);
  recordMemberProbability(state,p,second,chance,eligible);
  recordMemberProbability(state,p,second,0,entries-eligible);
}
function positivePoisson(lambda, state, poolId) {
  if (lambda >= 1) {
    let n;
    do { n = poisson(lambda, () => rngValue(state, poolId, "traffic")); } while (!n);
    return n;
  }
  // Exact Poisson conditioned on a non-empty second, stable for small lambda.
  const u = rngValue(state, poolId, "traffic");
  let probability = lambda / Math.expm1(lambda), cumulative = probability, k = 1;
  while (u > cumulative) {
    k++;
    probability *= lambda / k;
    cumulative += probability;
    if (probability < Number.EPSILON * cumulative) break;
  }
  return k;
}
function nextOccupiedSecond(state, poolId, second, rate) {
  if (rate <= 0) return null;
  // P(empty second) = exp(-rate / 60); geometric gaps skip all empty seconds.
  const gap = Math.floor(Math.log1p(-rngValue(state, poolId, "traffic")) / (-rate / 60));
  const at = second + gap;
  return at < state.config.durationMinutes * 60 ? at : null;
}
function demandAt(state, second) {
  const config = state.config, minute = Math.min(config.durationMinutes - 1, Math.floor(second / 60));
  const followMultipliers = Object.fromEntries(config.pools.map((p) => [p.id,
    config.follow.enabled && (!memberWaveEnabled(config) || config.memberWave.herdingEnabled) ? Math.min(config.follow.maxMultiplier,
      1 + Math.max(0, state.followActive[p.id]) * config.follow.growthPerReport) : 1,
  ]));
  const demandConfig = memberWaveEnabled(config) && !config.memberWave.demandEnabled ? {...config,demandShocks:[]} : config;
  if (has(config, "baselineDemand")) {
    // Persistent allocation, exogenous demand changes and endogenous report
    // responses are distinct stages. Retain the historical path below exactly
    // for old recordings which did not opt in to this configuration.
    const shockDemand = demandRates(demandConfig, minute);
    const planned = memberWaveEnabled(config)
      ? memberBehaviorRates(config, second, shockDemand, state.memberBehavior, {phase: "plans"}) : shockDemand;
    const followRates = Object.fromEntries(config.pools.map(p => [p.id, planned.rates[p.id] * followMultipliers[p.id]]));
    const followTotal = Object.values(followRates).reduce((sum, rate) => sum + rate, 0);
    const baseDemand = {...planned, rates: followRates, totalRate: followTotal,
      shares: Object.fromEntries(config.pools.map(p => [p.id, followTotal ? followRates[p.id] / followTotal : 0])),
      followMultipliers, preFollowTotalRate: planned.totalRate,
      postPlannedDemandRates: {...planned.rates}, postFollowRates: {...followRates}, finalRates: {...followRates}};
    const reported = memberWaveEnabled(config)
      ? memberBehaviorRates(config, second, baseDemand, state.memberBehavior, {phase: "reports"}) : baseDemand;
    const demand = {...reported, finalRates: {...reported.rates}};
    if (planned.memberBehavior && reported.memberBehavior) {
      const before = planned.memberBehavior, after = reported.memberBehavior;
      const addMaps = (key) => Object.fromEntries(config.pools.map(p => [p.id, (before[key]?.[p.id] || 0) + (after[key]?.[p.id] || 0)]));
      demand.memberBehavior = {...after, baseTotalRate: before.baseTotalRate, weightedRates: before.weightedRates,
        transferRates: addMaps("transferRates"), growthRates: addMaps("growthRates"),
        transferredRate: before.transferredRate + after.transferredRate, growthRate: before.growthRate + after.growthRate,
        plannedDemandRate: before.plannedDemandRate, plannedDemandRates: before.plannedDemandRates,
        effects: [...before.effects, ...after.effects]};
    }
    return {demand, baseDemand, followMultipliers};
  }
  const baseDemand = demandRates(demandConfig, minute, followMultipliers);
  const demand = memberWaveEnabled(config)
    ? memberBehaviorRates(config,second,baseDemand,state.memberBehavior) : baseDemand;
  return {demand,baseDemand,followMultipliers};
}
/** Read the same current arrival calculation used by population advancement.
 * This computes no random arrivals, changes no queues and consumes no RNG. */
export function inspectWaveDemand(state) {
  assertState(state);
  const {demand} = demandAt(state,state.nowSeconds);
  if (state.nowSeconds >= state.config.durationMinutes*60 || state.nowSeconds < state.populationSkipUntilSeconds) {
    const zeros = Object.fromEntries(state.config.pools.map(p => [p.id,0]));
    return {...demand,rates:zeros,shares:{...zeros},totalRate:0,
      ...(has(state.config, "baselineDemand") ? {finalRates: {...zeros}} : {}),
      pausedForLegacy:state.nowSeconds < state.populationSkipUntilSeconds,
      ended:state.nowSeconds >= state.config.durationMinutes*60};
  }
  return demand;
}
function contextAt(state, second) {
  const minute = Math.floor(second / 60), config = state.config;
  let until = Math.min((minute + 1) * 60, config.durationMinutes * 60);
  for (const pending of [state.pendingReports,state.followChanges,state.reportSignalQueue || {}])
    for (const key of Object.keys(pending)) {
      const at = Number(key);
      if (at > second && at < until) until = at;
    }
  if (memberWaveEnabled(config)) {
    const at = nextMemberBehaviorBoundary(config.memberWave.behavior,state.memberBehavior,second);
    if (at !== null && at > second) until = Math.min(until,at);
  }
  const {demand,baseDemand,followMultipliers} = demandAt(state,second);
  const row = rowFor(state, minute);
  const traffic = config.traffic.find((r) => second / 60 >= r.start && second / 60 < r.end);
  const sum = config.pools.reduce((n, p) => n + p.weight, 0);
  Object.assign(row, {
    trafficMultiplier: traffic?.multiplier ?? 1,
    followMultiplier: sum ? config.pools.reduce((n,p) => n + p.weight * followMultipliers[p.id],0) / sum : 1,
    followMultipliers, expectedEntries: demand.totalRate, demandShares: demand.shares,
    shockMultipliers: demand.shockMultipliers,
  });
  const arrivals = {};
  for (const p of config.pools) {
    const rate = second < state.populationSkipUntilSeconds ? 0 : demand.rates[p.id];
    const cached = state.arrivalCache[p.id];
    const at = cached && cached.rate === rate && (cached.at === null || cached.at >= second)
      ? cached.at : nextOccupiedSecond(state, p.id, second, rate);
    state.arrivalCache[p.id] = {rate, at};
    arrivals[p.id] = at;
    Object.assign(row.pools[p.id], {expectedEntries: rate, followMultiplier: followMultipliers[p.id], demandShare: demand.shares[p.id]});
    if (memberWaveEnabled(config)) {
      const metrics = memberMinuteMetrics(state,p.id,minute);
      metrics.memberDemand = {baseRate:baseDemand.rates[p.id],rate,
        weightedRate:demand.memberBehavior?.weightedRates?.[p.id] ?? baseDemand.rates[p.id],
        transferredRate:demand.memberBehavior?.transferRates?.[p.id] ?? 0, growthRate:demand.memberBehavior?.growthRates?.[p.id] ?? 0,
        reportFollowRate:demand.memberBehavior?.reportFollowRates?.[p.id] ?? 0, plannedDemandRate:demand.memberBehavior?.plannedDemandRates?.[p.id] ?? 0};
    }
  }
  return { until, rates: demand.rates, arrivals };
}
function processArrivals(state, second) {
  const context = state.populationContext;
  for (const p of state.config.pools) {
    if (context.arrivals[p.id] !== second) continue;
    const count = positivePoisson(context.rates[p.id] / 60, state, p.id);
    if (state.totalEntries + count > WAVE_LIMITS.actualEntries) fail("Wave exceeds 20 million applications");
    populationPool(state, p, second, count);
    context.arrivals[p.id] = nextOccupiedSecond(state, p.id, second + 1, context.rates[p.id]);
    state.arrivalCache[p.id] = {rate: context.rates[p.id], at: context.arrivals[p.id]};
  }
  syncBalances(state, Math.floor(second / 60));
}
export function createWave(rawConfig, seed = randomSeed()) {
  const config = normalizeWaveConfig(rawConfig),
    canonicalSeed = String(seed);
  if (!canonicalSeed || canonicalSeed.length > 200) fail("Invalid wave seed");
  const state = {
    version: WAVE_VERSION,
    config,
    seed: canonicalSeed,
    rngSeed: canonicalSeed,
    parameterVersion: `wave-v2-${hashSeed(JSON.stringify(config)).toString(16)}`,
    now: 0,
    nowSeconds: 0,
    boundarySecondThrough: -1,
    populationContext: null,
    arrivalCache: {},
    populationSkipUntilSeconds: 0,
    processedThrough: -1,
    boundaryThrough: -1,
    pools: Object.fromEntries(
      config.pools.map((p) => [p.id, poolLedger(p, config.model, compileMemberReleases(config.memberWave,p).length > 0)]),
    ),
    series: [],
    manual: { count: 0, wins: 0, losses: 0, firstWin: null, history: [] },
    pendingReports: {},
    followChanges: {},
    followActive: Object.fromEntries(config.pools.map((p) => [p.id, 0])),
    totalEntries: 0,
    totalWins: 0,
    totalReports: 0,
    actions: [],
    rng: Object.fromEntries(
      config.pools.map((p) => [
        p.id,
        Object.fromEntries(
          ["traffic", "draw", "report", "delay", "manual"].map((stream) => [
            stream,
            hashSeed(`${canonicalSeed}:${p.id}:${stream}`),
          ]),
        ),
      ]),
    ),
  };
  if (memberWaveEnabled(config)) {
    state.memberReleaseLots = {};
    state.memberReleaseChanges = {};
    for (const p of config.pools) {
      const plan = compileMemberReleases(config.memberWave,p);
      if (!plan.length) continue;
      state.memberReleaseLots[p.id] = plan.map(r => ({...r, remaining:0, started:false, expired:false}));
      for (let index = 0; index < plan.length; index++) {
        const lot = plan[index];
        for (const [at,type] of [[lot.start*60,"start"],[lot.end*60,"end"]]) {
          if (type === "end" && lot.rollover) continue;
          (state.memberReleaseChanges[at] ||= []).push({poolId:p.id,index,type});
        }
      }
    }
    state.memberBehavior = createMemberBehaviorState(config.memberWave.behavior);
  }
  if (config.temporal?.enabled) {
    enableTemporalMutable(state);
    state.reportSignalQueue={}; state.reportSignalsSeen=[];
    for (const signal of config.temporal.reportSignals) (state.reportSignalQueue[signal.second] ||= []).push({...signal});
  }
  boundary(state,0);
  return state;
}
function assertState(state) {
  if (
    !state ||
    state.version !== WAVE_VERSION ||
    !state.config ||
    !state.pools ||
    !Number.isInteger(state.nowSeconds) ||
    state.nowSeconds < 0 ||
    state.nowSeconds > state.config.durationMinutes * 60 ||
    state.now !== state.nowSeconds / 60 ||
    !Array.isArray(state.series)
  )
    fail("Invalid wave state");
}
const secondsValue = (value, name = "seconds") => int(value, undefined, 0, WAVE_LIMITS.durationMinutes * 60, name);
const minuteSeconds = (minutes, name = "minutes") => {
  const value = numeric(minutes, undefined, 0, WAVE_LIMITS.durationMinutes, name) * 60;
  if (!Number.isInteger(value)) fail(`Invalid ${name}: use whole seconds`);
  return value;
};
function advanceSecondsMutable(state, seconds) {
  const target = state.nowSeconds + secondsValue(seconds, "advance seconds");
  if (target > state.config.durationMinutes * 60) fail("Cannot advance past the simulation horizon");
  while (state.nowSeconds < target) {
    boundary(state, state.nowSeconds);
    if (!state.populationContext || state.populationContext.until <= state.nowSeconds)
      state.populationContext = contextAt(state, state.nowSeconds);
    const context = state.populationContext;
    let next = Math.min(target, context.until);
    for (const at of Object.values(context.arrivals)) if (at !== null && at < next) next = at;
    if (next >= target) { state.nowSeconds = target; break; }
    state.nowSeconds = next;
    state.now = next / 60;
    boundary(state, next);
    if (next >= context.until) { state.populationContext = null; continue; }
    processArrivals(state, next);
    // An arrival at this second has now been consumed. A later call beginning
    // here sees cached future arrivals and cannot repeat it.
  }
  state.now = state.nowSeconds / 60;
  state.processedThrough = Math.floor(state.nowSeconds / 60) - 1;
  if (state.populationContext?.until <= state.nowSeconds) state.populationContext = null;
  boundary(state,state.nowSeconds);
  pruneTemporal(state,state.nowSeconds);
  return state;
}
function currentState(state) {
  return state?.version === 1 ? migrateWaveState(state) : (assertState(state), copy(state));
}
export function advanceWaveSeconds(state, seconds) {
  const next = currentState(state);
  advanceSecondsMutable(next, seconds);
  next.actions.push({ type: "advance", seconds });
  return next;
}
export function advanceWave(state, minutes) {
  return advanceWaveSeconds(state, minuteSeconds(minutes, "advance minutes"));
}
function timestampAt(config, second) {
  if (!config.startDateTime) return null;
  const local = new Date(Date.parse(config.startDateTime + "Z") + second * 1000).toISOString().slice(0,19);
  const offset = config.utcOffsetMinutes, sign = offset >= 0 ? "+" : "-";
  const hours = String(Math.floor(Math.abs(offset) / 60)).padStart(2, "0");
  const minutes = String(Math.abs(offset) % 60).padStart(2, "0");
  return `${local}${sign}${hours}:${minutes}`;
}
function ledgerSnapshot(ledger) {
  return Object.fromEntries(["available","unreleased","wins","remaining","released","discarded","entries","manualEntries","manualWins"].map((key) => [key,ledger[key]]));
}
function manualMutable(state, poolId, advanceSeconds) {
  const p = state.config.pools.find((p) => p.id === poolId);
  if (!p) fail("Unknown wave pool");
  if (state.nowSeconds >= state.config.durationMinutes * 60) fail("Simulation has ended");
  const step = secondsValue(advanceSeconds, "manual time step");
  if (state.nowSeconds + step > state.config.durationMinutes * 60) fail("Manual step exceeds simulation horizon");
  if (state.manual.count >= WAVE_LIMITS.manualEntries) fail("Manual history limit exceeded");
  if (state.totalEntries >= WAVE_LIMITS.actualEntries) fail("Wave exceeds 20 million applications");
  boundary(state, state.nowSeconds);
  const ledger = state.pools[p.id], before = ledgerSnapshot(ledger), manual = state.manual;
  const priorManual = {count:manual.count,wins:manual.wins,losses:manual.losses};
  const recentActivity = state.temporalActivity ? inspectWaveRecent(state,poolId) : null;
  // Freeze rule and quota-lot provenance before this ticket can consume its last slot.
  const memberPolicy = memberWaveEnabled(state.config) ? {
    ...memberPoolPolicy(state.config,p,state.now),
    activeReleaseRuleIds:(state.memberReleaseLots[p.id] ?? []).filter(r => r.started && state.now >= r.start && state.now < r.end).map(r=>r.id),
    availableReleaseLots:memberAvailableLots(state,p.id),
    carriedReleaseRuleIds:memberAvailableLots(state,p.id).filter(r=>r.carried).map(r=>r.id),
  } : null;
  const row = rowFor(state, Math.floor(state.now));
  ledger.entries++; ledger.manualEntries++; row.entries++; row.manualEntries++;
  row.pools[p.id].entries++; row.pools[p.id].manualEntries++; state.totalEntries++;
  const isPosition = state.config.model === "C";
  const rngBefore = isPosition ? null : state.rng[p.id].manual;
  const random = isPosition ? null : rngValue(state, p.id, "manual");
  const configuredP = isPosition ? null : memberPolicy ? memberPolicy.configuredP : state.config.model === "D"
    ? (p.probabilitySchedule.find((r) => state.now >= r.start && state.now < r.end)?.p ?? p.p) : p.p;
  const effectiveP = isPosition ? null : effectiveProbability(state, p, state.now);
  const matched = isPosition ? p.winningPositions.includes(ledger.entries) : null;
  const inventoryEligible = ledger.available > 0 && ledger.remaining > 0;
  const outcome = isPosition ? inventoryEligible && matched : random < effectiveP;
  if (memberWaveEnabled(state.config)) recordMemberProbability(state,p,state.nowSeconds,effectiveP,1);
  if (outcome) win(state, p, state.nowSeconds, true);
  manual.count++; manual.wins += outcome ? 1 : 0; manual.losses += outcome ? 0 : 1;
  if (outcome && manual.firstWin === null) manual.firstWin = manual.count;
  manual.history.push({
    traceVersion: 2, engineVersion: WAVE_VERSION, parameterVersion: state.parameterVersion,
    index: manual.count, eventId: state.config.eventId, eventLabel: state.config.eventLabel,
    poolId, poolLabel: p.label, model: state.config.model,
    second: state.nowSeconds, minute: state.now, timestamp: timestampAt(state.config, state.nowSeconds),
    poolEntryIndex: ledger.entries, outcome, configuredP, effectiveP, random,
    before, after: ledgerSnapshot(ledger), priorManual,
    background: {entries: before.entries - before.manualEntries, wins: before.wins - before.manualWins},
    decision: {kind: isPosition ? "position" : "rng", random, rngBefore,
      rngAfter: isPosition ? null : state.rng[p.id].manual, entryIndex: ledger.entries, matched, inventoryEligible},
    remaining: ledger.remaining, available: ledger.available,
    ...(memberPolicy ? {memberPolicy} : {}),
    ...(recentActivity ? {recentActivity} : {}),
  });
  syncBalances(state, Math.floor(state.now));
  advanceSecondsMutable(state, step);
  return state;
}
export function manualWaveDraw(state, poolId, options = {}) {
  const step = options.advanceSeconds ?? minuteSeconds(options.advanceMinutes ?? 1, "manual time step");
  const next = currentState(state);
  manualMutable(next, poolId, step);
  next.actions.push({ type: "manual", poolId, advanceSeconds: step });
  return next;
}
/** Enable precise future activity tracking without altering historical config or records.
 * Existing pending report origins are unknown, not guessed from current counters. */
export function enableTemporalTracking(state) {
  const next=currentState(state);
  if (enableTemporalMutable(next)) next.actions.push({type:'temporal-enable'});
  return next;
}
/** A UI runner owns one detached world and avoids a whole-world copy per click/tick.
 * Its shared state must not be mutated by callers. Saved snapshots still need cloning.
 * A rare failed operation restores its preceding replayable state before rethrowing. */
export function createWaveRunner(source) {
  let state=currentState(source);
  const transact=operation => {
    const actionCount=state.actions.length;
    try { operation(); return state; }
    catch(error) {
      const restored=rebuildFromActions({...state,actions:state.actions.slice(0,actionCount)});
      for (const key of Object.keys(state)) delete state[key];
      Object.assign(state,restored);
      throw error;
    }
  };
  return {
    get state(){return state;},
    advance(seconds){return transact(() => {advanceSecondsMutable(state,seconds);state.actions.push({type:'advance',seconds});});},
    draw(poolId,options={}){return transact(() => {
      const step=options.advanceSeconds ?? minuteSeconds(options.advanceMinutes ?? 1,'manual time step');
      manualMutable(state,poolId,step);state.actions.push({type:'manual',poolId,advanceSeconds:step});
    });},
    enableTemporal(){return transact(() => {if(enableTemporalMutable(state))state.actions.push({type:'temporal-enable'});});},
  };
}
export function runWave(config, seed) {
  const state = createWave(config, seed);
  const seconds = state.config.durationMinutes * 60;
  advanceSecondsMutable(state, seconds);
  state.actions.push({type:"advance",seconds});
  return state;
}
function forkMutable(state, seed) {
  const canonical = String(seed);
  if (!canonical || canonical.length > 200) fail("Invalid wave seed");
  state.rngSeed = canonical;
  for (const p of state.config.pools)
    for (const stream of Object.keys(state.rng[p.id]))
      state.rng[p.id][stream] = hashSeed(`${canonical}:${p.id}:${stream}`);
  state.populationContext = null;
  state.arrivalCache = {};
  state.actions.push({type:"fork",seed:canonical});
  return state;
}
export function forkWaveState(state, seed) {
  return forkMutable(currentState(state), seed);
}
export function runWaveStatePlan(source, plan = [], { finish = false, seed } = {}) {
  const state = currentState(source);
  if (seed !== undefined) forkMutable(state, seed);
  if (!Array.isArray(plan)) fail("Invalid manual plan");
  for (const item of plan) {
    const second = secondsValue(item.second ?? minuteSeconds(item.minute), "manual plan second");
    if (second < state.nowSeconds) fail("Manual plans overlap or go backwards");
    const tickets = int(item.tickets, 1, 0, WAVE_LIMITS.manualEntries, "ticket count");
    const spacing = secondsValue(item.spacingSeconds ?? minuteSeconds(item.spacingMinutes ?? 0), "ticket spacing");
    if (tickets && second + (tickets - 1) * spacing >= state.config.durationMinutes * 60) fail("Manual plan exceeds horizon");
    if (second > state.nowSeconds) {
      const delta = second - state.nowSeconds;
      advanceSecondsMutable(state, delta); state.actions.push({type:"advance",seconds:delta});
    }
    for (let i = 0; i < tickets; i++) {
      const step = i < tickets - 1 ? spacing : 0;
      manualMutable(state, item.poolId, step);
      state.actions.push({type:"manual",poolId:item.poolId,advanceSeconds:step});
    }
  }
  if (finish && state.nowSeconds < state.config.durationMinutes * 60) {
    const seconds = state.config.durationMinutes * 60 - state.nowSeconds;
    advanceSecondsMutable(state, seconds); state.actions.push({type:"advance",seconds});
  }
  return state;
}
export function runWavePlan(config, seed, plan = [], options = {}) {
  return runWaveStatePlan(createWave(config, seed), plan, options);
}
function convertMinuteQueue(queue) {
  return Object.fromEntries(Object.entries(queue).map(([minute,value]) => [Number(minute)*60,copy(value)]));
}
export function migrateWaveState(state, metadata = {}) {
  if (state?.version === WAVE_VERSION) { assertState(state); return copy(state); }
  if (state?.version !== 1 || !replayLegacyWave(state).valid) fail("Invalid legacy wave state");
  const next = copy(state);
  next.version = WAVE_VERSION;
  next.legacyBase = copy(state);
  next.legacyContext = {eventId: String(metadata.eventId ?? ""), eventLabel: String(metadata.eventLabel ?? "")};
  next.config = normalizeWaveConfig({...state.config, ...next.legacyContext});
  next.parameterVersion = `wave-v2-${hashSeed(JSON.stringify(next.config)).toString(16)}`;
  next.nowSeconds = Math.round(next.now * 60);
  next.rngSeed = next.seed;
  next.boundarySecondThrough = next.nowSeconds;
  next.populationContext = null;
  next.arrivalCache = {};
  next.populationSkipUntilSeconds = state.processedThrough >= state.now ? (Math.floor(state.now) + 1)*60 : next.nowSeconds;
  next.pendingReports = convertMinuteQueue(state.pendingReports);
  next.followChanges = convertMinuteQueue(state.followChanges);
  next.actions = [];
  return next;
}
export function summarizeWave(state) {
  assertState(state);
  const observed = state.series.filter(Boolean);
  return {
    now: state.now,
    nowSeconds: state.nowSeconds,
    entries: state.totalEntries,
    wins: state.totalWins,
    reports: state.totalReports,
    rate: state.totalEntries ? state.totalWins / state.totalEntries : null,
    pendingReports: Object.values(state.pendingReports).reduce(
      (s, p) => s + Object.values(p).reduce((a, n) => a + n, 0),
      0,
    ),
    remaining: Object.values(state.pools).reduce((s, p) => s + p.remaining, 0),
    available: Object.values(state.pools).reduce((s, p) => s + p.available, 0),
    manual: copy(state.manual),
    pools: copy(state.pools),
    peakReports: observed.reduce((max, row) => Math.max(max, row.reports), 0),
  };
}
function rebuildFromActions(state) {
  let rebuilt=state.legacyBase ? migrateWaveState(state.legacyBase,state.legacyContext) : createWave(state.config,state.seed);
  for (const action of state.actions) {
    if (action.type === 'advance') {
      advanceSecondsMutable(rebuilt,action.seconds ?? minuteSeconds(action.minutes)); rebuilt.actions.push(copy(action));
    } else if (action.type === 'manual') {
      manualMutable(rebuilt,action.poolId,action.advanceSeconds ?? minuteSeconds(action.advanceMinutes)); rebuilt.actions.push(copy(action));
    } else if (action.type === 'fork') forkMutable(rebuilt,action.seed);
    else if (action.type === 'temporal-enable') {enableTemporalMutable(rebuilt);rebuilt.actions.push(copy(action));}
    else fail('Unknown wave action');
  }
  return rebuilt;
}
export function replayWave(state) {
  if (state?.version === 1) return replayLegacyWave(state);
  try {
    assertState(state);
    if (!Array.isArray(state.actions) || state.actions.length > 200000) fail('Invalid wave actions');
    const rebuilt=rebuildFromActions(state);
    const valid=JSON.stringify(rebuilt) === JSON.stringify(state);
    return {valid,state:rebuilt,mismatches:valid?[]:['Wave state does not match the seed and action log']};
  } catch(error) {return {valid:false,state:null,mismatches:[error.message]};}
}

// Shared exact Poisson distribution for no-feedback research aggregation.
export { poisson as sampleWavePoisson };
