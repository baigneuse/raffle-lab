import test from "node:test";
import assert from "node:assert/strict";
import { nextRandom } from "../dist/engine.js";
import {
  createWave, advanceWaveSeconds, manualWaveDraw, runWaveStatePlan,
  forkWaveState, replayWave, runWave,
  migrateWaveState,
} from "../dist/wave-engine.js";
import { createWave as createLegacyWave, manualWaveDraw as legacyDraw } from "../dist/wave-engine-v1.js";

const config = (extra = {}) => ({
  eventId: "event", eventLabel: "Activity", startDateTime: "2030-01-01T15:00",
  utcOffsetMinutes: 540, durationMinutes: 10, model: "A", baseEntriesPerMinute: 0,
  reportProbability: 0, pools: [{ id: "pool", label: "Member · Venue", p: 0.0479, capacity: 1000 }],
  ...extra,
});

test("one hundred same-second clicks retain the clock and execute one real decision per ticket", () => {
  const initial = createWave(config({ baseEntriesPerMinute: 100 }), "zero-seconds");
  const state = runWaveStatePlan(initial, [{second: 0, poolId: "pool", tickets: 100, spacingSeconds: 0}]);
  assert.equal(state.nowSeconds, 0);
  assert.equal(state.totalEntries, 100);
  assert.equal(state.manual.count, 100);
  assert.equal(state.manual.wins + state.manual.losses, 100);
  assert.ok(state.manual.history.every((h) => h.second === 0 && h.background.entries === 0));
  assert.ok(new Set(state.manual.history.map((h) => h.random)).size > 90);
  assert.ok(replayWave(state).valid);
});

test("trace stores the exact probability, RNG decision and prior counters without false fixed-p variation", () => {
  const initial = createWave(config(), "actual-threshold");
  const state = runWaveStatePlan(initial, [{second: 0, poolId: "pool", tickets: 100, spacingSeconds: 1}]);
  let wins = 0;
  for (const h of state.manual.history) {
    assert.equal(h.traceVersion, 2);
    assert.equal(h.model, "A");
    assert.equal(h.eventId, "event");
    assert.equal(h.poolLabel, "Member · Venue");
    assert.equal(h.configuredP, 0.0479);
    assert.equal(h.effectiveP, 0.0479);
    assert.equal(h.outcome, h.random < h.effectiveP);
    assert.deepEqual(nextRandom(h.decision.rngBefore), {state: h.decision.rngAfter, random: h.random});
    assert.equal(h.priorManual.count, h.index - 1);
    assert.equal(h.priorManual.wins, wins);
    assert.equal(h.priorManual.losses, h.index - 1 - wins);
    assert.equal(h.after.available, h.before.available - Number(h.outcome));
    wins += Number(h.outcome);
  }
  assert.equal(state.manual.firstWin, state.manual.history.find((h) => h.outcome)?.index ?? null);
  assert.equal(state.manual.history[60].timestamp, "2030-01-01T15:01:00+09:00");
  const retained = structuredClone(state.manual.history[0]);
  const later = advanceWaveSeconds(state, 60);
  assert.deepEqual(later.manual.history[0], retained);
  assert.equal(initial.manual.count, 0, "a branch cannot mutate its source snapshot");
});

test("D traces the actual schedule while B traces releases and zero eligible chance before availability", () => {
  const d = config({ model: "D", pools: [{id:"pool", p:0, capacity:10, probabilitySchedule:[{start:1,end:2,p:1}]}] });
  let state = manualWaveDraw(createWave(d, "schedule"), "pool", {advanceSeconds:60});
  state = manualWaveDraw(state, "pool", {advanceSeconds:60});
  state = manualWaveDraw(state, "pool", {advanceSeconds:0});
  assert.deepEqual(state.manual.history.map((h) => h.effectiveP), [0,1,0]);
  assert.deepEqual(state.manual.history.map((h) => h.outcome), [false,true,false]);
  const b = config({model:"B", pools:[{id:"pool", p:1, capacity:2, releases:[{minute:1,amount:2}]}]});
  let quota = manualWaveDraw(createWave(b, "quota"), "pool", {advanceSeconds:60});
  quota = manualWaveDraw(quota, "pool", {advanceSeconds:0});
  const [beforeRelease, afterRelease] = quota.manual.history;
  assert.equal(beforeRelease.configuredP, 1);
  assert.equal(beforeRelease.effectiveP, 0);
  assert.equal(beforeRelease.before.unreleased, 2);
  assert.equal(afterRelease.before.available, 2);
  assert.equal(afterRelease.before.unreleased, 0);
  assert.equal(afterRelease.after.available, 1);
});

test("after snapshot covers only the manual decision and later competing consumption remains separate", () => {
  let state = createWave(config({baseEntriesPerMinute:120,pools:[{id:"pool",p:1,capacity:10}]}), "shared");
  state = manualWaveDraw(state, "pool", {advanceSeconds:60});
  const first = state.manual.history[0];
  assert.equal(first.before.available, 10);
  assert.equal(first.after.available, 9);
  assert.equal(first.background.wins, 0);
  assert.equal(state.pools.pool.available, 0);
  state = manualWaveDraw(state, "pool", {advanceSeconds:0});
  assert.equal(state.manual.history[1].background.wins, 9);
  assert.equal(state.manual.history[1].effectiveP, 0);
  assert.equal(state.totalWins, 10);
});

test("second-slot arrivals retain the expected population volume and sparse simulations skip empty seconds", () => {
  let entries = 0;
  for (let trial = 0; trial < 400; trial++) {
    const state = runWave(config({durationMinutes:1,baseEntriesPerMinute:30}), `population-${trial}`);
    entries += state.totalEntries;
  }
  assert.ok(Math.abs(entries / 400 - 30) < 1, String(entries / 400));
  const sparse = runWave(config({durationMinutes:2000,baseEntriesPerMinute:0.001}), "sparse");
  assert.equal(sparse.series.length, 2000);
  assert.ok(sparse.totalEntries < 15);
});

test("future reseeding changes future draws reproducibly without replacing inventory or old trace", () => {
  let state = manualWaveDraw(createWave(config(), "original"), "pool", {advanceSeconds:5});
  const source = structuredClone(state);
  const plan = [{second:state.nowSeconds,poolId:"pool",tickets:60,spacingSeconds:10}];
  const a = runWaveStatePlan(forkWaveState(state, "future-a"), plan);
  const repeated = runWaveStatePlan(forkWaveState(state, "future-a"), plan);
  const b = runWaveStatePlan(forkWaveState(state, "future-b"), plan);
  assert.deepEqual(a, repeated);
  assert.notDeepEqual(a.manual.history.slice(1).map((h) => h.random), b.manual.history.slice(1).map((h) => h.random));
  assert.deepEqual(a.manual.history[0], source.manual.history[0]);
  assert.deepEqual(state, source);
  assert.ok(replayWave(a).valid);
});

test("migration binds known activity metadata for new traces while preserving old records and replay", () => {
  const legacy = legacyDraw(createLegacyWave(config(), "legacy"), "pool", {advanceMinutes:0});
  let migrated = migrateWaveState(legacy, {eventId:"known-event",eventLabel:"Known activity"});
  migrated = manualWaveDraw(migrated, "pool", {advanceSeconds:0});
  assert.deepEqual(migrated.manual.history[0], legacy.manual.history[0]);
  assert.equal(migrated.manual.history[1].eventId, "known-event");
  assert.equal(migrated.manual.history[1].eventLabel, "Known activity");
  assert.ok(replayWave(migrated).valid);
});
