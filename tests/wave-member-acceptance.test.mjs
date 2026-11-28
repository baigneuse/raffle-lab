import test from "node:test";
import assert from "node:assert/strict";
import suiatsu from "../dist/suiatsu.js";
import { poolWaveConfig } from "../dist/wave-presets.js";
import { createWave, advanceWaveSeconds, manualWaveDraw, replayWave, normalizeWaveConfig } from "../dist/wave-engine.js";
import { memberPoolPolicy } from "../dist/wave-member-rules.js";
import { demandRates } from "../dist/wave-demand.js";
import { memberBehaviorRates } from "../dist/wave-member-behavior.js";
import { runMemberComparison, memberComparisonCandidates } from "../dist/wave-member-analysis.js";

const pool = (id, memberIds, extra = {}) => ({ id, label: id, memberIds, isGroup: memberIds.length > 1,
  groupId: memberIds.length > 1 ? id : "", prizeId: "touch", venue: "east", p: 0.1, capacity: 1000, weight: 1, ...extra });
const rule = (extra) => ({ id: "rule", kind: "probability", scope: "member", targetIds: ["A"],
  venues: [], prizeIds: [], start: 1, end: 3, groupMode: "individual", groupWeight: 0.5,
  priority: 0, multiplier: 3, amountMode: "count", amount: 2, rollover: false, ...extra });
const config = (extra = {}) => ({ eventId: "acceptance", startDateTime: "2026-11-28T14:59", utcOffsetMinutes: 540,
  durationMinutes: 5, model: "A", baseEntriesPerMinute: 0, reportProbability: 0,
  reportDelayMin: 0, reportDelayMax: 0,
  pools: [pool("a-east", ["A"]), pool("a-west", ["A"], { venue: "west" }), pool("b-east", ["B"])],
  memberWave: { enabled: true, releaseEnabled: false, probabilityEnabled: true, demandEnabled: false,
    herdingEnabled: false, combination: "max", rules: [] }, ...extra });
const conserved = (state) => {
  for (const p of state.config.pools) {
    const x = state.pools[p.id];
    assert.equal(x.wins + x.available + x.unreleased + x.discarded, p.capacity, p.id);
    assert.equal(x.remaining, x.available + x.unreleased, p.id);
    assert.ok(x.wins <= p.capacity && x.available >= 0 && x.unreleased >= 0, p.id);
  }
};

test("member acceptance: SUIATSU's 53 configured pools inherit individual member windows and venue overrides", () => {
  const c = config({ pools: suiatsu.pools.map(p => ({ ...poolWaveConfig(suiatsu, p, {}, 5), p: 0.02 })) });
  const east = suiatsu.pools.find(p => p.member === "Lee Know" && p.prizeId === "hi-touch" && p.id.endsWith("kanto"));
  const west = suiatsu.pools.find(p => p.member === "Lee Know" && p.prizeId === "hi-touch" && p.id.endsWith("kansai"));
  const group = suiatsu.pools.find(p => p.isGroup && p.memberIds.includes("Lee Know"));
  c.memberWave.rules = [rule({ targetIds: ["Lee Know"] }), rule({ id: "east-override", scope: "pool", targetIds: [east.id], multiplier: 5 })];
  let s = advanceWaveSeconds(createWave(c, "members-real-data"), 60);
  assert.equal(s.config.pools.length, 53);
  for (const [id, expected] of [[east.id, 0.1], [west.id, 0.06], [group.id, 0.02]]) {
    s = manualWaveDraw(s, id, { advanceSeconds: 0 });
    const h = s.manual.history.at(-1);
    assert.ok(Math.abs(h.effectiveP - expected) < 1e-12);
    assert.equal(h.memberPolicy.configuredP, h.effectiveP);
  }
  s = advanceWaveSeconds(s, 120);
  s = manualWaveDraw(s, east.id, { advanceSeconds: 0 });
  assert.equal(s.manual.history.at(-1).effectiveP, 0.02);
  assert.ok(replayWave(s).valid);
  conserved(s);
});

test("member acceptance: arbitrary group membership uses explicit max, mean, priority and weighted inheritance", () => {
  const members = [pool("artist-x", ["X"]), pool("artist-y", ["Y"]), pool("duo", ["X", "Y"])];
  const r = [rule({ id: "x", targetIds: ["X"], groupMode: "all", multiplier: 3, priority: 8 }),
    rule({ id: "y", targetIds: ["Y"], groupMode: "all", multiplier: 4, priority: 1 })];
  for (const [combination, expected] of [["max", 0.4], ["mean", 0.35], ["priority", 0.3]]) {
    const c = normalizeWaveConfig(config({ pools: members, memberWave: { ...config().memberWave, combination, rules: r } }));
    assert.ok(Math.abs(memberPoolPolicy(c, c.pools[2], 1).configuredP - expected) < 1e-12);
  }
  const weighted = normalizeWaveConfig(config({ pools: members, memberWave: { ...config().memberWave,
    rules: [rule({ targetIds: ["X"], groupMode: "weighted", groupWeight: 0.5 })] } }));
  assert.ok(Math.abs(memberPoolPolicy(weighted, weighted.pools[0], 1).configuredP - 0.3) < 1e-12);
  assert.equal(memberPoolPolicy(weighted, weighted.pools[2], 1).configuredP, 0.2);
  const capped = normalizeWaveConfig({ ...weighted, pools: weighted.pools.map(p => ({ ...p, p: 0.9 })) });
  assert.equal(memberPoolPolicy(capped, capped.pools[2], 1).configuredP, 1);
});

test("member acceptance: separate member release lots expire or roll over without reusing the same capacity", () => {
  const c = config({ pools: [pool("a-east", ["A"], { p: 1, capacity: 4 }), pool("b-east", ["B"], { p: 1, capacity: 4 })] });
  c.memberWave = { ...c.memberWave, releaseEnabled: true, probabilityEnabled: false, rules: [
    rule({ id: "early", kind: "release", start: 1, end: 2, amount: 2, rollover: false }),
    rule({ id: "later", kind: "release", start: 3, end: 4, amount: 2, rollover: true }),
  ] };
  let s = createWave(c, "release-lots");
  assert.equal(s.pools["a-east"].available, 0);
  assert.equal(s.pools["b-east"].available, 4, "untargeted inventory is independent");
  s = advanceWaveSeconds(s, 60);
  s = manualWaveDraw(s, "a-east", { advanceSeconds: 0 });
  s = advanceWaveSeconds(s, 60);
  assert.equal(s.pools["a-east"].wins, 1);
  assert.equal(s.pools["a-east"].discarded, 1);
  assert.equal(s.pools["a-east"].unreleased, 2);
  s = advanceWaveSeconds(s, 120);
  assert.equal(s.pools["a-east"].available, 2, "carried lot stays available beyond its window");
  for (let i = 0; i < 3; i++) s = manualWaveDraw(s, "a-east", { advanceSeconds: 0 });
  assert.equal(s.pools["a-east"].wins, 3);
  assert.equal(s.manual.losses, 1);
  conserved(s);
  assert.ok(replayWave(s).valid);
  const overlapping = config({ pools: [pool("duo", ["A", "B"], { capacity: 4 })], memberWave: {
    ...c.memberWave, rules: [rule({ id: "a", kind: "release", groupMode: "all", amount: 3 }),
      rule({ id: "b", kind: "release", targetIds: ["B"], groupMode: "all", amount: 3 })],
  } });
  assert.throws(() => createWave(overlapping, "over-allocation"), /capacity|cap|exceed/i);
});

test("member acceptance: venue-specific release schedules override the shared member timetable", () => {
  const c = config({ pools: config().pools.map(p => ({ ...p, capacity: 4 })) });
  c.memberWave = { ...c.memberWave, releaseEnabled: true, probabilityEnabled: false, rules: [
    rule({ id: "shared", kind: "release", amount: 2, start: 1, end: 3, rollover: true }),
    rule({ id: "west", kind: "release", amount: 4, venues: ["west"], start: 2, end: 3, rollover: true }),
  ] };
  let s = advanceWaveSeconds(createWave(c, "venues"), 60);
  assert.equal(s.pools["a-east"].available, 2);
  assert.equal(s.pools["a-west"].available, 0);
  s = advanceWaveSeconds(s, 60);
  assert.equal(s.pools["a-west"].available, 4);
  assert.equal(s.pools["a-west"].unreleased, 0);
  conserved(s);
});

test("member acceptance: a published report triggers delayed demand transfer but cannot change the fixed win threshold", () => {
  const c = config({ pools: [pool("a", ["A"], { p: 1 }), pool("b", ["B"], { p: 0.2 })], baseEntriesPerMinute: 60,
    reportProbability: 1, reportDelayMin: 1, reportDelayMax: 1 });
  c.memberWave = { ...c.memberWave, probabilityEnabled: false, herdingEnabled: true, behavior: {
    enabled: true, followRules: [{ id: "a-to-b", source: { memberIds: ["A"] }, from: {}, to: { memberIds: ["B"] },
      mode: "redistribute", fractionPerReport: 0.5, maxFraction: 0.5, delaySeconds: 10, durationSeconds: 20 }],
  } };
  let s = manualWaveDraw(createWave(c, "visible-feedback"), "a", { advanceSeconds: 0 });
  s = advanceWaveSeconds(s, 69);
  const before = memberBehaviorRates(s.config, s.nowSeconds, demandRates(s.config, 1), s.memberBehavior);
  assert.equal(before.rates.b, 30, "unpublished or not-yet-active feedback cannot change demand");
  s = advanceWaveSeconds(s, 1);
  const after = memberBehaviorRates(s.config, s.nowSeconds, demandRates(s.config, 1), s.memberBehavior);
  assert.equal(after.totalRate, before.totalRate);
  assert.ok(after.rates.b > before.rates.b);
  s = manualWaveDraw(s, "b", { advanceSeconds: 0 });
  assert.equal(s.manual.history.at(-1).effectiveP, 0.2);
  assert.equal(s.config.pools[1].p, 0.2);
  assert.ok(replayWave(s).valid);
});

test("member acceptance: a thousand random-baseline trials can match a member rotation, but are never forced to", () => {
  const c = config({ durationMinutes: 3, pools: [pool("a", ["A"], { p: 0.3 }), pool("b", ["B"], { p: 0.3 }), pool("c", ["C"], { p: 0.3 })],
    baseEntriesPerMinute: 60, reportProbability: 1, reportDelayMin: 0, reportDelayMax: 0 });
  const options = { trials: 1000, seed: "random-rotation-acceptance", scenarios: ["random"], pattern: {
    strictLead: true, windows: ["A", "B", "C"].map((memberId, start) => ({ memberId, start, end: start + 1, minReports: 1, minShare: 0 })),
  } };
  const a = runMemberComparison(c, options);
  const b = runMemberComparison(c, options);
  assert.deepEqual(a, b);
  const result = a.models[0];
  assert.equal(result.trials, 1000);
  assert.ok(result.matched > 0 && result.matched < 1000, JSON.stringify(result));
  assert.ok(result.interval.low <= result.frequency && result.frequency <= result.interval.high);
});

test("member acceptance: independent demand and following switches preserve the same baseline popularity", () => {
  const c = config({ pools: [pool("a", ["A"], { p: 0 }), pool("b", ["B"], { p: 0 })], baseEntriesPerMinute: 60 });
  c.memberWave = { ...c.memberWave, probabilityEnabled: false, demandEnabled: true, herdingEnabled: false,
    behavior: { enabled: true, baseMemberWeights: { A: 3, B: 1 }, plans: [
      { id: "planned-transfer", start: 0, end: 4, mode: "redistribute", fraction: 0.5,
        from: { memberIds: ["A"] }, to: { memberIds: ["B"] } },
    ] } };
  const activePlan = advanceWaveSeconds(createWave(c, "independent-switches"), 1);
  assert.equal(activePlan.series[0].pools.a.expectedEntries, 22.5);
  assert.equal(activePlan.series[0].pools.b.expectedEntries, 37.5);
  for (const herdingEnabled of [false, true]) {
    const withoutPlan = advanceWaveSeconds(createWave({ ...c,
      memberWave: { ...c.memberWave, demandEnabled: false, herdingEnabled },
    }, "independent-switches"), 1);
    assert.equal(withoutPlan.series[0].pools.a.expectedEntries, 45);
    assert.equal(withoutPlan.series[0].pools.b.expectedEntries, 15);
  }
  const random = memberComparisonCandidates(c, { scenarios: ["random"] })[0].config;
  const baseline = advanceWaveSeconds(createWave(random, "independent-switches"), 1);
  assert.equal(baseline.series[0].pools.a.expectedEntries, 45);
  assert.equal(baseline.series[0].pools.b.expectedEntries, 15);
});
