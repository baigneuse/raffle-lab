/** Member-level analysis of recorded population events. Report shares are not win probabilities. */
import { createWave, normalizeWaveConfig, runWave } from './wave-engine.js';
import { hashSeed } from './engine.js';
import { shockGrowthBound, baselineGrowthBound } from './wave-demand.js';
import { memberBehaviorGrowthBound } from './wave-member-behavior.js';
import { wilsonInterval, ExperimentCancelledError } from './wave-experiments.js';

const clone = value => JSON.parse(JSON.stringify(value));
const hasNumber = value => typeof value === 'number' && Number.isFinite(value);
const number = (value, fallback = 0) => hasNumber(value) ? value : fallback;
const validateNumber = (value, min, max, name, integer = false) => {
  if (!hasNumber(value) || value < min || value > max || (integer && !Number.isInteger(value)))
    throw new Error(`${name} must be ${integer ? 'an integer ' : ''}from ${min} to ${max}.`);
  return value;
};
const rangeAdd = (a, b) => !b || !hasNumber(b.min) || !hasNumber(b.max) ? a : !a ? { min: b.min, max: b.max } : ({ min: Math.min(a.min, b.min), max: Math.max(a.max, b.max) });
export const MEMBER_SCENARIOS = Object.freeze(['release', 'follow', 'random', 'combined']);
export const MEMBER_EXPERIMENT_LIMITS = Object.freeze({ trials: 10000, poolMinutes: 50000000, expectedEntries: 100000000, sensitivityValues: 8 });

function filters(config, options = {}) {
  const groupAttribution = options.groupAttribution ?? 'fractional';
  if (!['fractional', 'separate'].includes(groupAttribution)) throw new Error('Unknown group attribution.');
  const strings = key => {
    const value = options[key] ?? [];
    if (!Array.isArray(value) || value.some(s => typeof s !== 'string')) throw new Error(`Invalid ${key} filter.`);
    return [...new Set(value)];
  };
  const memberIds = strings('memberIds'), venues = strings('venues'), prizeIds = strings('prizeIds');
  const pools = config.pools.filter(p => (!venues.length || venues.includes(p.venue)) && (!prizeIds.length || prizeIds.includes(p.prizeId)));
  return { groupAttribution, memberIds, venues, prizeIds, pools };
}
function contributions(pool, attribution) {
  const members = [...new Set(pool.memberIds ?? [])];
  if ((pool.isGroup && attribution === 'separate') || !members.length)
    return [{ id: pool.isGroup ? `group:${pool.groupId || pool.id}` : `pool:${pool.id}`, label: pool.label || pool.id, weight: 1, isGroup: !!pool.isGroup }];
  return members.map(id => ({ id, label: id, weight: 1 / members.length, isGroup: false }));
}
const metrics = () => ({ entries: 0, wins: 0, reports: 0, released: 0, expired: 0, available: 0, unreleased: 0, remaining: 0,
  follow: 0, planned: 0, transferred: 0, growth: 0, probabilityRange: null, depletedMinutes: 0,
  _pSum: 0, _pEntries: 0, _pUnknown: false, _reportPSum: 0, _reportPWins: 0, _reportPUnknown: false,
  _releaseKnown: true, _demandKnown: true, _minutes: new Set(), _balances: Object.create(null), _depleted: new Set() });
function addMetrics(out, row, weight, poolId, minute) {
  out.entries += number(row.entries) * weight;
  out.wins += number(row.wins) * weight;
  out.reports += number(row.reports) * weight;
  if (hasNumber(row.releasedSlots)) out.released += row.releasedSlots * weight;
  else out._releaseKnown = false;
  if (hasNumber(row.expiredSlots)) out.expired += row.expiredSlots * weight;
  out._balances[poolId] = { available: number(row.available) * weight, remaining: number(row.remaining) * weight,
    unreleased: number(row.unreleased, number(row.remaining) - number(row.available)) * weight };
  if (row.available === 0) out._depleted.add(minute);
  out._minutes.add(minute);
  if (number(row.entries) > 0) {
    if (hasNumber(row.probabilityEntrySum)) { out._pSum += row.probabilityEntrySum * weight; out._pEntries += row.entries * weight; }
    else out._pUnknown = true;
  }
  if (number(row.wins) > 0) {
    if (hasNumber(row.reportProbabilityWinSum)) { out._reportPSum += row.reportProbabilityWinSum * weight; out._reportPWins += row.wins * weight; }
    else out._reportPUnknown = true;
  }
  out.probabilityRange = rangeAdd(out.probabilityRange, row.probabilityRange);
  if (row.memberDemand) {
    out.transferred += number(row.memberDemand.transferredRate) * weight;
    out.growth += number(row.memberDemand.growthRate) * weight;
    out.follow += number(row.memberDemand.reportFollowRate) * weight;
    out.planned += number(row.memberDemand.plannedDemandRate) * weight;
  } else out._demandKnown = false;
}
function finishMetrics(out) {
  for (const balance of Object.values(out._balances)) {
    out.available += balance.available; out.remaining += balance.remaining; out.unreleased += balance.unreleased;
  }
  const samples = out._minutes.size;
  const result = {
    entries: out.entries, wins: out.wins, reports: out.reports,
    rate: out.entries > 0 ? out.wins / out.entries : null,
    available: samples ? out.available : null, unreleased: samples ? out.unreleased : null, remaining: samples ? out.remaining : null,
    released: samples && out._releaseKnown ? out.released : null,
    expired: samples && out._releaseKnown ? out.expired : null,
    transferred: out._demandKnown && samples ? out.transferred / samples : null,
    growth: out._demandKnown && samples ? out.growth / samples : null,
    follow: out._demandKnown && samples ? out.follow / samples : null,
    planned: out._demandKnown && samples ? out.planned / samples : null,
    meanEffectiveP: !out._pUnknown && out._pEntries > 0 ? out._pSum / out._pEntries : null,
    meanReportP: !out._reportPUnknown && out._reportPWins > 0 ? out._reportPSum / out._reportPWins : null,
    probabilityRange: out.probabilityRange,
    depletedMinutes: out._depleted.size,
    sampledMinutes: samples,
    dataAvailable: samples > 0,
  };
  return result;
}

/** Group entries/reports are split once among member IDs, or kept as a separate group channel. */
export function aggregateMemberTimeline(state, options = {}) {
  if (!state?.config?.pools || !Array.isArray(state.series)) throw new Error('A recorded Wave state is required.');
  const f = filters(state.config, options);
  const binMinutes = validateNumber(options.binMinutes ?? 15, 1, state.config.durationMinutes, 'Bin minutes', true);
  const start = validateNumber(options.start ?? 0, 0, state.config.durationMinutes, 'Window start', true);
  const end = validateNumber(options.end ?? state.config.durationMinutes, start, state.config.durationMinutes, 'Window end', true);
  const membership = new Map(), members = new Map(), totals = Object.create(null), bins = new Map();
  for (const pool of f.pools) {
    const assigned = contributions(pool, f.groupAttribution).filter(m => !f.memberIds.length || f.memberIds.includes(m.id));
    membership.set(pool.id, assigned);
    for (const member of assigned) { members.set(member.id, { id: member.id, label: member.label, isGroup: member.isGroup }); totals[member.id] ||= metrics(); }
  }
  for (const row of state.series) {
    if (!row || row.minute < start || row.minute >= end) continue;
    const binStart = Math.floor((row.minute - start) / binMinutes) * binMinutes + start;
    let bin = bins.get(binStart);
    if (!bin) { bin = { start: binStart, end: Math.min(end, binStart + binMinutes), members: Object.create(null) }; bins.set(binStart, bin); }
    for (const pool of f.pools) {
      const sample = row.pools?.[pool.id];
      if (!sample) continue;
      for (const member of membership.get(pool.id)) {
        bin.members[member.id] ||= metrics();
        addMetrics(bin.members[member.id], sample, member.weight, pool.id, row.minute);
        addMetrics(totals[member.id], sample, member.weight, pool.id, row.minute);
      }
    }
  }
  const finalized = value => {
    const result = finishMetrics(value);
    if (state.config.model === 'C') { result.meanEffectiveP = null; result.probabilityRange = null; }
    return result;
  };
  return { version: 1, eventId: state.config.eventId ?? '', start, end, binMinutes,
    observedThroughSecond: state.nowSeconds ?? Math.round(state.now * 60),
    windowComplete: (state.nowSeconds ?? state.now * 60) >= end * 60,
    members: [...members.values()],
    bins: [...bins.values()].sort((a,b) => a.start - b.start).map(bin => ({ ...bin, members: Object.fromEntries(Object.entries(bin.members).map(([id,value]) => [id,finalized(value)])) })),
    totals: Object.fromEntries(Object.entries(totals).map(([id,value]) => [id,finalized(value)])),
    attribution: f.groupAttribution, filters: { memberIds: f.memberIds, venues: f.venues, prizeIds: f.prizeIds },
    measurement: { rate: 'actual wins / actual entries; complete simulated denominator', reports: 'visible reports by publication time',
      follow: 'mean sampled report-triggered expected entry rate; not participant headcount', planned: 'mean sampled externally planned expected entry transfer/growth rate', probability: 'entry-weighted recorded effective probability; null if unrecorded or not applicable',
      group: f.groupAttribution === 'fractional' ? 'Each group entry, win and report is divided equally across its configured member IDs.' : 'Group pools remain separate channels and are not also counted for individuals.' },
  };
}

export function compareMemberWindow(state, options = {}) {
  const timeline = aggregateMemberTimeline(state, { ...options, binMinutes: Math.max(1, (options.end ?? state.config.durationMinutes) - (options.start ?? 0)) });
  return { start: timeline.start, end: timeline.end, attribution: timeline.attribution,
    observedThroughSecond: timeline.observedThroughSecond, windowComplete: timeline.windowComplete,
    members: timeline.members.map(m => ({ ...m, ...timeline.totals[m.id] })),
    notes: ['Entry counts, entry-weighted effective probability, report propensity and releases are recorded separately.',
      'Report time can differ from win time; a window report/win ratio is not an estimator of reporting probability.',
      'Inventory changes and volume differences describe this simulation; they do not establish causality from a single run.'],
  };
}

export function normalizeMemberPattern(config, raw = {}) {
  const f = filters(config, raw);
  const available = new Set(f.pools.flatMap(p => contributions(p, f.groupAttribution).map(m => m.id)));
  if (!Array.isArray(raw.windows) || raw.windows.length < 2 || raw.windows.length > 8) throw new Error('Specify two to eight ordered member windows before running the experiment.');
  let previousEnd = 0;
  const windows = raw.windows.map((w, i) => {
    if (!w || typeof w.memberId !== 'string' || !available.has(w.memberId) || (f.memberIds.length && !f.memberIds.includes(w.memberId))) throw new Error('A target member is absent from the selected pools or filters.');
    const start = validateNumber(w.start, 0, config.durationMinutes - 1, 'Pattern start', true);
    const end = validateNumber(w.end, start + 1, config.durationMinutes, 'Pattern end', true);
    if (i && start < previousEnd) throw new Error('Member pattern windows must be ordered and nonoverlapping.');
    previousEnd = end;
    return { memberId: w.memberId, start, end,
      minReports: validateNumber(w.minReports ?? 1, 0, 1e9, 'Minimum reports'),
      minShare: validateNumber(w.minShare ?? 0, 0, 1, 'Minimum report share') };
  });
  if (new Set(windows.map(w => w.memberId)).size < 2) throw new Error('A rotation pattern needs at least two different members.');
  return { windows, strictLead: raw.strictLead !== false, groupAttribution: f.groupAttribution,
    memberIds: f.memberIds, venues: f.venues, prizeIds: f.prizeIds };
}
export function evaluateMemberPattern(state, rawPattern) {
  const pattern = normalizeMemberPattern(state.config, rawPattern);
  const windows = pattern.windows.map(window => {
    const stats = compareMemberWindow(state, { ...pattern, start: window.start, end: window.end });
    const totals = stats.members.reduce((n,m) => n + m.reports, 0);
    const target = stats.members.find(m => m.id === window.memberId);
    const reports = target?.reports ?? 0;
    const otherMax = Math.max(0, ...stats.members.filter(m => m.id !== window.memberId).map(m => m.reports));
    const share = totals ? reports / totals : 0;
    const leader = reports > 0 && (pattern.strictLead ? reports > otherMax : reports >= otherMax);
    return { ...window, reports, totalReports: totals, share, leader,
      matched: leader && reports >= window.minReports && share >= window.minShare,
      entries: target?.entries ?? 0, wins: target?.wins ?? 0,
      rate: target?.rate ?? null };
  });
  return { matched: windows.every(w => w.matched), windows, interpretation: 'P(predeclared visible-report pattern | this configuration), not P(model | observed data).' };
}

const setSwitches = (config, switches) => {
  const out = clone(config);
  out.memberWave = { ...(out.memberWave || {}), enabled: true, rules: out.memberWave?.rules || [], ...switches };
  return out;
};
function withoutDemand(config) {
  // Permanent baselineDemand is a shared participant assumption, not an ablated shock.
  config.demandShocks = [];
  config.traffic = [];
  if (config.memberWave?.behavior) config.memberWave.behavior.plans = [];
  return config;
}
function withoutHerding(config) {
  config.follow = { ...config.follow, enabled: false };
  config.memberWave.herdingEnabled = false;
  if (config.memberWave.behavior) config.memberWave.behavior.followRules = [];
  return config;
}
export function memberComparisonCandidates(rawConfig, options = {}) {
  const config = normalizeWaveConfig(rawConfig), scenarios = options.scenarios ?? MEMBER_SCENARIOS;
  if (!Array.isArray(scenarios) || scenarios.length > 4 || new Set(scenarios).size !== scenarios.length || scenarios.some(s => !MEMBER_SCENARIOS.includes(s))) throw new Error('Select distinct member scenarios: release, follow, random, combined.');
  if (!scenarios.length && !options.ablations) throw new Error('Select at least one scenario or the ablation experiment.');
  const candidates = scenarios.map(scenario => {
    const hasRelease = scenario === 'release' || scenario === 'combined';
    const hasDemand = scenario === 'follow' || scenario === 'combined';
    let candidate = setSwitches(config, { releaseEnabled: hasRelease, probabilityEnabled: false, demandEnabled: hasDemand, herdingEnabled: hasDemand });
    candidate.model = 'A';
    if (!hasDemand) { candidate = withoutDemand(candidate); candidate = withoutHerding(candidate); }
    return { id: scenario, scenario, ablation: null, config: normalizeWaveConfig(candidate) };
  });
  if (options.ablations) {
    for (const ablation of ['full', 'no-release', 'no-probability', 'no-demand', 'no-herding']) {
      let candidate = setSwitches(config, {});
      if (ablation === 'no-release') { candidate.memberWave.releaseEnabled = false; if (candidate.model === 'B') candidate.model = 'A'; }
      if (ablation === 'no-probability') { candidate.memberWave.probabilityEnabled = false; if (candidate.model === 'D') candidate.model = 'A'; }
      if (ablation === 'no-demand') { candidate.memberWave.demandEnabled = false; candidate = withoutDemand(candidate); }
      if (ablation === 'no-herding') candidate = withoutHerding(candidate);
      candidates.push({ id: `ablation:${ablation}`, scenario: 'configured', ablation, config: normalizeWaveConfig(candidate) });
    }
  }
  return candidates;
}
function growthBound(config) {
  const behavior = config.memberWave?.behavior;
  if (!config.memberWave?.enabled || !behavior?.enabled) return 1;
  return memberBehaviorGrowthBound({ ...behavior,
    plans: config.memberWave.demandEnabled !== false ? behavior.plans : [],
    followRules: config.memberWave.herdingEnabled !== false ? behavior.followRules : [],
  }, {}, { sequential: Object.hasOwn(config, 'baselineDemand') });
}
function planComparison(rawConfig, rawOptions = {}) {
  const config = normalizeWaveConfig(rawConfig);
  const trials = validateNumber(rawOptions.trials ?? 100, 1, MEMBER_EXPERIMENT_LIMITS.trials, 'Repetitions', true);
  const seed = String(rawOptions.seed ?? 'member-rotation');
  if (!seed || seed.length > 160) throw new Error('Use a nonempty seed with at most 160 characters.');
  const pattern = normalizeMemberPattern(config, rawOptions.pattern);
  const candidates = memberComparisonCandidates(config, rawOptions);
  const worlds = candidates.length * trials;
  const poolMinutes = worlds * config.durationMinutes * config.pools.length;
  const expectedEntries = candidates.reduce((sum,c) => sum + c.config.baseEntriesPerMinute * c.config.durationMinutes *
    Math.max(1,...c.config.traffic.map(t => t.multiplier)) * baselineGrowthBound(c.config) * shockGrowthBound(c.config.demandShocks,c.config.pools) *
    (c.config.follow.enabled ? c.config.follow.maxMultiplier : 1) * growthBound(c.config),0) * trials;
  if (poolMinutes > MEMBER_EXPERIMENT_LIMITS.poolMinutes || expectedEntries > MEMBER_EXPERIMENT_LIMITS.expectedEntries)
    throw new Error('Requested member experiment exceeds the pool-minute or expected-entry budget. Reduce repetitions, pools, duration or traffic; no trials were silently removed.');
  return { config, trials, seed, pattern, candidates, worlds, poolMinutes, expectedEntries };
}
function accumulator(candidate, pattern, seed) {
  const initial = createWave(candidate.config, seed);
  return { id: candidate.id, scenario: candidate.scenario, ablation: candidate.ablation, trials: 0, matched: 0,
    capacity: candidate.config.pools.reduce((n,p) => n + p.capacity,0),
    initialAvailable: Object.values(initial.pools).reduce((n,p) => n + p.available,0),
    initialUnreleased: Object.values(initial.pools).reduce((n,p) => n + p.unreleased,0),
    baselineEntriesPerMinute: candidate.config.baseEntriesPerMinute,
    totals: { entries: 0, wins: 0, reports: 0 },
    windows: pattern.windows.map(w => ({ memberId: w.memberId, start: w.start, end: w.end, reports: 0, share: 0, leaders: 0 })),
    sample: null, configuredModel: candidate.config.model,
    switches: Object.fromEntries(['releaseEnabled','probabilityEnabled','demandEnabled','herdingEnabled'].map(k => [k,candidate.config.memberWave?.[k] ?? false])) };
}
function consume(acc, state, pattern) {
  const analyzed = evaluateMemberPattern(state, pattern);
  acc.trials++; acc.matched += Number(analyzed.matched);
  acc.totals.entries += state.totalEntries; acc.totals.wins += state.totalWins; acc.totals.reports += state.totalReports;
  analyzed.windows.forEach((w,i) => { acc.windows[i].reports += w.reports; acc.windows[i].share += w.share; acc.windows[i].leaders += Number(w.leader); });
  if (!acc.sample) acc.sample = aggregateMemberTimeline(state, { ...pattern, binMinutes: Math.max(1, Math.min(15,state.config.durationMinutes)) });
}
function finish(plan, accumulators) {
  return { version: 1, trials: plan.trials, seed: plan.seed, pattern: plan.pattern, conditional: true,
    parameterVersion: `member-analysis-${hashSeed(JSON.stringify(plan.config)).toString(16)}`,
    seedRule: 'The same seed:member:trial-index is paired across candidate hypotheses; population paths can diverge through endogenous feedback.',
    comparisonBasis: 'Same total pool capacities and baseline participation settings. Initial available and unreleased balances differ when the tested release hypothesis requires it.',
    models: accumulators.map(acc => ({ ...acc, frequency: acc.matched / acc.trials, interval: wilsonInterval(acc.matched,acc.trials),
      meanEntries: acc.totals.entries / acc.trials, meanWins: acc.totals.wins / acc.trials, meanReports: acc.totals.reports / acc.trials,
      windows: acc.windows.map(w => ({ memberId:w.memberId,start:w.start,end:w.end,meanReports:w.reports/acc.trials,meanShare:w.share/acc.trials,leaderFrequency:w.leaders/acc.trials })) })),
    interpretation: 'These are conditional simulation frequencies, not posterior model probabilities or proof of a real platform mechanism. Fitted observation windows are not independent validation.',
  };
}
export function runMemberComparison(config, options = {}) {
  const plan = planComparison(config,options);
  const accumulators = plan.candidates.map(c => accumulator(c,plan.pattern,plan.seed));
  for (let i=0;i<plan.trials;i++) for (let j=0;j<plan.candidates.length;j++)
    consume(accumulators[j],runWave(plan.candidates[j].config,`${plan.seed}:member:${i}`),plan.pattern);
  return finish(plan,accumulators);
}
export async function runMemberComparisonAsync(config, options = {}, hooks = {}) {
  const plan = planComparison(config,options);
  const accumulators = plan.candidates.map(c => accumulator(c,plan.pattern,plan.seed));
  let completed = 0, lastYield = Date.now();
  hooks.onProgress?.({completed,total:plan.worlds});
  for (let i=0;i<plan.trials;i++) for (let j=0;j<plan.candidates.length;j++) {
    if (hooks.isCancelled?.()) throw new ExperimentCancelledError();
    consume(accumulators[j],runWave(plan.candidates[j].config,`${plan.seed}:member:${i}`),plan.pattern);
    completed++;
    if (completed === plan.worlds || Date.now()-lastYield >= 20) {
      hooks.onProgress?.({completed,total:plan.worlds});
      await new Promise(resolve => setTimeout(resolve,0)); lastYield=Date.now();
    }
  }
  if (hooks.isCancelled?.()) throw new ExperimentCancelledError();
  return finish(plan,accumulators);
}
const SENSITIVITY_PARAMETERS = ['baseEntriesPerMinute','reportProbability','demandMultiplier','probabilityMultiplier'];
function sensitivityConfig(config, parameter, value) {
  const copy = clone(config);
  if (parameter === 'baseEntriesPerMinute') copy.baseEntriesPerMinute = validateNumber(value,0,100000,'Entry rate');
  if (parameter === 'reportProbability') copy.reportProbability = validateNumber(value,0,1,'Reporting probability');
  if (parameter === 'probabilityMultiplier') {
    validateNumber(value,0,100,'Probability multiplier');
    if (!copy.memberWave?.rules?.some(r => r.kind === 'probability')) throw new Error('Add a member probability rule before varying its multiplier.');
    copy.memberWave.rules = copy.memberWave.rules.map(r => r.kind === 'probability' ? {...r,multiplier:value} : r);
  }
  if (parameter === 'demandMultiplier') {
    validateNumber(value,0,10,'Demand multiplier');
    copy.baseEntriesPerMinute *= value;
  }
  return copy;
}
export async function runMemberSensitivityAsync(config, options = {}, hooks = {}) {
  const parameter = options.parameter;
  if (!SENSITIVITY_PARAMETERS.includes(parameter)) throw new Error('Unknown member sensitivity parameter.');
  if (parameter === 'probabilityMultiplier' && !options.ablations)
    throw new Error('Enable configured-model ablations to vary probability multipliers; the four pure rotation scenarios intentionally keep probability fixed.');
  if (!Array.isArray(options.values) || !options.values.length || options.values.length > MEMBER_EXPERIMENT_LIMITS.sensitivityValues || new Set(options.values).size !== options.values.length) throw new Error('Use one to eight distinct sensitivity values.');
  const normalized = normalizeWaveConfig(config);
  const planned = options.values.map(value => ({ value, config:sensitivityConfig(normalized,parameter,value) }));
  const plans = planned.map(row => planComparison(row.config,options));
  if (plans.reduce((n,p)=>n+p.poolMinutes,0)>MEMBER_EXPERIMENT_LIMITS.poolMinutes || plans.reduce((n,p)=>n+p.expectedEntries,0)>MEMBER_EXPERIMENT_LIMITS.expectedEntries)
    throw new Error('The combined sensitivity grid exceeds the experiment budget.');
  const total = plans.reduce((n,p)=>n+p.worlds,0), rows = [];
  let completed = 0;
  for (let i=0;i<planned.length;i++) {
    if (hooks.isCancelled?.()) throw new ExperimentCancelledError();
    const row=planned[i], offset=completed;
    const result=await runMemberComparisonAsync(row.config,options,{isCancelled:hooks.isCancelled,onProgress:p=>hooks.onProgress?.({completed:offset+p.completed,total})});
    rows.push({value:row.value,result}); completed+=plans[i].worlds;
  }
  return {parameter,rows,interpretation:'Sensitivity frequencies remain conditional on assumptions, not model winner probabilities.'};
}
