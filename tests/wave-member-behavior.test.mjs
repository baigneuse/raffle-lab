import test from "node:test";
import assert from "node:assert/strict";
import { demandRates } from "../dist/wave-demand.js";
import {
  normalizeMemberBehavior,
  createMemberBehaviorState,
  memberBehaviorOnReport,
  advanceMemberBehavior,
  memberBehaviorRates,
  nextMemberBehaviorBoundary,
  memberBehaviorGrowthBound,
} from "../dist/wave-member-behavior.js";

const pools = [
  { id: "a-east", memberIds: ["a"], prizeId: "touch", venue: "east", weight: 1, p: 0.02 },
  { id: "b-east", memberIds: ["b"], prizeId: "touch", venue: "east", weight: 1, p: 0.03 },
  { id: "c-west", memberIds: ["c"], prizeId: "sign", venue: "west", weight: 1, p: 0.05 },
];
const plan = (extra = {}) => ({ id: "transfer", start: 0, end: 10, mode: "redistribute", fraction: 0.5,
  from: { memberIds: ["a"] }, to: { memberIds: ["b"] }, ...extra });
const rule = (extra = {}) => ({ id: "follow", source: { memberIds: ["a"] }, from: { memberIds: ["c"] },
  to: { memberIds: ["b"] }, mode: "redistribute", fractionPerReport: 0.1, maxFraction: 0.5,
  delaySeconds: 10, durationSeconds: 30, ...extra });
function setup(behavior = {}, poolList = pools, rate = 90) {
  const config = { durationMinutes: 10, pools: structuredClone(poolList), baseEntriesPerMinute: rate,
    traffic: [], demandShocks: [], memberWave: { enabled: true, herdingEnabled: true,
      behavior: normalizeMemberBehavior({ enabled: true, ...behavior }, poolList, 10) } };
  return { config, state: createMemberBehaviorState(config.memberWave.behavior) };
}
function rates(config, state, second = 0) {
  return memberBehaviorRates(config, second, demandRates(config, Math.floor(second / 60)), state);
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);

test("member redistribution conserves entry volume while explicit growth adds volume without changing lottery p", () => {
  const redistribution = setup({ plans: [plan()] });
  const probabilities = redistribution.config.pools.map((pool) => pool.p);
  const moved = rates(redistribution.config, redistribution.state);
  assert.deepEqual(moved.rates, { "a-east": 15, "b-east": 45, "c-west": 30 });
  near(moved.totalRate, 90); near(moved.memberBehavior.transferredRate, 15);
  assert.equal(moved.memberBehavior.reportFollowRate, 0);
  assert.equal(moved.memberBehavior.plannedDemandRate, 15);
  const growth = setup({ plans: [plan({ mode: "growth" })] });
  const grown = rates(growth.config, growth.state);
  assert.deepEqual(grown.rates, { "a-east": 30, "b-east": 45, "c-west": 30 });
  near(grown.totalRate, 105); near(grown.memberBehavior.growthRate, 15);
  assert.deepEqual(redistribution.config.pools.map((pool) => pool.p), probabilities);
});

test("member popularity changes shares with total volume conserved and group weighting is explicit", () => {
  const group = { id: "ab", memberIds: ["a", "b"], isGroup: true, groupId: "unit-ab", weight: 1, p: 0.1 };
  const individual = pools.slice(0, 2);
  const split = setup({ baseMemberWeights: { a: 3, b: 1 }, groupAttribution: "split" }, [...individual, group]);
  const demand = rates(split.config, split.state);
  near(demand.rates["a-east"], 45); near(demand.rates["b-east"], 15); near(demand.rates.ab, 30);
  near(demand.totalRate, 90);
  const separate = setup({ baseMemberWeights: { a: 3, b: 1 }, groupAttribution: "separate" }, [...individual, group]);
  const isolated = rates(separate.config, separate.state);
  near(isolated.rates["a-east"], 54); near(isolated.rates["b-east"], 18); near(isolated.rates.ab, 18);
});

test("report response uses only published reports, honors delay and expires without remembering unbounded history", () => {
  const { config, state } = setup({ followRules: [rule()] });
  assert.deepEqual(rates(config, state).rates, { "a-east": 30, "b-east": 30, "c-west": 30 });
  assert.deepEqual(memberBehaviorOnReport(config, state, 20, "a-east", 2), [30, 60]);
  advanceMemberBehavior(state, 29);
  assert.equal(rates(config, state, 29).memberBehavior.reportFollowRate, 0);
  advanceMemberBehavior(state, 30);
  const active = rates(config, state, 30);
  assert.deepEqual(active.rates, { "a-east": 30, "b-east": 36, "c-west": 24 });
  near(active.memberBehavior.reportFollowRate, 6);
  assert.equal(active.memberBehavior.reportFollowRates["b-east"], 6);
  assert.equal(active.memberBehavior.plannedDemandRate, 0);
  advanceMemberBehavior(state, 60);
  assert.deepEqual(rates(config, state, 60).rates, { "a-east": 30, "b-east": 30, "c-west": 30 });
  assert.deepEqual(state.changes, {}); assert.equal(state.active.follow, 0);
});

test("zero follow delay starts in the next second and repeated reports are capped rather than recursively applied", () => {
  const { config, state } = setup({ followRules: [rule({ delaySeconds: 0 })] });
  memberBehaviorOnReport(config, state, 0, "a-east", 1000);
  advanceMemberBehavior(state, 0);
  near(rates(config, state).totalRate, 90);
  assert.equal(rates(config, state).memberBehavior.reportFollowRate, 0);
  advanceMemberBehavior(state, 1);
  const demand = rates(config, state, 1);
  assert.equal(demand.memberBehavior.effects[0].fraction, 0.5);
  assert.equal(demand.memberBehavior.reportFollowRate, 15);
  assert.equal(state.active.follow, 1000);
});

test("a group report is fractionally attributed to its members and separate-group mode avoids automatic spillover", () => {
  const group = { id: "ab", memberIds: ["a", "b"], isGroup: true, groupId: "unit-ab", weight: 1, p: 0.1 };
  const followRules = [
    rule({ id: "a", source: { memberIds: ["a"], includeGroups: true } }),
    rule({ id: "b", source: { memberIds: ["b"], includeGroups: true } }),
    rule({ id: "both", source: { memberIds: ["a", "b"], includeGroups: true } }),
    rule({ id: "explicit", source: { groupIds: ["unit-ab"] } }),
  ];
  const split = setup({ followRules }, [...pools, group]);
  memberBehaviorOnReport(split.config, split.state, 0, "ab", 4);
  advanceMemberBehavior(split.state, 10);
  assert.equal(split.state.active.a, 2); assert.equal(split.state.active.b, 2);
  assert.equal(split.state.active.both, 4); assert.equal(split.state.active.explicit, 4);
  const separate = setup({ groupAttribution: "separate", followRules }, [...pools, group]);
  memberBehaviorOnReport(separate.config, separate.state, 0, "ab", 4);
  advanceMemberBehavior(separate.state, 10);
  assert.equal(separate.state.active.a, 0); assert.equal(separate.state.active.b, 0);
  assert.equal(separate.state.active.both, 0); assert.equal(separate.state.active.explicit, 4);
});

test("group inheritance opt-in and prize/venue selectors restrict transfer destinations", () => {
  const list = [...pools, { ...pools[1], id: "b-west", venue: "west" },
    { id: "ab", memberIds: ["a", "b"], isGroup: true, groupId: "unit-ab", prizeId: "touch", venue: "east", weight: 1 }];
  const simple = setup({ plans: [plan({ to: { memberIds: ["b"], venues: ["west"], prizeIds: ["touch"] } })] }, list, 100);
  const output = rates(simple.config, simple.state);
  near(output.rates["b-west"], 30); near(output.rates["b-east"], 20); near(output.rates.ab, 20);
  const related = setup({ plans: [plan({ to: { memberIds: ["b"], venues: ["east"], includeGroups: true } })] }, list, 100);
  const inherited = rates(related.config, related.state);
  near(inherited.rates["b-east"], 20 + 20 / 3); near(inherited.rates.ab, 20 + 10 / 3);
});

test("overlapping transfers share donor limits simultaneously and are independent of configured row order", () => {
  const first = plan({ id: "to-b", fraction: 0.9 });
  const second = plan({ id: "to-c", fraction: 0.9, to: { memberIds: ["c"] } });
  const a = setup({ plans: [first, second] }); const b = setup({ plans: [second, first] });
  const left = rates(a.config, a.state); const right = rates(b.config, b.state);
  assert.deepEqual(left.rates, right.rates);
  near(left.rates["a-east"], 0); near(left.rates["b-east"], 45); near(left.rates["c-west"], 45);
  near(left.totalRate, 90); near(left.memberBehavior.transferredRate, 30);
  assert.ok(Object.values(left.rates).every((value) => value >= 0));
});

test("transfer totals exclude self-allocation and distinguish exogenous plans from endogenous follow-on demand", () => {
  const { config, state } = setup({
    plans: [plan({ from: {}, fraction: 0.5 })],
    followRules: [rule({ from: {}, to: { memberIds: ["b"] }, fractionPerReport: 0.5 })],
  }, pools.slice(0, 2), 100);
  memberBehaviorOnReport(config, state, 0, "a-east", 1); advanceMemberBehavior(state, 10);
  const output = rates(config, state, 10);
  near(output.totalRate, 100);
  near(output.memberBehavior.transferredRate, 50);
  near(output.memberBehavior.plannedDemandRate, 25);
  near(output.memberBehavior.reportFollowRate, 25);
  assert.deepEqual(output.rates, { "a-east": 0, "b-east": 100 });
});

test("schedule boundaries are half-open and demand transfer is not a forced winner schedule", () => {
  const { config, state } = setup({ plans: [plan({ start: 2, end: 3 })], followRules: [rule()] });
  assert.equal(nextMemberBehaviorBoundary(config.memberWave.behavior, state, 0), 120);
  assert.equal(rates(config, state, 119).memberBehavior.effects.length, 0);
  assert.equal(rates(config, state, 120).memberBehavior.effects[0].origin, "plan");
  assert.equal(rates(config, state, 180).memberBehavior.effects.length, 0);
  assert.deepEqual(config.pools.map((p) => p.p), [0.02, 0.03, 0.05]);
  assert.ok(!Object.hasOwn(state, "wins"));
});

test("missing targets do not destroy demand and disabled behavior leaves existing demand objects unchanged", () => {
  const { config, state } = setup({ plans: [plan({ to: { memberIds: ["unknown"] } })] });
  const input = demandRates(config, 0);
  assert.deepEqual(rates(config, state).rates, input.rates);
  config.memberWave.behavior.enabled = false;
  assert.equal(memberBehaviorRates(config, 0, input, state), input);
  assert.deepEqual(memberBehaviorOnReport(config, state, 0, "a-east", 1), []);
});

test("ablation switches preserve baseline popularity and separately disable exogenous plans or report feedback", () => {
  const { config, state } = setup({ baseMemberWeights: { a: 3, b: 1, c: 1 },
    plans: [plan({ mode: "growth" })], followRules: [rule({ mode: "growth" })] });
  memberBehaviorOnReport(config, state, 0, "a-east", 2); advanceMemberBehavior(state, 10);
  const mixed = rates(config, state, 10);
  config.memberWave.herdingEnabled = false;
  const noHerding = rates(config, state, 10);
  assert.deepEqual(noHerding.memberBehavior.weightedRates, mixed.memberBehavior.weightedRates);
  assert.equal(noHerding.memberBehavior.reportFollowRate, 0);
  assert.ok(noHerding.memberBehavior.plannedDemandRate > 0);
  assert.equal(memberBehaviorGrowthBound(config.memberWave.behavior, config.memberWave), 1.5);
  assert.deepEqual(memberBehaviorOnReport(config, state, 10, "a-east", 1), []);
  config.memberWave.herdingEnabled = true;
  config.memberWave.demandEnabled = false;
  const noPlans = rates(config, state, 10);
  assert.deepEqual(noPlans.memberBehavior.weightedRates, mixed.memberBehavior.weightedRates);
  assert.equal(noPlans.memberBehavior.plannedDemandRate, 0);
  assert.ok(noPlans.memberBehavior.reportFollowRate > 0);
  assert.equal(memberBehaviorGrowthBound(config.memberWave.behavior, config.memberWave), 1.5);
  config.memberWave.herdingEnabled = false;
  const baseline = rates(config, state, 10);
  assert.deepEqual(baseline.rates, { "a-east": 54, "b-east": 18, "c-west": 18 });
  assert.equal(baseline.totalRate, 90);
  assert.equal(memberBehaviorGrowthBound(config.memberWave.behavior, config.memberWave), 1);
});

test("normalization and growth budgets reject invalid fractions and report source metadata", () => {
  assert.throws(() => setup({ plans: [plan({ fraction: 2 })] }), /fraction/);
  assert.throws(() => setup({ plans: [plan({ from: { memberId: "a" } })] }), /selector field/);
  assert.throws(() => setup({ followRules: [rule({ source: {} })] }), /requires a target/);
  assert.throws(() => setup({ plans: [plan(), plan()] }), /Duplicate/);
  assert.throws(() => setup({ baseMemberWeights: JSON.parse('{"__proto__":2}') }), /ID/);
  const { config, state } = setup({ plans: [plan({ mode: "growth" })], followRules: [rule({ mode: "growth" })] });
  assert.equal(memberBehaviorGrowthBound(config.memberWave.behavior), 2);
  assert.throws(() => memberBehaviorOnReport(config, state, 0, "a-east", -1), /report count/);
});
