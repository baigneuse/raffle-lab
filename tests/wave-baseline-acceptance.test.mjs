import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWave, normalizeWaveConfig, inspectWaveDemand, advanceWaveSeconds,
  manualWaveDraw, replayWave, createWaveRunner, runWave,
} from '../dist/wave-engine.js';

const members = Array.from({ length: 8 }, (_, i) => `member-${i}`);
const pools = members.flatMap((member, index) => ['east', 'west'].map(venue => ({
  id: `${member}-${venue}`, memberIds: [member], isGroup: false,
  prizeId: index % 2 ? 'sign' : 'touch', venue, weight: 1, p: .04,
  capacity: 100000,
}))).concat(['east', 'west'].map(venue => ({
  id: `unit-${venue}`, memberIds: members.slice(0, 2), isGroup: true,
  groupId: 'unit-first-two', prizeId: 'group-touch', venue, weight: 1,
  p: .06, capacity: 100000,
})));
const fixture = (extra = {}) => ({
  eventId: 'baseline-eight-member-acceptance',
  startDateTime: '2032-04-05T18:00', utcOffsetMinutes: 540,
  durationMinutes: 10, model: 'A', baseEntriesPerMinute: 180,
  reportProbability: 0, follow: { enabled: false }, pools,
  ...extra,
});
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9,
  `${actual} != ${expected}`);
const sum = values => Object.values(values).reduce((total, value) => total + value, 0);
const conserve = state => {
  for (const pool of state.config.pools) {
    const ledger = state.pools[pool.id];
    assert.equal(ledger.wins + ledger.available + ledger.unreleased + ledger.discarded, pool.capacity);
    assert.ok(ledger.available >= 0 && ledger.wins <= pool.capacity);
  }
};

test('baseline acceptance: eight members, group overrides, venue factors and pool exceptions allocate once in both modes', () => {
  const baseline = {
    enabled: true, mode: 'growth', groupCombination: 'max',
    memberWeights: { 'member-0': 3, 'member-1': 2.8, 'member-2': 1 },
    groupWeights: { 'unit-first-two': 4 }, venueWeights: { west: .5 },
    poolWeights: { 'member-0-west': 2 },
  };
  const grown = inspectWaveDemand(createWave(fixture({ baselineDemand: baseline }), 'all-eight'));
  near(grown.rates['member-0-east'], 30);
  near(grown.rates['member-0-west'], 20);
  near(grown.rates['member-1-east'], 28);
  near(grown.rates['member-1-west'], 14);
  near(grown.rates['member-2-east'], 10);
  near(grown.rates['unit-east'], 40);
  near(grown.rates['unit-west'], 20);
  near(grown.totalRate, 242);
  const fixed = inspectWaveDemand(createWave(fixture({
    baselineDemand: { ...baseline, mode: 'redistribute' },
  }), 'all-eight'));
  near(fixed.totalRate, 180);
  for (const pool of pools) near(fixed.rates[pool.id], grown.rates[pool.id] * 180 / 242);

  const reduced = inspectWaveDemand(createWave(fixture({ baselineDemand: {
    enabled: true, mode: 'growth', groupCombination: 'none',
    memberWeights: Object.fromEntries(members.map(id => [id, .5])),
    groupWeights: { 'unit-first-two': .5 },
  } }), 'raw-reduction'));
  near(reduced.totalRate, 90);
  assert.deepEqual(reduced.rates, reduced.baselineRates);
});

test('baseline acceptance: all eight temporary member events expire without resetting permanent preferences or altering group policy', () => {
  const c = fixture({
    baselineDemand: { enabled: true, mode: 'growth', groupCombination: 'mean',
      memberWeights: Object.fromEntries(members.map((id, i) => [id, i + 1])) },
    demandShocks: members.map((id, i) => ({ id: `event-${i}`, start: 1, end: 3,
      multiplier: 2, mode: 'growth', targets: { memberIds: [id] },
      source: { evidenceStatus: 'assumption', notes: `Independent event ${i}` } })),
  });
  let world = createWave(c, 'eight-independent-events');
  const before = inspectWaveDemand(world);
  world = advanceWaveSeconds(world, 60);
  const active = inspectWaveDemand(world);
  assert.equal(world.config.demandShocks.length, 8);
  for (const id of members) for (const venue of ['east', 'west']) {
    const key = `${id}-${venue}`;
    near(active.rates[key], before.rates[key] * 2);
    near(active.baselineRates[key], before.rates[key]);
  }
  near(active.rates['unit-east'], 15);
  world = advanceWaveSeconds(world, 120);
  assert.deepEqual(inspectWaveDemand(world).rates, before.rates);
  assert.ok(world.totalEntries > 0 && world.totalWins > 0);
  assert.ok(replayWave(world).valid);
  conserve(world);
});

test('baseline acceptance: actual published reports layer following after baseline, shocks and planned transfers', () => {
  const c = fixture({ baseEntriesPerMinute: 4, reportProbability: 1,
    reportDelayMin: 0, reportDelayMax: 0,
    pools: [
      { ...pools[0], id: 'a', memberIds: ['a'], p: 1 },
      { ...pools[2], id: 'b', memberIds: ['b'], p: 0 },
    ],
    baselineDemand: { enabled: true, mode: 'redistribute', memberWeights: { a: 3 } },
    demandShocks: [{ id: 'temporary', start: 0, end: 5, multiplier: 2,
      mode: 'growth', targets: { memberIds: ['a'] } }],
    follow: { enabled: true, growthPerReport: 1, delayMinutes: 0,
      durationMinutes: 5, maxMultiplier: 2, responseCurve: { type: 'uniform' } },
    memberWave: { enabled: true, releaseEnabled: false, probabilityEnabled: false,
      demandEnabled: true, herdingEnabled: true, behavior: { enabled: true,
        baseMemberWeights: { a: 99, b: 1 },
        plans: [{ id: 'plan', start: 0, end: 5, fraction: .5,
          mode: 'redistribute', from: { memberIds: ['a'] }, to: { memberIds: ['b'] } }],
        followRules: [{ id: 'report-transfer', source: { memberIds: ['a'] },
          from: { memberIds: ['b'] }, to: { memberIds: ['a'] }, mode: 'redistribute',
          fractionPerReport: .25, maxFraction: .25, delaySeconds: 0, durationSeconds: 300 }],
      } },
  });
  let world = createWave(c, 'actual-baseline-report');
  const before = inspectWaveDemand(world);
  assert.deepEqual(before.baselineRates, { a: 3, b: 1 });
  assert.deepEqual(before.postShockRates, { a: 6, b: 1 });
  assert.deepEqual(before.postPlannedDemandRates, { a: 3, b: 4 });
  world = manualWaveDraw(world, 'a', { advanceSeconds: 1 });
  assert.equal(world.manual.history[0].outcome, true);
  assert.ok(world.totalReports >= 1);
  const after = inspectWaveDemand(world);
  assert.deepEqual(after.postFollowRates, { a: 6, b: 4 });
  assert.deepEqual(after.finalRates, { a: 7, b: 3 });
  near(after.totalRate, 10);
  assert.equal(world.config.pools[0].p, 1);
  assert.equal(world.config.pools[1].p, 0);
  assert.ok(replayWave(world).valid);
});

test('baseline acceptance: permanent weights alter real arrival counts, while fixed p and the manual RNG stream remain unchanged', () => {
  const c = fixture({ durationMinutes: 120, baseEntriesPerMinute: 400,
    pools: [
      { ...pools[0], id: 'popular', memberIds: ['popular'], p: .04 },
      { ...pools[2], id: 'other', memberIds: ['other'], p: .04 },
    ],
    baselineDemand: { enabled: true, mode: 'redistribute', memberWeights: { popular: 3 } },
  });
  const completed = runWave(c, 'long-run-baseline');
  const popular = completed.pools.popular, other = completed.pools.other;
  assert.ok(popular.entries > other.entries * 2.8 && popular.entries < other.entries * 3.2);
  for (const ledger of [popular, other]) {
    assert.ok(Math.abs(ledger.wins / ledger.entries - .04) < .008);
  }
  const unweighted = { ...c, baselineDemand: { enabled: false } };
  const weightedRunner = createWaveRunner(advanceWaveSeconds(createWave(c, 'same-manual-stream'), 300));
  const plainRunner = createWaveRunner(advanceWaveSeconds(createWave(unweighted, 'same-manual-stream'), 300));
  for (let i = 0; i < 100; i++) {
    weightedRunner.draw('popular', { advanceSeconds: 0 });
    plainRunner.draw('popular', { advanceSeconds: 0 });
  }
  const decisions = state => state.manual.history.map(row => ({ p: row.effectiveP,
    configuredP: row.configuredP, random: row.random, outcome: row.outcome, second: row.second }));
  assert.deepEqual(decisions(weightedRunner.state), decisions(plainRunner.state));
  assert.ok(weightedRunner.state.manual.history.every(row => row.effectiveP === .04));
  assert.ok(replayWave(weightedRunner.state).valid);
  conserve(completed); conserve(weightedRunner.state);
});

test('baseline acceptance: disabled explicit baseline is authoritative, while absent baseline retains old member preferences', () => {
  const c = fixture({ memberWave: { enabled: true, behavior: { enabled: true,
    baseMemberWeights: { 'member-0': 9 }, groupAttribution: 'separate' } } });
  const legacy = createWave(c, 'legacy-preferences');
  assert.equal(Object.hasOwn(legacy.config, 'baselineDemand'), false);
  near(inspectWaveDemand(legacy).rates['member-0-east'] /
    inspectWaveDemand(legacy).rates['member-1-east'], 9);
  const disabled = createWave({ ...c, baselineDemand: { enabled: false } }, 'legacy-preferences');
  for (const rate of Object.values(inspectWaveDemand(disabled).rates)) near(rate, 10);
  const explicit = createWave({ ...c, baselineDemand: { enabled: true, mode: 'redistribute',
    memberWeights: { 'member-0': 3 }, groupCombination: 'none' } }, 'legacy-preferences');
  near(inspectWaveDemand(explicit).rates['member-0-east'] /
    inspectWaveDemand(explicit).rates['member-1-east'], 3);
  assert.ok(replayWave(advanceWaveSeconds(legacy, 60)).valid);
  assert.ok(replayWave(advanceWaveSeconds(explicit, 60)).valid);
});

test('baseline acceptance: limits prevent compound amplification and deselected preferences survive round trips', () => {
  assert.throws(() => normalizeWaveConfig(fixture({ baselineDemand: { enabled: true,
    mode: 'growth', memberWeights: { 'member-0': 30 }, venueWeights: { east: 4 } } })), /baseline composed/i);
  const c = normalizeWaveConfig(fixture({ baselineDemand: { enabled: true, mode: 'growth',
    memberWeights: { 'member-0': 30, 'future-member': 2 },
    venueWeights: { east: 4 }, poolWeights: { 'member-0-east': 5, 'future-pool': 3 },
    groupCombination: 'none' } }));
  near(inspectWaveDemand(createWave(c, 'override-limit')).rates['member-0-east'], 50);
  const roundTrip = normalizeWaveConfig(JSON.parse(JSON.stringify(c)));
  assert.deepEqual(roundTrip.baselineDemand, c.baselineDemand);
  assert.equal(roundTrip.baselineDemand.memberWeights['future-member'], 2);
  assert.equal(roundTrip.baselineDemand.poolWeights['future-pool'], 3);
  assert.ok(sum(inspectWaveDemand(createWave(c, 'override-limit')).rates) > 0);
});
