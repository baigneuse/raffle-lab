import test from "node:test";
import assert from "node:assert/strict";
import { createWave, manualWaveDraw, advanceWaveSeconds, runWaveStatePlan, forkWaveState } from "../dist/wave-engine.js";
import { createWave as createLegacy, manualWaveDraw as drawLegacy } from "../dist/wave-engine-v1.js";
import { analyzeManualTrace, captureTimingSnapshot, runTimingComparisonAsync, estimateRunRarityAsync } from "../dist/wave-trace-analysis.js";

const config = (overrides = {}) => ({
  eventId: "study", eventLabel: "Example event", startDateTime: "2030-01-02T12:00", utcOffsetMinutes: 540,
  durationMinutes: 120, model: "A", baseEntriesPerMinute: 0, reportProbability: 0,
  follow: { enabled: false }, pools: [{ id: "one", p: 0.0479, capacity: 1000 }], ...overrides,
});
const drawPlan = (state, tickets, spacingSeconds = 0) => runWaveStatePlan(state, [{ second: state.nowSeconds, poolId: "one", tickets, spacingSeconds }]);

test("real first win on ticket 70 uses immutable p snapshots and distinguishes tail from exact-position probability", () => {
  const state = drawPlan(createWave(config(), "first-70-2090"), 71);
  assert.equal(state.manual.firstWin, 70);
  const summary = analyzeManualTrace(state);
  assert.equal(summary.tickets, 71);
  assert.equal(summary.firstWin, 70);
  assert.equal(summary.beforeFirstWin.tickets, 69);
  assert.deepEqual(summary.probabilityRange, { min: 0.0479, max: 0.0479 });
  assert.equal(summary.probabilityChanges, 0);
  assert.equal(summary.analytic.eligible, true);
  assert.equal(summary.analytic.allLossesProbability, (1 - 0.0479) ** 69);
  assert.equal(summary.analytic.exactFirstWinProbability, (1 - 0.0479) ** 69 * 0.0479);
  const earlier = structuredClone(state.manual.history);
  state.config.pools[0].p = 0.9;
  assert.deepEqual(analyzeManualTrace(state).probabilityRange, { min: 0.0479, max: 0.0479 });
  assert.deepEqual(state.manual.history, earlier);
});

test("release and probability changes are derived from actual draw snapshots", () => {
  const b = drawPlan(createWave(config({ model: "B", pools: [{ id: "one", p: 1, capacity: 1, releases: [{ minute: 1, amount: 1 }] }] }), "release"), 2, 60);
  const summary = analyzeManualTrace(b);
  assert.deepEqual(summary.records.map((r) => r.effectiveP), [0, 1]);
  assert.equal(summary.inventory.depletedDraws, 1);
  assert.equal(summary.inventory.exhaustedAfterDraws, 1);
  assert.equal(summary.inventory.exhaustionObserved, true);
  assert.equal(summary.inventory.releasedBetweenDraws, 1);
  assert.equal(summary.inventory.releaseObserved, true);
  assert.equal(summary.analytic.eligible, false);
  const d = drawPlan(createWave(config({ model: "D", pools: [{ id: "one", p: 0.01, capacity: 1000, probabilitySchedule: [{ start: 1, end: 2, p: 0.4 }] }] }), "schedule"), 3, 60);
  assert.deepEqual(analyzeManualTrace(d).records.map((r) => r.effectiveP), [0.01, 0.4, 0.01]);
  assert.equal(analyzeManualTrace(d).probabilityChanges, 2);
  assert.equal(analyzeManualTrace(d).analytic.eligible, false);
});

test("constant recorded probabilities do not license an independent formula under competition", () => {
  const state = drawPlan(createWave(config({ baseEntriesPerMinute: 10 }), "competition"), 4, 60);
  const summary = analyzeManualTrace(state);
  assert.equal(summary.probabilityChanges, 0);
  assert.equal(summary.analytic.eligible, false);
  assert.equal(summary.analytic.allLossesProbability, null);
  assert.ok(summary.inventory.otherWinsBetweenDraws >= 0);
});

test("position mechanisms and old records never acquire a fabricated probability or quota snapshot", () => {
  const c = config({ model: "C", pools: [{ id: "one", p: 0.9, capacity: 100, winningPositions: [2] }] });
  const state = drawPlan(createWave(c, "positions"), 3);
  const summary = analyzeManualTrace(state);
  assert.equal(summary.probabilityRange, null);
  assert.equal(summary.analytic.eligible, false);
  assert.equal(summary.firstWin, 2);
  let legacy = createLegacy(c, "positions");
  legacy = drawLegacy(legacy, "one", { advanceMinutes: 0 });
  const oldRecords = structuredClone(legacy.manual.history);
  const old = analyzeManualTrace(legacy);
  assert.equal(old.complete, false);
  assert.equal(old.records[0].effectiveP, null);
  assert.equal(old.records[0].before, undefined);
  assert.deepEqual(legacy.manual.history, oldRecords);
});

test("timing comparison forks a nonzero saved inventory, preserves it, and reproduces paired seeds", async () => {
  let state = createWave(config({ pools: [{ id: "one", p: 1, capacity: 80 }], baseEntriesPerMinute: 0 }), "snapshot");
  state = drawPlan(state, 10);
  state = advanceWaveSeconds(state, 90);
  const snapshot = captureTimingSnapshot(state, { poolId: "one" });
  const before = structuredClone(snapshot);
  const first = await runTimingComparisonAsync(snapshot, { trials: 2, seed: "paired", tickets: 60 });
  const again = await runTimingComparisonAsync(snapshot, { trials: 2, seed: "paired", tickets: 60 });
  assert.deepEqual(first, again);
  assert.deepEqual(snapshot, before);
  for (const strategy of first.strategies) {
    assert.equal(strategy.runs[0].startSecond, 90);
    assert.equal(strategy.runs[0].firstWin, 1);
    assert.equal(strategy.runs[0].wins, 60);
    assert.equal(strategy.runs[0].inventoryConsumed, 60);
    assert.equal(strategy.runs[0].otherWins, 0);
  }
});

test("fixed independent p gives identical paired strategy outcomes but changing seed generates new repetitions", async () => {
  const snapshot = captureTimingSnapshot(createWave(config(), "before"), { poolId: "one" });
  const result = await runTimingComparisonAsync(snapshot, { trials: 12, seed: "paired" });
  const changed = await runTimingComparisonAsync(snapshot, { trials: 12, seed: "changed" });
  for (const strategy of result.strategies.slice(1))
    assert.deepEqual(strategy.runs.map((r) => [r.firstWin, r.wins]), result.strategies[0].runs.map((r) => [r.firstWin, r.wins]));
  assert.notDeepEqual(changed.strategies[0].runs.map((r) => r.wins), result.strategies[0].runs.map((r) => r.wins));
  for (const comparison of result.pairedDifferences) {
    assert.equal(comparison.meanDifference, 0);
    assert.ok(comparison.interval.low < 0 && comparison.interval.high > 0);
    assert.equal(comparison.differenceDetected, false);
  }
});

test("horizon truncation reports actual ticket counts and prevents a misleading equal-budget conclusion", async () => {
  const snapshot = captureTimingSnapshot(createWave(config({ durationMinutes: 2 }), "short"), { poolId: "one" });
  const result = await runTimingComparisonAsync(snapshot, { trials: 1, seed: "horizon", tickets: 60 });
  assert.deepEqual(result.strategies.map((s) => s.runs[0].actualTickets), [60, 12, 2, 0]);
  assert.deepEqual(result.strategies.map((s) => s.runs[0].censored), [false, true, true, true]);
  assert.equal(result.completeTicketBudgets, false);
  for (const difference of result.pairedDifferences) assert.equal(difference.comparable, false);
});

test("sequence timing comparison leaves p null and repeated rarity replays the actual time schedule", async () => {
  const c = config({ model: "D", pools: [{ id: "one", p: 0, capacity: 1000, probabilitySchedule: [{ start: 1, end: 120, p: 1 }] }] });
  const state = drawPlan(createWave(c, "timetable"), 10, 10);
  assert.equal(state.manual.firstWin, 7);
  const result = await estimateRunRarityAsync(state, { trials: 20, seed: "rarity" });
  assert.equal(result.thresholdLosses, 6);
  assert.equal(result.tailProbability, 1);
  assert.equal(result.exactFirstWinProbability, 1);
  const cState = createWave(config({ model: "C", pools: [{ id: "one", capacity: 100, winningPositions: [3] }] }), "positions");
  const compare = await runTimingComparisonAsync(captureTimingSnapshot(cState), { trials: 1, seed: "positions", tickets: 5 });
  for (const strategy of compare.strategies) {
    assert.equal(strategy.runs[0].firstWin, 3);
    assert.equal(strategy.runs[0].probabilityRange, null);
  }
});

test("Monte Carlo frequencies converge to independently calculable loss-run and exact-win probabilities", async () => {
  const state = drawPlan(createWave(config({ pools: [{ id: "one", p: 0.2, capacity: 1000 }] }), "finite-round"), 12);
  const summary = analyzeManualTrace(state);
  assert.ok(summary.firstWinPosition > 1);
  const result = await estimateRunRarityAsync(state, { trials: 1600, seed: "verify-frequency" });
  assert.ok(Math.abs(result.tailProbability - summary.analytic.allLossesProbability) < 0.05);
  assert.ok(Math.abs(result.exactFirstWinProbability - summary.analytic.exactFirstWinProbability) < 0.04);
});

test("budgets and cancellation are explicit, and forked histories cannot masquerade as a new unconditional run", async () => {
  const snapshot = captureTimingSnapshot(createWave(config(), "budget"));
  await assert.rejects(runTimingComparisonAsync(snapshot, { trials: 10001 }), /Repetitions/);
  await assert.rejects(runTimingComparisonAsync(snapshot, { trials: 10000, tickets: 1000 }), /budget/);
  await assert.rejects(runTimingComparisonAsync(snapshot, { trials: 3 }, { isCancelled: () => true }), /cancelled/);
  const first = drawPlan(createWave(config(), "initial"), 2);
  const forked = drawPlan(forkWaveState(first, "future"), 2);
  assert.equal(analyzeManualTrace(forked).canEstimateRarity, false);
  assert.equal(analyzeManualTrace(forked).analytic.eligible, false);
  await assert.rejects(estimateRunRarityAsync(forked), /forked prefix/);
});
