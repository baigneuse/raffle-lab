import test from 'node:test';
import assert from 'node:assert/strict';
import { makeEntryWaveScenario,prepareEntryScenario,entryMechanismConfig } from '../dist/wave-entry-presets.js';
import { runEntryComparison,runEntryComparisonAsync,entryComparisonCandidates } from '../dist/wave-entry-analysis.js';
import { createWave,advanceWaveSeconds,createWaveRunner,replayWave,inspectWavePool } from '../dist/wave-engine.js';
import { ExperimentCancelledError } from '../dist/wave-experiments.js';

const event={id:'generic-response-event',album:'Example activity',sales:100000,pools:[
  {id:'a-east',memberIds:['A'],member:'A',prizeId:'touch',prizeName:'Touch',venue:'East',seats:10000,demandWeight:1},
  {id:'a-west',memberIds:['A'],member:'A',prizeId:'touch',prizeName:'Touch',venue:'West',seats:10000,demandWeight:1},
  {id:'b-east',memberIds:['B'],member:'B',prizeId:'touch',prizeName:'Touch',venue:'East',seats:10000,demandWeight:1},
]};
const base=()=>({eventId:event.id,eventLabel:event.album,startDateTime:'2032-02-03T12:00',utcOffsetMinutes:540,durationMinutes:180,
  model:'A',baseEntriesPerMinute:20,traffic:[],demandShocks:[],reportProbability:0,reportDelayMin:0,reportDelayMax:0,
  follow:{enabled:false,growthPerReport:3,maxMultiplier:5,delayMinutes:2,durationMinutes:20},
  pools:event.pools.map(p=>({...p,capacity:p.seats,p:.1,weight:1,releases:[{minute:0,amount:2000},{minute:30,amount:8000}]}))});
const scenario=options=>makeEntryWaveScenario(event,event.pools[0],{}, {baseConfig:base(),date:'2032-02-03',...options});

test('the 18:30 entry example advances the entire independent world before user entry and keeps external report assumptions separate',()=>{
  const example=scenario();assert.equal(example.config.startDateTime,'2032-02-03T18:00');
  assert.equal(example.config.follow.durationMinutes,120);assert.equal(example.config.follow.delayMinutes,0);
  assert.equal(example.config.follow.responseCurve.type,'delayed-peak');assert.equal(example.intervalSeconds,3);
  const initial=createWave(example.config,'arrive-later');
  assert.equal(initial.totalReports,0);assert.equal(initial.totalWins,0);assert.equal(initial.totalEntries,0);
  assert.equal(initial.reportSignalsSeen.length,1);
  const ready=prepareEntryScenario(example,'arrive-later');
  assert.deepEqual(ready.state,advanceWaveSeconds(initial,1800));
  assert.equal(ready.state.nowSeconds,1800);assert.equal(ready.state.manual.count,0);
  assert.ok(ready.state.totalEntries>0);assert.ok(ready.state.totalWins>0);assert.equal(ready.state.totalReports,0);
  assert.ok(ready.state.pools['a-west'].entries>0);assert.ok(ready.state.pools['b-east'].entries>0);
  assert.deepEqual(ready.entrySnapshot.ledger,ready.state.pools['a-east']);
  assert.ok(ready.entrySnapshot.recentActivity.windows.every(w=>w.complete));
  assert.ok(replayWave(ready.state).valid);
  for(const minute of [5,15,30,60,90]){
    const other=prepareEntryScenario({...example,entryMinute:minute},'arrive-later');
    assert.equal(other.state.nowSeconds,minute*60);assert.equal(other.state.manual.count,0);
  }
});

test('entry mechanisms share capacity and participant inputs; fixed-p following does not become a probability shock',()=>{
  const example=scenario(),before=structuredClone(example.config);
  const candidates=entryComparisonCandidates(example.config,{poolId:'a-east'});
  assert.deepEqual(example.config,before);
  assert.deepEqual(candidates.map(c=>c.config.model),['A','B','A']);
  for(const candidate of candidates){
    assert.deepEqual(candidate.config.pools.map(p=>[p.id,p.capacity,p.weight,p.p]),example.config.pools.map(p=>[p.id,p.capacity,p.weight,p.p]));
    assert.equal(candidate.config.baseEntriesPerMinute,20);assert.deepEqual(candidate.config.follow,example.config.follow);
  }
  const fixed=advanceWaveSeconds(createWave(candidates[0].config,'policies'),1800);
  const release=advanceWaveSeconds(createWave(candidates[1].config,'policies'),1799);
  const boosted=advanceWaveSeconds(createWave(candidates[2].config,'policies'),1800);
  assert.equal(inspectWavePool(fixed,'a-east').effectiveP,.1);
  assert.ok(release.pools['a-east'].unreleased>0);
  assert.equal(advanceWaveSeconds(release,1).pools['a-east'].unreleased,0);
  assert.ok(Math.abs(inspectWavePool(boosted,'a-east').configuredP-.3)<1e-12);
  assert.equal(inspectWavePool(boosted,'b-east').configuredP,.1);
  const unrelated=structuredClone(example.config);unrelated.memberWave={enabled:true,probabilityEnabled:false,rules:[{id:'b-only',scope:'member',targetIds:['B'],kind:'probability',start:0,end:120,multiplier:2}]};
  const added=entryMechanismConfig(unrelated,'a-east','multiplier-follow');
  assert.ok(added.memberWave.rules.some(r=>r.id==='entry-example-probability'));
  assert.ok(Math.abs(inspectWavePool(createWave(added,'unrelated'),'a-east').configuredP-.3)<1e-12);
});

test('same-time 60-ticket entry retains pre-entry depletion while three-second spacing processes background competition',()=>{
  const config=scenario().config,options={poolId:'a-east',entryMinutes:[30],tickets:60,trials:2,seed:'entry-order',mechanisms:['fixed-follow']};
  const instant=runEntryComparison(config,{...options,intervalSeconds:0});
  const spaced=runEntryComparison(config,{...options,intervalSeconds:3});
  for(const run of instant.models[0].entries[0].runs){
    assert.equal(run.entrySecond,1800);assert.equal(run.endSecond,1800);assert.equal(run.tickets,60);
    assert.ok(run.otherWinsBeforeEntry>0);assert.equal(run.otherEntries,0);assert.equal(run.otherWins,0);
    assert.ok(run.entryInventory.available<10000);assert.deepEqual(run.probabilityRange,{min:.1,max:.1});
  }
  const row=spaced.models[0].entries[0], sample=row.sample;
  assert.equal(sample.endSecond,1800+60*3);assert.equal(sample.lastDecisionSecond,1800+59*3);assert.equal(sample.history.length,60);
  assert.ok(row.runs.every(r=>r.otherEntries>0));
  const before=prepareEntryScenario({...scenario(),entryMinute:30},sample.seed);
  const runner=createWaveRunner(before.state);for(let ticket=0;ticket<60;ticket++)runner.draw('a-east',{advanceSeconds:3});
  const actual=runner.state;
  assert.deepEqual(sample.history,actual.manual.history);
  assert.deepEqual(row.runs[0].entryInventory,before.state.pools['a-east']);
  assert.equal(row.runs[0].firstWin,actual.manual.firstWin);
  assert.equal(row.runs[0].wins,actual.manual.wins);
  assert.deepEqual(row.runs[0].endInventory,actual.pools['a-east']);
  assert.equal(row.runs[0].endSecond,actual.nowSeconds);
  assert.ok(actual.pools['a-east'].wins<=actual.config.pools[0].capacity);
});

test('paired entry-time repetitions are reproducible, do not mutate the source, and do not guarantee a win',async()=>{
  const config=scenario({entryMinute:5}).config;
  config.baseEntriesPerMinute=3;
  const options={poolId:'a-east',entryMinutes:[5,15,30,60,90],tickets:8,trials:4,intervalSeconds:3,seed:'repeat-entry'};
  const original=structuredClone(config),one=runEntryComparison(config,options),progress=[];
  const two=await runEntryComparisonAsync(config,options,{onProgress:p=>progress.push(p)});
  assert.deepEqual(two,one);assert.deepEqual(config,original);
  assert.equal(one.models.length,3);assert.ok(one.models.every(m=>m.entries.length===5));
  assert.equal(progress.at(-1).completed,60);assert.equal(progress.at(-1).total,60);
  assert.ok(one.models.every(m=>m.configSummary.capacity===30000&&m.configSummary.baselineEntriesPerMinute===3));
  assert.equal(one.pairedDifferences.length,12);
  const noWin=structuredClone(config);noWin.baseEntriesPerMinute=0;noWin.pools.forEach(p=>{p.p=0;});
  const losses=runEntryComparison(noWin,{...options,trials:2});
  for(const model of losses.models)for(const row of model.entries){assert.equal(row.aggregate.noWinCount,2);assert.equal(row.aggregate.atLeastOneProbability,0);assert.equal(row.aggregate.firstWinDistribution.length,0);}
});

test('entry scenario options remain configurable, reject impossible plans, and cancel without silently reducing trials',async()=>{
  const example=scenario({entryMinute:90,intervalSeconds:0,followDurationMinutes:120,followDelayMinutes:10,stimulusReports:0,responseCurve:{type:'uniform'}});
  assert.equal(example.config.temporal.reportSignals.length,0);assert.equal(example.config.follow.delayMinutes,10);
  assert.equal(example.config.follow.responseCurve.type,'uniform');
  assert.throws(()=>runEntryComparison(example.config,{entryMinutes:[179],tickets:60,intervalSeconds:3}),/horizon/);
  assert.throws(()=>runEntryComparison(example.config,{entryMinutes:[30,30]}),/distinct/);
  assert.throws(()=>runEntryComparison(example.config,{trials:10000,tickets:1000}),/horizon|budget/);
  assert.throws(()=>entryMechanismConfig(example.config,'missing','fixed-follow'),/outside/);
  const boundary=structuredClone(example.config);boundary.baseEntriesPerMinute=0;
  const exact=runEntryComparison(boundary,{trials:1,entryMinutes:[177],tickets:60,intervalSeconds:3,mechanisms:['fixed-follow']});
  assert.equal(exact.models[0].entries[0].runs[0].endSecond,180*60);
  assert.equal(exact.models[0].entries[0].runs[0].lastDecisionSecond,180*60-3);
  await assert.rejects(runEntryComparisonAsync(example.config,{trials:3,entryMinutes:[5]},{isCancelled:()=>true}),ExperimentCancelledError);
});
