import test from "node:test";
import assert from "node:assert/strict";
import {
  runComparison,
  runComparisonAsync,
  runSensitivity,
  analyzeWave,
  wilsonInterval,
  estimateRequiredEntries,
  observationComparison,
  planComparison,
  ExperimentCancelledError,
} from "../dist/wave-experiments.js";

const config = (overrides = {}) => ({
  durationMinutes: 20,
  startDateTime: "2031-02-03T12:00",
  utcOffsetMinutes: 540,
  model: "A",
  pools: [
    {
      id: "pool-a",
      label: "Pool A",
      p: 0.08,
      capacity: 1000000,
      weight: 1,
      releases: [{ minute: 0, amount: 1000000 }],
      probabilitySchedule: [],
      winningPositions: [],
    },
  ],
  baseEntriesPerMinute: 50,
  traffic: [],
  reportProbability: 0.5,
  reportDelayMin: 0,
  reportDelayMax: 0,
  follow: {
    enabled: false,
    growthPerReport: 0.1,
    delayMinutes: 1,
    durationMinutes: 3,
    maxMultiplier: 4,
  },
  rollover: true,
  ...overrides,
});
const options = (overrides = {}) => ({
  seed: "paired-research",
  trials: 100,
  models: ["A"],
  target: {
    start: 5,
    end: 15,
    minReports: 20,
    contrastRatio: 0,
    peakReportsPerMinute: 3,
  },
  ...overrides,
});

test("fixed model long-run actual win rate converges while observed reports follow reporting probability", () => {
  const r = runComparison(config(), options({ trials: 500 })).models[0];
  assert.ok(r.totals.entries > 450000);
  assert.ok(Math.abs(r.totals.rate - 0.08) < 0.002);
  assert.ok(Math.abs(r.totals.reports / r.totals.wins - 0.5) < 0.025);
  for (const region of Object.values(r.windows))
    assert.equal(region.rate, region.wins / region.entries);
  const hidden = runComparison(config({ reportProbability: 0 }), options())
    .models[0];
  assert.equal(hidden.totals.reports, 0);
  assert.equal(hidden.frequency, 0);
  assert.ok(hidden.interval.high > 0);
  assert.ok(hidden.totals.wins > 0);
});

test("common trial seeds preserve exogenous entries and equivalent random models, and repeat exactly", () => {
  const c = config(),
    o = options({ models: ["A", "B", "D"], trials: 50 });
  const a = runComparison(c, o),
    b = runComparison(c, o);
  assert.deepEqual(a, b);
  assert.deepEqual(a.models[0].totals, a.models[1].totals);
  assert.deepEqual(a.models[0].totals, a.models[2].totals);
});

test("target contrast measures publication density and peak is consecutive reports, not winning rate", () => {
  const series = [
    { minute: 0, entries: 100, wins: 0, reports: 1 },
    { minute: 1, entries: 0, wins: 0, reports: 3 },
    { minute: 2, entries: 100, wins: 20, reports: 4 },
    { minute: 3, entries: 100, wins: 0, reports: 0 },
    { minute: 4, entries: 0, wins: 0, reports: 3 },
    { minute: 5, entries: 100, wins: 0, reports: 0 },
  ];
  const r = analyzeWave(
    { config: { durationMinutes: 6 }, series },
    {
      start: 1,
      end: 3,
      minReports: 7,
      contrastRatio: 3,
      peakReportsPerMinute: 3,
    },
  );
  assert.equal(r.matched, true);
  assert.equal(r.peakDuration, 2);
  assert.equal(r.peakStart, 1);
  assert.equal(r.windows.inside.rate, 0.2);
  assert.equal(r.windows.inside.reports, 7);
  assert.equal(r.outsideReportDensity, 1);
  assert.equal(r.insideReportDensity, 3.5);
});

test("manual budgets fork independent worlds and no-win outcomes remain right censored", () => {
  const c = config({
    baseEntriesPerMinute: 0,
    pools: [
      {
        ...config().pools[0],
        p: 1,
        capacity: 1,
        releases: [{ minute: 0, amount: 1 }],
      },
    ],
  });
  const o = options({
    trials: 10,
    manual: {
      poolId: "pool-a",
      ticketCounts: [64, 100],
      times: [1, 8, 15],
      spacingMinutes: 0,
    },
  });
  const won = runComparison(c, o).models[0];
  assert.equal(won.manual.length, 6);
  for (const m of won.manual) {
    assert.equal(m.trials, 10);
    assert.equal(m.noWinCount, 0);
    assert.deepEqual(m.firstWinHistogram, { 1: 10 });
    assert.equal(m.meanFirstGivenWin, 1);
  }
  c.pools[0].p = 0;
  const lost = runComparison(c, o).models[0];
  for (const m of lost.manual) {
    assert.equal(m.noWinCount, 10);
    assert.equal(m.noWinRate, 1);
    assert.equal(m.meanFirstGivenWin, null);
    assert.deepEqual(m.firstWinHistogram, {});
  }
});

test("capacity exhaustion metrics retain probabilities at each minute", () => {
  const c = config({
    durationMinutes: 3,
    baseEntriesPerMinute: 20,
    pools: [
      {
        ...config().pools[0],
        p: 1,
        capacity: 1,
        releases: [{ minute: 0, amount: 1 }],
      },
    ],
  });
  const r = runComparison(
    c,
    options({
      trials: 30,
      target: {
        start: 0,
        end: 3,
        minReports: 1,
        contrastRatio: 0,
        peakReportsPerMinute: 1,
      },
    }),
  ).models[0];
  assert.equal(r.pools["pool-a"].depletedTrials, 30);
  assert.equal(r.pools["pool-a"].probability, 1);
  assert.equal(r.pools["pool-a"].byMinute[2].probability, 1);
  assert.equal(r.totals.wins, 30);
});

test("ten thousand small repetitions execute without downsampling and yield nondegenerate zero-event interval", () => {
  const c = config({ durationMinutes: 1, baseEntriesPerMinute: 0 });
  const o = options({
    trials: 10000,
    target: {
      start: 0,
      end: 1,
      minReports: 1,
      contrastRatio: 0,
      peakReportsPerMinute: 1,
    },
  });
  const r = runComparison(c, o);
  assert.equal(r.trials, 10000);
  assert.equal(r.models[0].trials, 10000);
  assert.equal(r.models[0].frequency, 0);
  assert.ok(r.models[0].interval.high > 0 && r.models[0].interval.high < 0.001);
});

test("planning rejects excess work and incomplete manual budgets instead of reducing inputs", () => {
  assert.throws(
    () =>
      planComparison(
        config({ baseEntriesPerMinute: 10000 }),
        options({ trials: 10000, models: ["A", "B", "C", "D"] }),
      ),
    /budget|maximum|limit|exceed/i,
  );
  assert.throws(
    () =>
      planComparison(
        config(),
        options({
          manual: {
            poolId: "pool-a",
            times: [19],
            ticketCounts: [64],
            spacingMinutes: 1,
          },
        }),
      ),
    /horizon/,
  );
  assert.throws(
    () => planComparison(config(), options({ trials: 10001 })),
    /10000/,
  );
  assert.throws(
    () =>
      planComparison(
        config(),
        options({
          target: {
            start: 0,
            end: 20,
            minReports: 1,
            contrastRatio: 2,
            peakReportsPerMinute: 1,
          },
        }),
      ),
    /outside/,
  );
});

test("sensitivity returns explicit parameter rows and reporting changes leave actual entries and wins paired", () => {
  const r = runSensitivity(
    config(),
    options({
      trials: 20,
      sensitivity: { parameter: "reportProbability", values: [0, 1] },
    }),
  );
  assert.equal(r.rows.length, 2);
  const a = r.rows[0].result.models[0].totals,
    b = r.rows[1].result.models[0].totals;
  assert.equal(a.entries, b.entries);
  assert.equal(a.wins, b.wins);
  assert.equal(a.reports, 0);
  assert.equal(b.reports, b.wins);
});

test("asynchronous comparison reports progress and supports cancellation", async () => {
  let cancelled = false;
  await assert.rejects(
    runComparisonAsync(config(), options(), {
      isCancelled: () => cancelled,
      onProgress: () => {
        cancelled = true;
      },
    }),
    ExperimentCancelledError,
  );
  const progress = [];
  const c = config({ durationMinutes: 1, baseEntriesPerMinute: 0 }),
    o = options({
      trials: 4,
      target: {
        start: 0,
        end: 1,
        minReports: 1,
        contrastRatio: 0,
        peakReportsPerMinute: 1,
      },
    });
  const r = await runComparisonAsync(c, o, {
    onProgress: (p) => progress.push(p),
  });
  assert.equal(r.models[0].trials, 4);
  assert.deepEqual(progress.at(-1), { completed: 4, total: 4 });
});

test("inversion is explicit and missing observation denominators never become probabilities", () => {
  assert.equal(
    estimateRequiredEntries({ reports: 120, p: 0.02, reportProbability: 0.5 })
      .expectedEntries,
    12000,
  );
  assert.equal(
    estimateRequiredEntries({ reports: 120, p: 0, reportProbability: 1 })
      .possible,
    false,
  );
  const compared = observationComparison(
    { reports: 120, entries: 1000, wins: 120 },
    { reports: 100, entries: 10000, wins: 200 },
  );
  assert.equal(compared.observedWinRate, null);
  assert.equal(compared.simulatedWinRate, 0.02);
  assert.ok(compared.warning);
  assert.equal(
    observationComparison(
      { reports: 120, entries: 1000, wins: 120, denominatorComplete: true },
      { entries: 10000, wins: 200 },
    ).observedWinRate,
    0.12,
  );
  assert.ok(wilsonInterval(0, 100).high > 0);
  assert.ok(wilsonInterval(100, 100).low < 1);
});

test("zero-traffic worlds still have a pool-minute execution budget", () => {
  const pools = Array.from({ length: 100 }, (_, i) => ({
    ...config().pools[0],
    id: "pool-" + i,
  }));
  const c = config({ durationMinutes: 1000, baseEntriesPerMinute: 0, pools });
  assert.throws(
    () =>
      planComparison(
        c,
        options({ trials: 10000, models: ["A", "B", "C", "D"] }),
      ),
    /pool-minute/,
  );
  const moderate = config({
    durationMinutes: 1000,
    baseEntriesPerMinute: 0,
    pools: pools.slice(0, 10),
  });
  assert.throws(
    () =>
      runSensitivity(
        moderate,
        options({
          trials: 3000,
          sensitivity: { parameter: "reportProbability", values: [0.1, 0.5] },
        }),
      ),
    /pool-minute/,
  );
  const selected = observationComparison(
    {
      entries: 200,
      wins: 120,
      denominatorComplete: true,
      denominatorStatus: "selected-reports-not-population",
    },
    { entries: 100, wins: 10 },
  );
  assert.equal(selected.observedWinRate, null);
  assert.equal(
    observationComparison(
      { entries: 2, wins: 3, denominatorComplete: true },
      {},
    ).observedWinRate,
    null,
  );
});

const shockConfig = (mode = "growth") => {
  const c = config({ durationMinutes: 12, baseEntriesPerMinute: 100 });
  c.pools = [
    {
      ...c.pools[0],
      p: 0.05,
      probabilitySchedule: [{ start: 3, end: 9, p: 0.2 }],
    },
    {
      ...c.pools[0],
      id: "pool-b",
      label: "Pool B",
      p: 0.05,
      probabilitySchedule: [],
    },
  ];
  c.demandShocks = [
    {
      id: "attention",
      label: "Hypothetical attention increase",
      start: 3,
      end: 9,
      multiplier: 4,
      mode,
      targets: { poolIds: ["pool-a"] },
      source: { evidenceStatus: "assumption" },
    },
  ];
  return c;
};

test("demand scenarios isolate entry intensity, scheduled chance, and their combination", () => {
  const c = shockConfig();
  c.follow.enabled = true;
  c.follow.growthPerReport = 0.02;
  const o = options({
    trials: 100,
    scenarios: ["demand-only", "probability-only", "combined"],
    target: {
      start: 3,
      end: 9,
      minReports: 20,
      contrastRatio: 0,
      peakReportsPerMinute: 1,
    },
  });
  const result = runComparison(c, o),
    [demand, probability, both] = result.models;
  assert.equal(result.comparisonMode, "demand");
  assert.deepEqual(
    result.models.map((r) => r.id),
    o.scenarios,
  );
  assert.deepEqual(
    result.models.map((r) => r.model),
    ["A", "D", "D"],
  );
  assert.equal(demand.configSnapshot.follow.enabled, false);
  assert.equal(probability.configSnapshot.follow.enabled, false);
  assert.equal(both.configSnapshot.follow.enabled, true);
  assert.deepEqual(demand.configSnapshot.pools[0].probabilitySchedule, []);
  assert.deepEqual(probability.configSnapshot.demandShocks, []);
  assert.equal(demand.configSnapshot.pools[0].p, 0.05);
  assert.equal(probability.configSnapshot.pools[0].p, 0.05);
  assert.equal(both.configSnapshot.pools[0].p, 0.05);
  assert.ok(Math.abs(demand.windows.inside.rate - 0.05) < 0.005);
  assert.ok(
    probability.windows.inside.rate > 0.1 &&
      probability.windows.inside.rate < 0.15,
  );
  assert.ok(
    demand.windows.inside.entries > probability.windows.inside.entries * 2,
  );
  assert.ok(both.windows.inside.wins > demand.windows.inside.wins * 2);
  assert.deepEqual(runComparison(c, o), result);
  assert.equal(c.follow.enabled, true);
  assert.equal(c.demandShocks[0].multiplier, 4);
  assert.equal(result.planning.worlds, 300);
});

test("redistribution keeps expected total volume and win chance while reallocating pool entries", () => {
  const c = shockConfig("redistribute");
  c.model = "A";
  const o = options({
    trials: 200,
    target: {
      start: 3,
      end: 9,
      minReports: 20,
      contrastRatio: 0,
      peakReportsPerMinute: 1,
    },
  });
  const shifted = runComparison(c, o).models[0];
  const baseline = runComparison({ ...c, demandShocks: [] }, o).models[0];
  assert.ok(
    Math.abs(shifted.totals.entries / baseline.totals.entries - 1) < 0.02,
  );
  assert.ok(Math.abs(shifted.windows.inside.rate - 0.05) < 0.005);
  assert.equal(planComparison(c, o).candidateBounds[0].demandBound, 1);
});

test("demand multiplier sensitivity changes the selected shock alone and work bounds include growth", () => {
  const c = shockConfig();
  c.demandShocks.push({
    ...c.demandShocks[0],
    id: "second",
    start: 0,
    end: 2,
    multiplier: 2,
  });
  const o = options({
    trials: 30,
    target: {
      start: 3,
      end: 9,
      minReports: 20,
      contrastRatio: 0,
      peakReportsPerMinute: 1,
    },
    sensitivity: {
      parameter: "demandMultiplier",
      shockId: "attention",
      values: [1, 4],
    },
  });
  const result = runSensitivity(c, o);
  assert.equal(result.targetShockId, "attention");
  assert.deepEqual(
    result.rows.map(
      (row) => row.result.configSnapshot.demandShocks[0].multiplier,
    ),
    [1, 4],
  );
  assert.ok(
    result.rows.every(
      (row) => row.result.configSnapshot.demandShocks[1].multiplier === 2,
    ),
  );
  assert.equal(result.rows[0].result.configSnapshot.pools[0].p, 0.05);
  assert.ok(
    result.rows[1].result.planning.expectedEntries >
      result.rows[0].result.planning.expectedEntries,
  );
  assert.throws(
    () => runSensitivity(config(), o),
    /existing selected demand shock/,
  );
});

test("per-pool comparison retains empirical demand shares and conditional rates with null empty denominators", () => {
  const c = shockConfig("redistribute");
  const result = runComparison(
    c,
    options({
      trials: 150,
      target: {
        start: 3,
        end: 9,
        minReports: 20,
        contrastRatio: 0,
        peakReportsPerMinute: 1,
      },
    }),
  ).models[0];
  const a = result.pools["pool-a"],
    b = result.pools["pool-b"];
  assert.ok(a.windows.inside.share > 0.78 && a.windows.inside.share < 0.82);
  assert.ok(Math.abs(a.windows.before.share - 0.5) < 0.02);
  assert.ok(Math.abs(a.windows.inside.rate - 0.05) < 0.005);
  assert.equal(a.totals.entries + b.totals.entries, result.totals.entries);
  assert.equal(a.totals.share + b.totals.share, 1);
  assert.equal(a.windows.inside.meanEntries, a.windows.inside.entries / 150);
  const empty = runComparison(
    { ...c, baseEntriesPerMinute: 0 },
    options({
      trials: 2,
      target: {
        start: 3,
        end: 9,
        minReports: 20,
        contrastRatio: 0,
        peakReportsPerMinute: 1,
      },
    }),
  ).models[0];
  assert.equal(empty.pools["pool-a"].totals.rate, null);
  assert.equal(empty.pools["pool-a"].totals.share, null);
  assert.equal(empty.pools["pool-a"].windows.inside.share, null);
});
