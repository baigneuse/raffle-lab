import test from 'node:test';
import assert from 'node:assert/strict';
import { createWave, inspectWaveDemand, inspectWavePool, runWaveStatePlan, normalizeWaveConfig } from '../dist/wave-engine.js';
import { planComparison, runComparison, runSensitivity, ExperimentCancelledError } from '../dist/wave-experiments.js';
import { memberComparisonCandidates, runMemberComparison, runMemberComparisonAsync, runMemberSensitivityAsync } from '../dist/wave-member-analysis.js';
import { memberBehaviorGrowthBound } from '../dist/wave-member-behavior.js';
import { entryComparisonCandidates, runEntryComparison } from '../dist/wave-entry-analysis.js';
import { captureTimingSnapshot, runTimingComparisonAsync, estimateRunRarityAsync } from '../dist/wave-trace-analysis.js';

const fixture = (extra = {}) => ({
  eventId: 'permanent-demand-study', model: 'A', durationMinutes: 30,
  baseEntriesPerMinute: 12, traffic: [], demandShocks: [],
  reportProbability: 0, reportDelayMin: 0, reportDelayMax: 0,
  follow: { enabled: false, maxMultiplier: 1 },
  pools: [
    { id: 'a-east', memberIds: ['a'], venue: 'east', prizeId: 'touch', p: .25, capacity: 100000, weight: 1, releases: [{ minute: 0, amount: 100000 }] },
    { id: 'b-west', memberIds: ['b'], venue: 'west', prizeId: 'touch', p: .25, capacity: 100000, weight: 1, releases: [{ minute: 0, amount: 100000 }] },
  ],
  baselineDemand: { enabled: true, mode: 'redistribute', memberWeights: { a: 3, b: 1 } },
  memberWave: { enabled: true, releaseEnabled: false, probabilityEnabled: false, demandEnabled: true, herdingEnabled: true,
    rules: [], behavior: { enabled: true, baseMemberWeights: { a: 1, b: 9 }, plans: [], followRules: [] } },
  ...extra,
});
const pattern = { windows: [{ memberId: 'a', start: 0, end: 1 }, { memberId: 'b', start: 1, end: 2 }] };
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);
const assertBaseline = candidate => {
  const state = createWave(candidate, 'same-baseline');
  const demand = inspectWaveDemand(state);
  close(demand.rates['a-east'], 9);
  close(demand.rates['b-west'], 3);
  close(demand.totalRate, 12);
  assert.deepEqual(candidate.baselineDemand, state.config.baselineDemand);
};
const large = () => fixture({
  baseEntriesPerMinute: 100,
  baselineDemand: { enabled: true, mode: 'growth', memberWeights: { a: 10, b: 10 } },
});

test('permanent baseline survives original model and shock comparisons even when Member Wave is excluded', () => {
  const raw = fixture();
  for (const options of [{ models: ['A', 'B', 'C', 'D'] }, { scenarios: ['demand-only', 'probability-only', 'combined'] }]) {
    const plan = planComparison(raw, { ...options, trials: 1 });
    for (const { config } of plan.candidates) {
      assert.equal(config.memberWave.enabled, false);
      assertBaseline(config);
      assert.deepEqual(config.pools.map(pool => pool.p), [.25, .25]);
    }
  }
});

test('all member rotations and ablations retain one common permanent baseline, without legacy double weighting', () => {
  const raw = fixture();
  const before = structuredClone(raw);
  const candidates = memberComparisonCandidates(raw, { ablations: true });
  assert.equal(candidates.length, 9);
  for (const { config } of candidates) {
    assertBaseline(config);
    assert.equal(inspectWavePool(createWave(config, 'fixed-p'), 'a-east').effectiveP, .25);
  }
  assert.deepEqual(raw, before);
  const result = runMemberComparison(raw, { trials: 2, seed: 'common-baseline', pattern });
  assert.equal(result.models.length, 4);
  for (const row of result.models) {
    assert.deepEqual(row.totals, result.models[0].totals);
    assert.deepEqual(row.sample.totals.a.probabilityRange, { min: .25, max: .25 });
    assert.deepEqual(row.sample.totals.b.probabilityRange, { min: .25, max: .25 });
  }
});

test('all entry-time mechanisms keep baseline allocation; only the explicit probability hypothesis changes p', () => {
  const candidates = entryComparisonCandidates(fixture(), { poolId: 'a-east' });
  assert.equal(candidates.length, 3);
  for (const { id, config } of candidates) {
    assertBaseline(config);
    const state = createWave(config, 'entry-baseline');
    close(inspectWavePool(state, 'a-east').effectiveP, id === 'multiplier-follow' ? .75 : .25);
    close(inspectWavePool(state, 'b-west').effectiveP, .25);
  }
});

test('simulation comparisons use baseline-weighted entry shares without multiplying the fixed win probability', () => {
  const config = fixture({ baseEntriesPerMinute: 100 });
  const result = runComparison(config, { trials: 20, models: ['A'], seed: 'baseline-convergence' }).models[0];
  assert.ok(result.totals.entries > 55000);
  assert.ok(Math.abs(result.pools['a-east'].totals.share - .75) < .01);
  assert.ok(Math.abs(result.pools['a-east'].totals.rate - .25) < .01);
  assert.ok(Math.abs(result.pools['b-west'].totals.rate - .25) < .015);
});

test('baseline growth is included in model and member repetition budgets before work begins', () => {
  const config = large();
  const plain = { ...config, baselineDemand: { ...config.baselineDemand, mode: 'redistribute' } };
  assert.equal(planComparison(plain, { trials: 10000, models: ['A'] }).expectedEntries, 30000000);
  assert.equal(planComparison(config, { trials: 1, models: ['A'] }).expectedEntries, 30000);
  assert.throws(() => planComparison(config, { trials: 10000, models: ['A'] }), /planned-entry budget.*nothing was downsampled/);
  assert.throws(() => runMemberComparison(config, { trials: 10000, scenarios: ['random'], pattern }), /expected-entry budget.*no trials were silently removed/);
});

test('baseline growth is counted across the entire sensitivity grid, not only each individual row', async () => {
  const config = large();
  assert.throws(() => runSensitivity(config, { trials: 2000, models: ['A'], sensitivity: { parameter: 'reportProbability', values: [0, .5] } }), /Combined sensitivity grid exceeds the planned-entry budget/);
  await assert.rejects(runMemberSensitivityAsync(config, { trials: 2000, scenarios: ['random'], pattern, parameter: 'reportProbability', values: [0, .5] }), /budget/);
});

test('entry-time and saved-timing comparisons reject baseline growth work rather than silently reducing repetitions', async () => {
  const config = large();
  assert.throws(() => runEntryComparison(config, { trials: 10000, mechanisms: ['fixed-follow'], entryMinutes: [20], tickets: 1, intervalSeconds: 0 }), /workload budget.*no trials were silently removed/);
  const snapshot = captureTimingSnapshot(createWave(config, 'saved-weighted-world'), { poolId: 'a-east' });
  assert.deepEqual(snapshot.state.config.baselineDemand.memberWeights, { a: 10, b: 10 });
  await assert.rejects(runTimingComparisonAsync(snapshot, { trials: 10000, tickets: 2 }), /within the experiment budget/);
});

test('recorded-round rarity budgets include baseline growth while replaying the original action times', async () => {
  const state = runWaveStatePlan(createWave(large(), 'rarity-baseline'), [{ second: 660, poolId: 'a-east', tickets: 1, spacingSeconds: 0 }]);
  assert.equal(state.manual.history[0].second, 660);
  assert.equal(state.manual.history[0].effectiveP, .25);
  assert.ok(state.totalEntries > 10000);
  await assert.rejects(estimateRunRarityAsync(state, { trials: 10000 }), /within the experiment budget/);
});

const layeredGrowth = () => {
  const config = fixture({ baseEntriesPerMinute: 100 });
  config.memberWave.behavior.plans = [{ id: 'plan', mode: 'growth', to: { memberIds: ['a'] }, start: 0, end: 30, fraction: 1 }];
  config.memberWave.behavior.followRules = [{ id: 'response', mode: 'growth', source: { memberIds: ['a'] }, to: { memberIds: ['b'] }, fractionPerReport: 1, maxFraction: 1, delaySeconds: 0, durationSeconds: 120 }];
  return config;
};

test('separate planned demand and member-report growth compose to 4x; legacy same-stage growth retains its 3x bound', async () => {
  const config = layeredGrowth();
  const behavior = normalizeWaveConfig(config).memberWave.behavior;
  assert.equal(memberBehaviorGrowthBound(behavior, {}, { sequential: true }), 4);
  assert.equal(memberBehaviorGrowthBound(behavior), 3);
  assert.equal(memberBehaviorGrowthBound(behavior, { demandEnabled: false }, { sequential: true }), 2);
  assert.equal(memberBehaviorGrowthBound(behavior, { herdingEnabled: false }, { sequential: true }), 2);
  const options = { trials: 10000, scenarios: ['follow'], pattern };
  await assert.rejects(runMemberComparisonAsync(config, options), /expected-entry budget/);
  const legacy = structuredClone(config);
  delete legacy.baselineDemand;
  // Validation must preserve the historical bound; cancellation stops real work.
  await assert.rejects(runMemberComparisonAsync(legacy, options, { isCancelled: () => true }), ExperimentCancelledError);
});

test('entry, timing and rarity budgets include the sequential plan/report growth cross-term', async () => {
  const config = layeredGrowth();
  assert.throws(() => runEntryComparison(config, { trials: 10000, mechanisms: ['fixed-follow'], entryMinutes: [29], tickets: 1, intervalSeconds: 0 }), /workload budget/);
  const snapshot = captureTimingSnapshot(createWave(config, 'layered-growth'), { poolId: 'a-east' });
  await assert.rejects(runTimingComparisonAsync(snapshot, { trials: 10000, tickets: 2 }), /within the experiment budget/);
  const state = runWaveStatePlan(createWave(config, 'layered-rarity'), [{ second: 1560, poolId: 'a-east', tickets: 1, spacingSeconds: 0 }]);
  await assert.rejects(estimateRunRarityAsync(state, { trials: 10000 }), /within the experiment budget/);
});
