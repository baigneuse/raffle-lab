/** Analysis uses recorded decision snapshots; it never fills history from today's p. */
import { hashSeed } from "./engine.js";
import {
  createWave,
  advanceWaveSeconds,
  forkWaveState,
  migrateWaveState,
  runWaveStatePlan,
} from "./wave-engine.js";
import { wilsonInterval, ExperimentCancelledError } from "./wave-experiments.js";
import { shockGrowthBound, baselineGrowthBound } from "./wave-demand.js";
import { memberBehaviorGrowthBound } from "./wave-member-behavior.js";

const clone = (value) => JSON.parse(JSON.stringify(value));
const integer = (value, min, max, label) => {
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new Error(`${label} must be an integer from ${min} to ${max}.`);
  return value;
};
const secondOf = (state) => state.nowSeconds ?? Math.round(state.now * 60);
const finiteProbability = (value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
const range = (records) => {
  let value = null;
  for (const record of records) if (finiteProbability(record.effectiveP))
    value = value ? { min: Math.min(value.min, record.effectiveP), max: Math.max(value.max, record.effectiveP) } : { min: record.effectiveP, max: record.effectiveP };
  return value;
};
const changes = (records) => records.reduce((n, r, i) => n + Number(
  i > 0 && finiteProbability(r.effectiveP) && finiteProbability(records[i - 1].effectiveP) && r.effectiveP !== records[i - 1].effectiveP,
), 0);
const addRange = (a, b) => !b ? a : !a ? { ...b } : ({ min: Math.min(a.min, b.min), max: Math.max(a.max, b.max) });

export const TIMING_STRATEGIES = Object.freeze([
  { id: "instant", spacingSeconds: 0, waitSeconds: 0 },
  { id: "ten-seconds", spacingSeconds: 10, waitSeconds: 0 },
  { id: "minute", spacingSeconds: 60, waitSeconds: 0 },
  { id: "wait-thirty", spacingSeconds: 0, waitSeconds: 1800 },
]);
export const TIMING_LIMITS = Object.freeze({ trials: 10000, tickets: 1000, expectedEntries: 100000000, poolMinutes: 50000000, manualEntries: 3000000, snapshotCopyBytes: 2000000000 });

/** A complete fork point, including current inventory, pending reports and RNG. */
export function captureTimingSnapshot(state, metadata = {}) {
  const saved = migrateWaveState(state);
  const poolId = metadata.poolId ?? saved.config.pools[0].id;
  if (!saved.config.pools.some((p) => p.id === poolId)) throw new Error("Unknown snapshot pool.");
  const serialized = JSON.stringify(saved);
  return {
    version: 1,
    id: `timing-${hashSeed(serialized).toString(16)}`,
    eventId: metadata.eventId ?? saved.config.eventId ?? "",
    eventLabel: metadata.eventLabel ?? saved.config.eventLabel ?? "",
    poolId,
    second: secondOf(saved),
    state: clone(saved),
  };
}

export function analyzeManualTrace(state, { poolId } = {}) {
  const records = (state.manual?.history ?? [])
    .filter((record) => !poolId || record.poolId === poolId)
    .map((record) => ({
      ...clone(record),
      model: record.model ?? state.config.model,
      // Legacy sequence outcomes were encoded as 0/1. Never present those as p.
      effectiveP: (record.model ?? state.config.model) === "C" ? null : record.effectiveP ?? null,
      hasTrace: record.traceVersion >= 2 && !!record.before && !!record.after && !!record.decision,
    }));
  const firstPosition = records.findIndex((record) => record.outcome);
  const prefix = firstPosition < 0 ? records : records.slice(0, firstPosition);
  const previous = new Map();
  let depletedDraws = 0, exhaustedAfterDraws = 0, releasedBetweenDraws = 0, releasedAtFirstDraw = 0, otherWinsBetweenDraws = 0, otherWinsAtFirstDraw = 0;
  for (const record of records) {
    if (!record.hasTrace) continue;
    if (record.before.available <= 0 || record.before.remaining <= 0) depletedDraws++;
    if (record.before.available > 0 && record.after.available === 0) exhaustedAfterDraws++;
    const old = previous.get(record.poolId);
    const background = record.background?.wins ?? record.before.wins - record.before.manualWins;
    if (old) {
      releasedBetweenDraws += Math.max(0, record.before.released - old.after.released);
      otherWinsBetweenDraws += Math.max(0, background - old.background);
    } else {
      otherWinsAtFirstDraw += background;
      releasedAtFirstDraw += record.before.released;
    }
    previous.set(record.poolId, { after: record.after, background });
  }
  const complete = records.length > 0 && records.every((record) => record.hasTrace);
  const probabilityRange = range(records);
  const onePool = new Set(records.map((r) => r.poolId)).size === 1;
  const noFork = !(state.actions ?? []).some((action) => action.type === "fork");
  const noExternal = state.config.baseEntriesPerMinute === 0 && !state.config.follow?.enabled;
  const eligible = complete && onePool && noFork && !state.config.memberWave?.enabled && records.every((r) => r.model === "A") && noExternal &&
    probabilityRange !== null && probabilityRange.min === probabilityRange.max &&
    records[0].before.available >= records.length && depletedDraws === 0 && releasedBetweenDraws === 0;
  const analytic = {
    eligible,
    reason: eligible ? "independent-fixed-probability" : !complete ? "incomplete-legacy-trace" : "state-dependent-mechanism-requires-repeated-simulation",
    p: eligible ? probabilityRange.min : null,
    losses: prefix.length,
    allLossesProbability: eligible ? (1 - probabilityRange.min) ** prefix.length : null,
    exactFirstWinProbability: eligible && firstPosition >= 0 ? (1 - probabilityRange.min) ** prefix.length * probabilityRange.min : null,
  };
  return {
    complete,
    tickets: records.length,
    wins: records.filter((r) => r.outcome).length,
    losses: records.filter((r) => !r.outcome).length,
    firstWin: firstPosition < 0 ? null : records[firstPosition].index,
    firstWinPosition: firstPosition < 0 ? null : firstPosition + 1,
    records,
    probabilityRange,
    probabilityChanges: changes(records),
    beforeFirstWin: { tickets: prefix.length, probabilityRange: range(prefix), probabilityChanges: changes(prefix) },
    inventory: { depletedDraws, exhaustedAfterDraws, exhaustionObserved: depletedDraws > 0 || exhaustedAfterDraws > 0,
      releaseObserved: releasedBetweenDraws > 0, releasedBetweenDraws, releasedAtFirstDraw, otherWinsBetweenDraws, otherWinsAtFirstDraw },
    analytic,
    needsMonteCarlo: records.length > 0 && !eligible,
    canEstimateRarity: complete && !state.legacyBase && noFork,
  };
}

function commonOptions(raw = {}) {
  const trials = integer(raw.trials ?? 100, 1, TIMING_LIMITS.trials, "Repetitions");
  const seed = String(raw.seed ?? "timing-experiment");
  if (!seed || seed.length > 160) throw new Error("Use a nonempty seed of at most 160 characters.");
  return { trials, seed };
}
function assertBudget(config, minutesPerTrial, ticketsPerTrial, trials) {
  const traffic = Math.max(1, ...config.traffic.map((row) => row.multiplier));
  const behavior = config.memberWave?.behavior;
  const memberGrowth = config.memberWave?.enabled && behavior?.enabled ? memberBehaviorGrowthBound({ ...behavior,
    plans: config.memberWave.demandEnabled !== false ? behavior.plans : [],
    followRules: config.memberWave.herdingEnabled !== false ? behavior.followRules : [],
  }, {}, { sequential: Object.hasOwn(config, 'baselineDemand') }) : 1;
  const perTrialEntries = config.baseEntriesPerMinute * minutesPerTrial * traffic *
    baselineGrowthBound(config) * shockGrowthBound(config.demandShocks, config.pools) * (config.follow.enabled ? config.follow.maxMultiplier : 1) * memberGrowth;
  const perTrialPoolMinutes = minutesPerTrial * config.pools.length;
  const bound = Math.floor(Math.min(
    TIMING_LIMITS.trials,
    perTrialEntries ? TIMING_LIMITS.expectedEntries / perTrialEntries : Infinity,
    perTrialPoolMinutes ? TIMING_LIMITS.poolMinutes / perTrialPoolMinutes : Infinity,
    ticketsPerTrial ? TIMING_LIMITS.manualEntries / ticketsPerTrial : Infinity,
  ));
  if (trials > bound)
    throw new Error(`This scenario supports at most ${bound} repetitions within the experiment budget; ${trials} were requested. Reduce repetitions, ticket count, duration, pools or entry rate.`);
}
function assertSnapshot(snapshot) {
  if (!snapshot || snapshot.version !== 1 || !snapshot.state || !Array.isArray(snapshot.state.config?.pools))
    throw new Error("Save a current scenario snapshot before comparing timing strategies.");
  return snapshot.state;
}
function timingPlan(snapshot, options) {
  const initial = assertSnapshot(snapshot);
  const { trials, seed } = commonOptions(options);
  const poolId = options.poolId ?? snapshot.poolId;
  if (!initial.config.pools.some((p) => p.id === poolId)) throw new Error("The selected pool is outside the saved snapshot.");
  const tickets = integer(options.tickets ?? 60, 1, TIMING_LIMITS.tickets, "Tickets per strategy");
  const horizon = initial.config.durationMinutes * 60;
  const start = secondOf(initial);
  const minutesPerTrial = TIMING_STRATEGIES.reduce((sum, strategy) => sum +
    Math.max(0, Math.min(horizon - start, strategy.waitSeconds + strategy.spacingSeconds * (tickets - 1))) / 60, 0);
  assertBudget(initial.config, minutesPerTrial, tickets * TIMING_STRATEGIES.length, trials);
  // Each branch copies the saved world. A very long historical ledger is work,
  // even when every new entry occurs at second zero and no population advances.
  const snapshotBytes = JSON.stringify(initial).length * 2;
  const copyBound = Math.floor(TIMING_LIMITS.snapshotCopyBytes / (snapshotBytes * TIMING_STRATEGIES.length));
  if (trials > copyBound)
    throw new Error(`This saved scenario contains a large history; at most ${copyBound} repetitions fit the snapshot-copy budget. Reduce repetitions or save a scenario from a shorter new run.`);
  return { initial, trials, seed, poolId, tickets, horizon, start };
}
function runStrategy(plan, strategy, seed) {
  const source = plan.initial;
  const start = plan.start + strategy.waitSeconds;
  const count = start >= plan.horizon ? 0 : strategy.spacingSeconds === 0 ? plan.tickets :
    Math.min(plan.tickets, Math.floor((plan.horizon - 1 - start) / strategy.spacingSeconds) + 1);
  const end = count > 0 ? runWaveStatePlan(source, [{ second: start, poolId: plan.poolId, tickets: count, spacingSeconds: strategy.spacingSeconds }], { seed }) :
    advanceWaveSeconds(forkWaveState(source, seed), Math.max(0, plan.horizon - plan.start));
  const records = end.manual.history.slice(source.manual.history.length);
  const a = source.pools[plan.poolId], b = end.pools[plan.poolId];
  const first = records.findIndex((r) => r.outcome);
  const wins = records.filter((r) => r.outcome).length;
  return {
    firstWin: first < 0 ? null : first + 1,
    atLeastOne: wins > 0,
    wins,
    tickets: records.length,
    actualTickets: records.length,
    requestedTickets: plan.tickets,
    censored: records.length < plan.tickets,
    inventoryConsumed: a.remaining - b.remaining,
    winnerSlotsConsumed: b.wins - a.wins,
    expiredSlots: b.discarded - a.discarded,
    releasedSlots: b.released - a.released,
    otherWins: (b.wins - a.wins) - wins,
    allPoolOtherWins: end.totalWins - source.totalWins - wins,
    probabilityRange: range(records),
    probabilityChanges: changes(records),
    startSecond: plan.start,
    firstEntrySecond: count ? start : null,
    endSecond: secondOf(end),
  };
}
function aggregate(runs) {
  const n = runs.length;
  const successes = runs.filter((run) => run.atLeastOne).length;
  const distribution = new Map();
  for (const run of runs) if (run.firstWin !== null) distribution.set(run.firstWin, (distribution.get(run.firstWin) ?? 0) + 1);
  const mean = (name) => runs.reduce((sum, run) => sum + run[name], 0) / n;
  return {
    atLeastOneProbability: successes / n,
    interval: wilsonInterval(successes, n),
    meanWins: mean("wins"), meanTickets: mean("tickets"), meanOtherWins: mean("otherWins"), meanInventoryConsumed: mean("inventoryConsumed"),
    firstWinDistribution: [...distribution].sort(([a], [b]) => a - b).map(([ticket, count]) => ({ ticket, count, probability: count / n })),
    noWinCount: n - successes,
    censoredCount: runs.filter((run) => run.censored).length,
    probabilityRange: runs.reduce((value, run) => addRange(value, run.probabilityRange), null),
  };
}
function comparisonResult(snapshot, plan, strategies) {
  for (const strategy of strategies) strategy.aggregate = aggregate(strategy.runs);
  const reference = strategies[0];
  const comparisons = strategies.length - 1;
  const pairedDifferences = strategies.slice(1).map((strategy) => {
    const differences = strategy.runs.map((run, i) => Number(run.atLeastOne) - Number(reference.runs[i].atLeastOne));
    const meanDifference = differences.reduce((a, b) => a + b, 0) / plan.trials;
    // Bounded paired differences in [-1,1]. Bonferroni controls all three comparisons;
    // unlike a zero-variance normal interval, this does not assert certainty after ties.
    const radius = Math.sqrt(2 * Math.log(2 * comparisons / 0.05) / plan.trials);
    const interval = { low: Math.max(-1, meanDifference - radius), high: Math.min(1, meanDifference + radius) };
    const comparable = !strategy.aggregate.censoredCount && !reference.aggregate.censoredCount;
    return { strategyId: strategy.id, referenceId: reference.id, meanDifference, interval, confidence: 0.95,
      method: "paired-Hoeffding-Bonferroni", comparable,
      differenceDetected: comparable && plan.trials > 1 && (interval.low > 0 || interval.high < 0) };
  });
  return { snapshotId: snapshot.id, seed: plan.seed, trials: plan.trials, tickets: plan.tickets, poolId: plan.poolId,
    model: plan.initial.config.model, startSecond: plan.start,
    seedRule: "seed:timing:trial-index; paired across strategies", strategies, pairedDifferences,
    completeTicketBudgets: strategies.every((s) => s.aggregate.censoredCount === 0) };
}
async function yieldProgress(index, total, hooks, lastYield) {
  if (index === total || Date.now() - lastYield > 40) {
    hooks.onProgress?.({ completed: index, total });
    await new Promise((resolve) => setTimeout(resolve, 0));
    return Date.now();
  }
  return lastYield;
}
export async function runTimingComparisonAsync(snapshot, options = {}, hooks = {}) {
  const plan = timingPlan(snapshot, options);
  const strategies = TIMING_STRATEGIES.map((strategy) => ({ ...strategy, runs: [] }));
  let lastYield = Date.now();
  hooks.onProgress?.({ completed: 0, total: plan.trials });
  for (let i = 0; i < plan.trials; i++) {
    for (const strategy of strategies) {
      if (hooks.isCancelled?.()) throw new ExperimentCancelledError();
      strategy.runs.push(runStrategy(plan, strategy, `${plan.seed}:timing:${i}`));
    }
    lastYield = await yieldProgress(i + 1, plan.trials, hooks, lastYield);
  }
  if (hooks.isCancelled?.()) throw new ExperimentCancelledError();
  return comparisonResult(snapshot, plan, strategies);
}

/** How often the actual user action schedule yields as long a pre-win loss run.
 * The whole population path is regenerated, including depletion and feedback. */
export async function estimateRunRarityAsync(state, options = {}, hooks = {}) {
  const summary = analyzeManualTrace(state);
  if (!summary.tickets) throw new Error("Make at least one manual entry before estimating this round.");
  if (!summary.complete || state.legacyBase || state.actions.some((action) => action.type === "fork"))
    throw new Error("Repeated-run frequency requires a complete new run without a legacy or forked prefix. Save a scenario for conditional timing comparisons instead.");
  const { trials, seed } = commonOptions(options);
  const plan = summary.records.map((record) => ({ second: record.second, poolId: record.poolId, tickets: 1, spacingSeconds: 0 }));
  const minutes = plan.at(-1).second / 60;
  assertBudget(state.config, minutes, summary.tickets, trials);
  const thresholdLosses = summary.beforeFirstWin.tickets;
  let tails = 0, exact = 0, lastYield = Date.now();
  const firstWinCounts = new Map();
  hooks.onProgress?.({ completed: 0, total: trials });
  for (let i = 0; i < trials; i++) {
    if (hooks.isCancelled?.()) throw new ExperimentCancelledError();
    const run = runWaveStatePlan(createWave(state.config, `${seed}:rarity:${i}`), plan);
    const first = run.manual.firstWin;
    if (first === null || first > thresholdLosses) tails++;
    if (summary.firstWinPosition !== null && first === summary.firstWinPosition) exact++;
    const key = first === null ? "none" : first;
    firstWinCounts.set(key, (firstWinCounts.get(key) ?? 0) + 1);
    lastYield = await yieldProgress(i + 1, trials, hooks, lastYield);
  }
  if (hooks.isCancelled?.()) throw new ExperimentCancelledError();
  return { method: "monte-carlo", seed, trials, observedTickets: summary.tickets,
    observedFirstWin: summary.firstWinPosition, thresholdLosses,
    tailProbability: tails / trials, tailInterval: wilsonInterval(tails, trials),
    exactFirstWinProbability: summary.firstWinPosition === null ? null : exact / trials,
    exactFirstWinInterval: summary.firstWinPosition === null ? null : wilsonInterval(exact, trials),
    firstWinDistribution: [...firstWinCounts].map(([ticket, count]) => ({ ticket, count, probability: count / trials })),
    interpretation: "Unconditional across newly simulated population paths under the recorded action schedule; not a causal attribution from one round." };
}
