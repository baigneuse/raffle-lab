import test from "node:test";
import assert from "node:assert/strict";
import {
  createWave,
  advanceWave,
  manualWaveDraw,
  replayWave,
  runWave,
} from "../dist/wave-engine.js";
import { runComparison, planComparison } from "../dist/wave-experiments.js";
import {
  normalizeObservation,
  aggregateObservations,
} from "../dist/wave-observations.js";

const fixture = (overrides = {}) => ({
  durationMinutes: 20,
  startDateTime: "2030-04-03T12:00",
  utcOffsetMinutes: 540,
  model: "A",
  baseEntriesPerMinute: 8,
  traffic: [],
  reportProbability: 0.7,
  reportDelayMin: 0,
  reportDelayMax: 3,
  rollover: true,
  follow: {
    enabled: false,
    growthPerReport: 0.2,
    delayMinutes: 2,
    durationMinutes: 4,
    maxMultiplier: 5,
  },
  pools: [
    {
      id: "a",
      label: "Pool A",
      p: 0.25,
      capacity: 40,
      weight: 1,
      releases: [
        { minute: 0, amount: 10 },
        { minute: 7, amount: 30 },
      ],
      probabilitySchedule: [{ start: 5, end: 10, p: 0.6 }],
      winningPositions: [1, 4, 9, 18, 30],
    },
    {
      id: "b",
      label: "Pool B",
      p: 0.1,
      capacity: 30,
      weight: 2,
      releases: [
        { minute: 0, amount: 8 },
        { minute: 9, amount: 22 },
      ],
      probabilitySchedule: [{ start: 7, end: 11, p: 0.5 }],
      winningPositions: [2, 7, 15, 23],
    },
  ],
  ...overrides,
});
const total = (s, key) =>
  s.series.reduce((sum, row) => sum + (row[key] || 0), 0);
const withoutActions = (s) => {
  const copy = structuredClone(s);
  delete copy.actions;
  return copy;
};

await test("all mechanisms preserve shared-population inventory under split time and manual replay", () => {
  for (const model of ["A", "B", "C", "D"]) {
    const cfg = fixture({
      model,
      follow: {
        enabled: true,
        growthPerReport: 0.2,
        delayMinutes: 1,
        durationMinutes: 3,
        maxMultiplier: 3,
      },
    });
    const initial = createWave(cfg, "independent-review");
    const one = advanceWave(initial, 12);
    const split = advanceWave(advanceWave(advanceWave(initial, 2), 5), 5);
    assert.deepEqual(
      withoutActions(split),
      withoutActions(one),
      `chunk invariance ${model}`,
    );
    assert.equal(
      initial.now,
      0,
      "public transitions must not mutate their input",
    );
    let world = manualWaveDraw(split, "a", { advanceMinutes: 0 });
    const backgroundEntries =
      total(world, "entries") - total(world, "manualEntries");
    world = manualWaveDraw(world, "a", { advanceMinutes: 0 });
    assert.equal(
      total(world, "entries") - total(world, "manualEntries"),
      backgroundEntries,
      "same-minute clicks must not duplicate other participants",
    );
    world = advanceWave(world, 8);
    assert.ok(replayWave(world).valid, `replay ${model}`);
    for (const [id, p] of Object.entries(world.pools)) {
      assert.ok(
        p.wins <= cfg.pools.find((x) => x.id === id).capacity,
        "capacity cannot be exceeded",
      );
      assert.ok(p.available >= 0 && p.unreleased >= 0 && p.discarded >= 0);
    }
    assert.equal(total(world, "manualEntries"), 2);
  }
});

await test("nonrolling releases retire old inventory, whereas rolling retains it at exact boundaries", () => {
  const pool = {
    id: "a",
    label: "A",
    p: 1,
    capacity: 5,
    weight: 1,
    releases: [
      { minute: 0, amount: 3 },
      { minute: 2, amount: 2 },
    ],
    winningPositions: [],
    probabilitySchedule: [],
  };
  for (const rollover of [false, true]) {
    let state = createWave(
      fixture({
        model: "B",
        pools: [pool],
        baseEntriesPerMinute: 0,
        rollover,
        reportProbability: 0,
      }),
      "release-boundary",
    );
    assert.equal(state.pools.a.available, 3);
    state = manualWaveDraw(state, "a", { advanceMinutes: 0 });
    assert.equal(state.pools.a.available, 2);
    state = advanceWave(state, 2);
    assert.equal(state.pools.a.available, rollover ? 4 : 2);
    assert.equal(state.pools.a.discarded, rollover ? 0 : 2);
    assert.equal(state.pools.a.unreleased, 0);
    assert.equal(
      state.pools.a.wins +
        state.pools.a.available +
        state.pools.a.unreleased +
        state.pools.a.discarded,
      5,
    );
  }
});

await test("scheduled probability has half-open time windows and sequence model has no clock trigger", () => {
  const base = fixture({
    baseEntriesPerMinute: 0,
    reportProbability: 0,
    pools: [
      {
        id: "a",
        label: "A",
        p: 0,
        capacity: 10,
        weight: 1,
        releases: [],
        probabilitySchedule: [{ start: 2, end: 3, p: 1 }],
        winningPositions: [2],
      },
    ],
  });
  let d = createWave({ ...base, model: "D" }, "clock");
  d = manualWaveDraw(d, "a", { advanceMinutes: 0 });
  assert.equal(d.pools.a.wins, 0);
  d = advanceWave(d, 2);
  d = manualWaveDraw(d, "a", { advanceMinutes: 0 });
  assert.equal(d.pools.a.wins, 1);
  d = advanceWave(d, 1);
  d = manualWaveDraw(d, "a", { advanceMinutes: 0 });
  assert.equal(d.pools.a.wins, 1);
  let c = createWave({ ...base, model: "C" }, "clock");
  c = manualWaveDraw(c, "a", { advanceMinutes: 0 });
  c = advanceWave(c, 8);
  assert.equal(c.pools.a.wins, 0);
  c = manualWaveDraw(c, "a", { advanceMinutes: 0 });
  assert.equal(c.pools.a.wins, 1, "only cumulative entry number 2 wins");
});

await test("reports at later publication times cannot rewrite the actual winning minute", () => {
  const cfg = fixture({
    durationMinutes: 10,
    baseEntriesPerMinute: 0,
    reportProbability: 1,
    reportDelayMin: 4,
    reportDelayMax: 4,
    pools: [
      {
        id: "a",
        label: "A",
        p: 1,
        capacity: 2,
        weight: 1,
        releases: [],
        probabilitySchedule: [],
        winningPositions: [],
      },
    ],
  });
  let state = createWave(cfg, "report-delay");
  state = manualWaveDraw(state, "a", { advanceMinutes: 0 });
  assert.equal(total(state, "wins"), 1);
  assert.equal(total(state, "reports"), 0);
  state = advanceWave(state, 4);
  assert.equal(state.series.find((x) => x.minute === 0).wins, 1);
  assert.equal(state.series.find((x) => x.minute === 4).reports, 1);
  assert.equal(total(state, "wins"), 1);
  assert.equal(total(state, "reports"), 1);
});

await test("a traffic shock creates count peaks at fixed p without changing the conditional chance", () => {
  const cfg = fixture({
    durationMinutes: 240,
    baseEntriesPerMinute: 10,
    traffic: [{ start: 60, end: 180, multiplier: 10 }],
    reportProbability: 0.7,
    pools: [
      {
        id: "a",
        label: "A",
        p: 0.5,
        capacity: 100000,
        weight: 1,
        releases: [],
        probabilitySchedule: [],
        winningPositions: [],
      },
    ],
  });
  const state = runWave(cfg, "traffic-only");
  const inside = state.series.filter((x) => x.minute >= 60 && x.minute < 180),
    outside = state.series.filter((x) => x.minute < 60 || x.minute >= 180);
  const sum = (rows, k) => rows.reduce((n, r) => n + r[k], 0);
  assert.ok(sum(inside, "entries") > 7 * sum(outside, "entries"));
  assert.ok(sum(inside, "wins") > 6 * sum(outside, "wins"));
  assert.ok(
    Math.abs(sum(inside, "wins") / sum(inside, "entries") - 0.5) < 0.04,
  );
  assert.ok(
    Math.abs(sum(outside, "wins") / sum(outside, "entries") - 0.5) < 0.07,
  );
});

await test("comparison keeps zero-success confidence uncertainty and censors never-winning users", () => {
  const cfg = fixture({
    durationMinutes: 3,
    baseEntriesPerMinute: 0,
    reportProbability: 1,
    pools: [
      {
        id: "a",
        label: "A",
        p: 0,
        capacity: 1000,
        weight: 1,
        releases: [{ minute: 0, amount: 1000 }],
        probabilitySchedule: [],
        winningPositions: [],
      },
    ],
  });
  const options = {
    seed: "comparison-review",
    trials: 100,
    models: ["A", "B", "C", "D"],
    target: {
      start: 0,
      end: 2,
      minReports: 2,
      contrastRatio: 0,
      peakReportsPerMinute: 1,
    },
    manual: {
      poolId: "a",
      ticketCounts: [64, 100],
      times: [0, 1, 2],
      spacingMinutes: 0,
    },
  };
  const result = runComparison(cfg, options);
  for (const r of result.models) {
    assert.equal(r.frequency, 0);
    assert.ok(
      r.interval.high > 0,
      "zero observed matches is not proof of impossibility",
    );
    for (const m of r.manual) {
      assert.equal(m.noWinCount, 100);
      assert.equal(m.meanFirstGivenWin, null);
      assert.deepEqual(m.firstWinHistogram, {});
    }
  }
  assert.deepEqual(runComparison(cfg, options), result);
});

await test("10,000 requested repetitions are retained, never silently downsampled", () => {
  const cfg = fixture({
    durationMinutes: 2,
    baseEntriesPerMinute: 0,
    reportProbability: 0,
    pools: [
      {
        id: "a",
        label: "A",
        p: 0,
        capacity: 1,
        weight: 1,
        releases: [],
        probabilitySchedule: [],
        winningPositions: [],
      },
    ],
  });
  const result = runComparison(cfg, {
    seed: "ten-thousand",
    trials: 10000,
    models: ["A"],
    target: {
      start: 0,
      end: 1,
      minReports: 1,
      contrastRatio: 0,
      peakReportsPerMinute: 1,
    },
  });
  assert.equal(result.models[0].matched, 0);
  assert.ok(
    result.models[0].interval.high > 0 &&
      result.models[0].interval.high < 0.001,
  );
});

await test("observed screenshot rows remain separate from known wins and never become population rates", () => {
  const row = normalizeObservation({
    id: "screenshot-only",
    reportedAt: "2030-04-03T15:00",
    attachmentHash: "a".repeat(64),
    outcome: "win",
  });
  assert.equal(row.entries, null);
  assert.equal(row.wins, null);
  const result = aggregateObservations(
    [row, { ...row, id: "forward", forwarded: true }],
    {
      startDateTime: "2030-04-03T12:00",
      utcOffsetMinutes: 540,
      binMinutes: 15,
    },
  );
  assert.equal(result.bins[0].minute, 180);
  assert.equal(result.bins[0].winningReportRows, 1);
  assert.equal(result.bins[0].knownWins, 0);
  assert.equal(result.bins[0].unknownWinRows, 1);
  assert.equal(result.summary.populationWinRate, null);
  assert.equal(result.summary.excludedRows, 1);
});

await test("real worker handles experiment messages, reports progress, and can cancel a running comparison", async () => {
  const { Worker } = await import("node:worker_threads");
  const workerUrl = new URL("../dist/wave-worker.js", import.meta.url).href;
  const worker = new Worker(
    `const {parentPort}=require('node:worker_threads');globalThis.self={postMessage:data=>parentPort.postMessage(data)};import(${JSON.stringify(workerUrl)}).then(()=>{parentPort.on('message',data=>self.onmessage({data}));parentPort.postMessage({type:'ready'});});`,
    { eval: true },
  );
  try {
    const messages = [];
    const waitFor = (predicate) =>
      new Promise((resolve, reject) => {
        const existing = messages.find(predicate);
        if (existing) {
          resolve(existing);
          return;
        }
        const timer = setTimeout(() => {
          worker.off("message", handler);
          reject(Error("Worker response timeout"));
        }, 10000);
        const handler = (message) => {
          if (predicate(message)) {
            clearTimeout(timer);
            worker.off("message", handler);
            resolve(message);
          }
        };
        worker.on("message", handler);
      });
    worker.on("message", (message) => messages.push(message));
    await waitFor((m) => m.type === "ready");
    const config = fixture({
      durationMinutes: 2,
      baseEntriesPerMinute: 0,
      reportProbability: 0,
      pools: [
        {
          id: "a",
          label: "A",
          p: 0,
          capacity: 1,
          weight: 1,
          releases: [],
          probabilitySchedule: [],
          winningPositions: [],
        },
      ],
    });
    worker.postMessage({
      id: "small",
      type: "comparison",
      config,
      options: {
        trials: 10,
        models: ["A"],
        target: {
          start: 0,
          end: 1,
          minReports: 1,
          contrastRatio: 0,
          peakReportsPerMinute: 1,
        },
      },
    });
    const done = await waitFor((m) => m.id === "small" && m.type === "result");
    assert.equal(done.result.trials, 10);
    assert.ok(messages.some((m) => m.id === "small" && m.type === "progress"));
    worker.postMessage({
      id: "cancel-me",
      type: "comparison",
      config: { ...config, durationMinutes: 120 },
      options: {
        trials: 10000,
        models: ["A"],
        target: {
          start: 0,
          end: 1,
          minReports: 1,
          contrastRatio: 0,
          peakReportsPerMinute: 1,
        },
      },
    });
    await waitFor((m) => m.id === "cancel-me" && m.type === "progress");
    worker.postMessage({ type: "cancel", id: "cancel-me" });
    await waitFor((m) => m.id === "cancel-me" && m.type === "cancelled");
    assert.ok(
      !messages.some((m) => m.id === "cancel-me" && m.type === "result"),
    );
  } finally {
    await worker.terminate();
  }
});

await test("calendar validation and zero-traffic workload limits reject invalid experiments before execution", () => {
  assert.throws(() =>
    createWave(fixture({ startDateTime: "2030-02-30T25:61" }), "invalid"),
  );
  const config = fixture({
    durationMinutes: 1440,
    baseEntriesPerMinute: 0,
    pools: Array.from({ length: 100 }, (_, i) => ({
      id: "pool-" + i,
      label: "Pool",
      p: 0,
      capacity: 1,
      weight: 1,
      releases: [],
      probabilitySchedule: [],
      winningPositions: [],
    })),
  });
  assert.throws(
    () =>
      planComparison(config, { trials: 10000, models: ["A", "B", "C", "D"] }),
    /pool.minute|workload|budget/i,
  );
});

await test("demand growth, redistribution and group propagation change entry volume only, without double counting", async () => {
  const { demandRates } = await import("../dist/wave-demand.js");
  const pools = [
    {
      id: "a",
      label: "Solo A",
      memberIds: ["a"],
      isGroup: false,
      prizeId: "sign",
      venue: "tokyo",
      p: 0.1,
      capacity: 10000,
      weight: 1,
      releases: [],
      probabilitySchedule: [],
      winningPositions: [],
    },
    {
      id: "b",
      label: "Solo B",
      memberIds: ["b"],
      isGroup: false,
      prizeId: "sign",
      venue: "tokyo",
      p: 0.2,
      capacity: 10000,
      weight: 1,
      releases: [],
      probabilitySchedule: [],
      winningPositions: [],
    },
    {
      id: "group",
      label: "A+B",
      memberIds: ["a", "b"],
      isGroup: true,
      groupId: "ab",
      prizeId: "sign",
      venue: "tokyo",
      p: 0.3,
      capacity: 10000,
      weight: 1,
      releases: [],
      probabilitySchedule: [],
      winningPositions: [],
    },
  ];
  const shock = (id, mode, multiplier, spreadToGroups = false) => ({
    id,
    start: 0,
    end: 10,
    mode,
    multiplier,
    enabled: true,
    spreadToGroups,
    targets: { memberIds: ["a"], prizeIds: ["sign"], venues: ["tokyo"] },
    source: { title: "QA hypothesis", evidenceStatus: "assumption" },
  });
  const base = fixture({
    durationMinutes: 20,
    baseEntriesPerMinute: 90,
    pools,
    reportProbability: 0,
  });
  const growth = createWave(
    { ...base, demandShocks: [shock("growth", "growth", 2)] },
    "demand-review",
  );
  const rates = demandRates(growth.config, 0, {});
  assert.equal(rates.rates.a, 60);
  assert.equal(rates.rates.b, 30);
  assert.equal(rates.rates.group, 30);
  assert.equal(rates.totalRate, 120);
  const both = createWave(
    {
      ...base,
      demandShocks: [
        shock("growth", "growth", 2),
        shock("redistribute", "redistribute", 3),
      ],
    },
    "demand-review",
  );
  const combined = demandRates(both.config, 0, {});
  assert.equal(combined.totalRate, 120);
  assert.equal(
    Object.values(combined.rates).reduce((s, n) => s + n, 0),
    120,
  );
  assert.equal(combined.rates.a, 90);
  assert.equal(combined.rates.b, 15);
  assert.equal(combined.rates.group, 15);
  const spread = createWave(
    { ...base, demandShocks: [shock("spread", "growth", 2, true)] },
    "demand-review",
  );
  assert.equal(demandRates(spread.config, 0, {}).rates.group, 60);
  assert.deepEqual(
    both.config.pools.map((p) => p.p),
    pools.map((p) => p.p),
  );
  const run = advanceWave(both, 5);
  assert.deepEqual(
    run.config.pools.map((p) => p.p),
    pools.map((p) => p.p),
  );
});

await test("published reports trigger same-pool herding without increasing unrelated pool arrivals", () => {
  const pools = [
    {
      id: "a",
      label: "Reporting pool",
      p: 1,
      capacity: 10000,
      weight: 1,
      releases: [],
      probabilitySchedule: [],
      winningPositions: [],
    },
    {
      id: "b",
      label: "Unrelated pool",
      p: 0,
      capacity: 10000,
      weight: 1,
      releases: [],
      probabilitySchedule: [],
      winningPositions: [],
    },
  ];
  const cfg = fixture({
    durationMinutes: 10,
    baseEntriesPerMinute: 30,
    pools,
    reportProbability: 1,
    reportDelayMin: 0,
    reportDelayMax: 0,
  });
  const plain = runWave(cfg, "pool-local-herd");
  const herd = runWave(
    {
      ...cfg,
      follow: {
        enabled: true,
        growthPerReport: 1,
        delayMinutes: 1,
        durationMinutes: 4,
        maxMultiplier: 5,
      },
    },
    "pool-local-herd",
  );
  assert.equal(
    herd.pools.b.entries,
    plain.pools.b.entries,
    "unrelated pool must retain identical seeded arrivals",
  );
  assert.ok(
    herd.pools.a.entries > plain.pools.a.entries * 2,
    "reporting pool should have increased participation",
  );
  assert.equal(herd.config.pools[0].p, 1);
  assert.equal(herd.config.pools[1].p, 0);
});
