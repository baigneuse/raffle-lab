/** A saved, explicit SUIATSU study. This file contains scenario data, not engine rules. */
import suiatsu from './suiatsu.js';
import { hashSeed } from './engine.js';
import { poolWaveConfig } from './wave-presets.js';
import { normalizeWaveConfig } from './wave-engine.js';

export const RESEARCH_PRESET_ID = 'suiatsu-demand-study-20261128-v1';
const startDateTime = '2026-11-28T14:30';
const durationMinutes = 660;
const clone = value => JSON.parse(JSON.stringify(value));

export const RESEARCH_MEMBER_WEIGHTS = Object.freeze({
  'Bang Chan': 1.6, 'Lee Know': 2.8, Changbin: 1, Hyunjin: 2.7,
  HAN: 1.8, Felix: 3, Seungmin: 1.7, 'I.N': 1.5,
});
export const RESEARCH_SHOCKS = Object.freeze([
  { member: 'Lee Know', start: 30, end: 105, multiplier: 3 },
  { member: 'HAN', start: 210, end: 255, multiplier: 3 },
  { member: 'Bang Chan', start: 360, end: 420, multiplier: 3 },
  { member: 'Hyunjin', start: 470, end: 530, multiplier: 3 },
  { member: 'Felix', start: 540, end: 600, multiplier: 2.5 },
  { member: 'Seungmin', start: 595, end: 645, multiplier: 3 },
].map(Object.freeze));

function localAt(minute) {
  return new Date(Date.parse(startDateTime + 'Z') + minute * 60000).toISOString().slice(0, 16);
}
function memberReleaseRules(pools) {
  const rules = [];
  for (const [index, shock] of RESEARCH_SHOCKS.entries()) {
    const targets = pools.filter(pool => !pool.isGroup && pool.memberIds.includes(shock.member));
    const prizes = [...new Set(targets.map(pool => pool.prizeId))];
    for (const prizeId of prizes) {
      const capacities = [...new Set(targets.filter(pool => pool.prizeId === prizeId).map(pool => pool.capacity))];
      if (capacities.length !== 1) throw Error('This saved study requires equal capacities across venues within each member/prize.');
      const capacity = capacities[0], first = Math.floor(capacity * .2);
      for (const [phase, start, amount] of [['initial', 0, first], ['member-window', shock.start, capacity - first]]) {
        rules.push({
          id: `study-member-${index}-${prizeId}-${phase}`, label: `${shock.member} · ${prizeId} · ${phase}`,
          enabled: true, kind: 'release', scope: 'member', targetIds: [shock.member],
          venues: [], prizeIds: [prizeId], start, end: durationMinutes,
          groupMode: 'individual', amountMode: 'count', amount, rollover: true,
          source: { evidenceStatus: 'assumption', title: 'Research-only member release schedule',
            notes: '20% of each independent pool at the origin; the remainder at the user-specified member demand-window start. The demand window is not evidence of a real quota release.' },
        });
      }
    }
  }
  return rules;
}

/** Restore an identical research configuration independent of later UI defaults. */
export function makeResearchStudy() {
  const assumptions = {
    mode: 'estimated', sales: 833268, validRate: .9, useRate: .7,
    fulfillment: 1, weights: {}, prizeShares: {}, poolRates: {}, prizeRates: {},
  };
  const pools = suiatsu.pools.map(pool => poolWaveConfig(suiatsu, pool, assumptions, durationMinutes));
  const common = {
    eventId: suiatsu.id, eventLabel: suiatsu.album, model: 'A',
    startDateTime, utcOffsetMinutes: 540, durationMinutes,
    pools, baseEntriesPerMinute: 30, traffic: [],
    baselineDemand: { enabled: true, mode: 'redistribute', groupCombination: 'mean',
      memberWeights: { ...RESEARCH_MEMBER_WEIGHTS }, groupWeights: {}, venueWeights: {}, poolWeights: {} },
    demandShocks: RESEARCH_SHOCKS.map((shock, index) => ({
      id: `study-demand-${index + 1}`, label: `${shock.member} · ${localAt(shock.start)}`,
      enabled: true, targets: { memberIds: [shock.member] },
      start: shock.start, end: shock.end, multiplier: shock.multiplier,
      mode: 'growth', spreadToGroups: false, occurredAt: null,
      source: { evidenceStatus: 'assumption', title: 'User-specified research demand schedule',
        url: '', published: null,
        notes: 'The times and multipliers are study inputs. No official entry denominator or verified platform algorithm is implied. Group demand does not inherit these temporary member shocks.' },
    })),
    reportProbability: .6, reportDelayMin: 0, reportDelayMax: 8,
    follow: { enabled: false, growthPerReport: .05, delayMinutes: 2, durationMinutes: 20, maxMultiplier: 5 },
    rollover: true, temporal: { enabled: true, reportSignals: [] },
  };
  const fixed = normalizeWaveConfig(common);
  const timed = normalizeWaveConfig({ ...clone(common), model: 'B' });
  const member = normalizeWaveConfig({ ...clone(common), model: 'B', memberWave: {
    enabled: true, releaseEnabled: true, probabilityEnabled: false,
    demandEnabled: true, herdingEnabled: false, rules: memberReleaseRules(pools),
    behavior: { enabled: false, groupAttribution: 'split', baseMemberWeights: {}, plans: [], followRules: [] },
  } });
  const study = {
    id: RESEARCH_PRESET_ID, version: 1, title: 'SUIATSU · 11/28 JST 需求与释放对照',
    seed: RESEARCH_PRESET_ID, trials: 10000, ticketCounts: [30, 60], intervalSeconds: 0,
    assumptions, baselineConfig: clone(fixed),
    provenance: {
      eventId: suiatsu.id, source: 'Existing Raffle Lab SUIATSU event data and user-specified demand scenario',
      officialStatus: 'The simulator inputs are not WithLIVE official probabilities or a reconstruction of its algorithm.',
      probabilityBasis: 'Existing estimated mode: 833268 sales × 0.9 valid serial ratio × 0.7 usage; full nominal capacity. Existing prize shares, member and venue weights are retained when computing p once.',
      allocationBasis: 'All 53 existing pools participate in the same 30/min baseline. Original pool weight is the existing estimated entry count, including prior member/venue popularity. The eight new baseline multipliers act on those original weights once; they do not replace the original factors or recalculate p. Groups inherit the arithmetic mean of their constituent member multipliers.',
      scope: 'All existing pools, including later-result and delivery prizes, remain in the demand denominator. Their modeled immediate outcomes are research approximations, not official result timing.',
      demandBasis: 'Only individual pools inherit temporary member shocks. Report following is disabled globally and at member level; no assumed initial report signals are injected.',
      releaseBasis: 'No quota-release schedule was supplied or verified. Keep the existing 20%/80% example: timed releases occur at 14:30 and 17:30 JST. The member-release hypothesis moves the second tranche of the six named members’ individual pools to their demand-window start; other pools keep the timed schedule. Remaining quota rolls forward. Every pool retains its own total capacity.',
      comparisonBasis: 'Each target is a separate experiment, not a user drawing sequentially across targets. 30 and 60 tickets share their first 30 draws within a trial. All background arrivals from the origin to entry must be processed before the user draws. No p is tuned to create a difference.',
      firstWinMedianBasis: 'Median among trials that win within the ticket budget; no-win trials are separately reported as right-censored. Also report the unconditional median as not reached if cumulative wins remain below 50%.',
      seedRule: 'Study seed + trial index and named random streams; all timing, pool and mechanism comparisons use the documented runner pairing. Equivalent accelerated and live engines need not consume identical random streams.',
      timezone: 'JST (UTC+09:00)',
    },
    models: [
      { id: 'fixed', label: '固定概率 RNG＋需求变化', config: fixed,
        releaseAssumption: 'Full capacity is available at 14:30 JST; RNG p stays fixed until capacity is exhausted.' },
      { id: 'timed', label: '定时释放名额＋需求变化', config: timed,
        releaseAssumption: '20% at 14:30 JST and the remainder at 17:30 JST, with unused slots rolling forward.' },
      { id: 'member-release', label: '成员级释放＋需求变化', config: member,
        releaseAssumption: '20% at 14:30 JST; each named member’s remaining individual-pool quota at the start of that member’s demand shock. Group and unmatched pools retain the 17:30 release. No probability multiplier.' },
    ],
    cases: [
      { id: 'felix', label: 'Felix · 关东个人击掌', poolId: 'skz-suiatsu-hi-touch-felix-kanto', entryMinute: 550 },
      { id: 'seungmin', label: 'Seungmin · 关东个人击掌', poolId: 'skz-suiatsu-hi-touch-seungmin-kanto', entryMinute: 605 },
      { id: 'talk-felix-time', label: 'Talk Show · 关东 · 23:40', poolId: 'skz-suiatsu-talk-all-kanto', entryMinute: 550 },
      { id: 'talk-seungmin-time', label: 'Talk Show · 关东 · 00:35', poolId: 'skz-suiatsu-talk-all-kanto', entryMinute: 605 },
    ].map(row => ({ ...row, entryDateTime: localAt(row.entryMinute) })),
  };
  study.parameterVersion = researchStudyFingerprint(study);
  return validateResearchStudy(study);
}

export function researchStudyFingerprint(study) {
  return `research-v1-${hashSeed(JSON.stringify({ assumptions: study.assumptions,
    models: study.models.map(model => ({ id: model.id, config: model.config })),
    cases: study.cases, ticketCounts: study.ticketCounts, intervalSeconds: study.intervalSeconds })).toString(16)}`;
}

export function validateResearchStudy(raw) {
  if (!raw || raw.id !== RESEARCH_PRESET_ID || raw.version !== 1 || !Array.isArray(raw.models) || raw.models.length !== 3)
    throw Error('Invalid saved research study.');
  const study = clone(raw);
  if (!Number.isSafeInteger(study.trials) || study.trials < 10000 || typeof study.seed !== 'string' || !study.seed)
    throw Error('A research study requires at least 10,000 trials and a reproducible seed.');
  if (study.intervalSeconds !== 0 || JSON.stringify(study.ticketCounts) !== '[30,60]')
    throw Error('This saved study compares same-time 30- and 60-ticket bursts.');
  const expectedIds = ['fixed', 'timed', 'member-release'];
  study.models = study.models.map((model, index) => {
    if (model.id !== expectedIds[index]) throw Error('Invalid research model ordering.');
    const config = normalizeWaveConfig(model.config);
    if (config.follow.enabled || config.memberWave?.herdingEnabled || config.memberWave?.probabilityEnabled ||
        config.memberWave?.behavior?.enabled || config.memberWave?.behavior?.plans?.length ||
        config.memberWave?.behavior?.followRules?.length || config.temporal?.reportSignals?.length)
      throw Error('This study must not enable following or member probability multipliers.');
    if (config.model !== (index === 0 ? 'A' : 'B')) throw Error('Invalid research draw mechanism.');
    return { ...model, config };
  });
  const reference = study.models[0].config;
  for (const { config } of study.models) {
    if (config.pools.length !== reference.pools.length || config.durationMinutes !== reference.durationMinutes ||
        config.startDateTime !== reference.startDateTime || config.utcOffsetMinutes !== reference.utcOffsetMinutes ||
        config.baseEntriesPerMinute !== reference.baseEntriesPerMinute ||
        config.reportProbability !== reference.reportProbability || config.reportDelayMin !== reference.reportDelayMin ||
        config.reportDelayMax !== reference.reportDelayMax || JSON.stringify(config.traffic) !== JSON.stringify(reference.traffic) ||
        JSON.stringify(config.baselineDemand) !== JSON.stringify(reference.baselineDemand) ||
        JSON.stringify(config.demandShocks) !== JSON.stringify(reference.demandShocks))
      throw Error('Research models must share the same demand and activity configuration.');
    for (const pool of config.pools) {
      const original = reference.pools.find(item => item.id === pool.id);
      if (!original || pool.p !== original.p || pool.capacity !== original.capacity || pool.weight !== original.weight)
        throw Error('Research models must not change pool probabilities, capacities or original demand weights.');
    }
  }
  if (!Array.isArray(study.cases) || study.cases.length !== 4 || new Set(study.cases.map(row => row.id)).size !== 4)
    throw Error('Expected four named entry-time cases, including both Talk Show times.');
  for (const row of study.cases) if (!reference.pools.some(pool => pool.id === row.poolId) ||
    !Number.isInteger(row.entryMinute) || row.entryMinute < 0 || row.entryMinute >= reference.durationMinutes)
    throw Error('Invalid study entry case.');
  const version = researchStudyFingerprint(study);
  if (study.parameterVersion !== undefined && study.parameterVersion !== version)
    throw Error('Study fingerprint does not match its configuration.');
  study.parameterVersion = version;
  study.baselineConfig = clone(reference);
  return study;
}
