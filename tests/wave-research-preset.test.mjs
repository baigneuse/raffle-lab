import test from 'node:test';
import assert from 'node:assert/strict';
import suiatsu from '../dist/suiatsu.js';
import { probability } from '../dist/engine.js';
import { makeResearchStudy, validateResearchStudy, RESEARCH_PRESET_ID } from '../dist/wave-research-preset.js';
import { createWave, advanceWaveSeconds, inspectWaveDemand, inspectWavePool } from '../dist/wave-engine.js';
import { compileMemberReleases } from '../dist/wave-member-rules.js';
import { demandRates } from '../dist/wave-demand.js';
const near = (actual, expected, epsilon=1e-9) => assert.ok(Math.abs(actual-expected)<epsilon, `${actual} != ${expected}`);

test('saved research preset uses the complete requested JST schedule, 10,000 trials and both Talk Show times', () => {
  const study=makeResearchStudy(), config=study.models[0].config;
  assert.equal(study.id,RESEARCH_PRESET_ID);
  assert.equal(study.trials,10000);
  assert.deepEqual(study.ticketCounts,[30,60]);
  assert.equal(study.intervalSeconds,0);
  assert.equal(config.startDateTime,'2026-11-28T14:30');
  assert.equal(config.utcOffsetMinutes,540);
  assert.equal(config.durationMinutes,660);
  assert.equal(config.baseEntriesPerMinute,30);
  assert.equal(config.pools.length,53);
  assert.deepEqual(config.demandShocks.map(s=>[s.targets.memberIds[0],s.start,s.end,s.multiplier]),[
    ['Lee Know',30,105,3],['HAN',210,255,3],['Bang Chan',360,420,3],
    ['Hyunjin',470,530,3],['Felix',540,600,2.5],['Seungmin',595,645,3],
  ]);
  assert.deepEqual(study.cases.map(c=>[c.id,c.entryMinute,c.entryDateTime]),[
    ['felix',550,'2026-11-28T23:40'],['seungmin',605,'2026-11-29T00:35'],
    ['talk-felix-time',550,'2026-11-28T23:40'],['talk-seungmin-time',605,'2026-11-29T00:35'],
  ]);
});

test('permanent baseline weights redistribute the same 30/min, with arithmetic member means for groups',()=>{
  const study=makeResearchStudy(),config=study.baselineConfig;
  assert.deepEqual(config.baselineDemand.memberWeights,{'Bang Chan':1.6,'Lee Know':2.8,Changbin:1,Hyunjin:2.7,HAN:1.8,Felix:3,Seungmin:1.7,'I.N':1.5});
  assert.equal(config.baselineDemand.mode,'redistribute');
  assert.equal(config.baselineDemand.groupCombination,'mean');
  const demand=inspectWaveDemand(createWave(config,'allocation'));
  near(demand.totalRate,30);
  near(demand.baselineMultipliers['skz-suiatsu-unit-unit-d-kanto'],2.25);
  near(demand.baselineMultipliers['skz-suiatsu-talk-all-kanto'],2.0125);
  assert.equal(config.follow.enabled,false);
  assert.equal(config.temporal.reportSignals.length,0);
});

test('overlapping temporary shocks increase only their individual pool rates and never recalculate p',()=>{
  const config=makeResearchStudy().baselineConfig;
  const before=demandRates(config,0), overlapping=demandRates(config,597), afterFelix=demandRates(config,600);
  const felix='skz-suiatsu-hi-touch-felix-kanto',seungmin='skz-suiatsu-hi-touch-seungmin-kanto';
  near(overlapping.rates[felix],before.rates[felix]*2.5);
  near(overlapping.rates[seungmin],before.rates[seungmin]*3);
  near(afterFelix.rates[felix],before.rates[felix]);
  near(afterFelix.rates[seungmin],before.rates[seungmin]*3);
  for(const id of ['skz-suiatsu-unit-unit-d-kanto','skz-suiatsu-talk-all-kanto'])near(overlapping.rates[id],before.rates[id]);
  assert.ok(overlapping.totalRate>30);
  for(const model of makeResearchStudy().models)for(const pool of model.config.pools){
    const canonical=suiatsu.pools.find(p=>p.id===pool.id);
    assert.equal(pool.p,probability(suiatsu,canonical,{mode:'estimated',sales:833268,validRate:.9,useRate:.7,fulfillment:1}).p);
  }
});

test('member releases reuse independent quotas, synchronize venues and preserve full capacities including one-seat prizes',()=>{
  const study=makeResearchStudy(),config=study.models[2].config;
  assert.equal(config.model,'B');
  assert.equal(config.memberWave.probabilityEnabled,false);
  assert.equal(config.memberWave.herdingEnabled,false);
  assert.equal(config.memberWave.behavior.enabled,false);
  for(const pool of config.pools){
    const lots=compileMemberReleases(config.memberWave,pool);
    if(lots.length){
      assert.equal(lots.reduce((n,r)=>n+r.amount,0),pool.capacity);
      assert.equal(lots[0].amount,Math.floor(pool.capacity*.2));
      assert.ok(lots.every(r=>r.rollover));
      assert.equal(pool.isGroup,false);
    }
  }
  for(const venue of ['kanto','kansai']){
    const pool=config.pools.find(p=>p.id===`skz-suiatsu-hi-touch-felix-${venue}`);
    assert.deepEqual(compileMemberReleases(config.memberWave,pool).map(r=>[r.start,r.amount]),[[0,130],[540,520]]);
  }
  const talk=config.pools.find(p=>p.id==='skz-suiatsu-talk-all-kanto');
  assert.deepEqual(compileMemberReleases(config.memberWave,talk),[]);
  assert.deepEqual(talk.releases,[{minute:0,amount:100},{minute:180,amount:400}]);
});

test('actual live engine applies the study member quota at its specified boundary without changing p',()=>{
  const config=makeResearchStudy().models[2].config;
  config.baseEntriesPerMinute=0;
  const poolId='skz-suiatsu-hi-touch-felix-kanto';
  const before=advanceWaveSeconds(createWave(config,'boundary'),540*60-1);
  assert.equal(before.pools[poolId].available,130);
  assert.equal(before.pools[poolId].unreleased,520);
  const after=advanceWaveSeconds(before,1);
  assert.equal(after.pools[poolId].available,650);
  assert.equal(after.pools[poolId].unreleased,0);
  assert.equal(inspectWavePool(before,poolId).effectiveP,inspectWavePool(after,poolId).effectiveP);
});

test('saved study validation catches probability tuning, feedback and tampered configuration versions',()=>{
  const original=makeResearchStudy();
  assert.deepEqual(validateResearchStudy(original),original);
  let changed=structuredClone(original);changed.models[1].config.pools[0].p*=2;
  assert.throws(()=>validateResearchStudy(changed),/probabilities/);
  changed=structuredClone(original);changed.models[0].config.follow.enabled=true;
  assert.throws(()=>validateResearchStudy(changed),/following/);
  changed=structuredClone(original);changed.models[1].config.traffic=[{start:0,end:30,multiplier:2}];
  assert.throws(()=>validateResearchStudy(changed),/same demand/);
  changed=structuredClone(original);changed.models[1].config.reportProbability=.1;
  assert.throws(()=>validateResearchStudy(changed),/same demand/);
  changed=structuredClone(original);changed.cases[0].entryMinute++;
  assert.throws(()=>validateResearchStudy(changed),/fingerprint/);
  changed=structuredClone(original);changed.models[0].config.baselineDemand.memberWeights.Felix=99;
  assert.equal(makeResearchStudy().models[0].config.baselineDemand.memberWeights.Felix,3);
});
