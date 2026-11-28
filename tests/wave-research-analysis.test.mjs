import test from 'node:test';
import assert from 'node:assert/strict';
import {compileResearchCase,simulateResearchCase,runResearchStudy} from '../dist/wave-research-analysis.js';
import {makeResearchStudy} from '../dist/wave-research-preset.js';
const config=(extra={})=>({durationMinutes:12,baseEntriesPerMinute:12,model:'A',reportProbability:.6,
  follow:{enabled:false},baselineDemand:{enabled:true,memberWeights:{a:3,b:1},mode:'redistribute'},
  pools:[{id:'a',memberIds:['a'],weight:1,p:.2,capacity:100,releases:[{minute:0,amount:10},{minute:5,amount:90}]},
    {id:'b',memberIds:['b'],weight:1,p:.2,capacity:100,releases:[{minute:0,amount:20},{minute:5,amount:80}]}],...extra});

test('research runner processes all background demand with the complete pool denominator, reproducibly',()=>{
  const plan=compileResearchCase(config(),'a',10),a=simulateResearchCase(plan,{seed:'background',tickets:60,keepHistory:true}),b=simulateResearchCase(plan,{seed:'background',tickets:60,keepHistory:true});
  assert.deepEqual(a,b);assert.equal(plan.expectedBackgroundEntries,90);
  assert.ok(a.entrySnapshot.entries>50);assert.ok(a.entrySnapshot.wins>0);
  assert.equal(a.entrySnapshot.available,100-a.entrySnapshot.wins);
  assert.equal(a.segments.reduce((sum,row)=>sum+row.entries,0),a.entrySnapshot.entries);
  assert.equal(a.manualHistory.length,60);assert.ok(a.manualHistory.every(row=>row.second===600&&row.effectiveP===.2));
  assert.equal(a.finalSnapshot.entries,a.entrySnapshot.entries+60);
});

test('research release, expiry and draw snapshots remain bounded and entry-boundary release happens before manual',()=>{
  const raw=config({model:'B',baseEntriesPerMinute:120,memberWave:{enabled:true,releaseEnabled:true,probabilityEnabled:false,herdingEnabled:false,rules:[
    {id:'early',kind:'release',scope:'pool',targetIds:['a'],start:0,end:2,amountMode:'count',amount:4,rollover:false},
    {id:'late',kind:'release',scope:'pool',targetIds:['a'],start:10,end:12,amountMode:'count',amount:6,rollover:true},
  ]}});
  const result=simulateResearchCase(compileResearchCase(raw,'a',10),{seed:'lots',tickets:100,keepHistory:true});
  assert.equal(result.entrySnapshot.available,6);assert.equal(result.entrySnapshot.unreleased,90);
  assert.ok(result.entrySnapshot.wins<=4);assert.equal(result.finalSnapshot.wins,10-result.entrySnapshot.discarded);
  assert.equal(result.manualHistory.at(-1).effectiveP,0);
  for(const row of result.manualHistory){assert.ok(row.availableAfter>=0);assert.equal(row.availableBefore-row.availableAfter,Number(row.outcome));}
});

test('unsupported feedback and probability mechanisms fail explicitly instead of being approximated',()=>{
  assert.throws(()=>compileResearchCase(config({follow:{enabled:true}}),'a',10),/following/);
  assert.throws(()=>compileResearchCase(config({model:'D'}),'a',10),/A\/B/);
  assert.throws(()=>compileResearchCase(config({memberWave:{enabled:true,probabilityEnabled:true}}),'a',10),/unchanged/);
  assert.throws(()=>compileResearchCase(config({memberWave:{enabled:true,behavior:{enabled:true,plans:[{id:'x',start:0,end:12,mode:'growth',fraction:1,to:{memberIds:['a']}}]}}}),'a',10),/transfers/);
});

test('study rows preserve trial counts, 30/60 pairing, fixed p, censoring and shared model inputs',()=>{
  const study=makeResearchStudy(),result=runResearchStudy(study,{trials:200});
  assert.equal(result.rows.length,24);assert.ok(result.rows.every(row=>row.trials===200));
  for(const target of study.cases)for(const model of study.models){
    const rows=result.rows.filter(row=>row.caseId===target.id&&row.modelId===model.id);
    assert.equal(rows[0].meanEntryAvailable,rows[1].meanEntryAvailable);
    assert.ok(rows[1].atLeastOneProbability>=rows[0].atLeastOneProbability);
    assert.ok(rows[1].meanWins>=rows[0].meanWins);
    for(const row of rows){assert.equal(row.atLeastOneProbability+row.noWinProbability,1);assert.equal(row.successes+row.noWinCount,200);assert.ok(row.drawEffectiveProbabilityRange.max<=row.configuredP);}
  }
  assert.deepEqual(result,runResearchStudy(study,{trials:200}));
});
