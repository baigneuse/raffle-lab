import test from 'node:test';
import assert from 'node:assert/strict';
import { createWave, runWave, manualWaveDraw } from '../dist/wave-engine.js';
import {
  aggregateMemberTimeline, compareMemberWindow, normalizeMemberPattern, evaluateMemberPattern,
  memberComparisonCandidates, runMemberComparison, runMemberComparisonAsync, runMemberSensitivityAsync,
} from '../dist/wave-member-analysis.js';
import { analyzeManualTrace } from '../dist/wave-trace-analysis.js';
import { runComparison, ExperimentCancelledError } from '../dist/wave-experiments.js';

const fixture = (extra = {}) => ({
  eventId:'member-analysis', startDateTime:'2031-01-01T12:00', utcOffsetMinutes:540,
  model:'A', durationMinutes:4, baseEntriesPerMinute:12, reportProbability:1, reportDelayMin:0,reportDelayMax:0,
  pools:[
    {id:'a-east',label:'A east',memberIds:['a'],isGroup:false,venue:'east',prizeId:'touch',p:.25,capacity:10000,weight:1},
    {id:'b-west',label:'B west',memberIds:['b'],isGroup:false,venue:'west',prizeId:'touch',p:.25,capacity:10000,weight:1},
  ],
  memberWave:{enabled:true,releaseEnabled:false,probabilityEnabled:false,demandEnabled:true,herdingEnabled:true,rules:[],
    behavior:{enabled:true,baseMemberWeights:{a:1,b:1},plans:[],followRules:[]}},
  ...extra,
});
const pattern = {windows:[{memberId:'a',start:0,end:2,minReports:1,minShare:.5},{memberId:'b',start:2,end:4,minReports:1,minShare:.5}],strictLead:true};
const close = (a,b) => assert.ok(Math.abs(a-b)<1e-10, `${a} != ${b}`);

test('member aggregation conserves group contributions and keeps rates tied to actual denominators',()=>{
  const raw=fixture();raw.pools.push({id:'group',label:'A + B',memberIds:['a','b'],isGroup:true,groupId:'ab',venue:'east',prizeId:'group',p:.25,capacity:10,weight:1});
  const state=createWave(raw,'aggregation');
  const row=(entries,wins,reports,available,p)=>({entries,wins,reports,available,remaining:available,unreleased:0,releasedSlots:0,expiredSlots:0,
    probabilityEntrySum:entries*p,reportProbabilityWinSum:wins*.5,probabilityRange:{min:p,max:p},memberDemand:{transferredRate:0,growthRate:0,reportFollowRate:0,plannedDemandRate:0}});
  state.series=[{minute:0,pools:{'a-east':row(10,2,1,8,.1),'b-west':row(6,3,2,7,.3),group:row(4,2,2,8,.5)}}];
  const stats=aggregateMemberTimeline(state,{binMinutes:1});
  assert.equal(stats.totals.a.entries,12);assert.equal(stats.totals.b.entries,8);
  assert.equal(stats.totals.a.wins+stats.totals.b.wins,7);
  assert.equal(stats.totals.a.reports+stats.totals.b.reports,5);
  close(stats.totals.a.rate,3/12);close(stats.totals.a.meanEffectiveP,2/12);close(stats.totals.a.meanReportP,.5);
  const separate=aggregateMemberTimeline(state,{binMinutes:1,groupAttribution:'separate'});
  assert.equal(separate.totals.a.entries,10);assert.equal(separate.totals['group:ab'].entries,4);
  const filtered=aggregateMemberTimeline(state,{binMinutes:1,memberIds:['a'],venues:['east']});
  assert.equal(filtered.totals.a.entries,12,'a selected group member gets its original fraction, not the whole group');
  assert.deepEqual(Object.keys(filtered.totals),['a']);
});

test('mechanism decomposition uses historical weighted probabilities and does not backfill missing records',()=>{
  const state=createWave(fixture(),'history');
  state.series=[0,1].map((minute)=>({minute,pools:{'a-east':{entries:minute?30:10,wins:0,reports:0,available:10000,remaining:10000,
    releasedSlots:minute?5:0,expiredSlots:0,probabilityEntrySum:minute?27:1,reportProbabilityWinSum:0,
    probabilityRange:{min:minute?.9:.1,max:minute?.9:.1},memberDemand:{transferredRate:2,growthRate:1,reportFollowRate:2,plannedDemandRate:1}}}}));
  const result=compareMemberWindow(state,{start:0,end:2,memberIds:['a']}).members[0];
  close(result.meanEffectiveP,.7);assert.deepEqual(result.probabilityRange,{min:.1,max:.9});assert.equal(result.released,5);assert.equal(result.follow,2);
  delete state.series[0].pools['a-east'].probabilityEntrySum;
  assert.equal(compareMemberWindow(state,{start:0,end:2,memberIds:['a']}).members[0].meanEffectiveP,null);
  state.config.model='C';assert.equal(aggregateMemberTimeline(state,{binMinutes:1}).totals.a.meanEffectiveP,null);
  const future=compareMemberWindow(state,{start:2,end:4,memberIds:['a']});
  assert.equal(future.windowComplete,false);
  assert.equal(future.members[0].dataAvailable,false);
  assert.equal(future.members[0].remaining,null,'an unprocessed future window is not an exhausted pool');
});

test('member display IDs cannot collide with inherited JavaScript object properties',()=>{
  const state=createWave(fixture(),'metadata-ids');
  state.config.pools[0].memberIds=['toString'];
  const stats=aggregateMemberTimeline(state,{binMinutes:1});
  assert.equal(stats.totals.toString.entries,0);
  assert.equal(stats.members.find(m=>m.id==='toString').label,'toString');
});

test('rotation pattern is predeclared, ordered, and does not accept ties or zero-report windows as wins',()=>{
  const state=createWave(fixture(),'pattern');
  state.series=[0,2].map(minute=>({minute,pools:{'a-east':{entries:3,wins:1,reports:1,available:10,remaining:10},'b-west':{entries:3,wins:1,reports:1,available:10,remaining:10}}}));
  assert.equal(evaluateMemberPattern(state,pattern).matched,false);
  assert.equal(evaluateMemberPattern(state,{...pattern,strictLead:false}).matched,true);
  for(const row of state.series)for(const pool of Object.values(row.pools))pool.reports=0;
  assert.equal(evaluateMemberPattern(state,{...pattern,windows:pattern.windows.map(w=>({...w,minReports:0,minShare:0})),strictLead:false}).matched,false);
  assert.throws(()=>normalizeMemberPattern(state.config,{windows:[{memberId:'a',start:2,end:4},{memberId:'b',start:1,end:3}]}),/ordered/);
  assert.throws(()=>normalizeMemberPattern(state.config,{windows:[{memberId:'missing',start:0,end:1},{memberId:'b',start:1,end:2}]}),/absent/);
});

test('one thousand random-baseline repetitions can produce a rotation but never guarantee it, and seeds reproduce results',()=>{
  const options={trials:1000,seed:'member-uncertain',scenarios:['random'],pattern};
  const first=runMemberComparison(fixture(),options);
  assert.ok(first.models[0].frequency>0 && first.models[0].frequency<1);
  assert.equal(first.models[0].trials,1000);
  const short={...options,trials:20};
  assert.deepEqual(runMemberComparison(fixture(),short),runMemberComparison(fixture(),short));
  const zero=runMemberComparison(fixture({reportProbability:0}),{...short});
  assert.equal(zero.models[0].frequency,0);
  assert.ok(zero.models[0].interval.high>0,'zero matches is not proof of impossibility');
});

test('four competing mechanisms preserve total capacities and fixed probabilities while availability and demand differ explicitly',()=>{
  const raw=fixture();raw.memberWave.rules=[{id:'release-a',kind:'release',scope:'member',targetIds:['a'],start:1,end:3,amount:100,rollover:true}];
  raw.memberWave.behavior.plans=[{id:'move-a',start:0,end:2,mode:'redistribute',fraction:.8,from:{},to:{memberIds:['a']}}];
  raw.memberWave.probabilityEnabled=true;
  raw.memberWave.rules.push({id:'p-a',kind:'probability',scope:'member',targetIds:['a'],start:0,end:4,multiplier:4});
  const candidates=memberComparisonCandidates(raw,{scenarios:['release','follow','random','combined']});
  for(const c of candidates){assert.equal(c.config.model,'A');assert.equal(c.config.memberWave.probabilityEnabled,false);assert.deepEqual(c.config.pools.map(p=>p.capacity),[10000,10000]);}
  assert.equal(candidates.find(c=>c.id==='random').config.memberWave.behavior.plans.length,0);
  assert.equal(candidates.find(c=>c.id==='follow').config.memberWave.behavior.plans.length,1);
  const result=runMemberComparison(raw,{trials:4,seed:'capacity',pattern});
  assert.ok(result.models.every(m=>m.capacity===20000 && m.baselineEntriesPerMinute===12));
  assert.equal(result.models.find(m=>m.id==='release').initialAvailable,10000);
  assert.equal(result.models.find(m=>m.id==='random').initialAvailable,20000);
  assert.equal(result.models.find(m=>m.id==='release').initialUnreleased,10000);
  for(const m of result.models)for(const member of Object.values(m.sample.totals))if(member.probabilityRange)assert.ok(member.probabilityRange.max<=.25);
});

test('ablation removes the real mechanism including legacy schedules and external versus endogenous demand separately',()=>{
  const raw=fixture({model:'D'});raw.memberWave.releaseEnabled=true;raw.memberWave.probabilityEnabled=true;
  raw.memberWave.rules=[{id:'r',kind:'release',scope:'member',targetIds:['a'],start:1,end:3,amount:100},{id:'p',kind:'probability',scope:'member',targetIds:['a'],start:0,end:4,multiplier:3}];
  raw.memberWave.behavior.plans=[{id:'plan',start:0,end:2,mode:'growth',fraction:.4,to:{memberIds:['a']}}];
  raw.memberWave.behavior.followRules=[{id:'report',source:{memberIds:['a']},to:{memberIds:['b']},mode:'redistribute',fractionPerReport:.1,maxFraction:.5,delaySeconds:1,durationSeconds:60}];
  raw.follow={enabled:true};
  const candidates=memberComparisonCandidates(raw,{scenarios:[],ablations:true});
  const by=id=>candidates.find(c=>c.ablation===id).config;
  assert.equal(by('no-probability').model,'A');assert.equal(by('no-probability').memberWave.probabilityEnabled,false);
  assert.equal(by('no-release').memberWave.releaseEnabled,false);
  assert.equal(by('no-demand').memberWave.behavior.plans.length,0);assert.equal(by('no-demand').memberWave.behavior.followRules.length,1);
  assert.equal(by('no-herding').follow.enabled,false);assert.equal(by('no-herding').memberWave.behavior.followRules.length,0);assert.equal(by('no-herding').memberWave.behavior.plans.length,1);
});

test('baseline member popularity is identical when report following and external demand are ablated',()=>{
  const raw=fixture();raw.memberWave.behavior.baseMemberWeights={a:3,b:1};
  const candidates=memberComparisonCandidates(raw,{scenarios:['random','release'],ablations:true});
  for(const candidate of candidates){
    const state=runWave(candidate.config,'baseline-popularity');
    close(state.series[0].pools['a-east'].memberDemand.weightedRate,9);
    close(state.series[0].pools['b-west'].memberDemand.weightedRate,3);
    assert.equal(candidate.config.baseEntriesPerMinute,12);
  }
});

test('asynchronous rotation comparison reports progress, cancels honestly, and validates total work before sampling',async()=>{
  let stop=false;const progress=[];
  await assert.rejects(runMemberComparisonAsync(fixture(),{trials:1000,seed:'cancel',scenarios:['random'],pattern},{isCancelled:()=>stop,onProgress:p=>{progress.push(p);if(p.completed>0)stop=true;}}),ExperimentCancelledError);
  assert.ok(progress.length>=2);
  const huge=fixture({durationMinutes:10000});
  await assert.rejects(runMemberComparisonAsync(huge,{trials:10000,pattern,scenarios:['random']}),/budget/);
});

test('sensitivity varies explicit assumptions and probabilities require the configured-model ablation path',async()=>{
  const result=await runMemberSensitivityAsync(fixture(),{trials:10,seed:'sensitivity',scenarios:['random'],pattern,parameter:'reportProbability',values:[0,1]});
  assert.equal(result.rows[0].result.models[0].meanReports,0);
  assert.ok(result.rows[1].result.models[0].meanReports>0);
  await assert.rejects(runMemberSensitivityAsync(fixture(),{trials:1,pattern,parameter:'probabilityMultiplier',values:[1,3]}),/ablations/);
});

test('member layers cannot accidentally enter legacy pure-model comparisons or an IID fixed-p explanation',()=>{
  const raw=fixture({baseEntriesPerMinute:0});raw.memberWave.probabilityEnabled=true;
  raw.memberWave.rules=[{id:'member-p',kind:'probability',scope:'member',targetIds:['a'],start:0,end:4,multiplier:4}];
  const state=manualWaveDraw(createWave(raw,'no-iid'),'a-east',{advanceSeconds:0});
  assert.equal(analyzeManualTrace(state).analytic.eligible,false);
  const result=runComparison(raw,{trials:2,models:['A','C','D'],seed:'legacy-isolation',target:{start:0,end:1,minReports:1,contrastRatio:0,peakReportsPerMinute:1}});
  assert.equal(result.memberLayersExcluded,true);
  assert.ok(result.models.every(m=>m.configSnapshot.memberWave.enabled===false));
});
