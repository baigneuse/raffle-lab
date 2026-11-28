import test from "node:test";
import assert from "node:assert/strict";
import {
  createWave,
  advanceWaveSeconds,
  manualWaveDraw,
  forkWaveState,
  migrateWaveState,
  replayWave,
} from "../dist/wave-engine.js";
import {
  createWave as createLegacy,
  manualWaveDraw as drawLegacy,
} from "../dist/wave-engine-v1.js";

const config = (extra = {}) => ({
  eventId: "acceptance-event",
  eventLabel: "Independent acceptance fixture",
  durationMinutes: 5,
  startDateTime: "2026-11-28T23:59",
  utcOffsetMinutes: 540,
  model: "A",
  baseEntriesPerMinute: 0,
  reportProbability: 0,
  reportDelayMin: 0,
  reportDelayMax: 0,
  pools: [{ id: "pool", label: "Pool", p: 1, capacity: 100, weight: 1 }],
  ...extra,
});
const sansActions = (state) => {
  const copy = structuredClone(state);
  delete copy.actions;
  return copy;
};
function conserved(state) {
  for (const p of state.config.pools) {
    const ledger = state.pools[p.id];
    assert.equal(
      ledger.wins + ledger.available + ledger.unreleased + ledger.discarded,
      p.capacity,
    );
    assert.ok(ledger.available >= 0);
    assert.ok(ledger.wins <= p.capacity);
  }
}

test("acceptance: same-second burst does not inject an initial minute of competing entries", () => {
  let state = createWave(config({ baseEntriesPerMinute: 600 }), "zero-second");
  for (let i = 0; i < 40; i++) {
    state = manualWaveDraw(state, "pool", { advanceSeconds: 0 });
    assert.equal(state.nowSeconds, 0);
    assert.equal(state.totalEntries, i + 1);
    assert.equal(state.manual.wins, i + 1);
    const h = state.manual.history.at(-1);
    assert.equal(h.priorManual.count, i);
    assert.equal(h.background.entries, 0);
    assert.equal(h.background.wins, 0);
    assert.equal(h.after.available, h.before.available - 1);
    assert.equal(h.after.wins, h.before.wins + 1);
    conserved(state);
  }
  assert.ok(replayWave(state).valid);
});

test("acceptance: splitting time at 59, 60 and 61 seconds cannot duplicate competitors or releases", () => {
  const c = config({
    model: "B",
    baseEntriesPerMinute: 120,
    reportProbability: 0.7,
    reportDelayMax: 1,
    follow: {
      enabled: true,
      growthPerReport: 0.2,
      delayMinutes: 1,
      durationMinutes: 1,
      maxMultiplier: 3,
    },
    pools: [{
      id: "pool", p: 0.4, capacity: 30, weight: 1,
      releases: [{ minute: 0, amount: 10 }, { minute: 1, amount: 20 }],
    }],
  });
  const whole = advanceWaveSeconds(createWave(c, "boundary-split"), 120);
  let split = createWave(c, "boundary-split");
  for (const seconds of [59, 1, 1, 59]) split = advanceWaveSeconds(split, seconds);
  assert.deepEqual(sansActions(split), sansActions(whole));
  conserved(split);
  assert.ok(replayWave(split).valid);
});

test("acceptance: a midnight quota boundary is available to the next manual draw and frozen in its trace", () => {
  const c = config({
    model: "B",
    pools: [{ id: "pool", p: 1, capacity: 2, releases: [{ minute: 1, amount: 2 }] }],
  });
  let state = advanceWaveSeconds(createWave(c, "midnight"), 59);
  state = manualWaveDraw(state, "pool", { advanceSeconds: 0 });
  const beforeRelease = structuredClone(state.manual.history[0]);
  assert.equal(beforeRelease.effectiveP, 0);
  assert.equal(beforeRelease.before.available, 0);
  assert.equal(beforeRelease.before.unreleased, 2);
  state = advanceWaveSeconds(state, 1);
  state = manualWaveDraw(state, "pool", { advanceSeconds: 0 });
  const afterRelease = state.manual.history[1];
  assert.equal(afterRelease.second, 60);
  assert.match(afterRelease.timestamp, /\+09:00$/);
  assert.equal(Date.parse(afterRelease.timestamp), Date.parse("2026-11-29T00:00:00+09:00"));
  assert.equal(afterRelease.effectiveP, 1);
  assert.equal(afterRelease.before.available, 2);
  assert.equal(afterRelease.before.unreleased, 0);
  assert.equal(afterRelease.after.available, 1);
  assert.equal(afterRelease.priorManual.losses, 1);
  assert.equal(afterRelease.eventId, "acceptance-event");
  assert.deepEqual(state.manual.history[0], beforeRelease);
  conserved(state);
});

test("acceptance: position-based outcomes are auditable without inventing a probability", () => {
  const c = config({
    model: "C",
    pools: [{ id: "pool", p: 0.479, capacity: 2, winningPositions: [2] }],
  });
  let state = createWave(c, "positions");
  state = manualWaveDraw(state, "pool", { advanceSeconds: 0 });
  state = manualWaveDraw(state, "pool", { advanceSeconds: 0 });
  for (const [i, h] of state.manual.history.entries()) {
    assert.equal(h.configuredP, null);
    assert.equal(h.effectiveP, null);
    assert.equal(h.decision.kind, "position");
    assert.equal(h.decision.entryIndex, i + 1);
    assert.equal(h.decision.matched, i === 1);
    assert.equal(h.outcome, i === 1);
  }
  assert.equal(state.manual.firstWin, 2);
});

test("acceptance: reseeding a saved world preserves incurred reports and current inventory without mutating it", () => {
  const c = config({
    reportProbability: 1,
    reportDelayMin: 2,
    reportDelayMax: 2,
    follow: {
      enabled: true,
      growthPerReport: 0.2,
      delayMinutes: 1,
      durationMinutes: 2,
      maxMultiplier: 3,
    },
  });
  let original = manualWaveDraw(createWave(c, "saved"), "pool", { advanceSeconds: 0 });
  original = advanceWaveSeconds(original, 195);
  original = manualWaveDraw(original, "pool", { advanceSeconds: 0 });
  const frozen = structuredClone(original);
  const fork = forkWaveState(original, "future-only");
  assert.deepEqual(original, frozen);
  assert.deepEqual(fork.pools, original.pools);
  assert.deepEqual(fork.pendingReports, original.pendingReports);
  assert.deepEqual(fork.followActive, original.followActive);
  assert.deepEqual(fork.followChanges, original.followChanges);
  assert.deepEqual(fork.manual, original.manual);
  assert.equal(fork.nowSeconds, original.nowSeconds);
  const nextA = manualWaveDraw(fork, "pool", { advanceSeconds: 10 });
  const nextB = manualWaveDraw(forkWaveState(original, "future-only"), "pool", { advanceSeconds: 10 });
  assert.deepEqual(nextA, nextB);
  assert.ok(replayWave(nextA).valid);
});

test("acceptance: legacy logs survive migration untouched and corrupted legacy history is rejected", () => {
  const c = config({
    model: "C",
    pools: [{ id: "pool", p: 0.479, capacity: 2, winningPositions: [2] }],
  });
  let legacy = createLegacy(c, "legacy-evidence");
  legacy = drawLegacy(legacy, "pool", { advanceMinutes: 0 });
  legacy = drawLegacy(legacy, "pool", { advanceMinutes: 0 });
  const oldRecords = structuredClone(legacy.manual.history);
  const migrated = migrateWaveState(legacy);
  assert.equal(migrated.version, 2);
  assert.deepEqual(migrated.manual.history, oldRecords);
  assert.deepEqual(migrated.pools, legacy.pools);
  const continued = manualWaveDraw(migrated, "pool", { advanceSeconds: 1 });
  assert.deepEqual(continued.manual.history.slice(0, 2), oldRecords);
  assert.equal(continued.manual.history.at(-1).traceVersion, 2);
  assert.equal(continued.manual.history.at(-1).effectiveP, null);
  assert.ok(replayWave(continued).valid);
  const corrupt = structuredClone(legacy);
  corrupt.manual.history[0].outcome = true;
  assert.throws(() => migrateWaveState(corrupt));
});
