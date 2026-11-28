import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeWaveConfig,
  createWave,
  advanceWave,
  manualWaveDraw,
  runWave,
  runWavePlan,
  replayWave,
  summarizeWave,
} from "../dist/wave-engine.js";
const config = (extra = {}) => ({
  durationMinutes: 30,
  model: "A",
  baseEntriesPerMinute: 10,
  reportProbability: 0.5,
  reportDelayMin: 0,
  reportDelayMax: 3,
  pools: [{ id: "one", p: 0.1, capacity: 100, weight: 1 }],
  ...extra,
});
const stripActions = (s) => {
  const copy = structuredClone(s);
  delete copy.actions;
  return copy;
};
function conservation(s) {
  for (const p of s.config.pools) {
    const x = s.pools[p.id];
    assert.equal(x.wins + x.available + x.discarded + x.unreleased, p.capacity);
    assert.equal(x.remaining, x.available + x.unreleased);
    assert.ok(x.reports <= x.wins);
    assert.ok(x.wins <= p.capacity);
    assert.ok(x.available >= 0);
  }
}

test("wave advances are deterministic, chunk invariant and fully replayable", () => {
  const c = config({
    model: "B",
    pools: [
      {
        id: "one",
        p: 0.2,
        capacity: 30,
        releases: [
          { minute: 0, amount: 10 },
          { minute: 15, amount: 20 },
        ],
        weight: 1,
      },
    ],
  });
  const seed = "replay-wave";
  const whole = advanceWave(createWave(c, seed), 25);
  let split = createWave(c, seed);
  for (const n of [2, 3, 7, 1, 12]) split = advanceWave(split, n);
  assert.deepEqual(stripActions(whole), stripActions(split));
  assert.ok(replayWave(whole).valid);
  assert.ok(replayWave(split).valid);
  assert.deepEqual(runWave(c, seed), runWave(c, seed));
  const changed = structuredClone(whole);
  changed.pools.one.wins++;
  assert.equal(replayWave(changed).valid, false);
});

test("A finite inventories are global across competitors and manual clicks", () => {
  let s = createWave(
    config({
      baseEntriesPerMinute: 20,
      reportProbability: 1,
      reportDelayMax: 0,
      pools: [{ id: "one", p: 1, capacity: 3 }],
    }),
    "cap",
  );
  s = manualWaveDraw(s, "one", { advanceMinutes: 0 });
  assert.equal(s.pools.one.wins, 1);
  assert.equal(s.manual.wins, 1);
  assert.equal(s.manual.losses, 0);
  assert.equal(s.pools.one.exhaustedAt, null);
  assert.equal(s.totalEntries, 1, "zero-time entries do not run background traffic");
  const entries = s.series[0].entries;
  s = manualWaveDraw(s, "one", { advanceMinutes: 0 });
  assert.equal(s.series[0].entries, entries + 1);
  assert.equal(s.series[0].manualEntries, 2);
  assert.equal(s.now, 0);
  conservation(s);
  s = advanceWave(s, 5);
  assert.equal(s.pools.one.wins, 3);
  assert.equal(s.manual.wins, 2);
  assert.ok(s.totalEntries > 2, "elapsed time advances competing participants");
  s = manualWaveDraw(s, "one", { advanceMinutes: 0 });
  assert.equal(s.manual.losses, 1, "a competitor consumed the remaining shared slot");
  conservation(s);
  assert.ok(replayWave(s).valid);
});

test("B releases at exact boundaries, distinguishes future reserve, and rollover changes balances", () => {
  const c = config({
    model: "B",
    baseEntriesPerMinute: 0,
    reportProbability: 0,
    pools: [
      {
        id: "one",
        p: 1,
        capacity: 8,
        releases: [
          { minute: 5, amount: 3 },
          { minute: 10, amount: 5 },
        ],
      },
    ],
  });
  const initial = createWave(c, "release");
  assert.equal(initial.pools.one.available, 0);
  assert.equal(initial.pools.one.unreleased, 8);
  assert.equal(initial.pools.one.exhaustedAt, null);
  const at5 = advanceWave(initial, 5);
  assert.equal(at5.pools.one.available, 3);
  assert.equal(at5.processedThrough, 4);
  const rolling = advanceWave(at5, 5);
  assert.equal(rolling.pools.one.available, 8);
  assert.equal(rolling.pools.one.discarded, 0);
  const expiring = advanceWave(
    createWave({ ...c, rollover: false }, "release"),
    10,
  );
  assert.equal(expiring.pools.one.available, 5);
  assert.equal(expiring.pools.one.discarded, 3);
  assert.equal(expiring.pools.one.remaining, 5);
  conservation(expiring);
  let exhausted = at5;
  for (let i = 0; i < 3; i++)
    exhausted = manualWaveDraw(exhausted, "one", { advanceMinutes: 0 });
  assert.equal(exhausted.pools.one.available, 0);
  assert.equal(exhausted.pools.one.exhaustedAt, null);
  exhausted = advanceWave(exhausted, 5);
  assert.equal(exhausted.pools.one.available, 5);
});

test("C responds to cumulative pool entry positions, not to time or configured base probability", () => {
  const c = config({
    model: "C",
    baseEntriesPerMinute: 0,
    reportProbability: 0,
    pools: [{ id: "one", p: 0, capacity: 3, winningPositions: [2, 5, 8] }],
  });
  const early = runWavePlan(c, "same", [
    { minute: 0, poolId: "one", tickets: 8, spacingMinutes: 0 },
  ]);
  const late = runWavePlan(c, "same", [
    { minute: 20, poolId: "one", tickets: 8, spacingMinutes: 0 },
  ]);
  assert.deepEqual(
    early.manual.history.map((h) => h.outcome),
    late.manual.history.map((h) => h.outcome),
  );
  assert.deepEqual(
    early.manual.history.filter((h) => h.outcome).map((h) => h.poolEntryIndex),
    [2, 5, 8],
  );
  assert.equal(late.manual.firstWin, 2);
  assert.ok(replayWave(late).valid);
  const fast = runWave(
    config({
      model: "C",
      baseEntriesPerMinute: 30,
      pools: [{ id: "one", p: 0, capacity: 1, winningPositions: [100] }],
    }),
    "population",
  );
  const slow = runWave(
    config({
      model: "C",
      baseEntriesPerMinute: 1,
      pools: [{ id: "one", p: 0, capacity: 1, winningPositions: [100] }],
    }),
    "population",
  );
  assert.equal(fast.totalWins, 1);
  assert.equal(slow.totalWins, 0);
});

test("D follows preconfigured probability intervals and is not a release gate", () => {
  let s = createWave(
    config({
      model: "D",
      baseEntriesPerMinute: 0,
      reportProbability: 0,
      pools: [
        {
          id: "one",
          p: 0,
          capacity: 10,
          probabilitySchedule: [{ start: 5, end: 10, p: 1 }],
        },
      ],
    }),
    "schedule",
  );
  s = manualWaveDraw(s, "one", { advanceMinutes: 0 });
  assert.equal(s.manual.wins, 0);
  assert.equal(s.pools.one.available, 10);
  s = advanceWave(s, 5);
  s = manualWaveDraw(s, "one", { advanceMinutes: 0 });
  assert.equal(s.manual.wins, 1);
  s = advanceWave(s, 5);
  s = manualWaveDraw(s, "one", { advanceMinutes: 0 });
  assert.equal(s.manual.wins, 1);
  assert.equal(s.manual.history.at(-1).effectiveP, 0);
  assert.ok(replayWave(s).valid);
});

test("publication delay separates actual wins from reports and preserves outside-horizon pending reports", () => {
  const c = config({
    durationMinutes: 5,
    baseEntriesPerMinute: 0,
    reportProbability: 1,
    reportDelayMin: 3,
    reportDelayMax: 3,
    pools: [{ id: "one", p: 1, capacity: 5 }],
  });
  let s = manualWaveDraw(createWave(c, "delay"), "one", { advanceMinutes: 0 });
  assert.equal(s.totalWins, 1);
  assert.equal(s.totalReports, 0);
  assert.equal(s.pendingReports[180].one, 1);
  s = advanceWave(s, 3);
  assert.equal(s.totalReports, 1);
  assert.equal(s.series[3].reports, 1);
  assert.equal(s.series[0].wins, 1);
  s = manualWaveDraw(s, "one", { advanceMinutes: 0 });
  s = advanceWave(s, 2);
  assert.equal(s.now, 5);
  assert.equal(s.totalWins, 2);
  assert.equal(s.totalReports, 1);
  assert.equal(s.pendingReports[360].one, 1);
  assert.equal(summarizeWave(s).pendingReports, 1);
});

test("follow-on applications react only to published reports and never recursively in the same minute", () => {
  const base = config({
    durationMinutes: 5,
    baseEntriesPerMinute: 15,
    reportProbability: 1,
    reportDelayMin: 0,
    reportDelayMax: 0,
    follow: {
      enabled: true,
      growthPerReport: 1,
      delayMinutes: 0,
      durationMinutes: 2,
      maxMultiplier: 3,
    },
    pools: [{ id: "one", p: 1, capacity: 1000 }],
  });
  const followed = runWave(base, "feedback");
  const baseline = runWave({ ...base, follow: { enabled: false } }, "feedback");
  assert.equal(followed.series[0].entries, baseline.series[0].entries);
  assert.equal(followed.series[0].followMultiplier, 1);
  assert.equal(followed.series[1].followMultiplier, 3);
  assert.ok(followed.totalEntries > baseline.totalEntries);
  const hidden = runWave({ ...base, reportProbability: 0 }, "feedback");
  assert.equal(hidden.totalReports, 0);
  assert.deepEqual(
    hidden.series.map((r) => r.entries),
    baseline.series.map((r) => r.entries),
  );
});

test("paired model comparison keeps exogenous arrivals identical and per-pool RNG streams independent", () => {
  const c = config({
    pools: [
      { id: "one", p: 0.1, capacity: 100, weight: 1 },
      { id: "two", p: 0.2, capacity: 100, weight: 1 },
    ],
  });
  const a = runWave(c, "paired"),
    d = runWave(
      {
        ...c,
        model: "D",
        pools: c.pools.map((p) => ({
          ...p,
          probabilitySchedule: [{ start: 0, end: 10, p: 0.5 }],
        })),
      },
      "paired",
    );
  assert.deepEqual(
    a.series.map((r) => r.entries),
    d.series.map((r) => r.entries),
  );
  const reordered = runWave({ ...c, pools: [...c.pools].reverse() }, "paired");
  for (const id of ["one", "two"]) {
    assert.deepEqual(a.pools[id], reordered.pools[id]);
    assert.deepEqual(
      a.series.map((r) => r.pools[id]),
      reordered.series.map((r) => r.pools[id]),
    );
  }
});

test("aggregate population sampling has expected long-run rate without hidden guaranteed filling", () => {
  const s = runWave(
    config({
      durationMinutes: 200,
      baseEntriesPerMinute: 1000,
      reportProbability: 0,
      pools: [{ id: "one", p: 0.02, capacity: 10000 }],
    }),
    "statistics",
  );
  assert.ok(Math.abs(s.totalEntries - 200000) < 2500);
  assert.ok(Math.abs(s.totalWins / s.totalEntries - 0.02) < 0.0015);
  assert.ok(s.pools.one.remaining > 0);
  conservation(s);
});

test("configuration guards invalid clocks, probabilities, schedules and workloads atomically", () => {
  assert.throws(
    () => normalizeWaveConfig(config({ startDateTime: "2026-02-30T15:00" })),
    /date/,
  );
  assert.throws(
    () => normalizeWaveConfig(config({ startDateTime: "2026-99-40T99:99" })),
    /date/,
  );
  assert.throws(
    () =>
      normalizeWaveConfig(
        config({ pools: [{ id: "one", p: 2, capacity: 3 }] }),
      ),
    /probability/,
  );
  assert.throws(
    () =>
      normalizeWaveConfig(
        config({
          pools: [
            {
              id: "one",
              p: 0.1,
              capacity: 3,
              releases: [{ minute: 0, amount: 4 }],
            },
          ],
        }),
      ),
    /release/,
  );
  assert.throws(
    () =>
      normalizeWaveConfig(
        config({
          traffic: [
            { start: 0, end: 10, multiplier: 1 },
            { start: 5, end: 20, multiplier: 2 },
          ],
        }),
      ),
    /Overlapping/,
  );
  assert.throws(
    () =>
      normalizeWaveConfig(
        config({ baseEntriesPerMinute: 100000, durationMinutes: 1440 }),
      ),
    /workload/,
  );
  const s = createWave(config(), "immutable"),
    before = JSON.stringify(s);
  assert.throws(() => advanceWave(s, 100), /horizon/);
  assert.throws(() => manualWaveDraw(s, "unknown"), /Unknown/);
  assert.equal(JSON.stringify(s), before);
  assert.equal(summarizeWave(s).rate, null);
  assert.equal(summarizeWave(s).entries, 0);
});

test("valid pool IDs matching Object prototype keys cannot corrupt delayed reports", () => {
  const c = config({
    baseEntriesPerMinute: 0,
    reportProbability: 1,
    reportDelayMin: 1,
    reportDelayMax: 1,
    pools: [{ id: "toString", p: 1, capacity: 3 }],
  });
  let s = manualWaveDraw(createWave(c, "object-key"), "toString", {
    advanceMinutes: 0,
  });
  assert.equal(s.pendingReports[60].toString, 1);
  s = advanceWave(s, 1);
  assert.equal(s.totalReports, 1);
  assert.ok(replayWave(s).valid);
});

test("published reports cause follow-on arrivals only in their own pool", () => {
  const c = config({
    durationMinutes: 10,
    baseEntriesPerMinute: 20,
    reportProbability: 1,
    reportDelayMin: 0,
    reportDelayMax: 0,
    follow: {
      enabled: true,
      growthPerReport: 1,
      delayMinutes: 0,
      durationMinutes: 3,
      maxMultiplier: 4,
    },
    pools: [
      { id: "reported", p: 1, capacity: 10000, weight: 1 },
      { id: "quiet", p: 0, capacity: 10000, weight: 1 },
    ],
  });
  const baseline = runWave(
    { ...c, follow: { enabled: false } },
    "same-pool-feedback",
  );
  const feedback = runWave(c, "same-pool-feedback");
  assert.deepEqual(
    feedback.series.map((r) => r.pools.quiet.entries),
    baseline.series.map((r) => r.pools.quiet.entries),
  );
  assert.ok(feedback.pools.reported.entries > baseline.pools.reported.entries);
  assert.equal(feedback.pools.quiet.reports, 0);
  assert.ok(feedback.series.every((r) => r.pools.quiet.followMultiplier === 1));
  assert.deepEqual(
    feedback.config.pools.map((p) => p.p),
    [1, 0],
  );
  assert.ok(replayWave(feedback).valid);
});

test("low-traffic multiday activity preserves the same inventory and future-release schedule", () => {
  const c = config({
    durationMinutes: 2881,
    model: "B",
    baseEntriesPerMinute: 0,
    pools: [
      { id: "one", p: 1, capacity: 2, releases: [{ minute: 1441, amount: 2 }] },
    ],
  });
  let state = createWave(c, "multiple-days");
  state = advanceWave(state, 1441);
  assert.equal(state.now, 1441);
  assert.equal(state.pools.one.available, 2);
  state = manualWaveDraw(state, "one", { advanceMinutes: 0 });
  assert.equal(state.manual.wins, 1);
  state = advanceWave(state, 1440);
  assert.equal(state.now, 2881);
  assert.equal(state.pools.one.remaining, 1);
  assert.ok(replayWave(state).valid);
  assert.throws(
    () =>
      normalizeWaveConfig({
        ...c,
        durationMinutes: 86400,
        pools: Array.from({ length: 3 }, (_, i) => ({
          id: `p${i}`,
          p: 0,
          capacity: 1,
        })),
      }),
    /pool-minutes/,
  );
});
