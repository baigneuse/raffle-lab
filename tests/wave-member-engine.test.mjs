import test from 'node:test';
import assert from 'node:assert/strict';
import { createWave, normalizeWaveConfig, manualWaveDraw, advanceWaveSeconds, runWave, replayWave, inspectWavePool, inspectWaveDemand } from '../dist/wave-engine.js';
import { memberPoolPolicy } from '../dist/wave-member-rules.js';
const fixture = (extra={}) => ({durationMinutes:8,eventId:'generic',startDateTime:'2030-01-01T15:00',utcOffsetMinutes:540,
 model:'A',baseEntriesPerMinute:0,reportProbability:0,reportDelayMin:0,reportDelayMax:0,
 pools:[
  {id:'a-east',memberIds:['a'],prizeId:'touch',venue:'east',p:.2,capacity:10,weight:1},
  {id:'a-west',memberIds:['a'],prizeId:'touch',venue:'west',p:.2,capacity:10,weight:1},
  {id:'b-east',memberIds:['b'],prizeId:'touch',venue:'east',p:.2,capacity:10,weight:1},
  {id:'ab',memberIds:['a','b'],isGroup:true,groupId:'ab',prizeId:'unit',venue:'east',p:.2,capacity:10,weight:1},
 ],...extra});
const mw=(rules,extra={})=>({enabled:true,releaseEnabled:false,probabilityEnabled:true,rules,...extra});
const probability=(id,targetIds,multiplier,extra={})=>({id,kind:'probability',scope:'member',targetIds,start:1,end:3,multiplier,...extra});
const release=(id,start,end,amount,extra={})=>({id,kind:'release',scope:'member',targetIds:['a'],start,end,amount,...extra});
const conserve=s=>{for(const p of s.config.pools){const l=s.pools[p.id];assert.equal(l.wins+l.available+l.unreleased+l.discarded,p.capacity);assert.equal(l.available+l.unreleased,l.remaining);assert.ok(l.available>=0);assert.ok(l.wins<=p.capacity);}};

test('member time multipliers drive actual manual decisions only in matching pools and windows',()=>{
 let s=createWave(fixture({memberWave:mw([probability('a-boost',['a'],5)])}),'member-probability');
 assert.equal(inspectWavePool(s,'a-east').effectiveP,.2);
 s=advanceWaveSeconds(s,60);
 assert.equal(inspectWavePool(s,'a-east').effectiveP,1);
 assert.equal(inspectWavePool(s,'a-west').effectiveP,1);
 assert.equal(inspectWavePool(s,'b-east').effectiveP,.2);
 assert.equal(inspectWavePool(s,'ab').effectiveP,.2);
 s=manualWaveDraw(s,'a-east',{advanceSeconds:0});
 assert.equal(s.manual.history[0].outcome,true);
 assert.equal(s.manual.history[0].effectiveP,1);
 assert.deepEqual(s.manual.history[0].memberPolicy.ruleIds,['a-boost']);
 const record=structuredClone(s.manual.history[0]);
 s=advanceWaveSeconds(s,120);
 assert.equal(inspectWavePool(s,'a-east').effectiveP,.2);
 assert.deepEqual(s.manual.history[0],record);
 assert.ok(replayWave(s).valid);
});

test('venue and pool overrides use explicit hierarchy; associated groups use bounded max, mean or priority',()=>{
 const rules=[probability('a',['a'],10,{groupMode:'weighted',groupWeight:.5}),probability('b',['b'],3,{groupMode:'all',priority:4}),probability('east',['a'],2,{venues:['east']})];
 const c=normalizeWaveConfig(fixture({memberWave:mw(rules)}));
 const policy=(id)=>memberPoolPolicy(c,c.pools.find(p=>p.id===id),1);
 assert.equal(policy('a-east').configuredP,.4);
 assert.equal(policy('a-west').configuredP,1);
 assert.equal(policy('ab').multiplier,5.5);
 assert.equal(policy('ab').configuredP,1);
 const mean=normalizeWaveConfig(fixture({memberWave:mw(rules,{combination:'mean'})}));
 assert.ok(Math.abs(memberPoolPolicy(mean,mean.pools[3],1).configuredP-.85)<1e-12);
 const priority=normalizeWaveConfig(fixture({memberWave:mw(rules,{combination:'priority'})}));
 assert.ok(Math.abs(memberPoolPolicy(priority,priority.pools[3],1).configuredP-.6)<1e-12);
 const local=normalizeWaveConfig(fixture({memberWave:mw([...rules,probability('local',['a-east'],1.5,{scope:'pool'})])}));
 assert.ok(Math.abs(memberPoolPolicy(local,local.pools[0],1).configuredP-.3)<1e-12);
});

test('release lots expire separately, roll over explicitly and conserve every pool capacity',()=>{
 const pools=fixture().pools.map(p=>({...p,p:1,capacity:4}));
 const rules=[release('early',1,2,2,{rollover:false}),release('late',3,4,2,{rollover:true})];
 let s=createWave(fixture({pools,memberWave:mw(rules,{releaseEnabled:true,probabilityEnabled:false})}),'lots');
 assert.equal(s.pools['a-east'].available,0);assert.equal(s.pools.ab.available,4);
 s=manualWaveDraw(s,'a-east',{advanceSeconds:0});assert.equal(s.manual.history[0].effectiveP,0);
 s=advanceWaveSeconds(s,60);s=manualWaveDraw(s,'a-east',{advanceSeconds:0});
 assert.equal(s.pools['a-east'].available,1);
 s=advanceWaveSeconds(s,60);assert.equal(s.pools['a-east'].available,0);assert.equal(s.pools['a-east'].discarded,1);
 assert.equal(s.series[2].pools['a-east'].expiredSlots,1);
 s=advanceWaveSeconds(s,60);assert.equal(s.pools['a-east'].available,2);
 s=advanceWaveSeconds(s,60);assert.equal(s.pools['a-east'].available,2,'late carry survives window end');
 assert.deepEqual(inspectWavePool(s,'a-east').carriedReleaseRuleIds,['late']);
 assert.equal(inspectWavePool(s,'a-east').availableReleaseLots[0].remaining,2);
 for(let i=0;i<4;i++)s=manualWaveDraw(s,'a-east',{advanceSeconds:0});
 assert.equal(s.pools['a-east'].wins,3);assert.equal(s.pools['a-west'].wins,0);conserve(s);assert.ok(replayWave(s).valid);
});

test('more specific release schedules replace inheritance and cumulative over-allocation is rejected',()=>{
 const rules=[release('member',1,3,1,{amountMode:'fraction'}),release('east',2,3,1,{scope:'pool',targetIds:['a-east'],amountMode:'fraction'})];
 let s=createWave(fixture({memberWave:mw(rules,{releaseEnabled:true,probabilityEnabled:false})}),'override');
 s=advanceWaveSeconds(s,60);assert.equal(s.pools['a-west'].available,10);assert.equal(s.pools['a-east'].available,0);
 s=advanceWaveSeconds(s,60);assert.equal(s.pools['a-east'].available,10);conserve(s);
 assert.throws(()=>createWave(fixture({memberWave:mw([release('one',1,2,8),release('two',2,3,8)],{releaseEnabled:true,probabilityEnabled:false})}),'bad'),/exceed capacity/);
 const groups=[release('a',1,2,8,{groupMode:'all'}),release('b',1,2,8,{targetIds:['b'],groupMode:'all'})];
 assert.throws(()=>createWave(fixture({memberWave:mw(groups,{releaseEnabled:true,probabilityEnabled:false})}),'bad-group'),/exceed capacity/);
});

test('member population probability aggregates count zero opportunity after mid-second inventory depletion',()=>{
 const config=fixture({durationMinutes:1,baseEntriesPerMinute:60000,pools:[{id:'a',memberIds:['a'],prizeId:'x',venue:'x',p:1,capacity:2,weight:1,reportProbability:0}],
 memberWave:mw([], {probabilityEnabled:false})});
 const s=runWave(config,'depletion');const row=s.series[0].pools.a;
 assert.equal(s.pools.a.wins,2);assert.ok(row.entries>1000);assert.equal(row.probabilityEntrySum,2);
 assert.deepEqual(row.probabilityRange,{min:0,max:1});assert.equal(row.reportProbabilityWinSum,0);conserve(s);
});

test('published reports transfer future demand without changing fixed p, and chunking reproduces the whole run',()=>{
 const config=fixture({durationMinutes:4,baseEntriesPerMinute:60,reportProbability:1,pools:fixture().pools.map(p=>({...p,p:1,capacity:1000})),
 memberWave:mw([], {probabilityEnabled:false,behavior:{enabled:true,followRules:[{id:'a-to-b',source:{memberIds:['a']},from:{memberIds:['a']},to:{memberIds:['b']},mode:'redistribute',fractionPerReport:.5,maxFraction:1,delaySeconds:1,durationSeconds:40}]}})});
 let start=createWave(config,'follow');start=manualWaveDraw(start,'a-east',{advanceSeconds:0});
 const whole=advanceWaveSeconds(start,90);let split=start;for(const n of [1,9,20,30,30])split=advanceWaveSeconds(split,n);
 const strip=s=>{const c=structuredClone(s);delete c.actions;return c;};assert.deepEqual(strip(split),strip(whole));
 assert.ok(whole.series.some(row=>row?.pools['b-east'].memberDemand?.reportFollowRate>0));
 for(const p of whole.config.pools)assert.equal(inspectWavePool(whole,p.id).configuredP,1);
 conserve(whole);assert.ok(replayWave(whole).valid);
});

test('member release, probability, demand-shock and herding switches are independent; C rejects pseudo probability',()=>{
 const config=fixture({memberWave:mw([probability('boost',['a'],3),release('quota',2,3,2)],{releaseEnabled:false})});
 let s=createWave(config,'toggles');assert.equal(s.pools['a-east'].available,10);s=advanceWaveSeconds(s,60);assert.ok(inspectWavePool(s,'a-east').effectiveP>.59);
 const off=createWave({...config,memberWave:{...config.memberWave,probabilityEnabled:false}},'toggles');assert.equal(inspectWavePool(off,'a-east').configuredP,.2);
 assert.throws(()=>createWave({...config,model:'C'},'no-p'),/no probability parameter/);
 const disabled=createWave({...config,memberWave:{...config.memberWave,enabled:false}},'toggles');assert.equal(disabled.memberReleaseLots,undefined);
});

test('Unicode rule ties use environment-independent ordering for both decisions and quota lots',()=>{
 const rules=[probability('ä',['a'],4),probability('中',['a'],3),probability('Z',['a'],2)];
 let s=createWave(fixture({memberWave:mw(rules,{combination:'priority'})}),'unicode-tie');
 s=advanceWaveSeconds(s,60);
 assert.deepEqual(inspectWavePool(s,'a-east').ruleIds,['Z']);
 s=manualWaveDraw(s,'a-east',{advanceSeconds:0});
 assert.equal(s.manual.history[0].effectiveP,.4);
 assert.ok(replayWave(s).valid);
 const quotas=[release('ä',1,2,1),release('中',1,2,1),release('Z',1,2,1)];
 s=createWave(fixture({memberWave:mw(quotas,{releaseEnabled:true,probabilityEnabled:false})}),'unicode-lots');
 assert.deepEqual(s.memberReleaseLots['a-east'].map(lot=>lot.id),['Z','ä','中']);
 s=advanceWaveSeconds(s,60);
 assert.ok(replayWave(s).valid);
});


test('pure current-demand inspection uses the population calculation and observes exact plan boundaries without RNG changes',()=>{
 const pools=[fixture().pools[0],fixture().pools[2]];
 const config=fixture({pools,baseEntriesPerMinute:60,memberWave:mw([],{
   probabilityEnabled:false,herdingEnabled:false,demandEnabled:true,
   behavior:{enabled:true,baseMemberWeights:{a:3,b:1},plans:[{id:'shift',start:1,end:2,mode:'redistribute',fraction:.5,from:{memberIds:['a']},to:{memberIds:['b']}}]},
 })});
 let s=createWave(config,'pure-inspect');
 let original=structuredClone(s);
 assert.deepEqual(inspectWaveDemand(s).rates,{'a-east':45,'b-east':15});
 assert.deepEqual(s,original);
 s=advanceWaveSeconds(s,60);original=structuredClone(s);
 const current=inspectWaveDemand(s);
 assert.deepEqual(current.rates,{'a-east':22.5,'b-east':37.5});
 assert.equal(current.totalRate,60);
 assert.equal(current.memberBehavior.reportFollowRate,0);
 assert.deepEqual(s,original,'inspection must not mutate history, queues or random state');
 const after=advanceWaveSeconds(s,1);
 assert.equal(after.series[1].pools['a-east'].memberDemand.rate,current.rates['a-east']);
 assert.equal(after.series[1].pools['b-east'].memberDemand.rate,current.rates['b-east']);
 assert.ok(replayWave(after).valid);
});


test('the ticket consuming the final carried slot keeps its pre-decision quota provenance',()=>{
 const pools=[{...fixture().pools[0],p:1,capacity:1}];
 let s=createWave(fixture({pools,memberWave:mw([release('carry-last',0,1,1,{rollover:true})],{
   releaseEnabled:true,probabilityEnabled:false,
 })}),'final-carried-slot');
 s=advanceWaveSeconds(s,120);
 s=manualWaveDraw(s,'a-east',{advanceSeconds:0});
 const record=s.manual.history[0];
 assert.equal(record.outcome,true);
 assert.equal(record.before.available,1);
 assert.equal(record.after.available,0);
 assert.deepEqual(record.memberPolicy.carriedReleaseRuleIds,['carry-last']);
 assert.deepEqual(record.memberPolicy.availableReleaseLots,[{id:'carry-last',remaining:1,end:1,rollover:true,carried:true}]);
 assert.deepEqual(inspectWavePool(s,'a-east').availableReleaseLots,[]);
 assert.ok(replayWave(s).valid);
});
