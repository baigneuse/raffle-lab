import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeDemandShocks,
  demandRates,
  shockGrowthBound,
  demandGrowthBound,
} from "../dist/wave-demand.js";
const pools = [
  {
    id: "a-sign-tokyo",
    weight: 1,
    p: 0.01,
    memberIds: ["a"],
    isGroup: false,
    prizeId: "sign",
    venue: "tokyo",
  },
  {
    id: "b-sign-tokyo",
    weight: 1,
    p: 0.02,
    memberIds: ["b"],
    isGroup: false,
    prizeId: "sign",
    venue: "tokyo",
  },
  {
    id: "ab-unit-osaka",
    weight: 2,
    p: 0.03,
    memberIds: ["a", "b"],
    isGroup: true,
    groupId: "ab",
    prizeId: "unit",
    venue: "osaka",
  },
];
const shock = (over = {}) => ({
  id: "demand",
  start: 10,
  end: 20,
  multiplier: 5,
  mode: "growth",
  targets: { memberIds: ["a"] },
  ...over,
});
function config(shocks = []) {
  return {
    durationMinutes: 60,
    baseEntriesPerMinute: 40,
    pools,
    traffic: [],
    demandShocks: normalizeDemandShocks(shocks, pools, 60),
  };
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

test("growth changes only targeted raw demand, with normalized shares separate from probability", () => {
  const c = config([shock()]),
    before = JSON.stringify(c),
    r = demandRates(c, 10);
  near(r.rates["a-sign-tokyo"], 50);
  near(r.rates["b-sign-tokyo"], 10);
  near(r.rates["ab-unit-osaka"], 20);
  near(r.totalRate, 80);
  near(r.shares["a-sign-tokyo"], 0.625);
  assert.equal(c.pools[0].p, 0.01);
  assert.equal(JSON.stringify(c), before);
  near(demandRates(c, 9).totalRate, 40);
  near(demandRates(c, 20).totalRate, 40);
});

test("redistribution preserves total arrivals while increasing relative targeted demand", () => {
  const r = demandRates(config([shock({ mode: "redistribute" })]), 12);
  near(r.totalRate, 40);
  near(r.rates["a-sign-tokyo"], 25);
  near(r.rates["b-sign-tokyo"], 5);
  near(r.rates["ab-unit-osaka"], 10);
  assert.equal(
    shockGrowthBound(config([shock({ mode: "redistribute" })]).demandShocks),
    1,
  );
});

test("member spread, direct groups and conjunctive dimensions select only intended pools", () => {
  const spread = demandRates(config([shock({ spreadToGroups: true })]), 10);
  near(spread.rates["ab-unit-osaka"], 100);
  const group = demandRates(
    config([shock({ targets: { groupIds: ["ab"], memberIds: ["a"] } })]),
    10,
  );
  near(group.rates["a-sign-tokyo"], 10);
  near(group.rates["ab-unit-osaka"], 100);
  const restricted = demandRates(
    config([
      shock({
        spreadToGroups: true,
        targets: { memberIds: ["a"], prizeIds: ["sign"], venues: ["tokyo"] },
      }),
    ]),
    10,
  );
  near(restricted.rates["ab-unit-osaka"], 20);
  assert.throws(
    () =>
      config([shock({ targets: { memberIds: ["a"], venues: ["missing"] } })]),
    /matches no/,
  );
});

test("growth then redistribution then pool-specific follow are independent layers", () => {
  const c = config([
    shock({ multiplier: 2 }),
    shock({
      id: "reallocation",
      mode: "redistribute",
      multiplier: 3,
      targets: { memberIds: ["b"] },
    }),
  ]);
  const r = demandRates(c, 10, { "b-sign-tokyo": 2 });
  near(r.preFollowTotalRate, 50);
  near(r.rates["a-sign-tokyo"], 100 / 7);
  near(r.rates["b-sign-tokyo"], 300 / 7);
  near(r.rates["ab-unit-osaka"], 100 / 7);
  near(r.totalRate, 500 / 7);
  near(
    Object.values(r.shares).reduce((a, b) => a + b, 0),
    1,
  );
  assert.equal(r.followMultipliers["a-sign-tokyo"], 1);
});

test("overlaps multiply explicitly, reject excessive amplification and keep evidence unchanged", () => {
  const raw = [
      shock({
        multiplier: 5,
        source: {
          title: "Unconfirmed scenario",
          evidenceStatus: "assumption",
          notes: "Not a factual claim",
        },
      }),
      shock({ id: "second", multiplier: 4 }),
    ],
    saved = JSON.stringify(raw),
    c = config(raw);
  near(demandRates(c, 10).rates["a-sign-tokyo"], 200);
  assert.equal(shockGrowthBound(c.demandShocks), 20);
  assert.equal(demandGrowthBound(c.demandShocks), 20);
  assert.equal(JSON.stringify(raw), saved);
  assert.equal(c.demandShocks[0].source.evidenceStatus, "assumption");
  assert.equal(c.demandShocks[0].source.notes, "Not a factual claim");
  assert.throws(
    () =>
      config([
        shock({ multiplier: 11 }),
        shock({ id: "second", multiplier: 10 }),
      ]),
    /exceed 100/,
  );
  assert.throws(
    () => config([shock({ multiplier: 101 })]),
    /Invalid demand multiplier/,
  );
  assert.throws(() => config([shock({ targets: {} })]), /at least one/);
  assert.throws(
    () => config([shock({ source: { url: "javascript:alert(1)" } })]),
    /URL/,
  );
});

test("disabled shocks, zero traffic and missing optional metadata are stable", () => {
  near(demandRates(config([shock({ enabled: false })]), 12).totalRate, 40);
  const c = config([shock()]);
  c.traffic = [{ start: 0, end: 60, multiplier: 0 }];
  near(demandRates(c, 12).totalRate, 0);
  const plain = [{ id: "p", weight: 1, p: 0.1 }],
    shocks = normalizeDemandShocks(
      [{ targets: { poolIds: ["p"] }, multiplier: 2 }],
      plain,
      60,
    );
  const r = demandRates(
    {
      durationMinutes: 60,
      baseEntriesPerMinute: 3,
      pools: plain,
      demandShocks: shocks,
    },
    0,
  );
  near(r.totalRate, 6);
  assert.throws(
    () =>
      demandRates(
        config([
          shock({
            mode: "redistribute",
            multiplier: 0,
            targets: { poolIds: pools.map((p) => p.id) },
          }),
        ]),
        12,
      ),
    /cannot zero/,
  );
});

test("event occurrence metadata is preserved separately from influence start and end", () => {
  const a = config([shock({ occurredAt: "2026-10-01T13:30+09:00" })]);
  assert.equal(a.demandShocks[0].occurredAt, "2026-10-01T13:30+09:00");
  const b = config([shock({ occurredAt: "2026-11-28" })]);
  assert.deepEqual(demandRates(a, 12), demandRates(b, 12));
  assert.equal(
    normalizeDemandShocks(a.demandShocks, pools, 60)[0].occurredAt,
    a.demandShocks[0].occurredAt,
  );
  assert.equal(config([shock()]).demandShocks[0].occurredAt, null);
  assert.throws(
    () => config([shock({ occurredAt: "2026-02-30" })]),
    /occurrence date/,
  );
  assert.throws(
    () => config([shock({ occurredAt: "2026-11-28T24:00" })]),
    /occurrence date/,
  );
});

test("pool-aware workload bounds respect disjoint times and members without missing overlaps", () => {
  const disjointTime = config([
    shock({ start: 0, end: 10, multiplier: 10 }),
    shock({ id: "later", start: 10, end: 20, multiplier: 10 }),
  ]);
  assert.equal(shockGrowthBound(disjointTime.demandShocks), 100);
  assert.equal(shockGrowthBound(disjointTime.demandShocks, pools), 10);
  const disjointTargets = config([
    shock({ multiplier: 5 }),
    shock({ id: "other", multiplier: 4, targets: { memberIds: ["b"] } }),
  ]);
  assert.equal(shockGrowthBound(disjointTargets.demandShocks, pools), 5);
  const overlapping = config([
    shock({ multiplier: 5 }),
    shock({ id: "same", multiplier: 4 }),
  ]);
  assert.equal(shockGrowthBound(overlapping.demandShocks, pools), 20);
  for (const c of [disjointTime, disjointTargets, overlapping])
    for (let minute = 0; minute < 60; minute++)
      assert.ok(
        demandRates(c, minute).totalRate <=
          40 * shockGrowthBound(c.demandShocks, pools) + 1e-10,
      );
});
