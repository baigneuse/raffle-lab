import test from 'node:test';
import assert from 'node:assert/strict';
import {createWave,createWaveRunner,inspectWavePool} from '../dist/wave-engine.js';
import {compileResearchCase,simulateResearchCase} from '../dist/wave-research-analysis.js';
import {makeResearchStudy} from '../dist/wave-research-preset.js';

const target='validation-a';
function scenario(model='A',member=false){
  const c={durationMinutes:10,startDateTime:'2030-01-01T10:00',utcOffsetMinutes:540,model,
    baseEntriesPerMinute:8,traffic:[{start:7,end:8,multiplier:1.5}],
    baselineDemand:{enabled:true,mode:'redistribute',groupCombination:'mean',memberWeights:{a:2,b:1}},
    demandShocks:[{id:'target-growth',start:2,end:4,multiplier:2,mode:'growth',targets:{memberIds:['a']}},
      {id:'other-growth',start:5,end:7,multiplier:3,mode:'growth',targets:{memberIds:['b']}}],
    reportProbability:.6,reportDelayMin:0,reportDelayMax:2,follow:{enabled:false},rollover:true,
    pools:[{id:target,memberIds:['a'],prizeId:'touch',venue:'east',p:.2,capacity:16,weight:1,releases:[{minute:0,amount:4},{minute:6,amount:12}]},
      {id:'validation-b',memberIds:['b'],prizeId:'touch',venue:'east',p:.1,capacity:20,weight:1,releases:[{minute:0,amount:4},{minute:6,amount:16}]}]};
  if(member)c.memberWave={enabled:true,releaseEnabled:true,probabilityEnabled:false,demandEnabled:true,herdingEnabled:false,
    behavior:{enabled:false,plans:[],followRules:[]},rules:[
      {id:'early',kind:'release',scope:'member',targetIds:['a'],start:0,end:4,amountMode:'count',amount:5,rollover:false},
      {id:'late',kind:'release',scope:'member',targetIds:['a'],start:4,end:10,amountMode:'count',amount:11,rollover:true}]};
  return c;
}
function moment(values){const mean=values.reduce((a,b)=>a+b,0)/values.length;return {mean,variance:values.reduce((n,x)=>n+(x-mean)**2,0)/(values.length-1)};}
function statisticallyClose(actual,expected,label){
  const a=moment(actual),b=moment(expected),se=Math.sqrt(a.variance/actual.length+b.variance/expected.length);
  assert.ok(Math.abs(a.mean-b.mean)<=6*se+.1,`${label}: live=${a.mean}, batch=${b.mean}, 6SE=${6*se}`);
}

for(const [label,model,member] of [['fixed','A',false],['timed','B',false],['member non-rollover','B',true]]){
  test(`independent validation: ${label} batch matches live competing-entry engine under scarce inventory`,()=>{
    const config=scenario(model,member),plan=compileResearchCase(config,target,9),live=[],batch=[];
    for(let i=0;i<400;i++){
      const runner=createWaveRunner(createWave(config,`independent-live-${label}-${i}`));
      runner.advance(9*60);
      const before={...runner.state.pools[target]},p=inspectWavePool(runner.state,target).effectiveP;
      for(let j=0;j<8;j++)runner.draw(target,{advanceSeconds:0});
      live.push({entries:before.entries,wins:before.wins,available:before.available,discarded:before.discarded,manualWins:runner.state.manual.wins,entryP:p});
      const result=simulateResearchCase(plan,{seed:`independent-batch-${label}`,trialIndex:i,tickets:8});
      batch.push({...result.entrySnapshot,manualWins:result.manualHistory.filter(row=>row.outcome).length,entryP:result.entrySnapshot.effectiveP});
      assert.equal(result.finalSnapshot.available+result.finalSnapshot.unreleased+result.finalSnapshot.wins+result.finalSnapshot.discarded,16);
      assert.ok(result.manualHistory.every(row=>row.minute===9&&[0,.2].includes(row.effectiveP)));
    }
    for(const field of ['entries','wins','available','discarded','manualWins','entryP'])statisticallyClose(live.map(x=>x[field]),batch.map(x=>x[field]),`${label} ${field}`);
    // Full event baseline allocation is 8 * (2 / 3); neither pool selection nor
    // the other member's growth is allowed to renormalize it to all eight.
    const expected=(8*2/3)*(9+2+.5);
    assert.ok(Math.abs(plan.expectedBackgroundEntries-expected)<1e-10);
    assert.ok(Math.abs(moment(batch.map(x=>x.entries)).mean-expected)<1.7);
  });
}

test('independent validation: member expiry and fresh quota occur before same-time entry without background clock jumps',()=>{
  const config=scenario('B',true);config.baseEntriesPerMinute=0;
  config.pools[0].p=1;config.memberWave.rules[1].amount=2;
  const plan=compileResearchCase(config,target,4),result=simulateResearchCase(plan,{seed:'boundary-order',tickets:4,keepHistory:true});
  const runner=createWaveRunner(createWave(config,'boundary-order'));runner.advance(240);
  const expected=runner.state.pools[target];
  for(const key of ['available','unreleased','released','wins','remaining','discarded','entries'])assert.equal(result.entrySnapshot[key],expected[key],key);
  assert.equal(result.entrySnapshot.discarded,5);
  assert.equal(result.entrySnapshot.available,2);
  for(let i=0;i<4;i++)runner.draw(target,{advanceSeconds:0});
  assert.deepEqual(result.manualHistory.map(x=>x.outcome),runner.state.manual.history.map(x=>x.outcome));
  assert.deepEqual(result.manualHistory.map(x=>x.effectiveP),[1,1,0,0]);
  assert.equal(runner.state.nowSeconds,240);
});

test('independent validation: saved study probabilities remain existing values despite member demand weights',()=>{
  const study=makeResearchStudy();
  const expected={'skz-suiatsu-hi-touch-felix-kanto':.03556912381212764,'skz-suiatsu-hi-touch-seungmin-kanto':.0525068018179027,'skz-suiatsu-talk-all-kanto':.019049112498038895};
  for(const {config}of study.models){
    assert.equal(config.pools.length,53);
    for(const [id,p]of Object.entries(expected))assert.equal(config.pools.find(pool=>pool.id===id).p,p);
    assert.equal(config.follow.enabled,false);
    assert.ok(!config.memberWave?.probabilityEnabled);
  }
  assert.deepEqual(study.cases.map(row=>row.entryMinute),[550,605,550,605]);
  assert.deepEqual(study.models[0].config.demandShocks.map(row=>[row.start,row.end]),[[30,105],[210,255],[360,420],[470,530],[540,600],[595,645]]);
});

test('independent validation: compressed trace distinguishes no entries, last-entry depletion and later zero-probability entries',()=>{
  const plan=compileResearchCase({model:'A',durationMinutes:2,baseEntriesPerMinute:.5,reportProbability:0,
    pools:[{id:target,p:1,capacity:1,weight:1}]},target,1);
  const cases=new Map();
  for(let trialIndex=0;trialIndex<200&&cases.size<3;trialIndex++){
    const result=simulateResearchCase(plan,{seed:'trace-probability-edge',trialIndex,tickets:1,keepHistory:true});
    const row=result.segments[0];
    cases.set(Math.min(row.entries,2),row);
  }
  assert.equal(cases.size,3);
  assert.equal(cases.get(0).effectivePRange,null,'no decision does not fabricate a probability range');
  assert.deepEqual(cases.get(1).effectivePRange,{min:1,max:1},'quota consumed by the final entry does not invent a later zero-p decision');
  assert.deepEqual(cases.get(2).effectivePRange,{min:0,max:1},'entries after quota depletion have zero effective probability');
});
