import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeBaselineDemand, baselineDemandRates, baselineGrowthBound, demandRates} from '../dist/wave-demand.js';
import {memberBehaviorGrowthBound} from '../dist/wave-member-behavior.js';
import {createWave, normalizeWaveConfig, inspectWaveDemand, inspectWavePool, advanceWaveSeconds, manualWaveDraw, replayWave, runWave} from '../dist/wave-engine.js';
const pools=[
  {id:'a-east',memberIds:['a'],venue:'east',weight:1,p:.08,capacity:100000},
  {id:'b-west',memberIds:['b'],venue:'west',weight:1,p:.08,capacity:100000},
];
const config=(extra={})=>({durationMinutes:60,baseEntriesPerMinute:100,model:'A',pools,reportProbability:0,
  reportDelayMin:0,reportDelayMax:0,baselineDemand:{enabled:true,mode:'redistribute',memberWeights:{a:3,b:1}},...extra});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);

test('baseline is validated once, retains inactive preferences, and never mutates supplied maps',()=>{
  const raw={enabled:true,memberWeights:{a:3,b:1,c:2},groupWeights:{inactive:4},venueWeights:{future:2},poolWeights:{later:3}};
  const saved=structuredClone(raw), normalized=normalizeBaselineDemand(raw,pools);
  assert.deepEqual(raw,saved);
  const allocation=baselineDemandRates({pools,baselineDemand:normalized},100);
  assert.deepEqual(allocation.rates,{'a-east':75,'b-west':25});
  assert.deepEqual(allocation.inactiveWeights,{memberWeights:['c'],groupWeights:['inactive'],venueWeights:['future'],poolWeights:['later']});
  assert.deepEqual(normalizeBaselineDemand(normalized,pools),normalized);
  assert.throws(()=>normalizeBaselineDemand({...raw,memberWeights:{a:Infinity}},pools),/Invalid/);
  assert.throws(()=>normalizeBaselineDemand({...raw,memberWeights:{a:'3'}},pools),/Invalid/);
  assert.throws(()=>normalizeBaselineDemand({...raw,memberWeights:JSON.parse('{"__proto__":3}')},pools),/Invalid/);
  assert.throws(()=>normalizeBaselineDemand({...raw,mode:'guess'},pools),/Invalid/);
  assert.throws(()=>normalizeBaselineDemand({...raw,enabled:1},pools),/Invalid/);
  assert.throws(()=>normalizeBaselineDemand({...raw,start:0},pools),/Unknown/);
});

test('baseline composed factor has a hard bound; overrides replace factors rather than multiply twice',()=>{
  assert.throws(()=>normalizeBaselineDemand({memberWeights:{a:11},venueWeights:{east:10}},pools),/composed weight/);
  const baselineDemand=normalizeBaselineDemand({memberWeights:{a:11},venueWeights:{east:10},poolWeights:{'a-east':2}},pools);
  const rates=baselineDemandRates({pools,baselineDemand},90);
  assert.deepEqual(rates.multipliers,{'a-east':2,'b-west':1});
  assert.deepEqual(rates.rates,{'a-east':60,'b-west':30});
  assert.throws(()=>normalizeBaselineDemand({memberWeights:{a:0,b:0}},pools),/cannot zero/);
  assert.doesNotThrow(()=>normalizeBaselineDemand({enabled:false,memberWeights:{a:0,b:0}},pools));
  assert.equal(baselineDemandRates({pools,baselineDemand:normalizeBaselineDemand({mode:'growth',memberWeights:{a:0,b:0}},pools)},90).totalRate,0);
});

test('new baseline demand changes pool arrivals before growth shock, conservative shock and report follow',()=>{
  const c=normalizeWaveConfig(config({demandShocks:[
    {id:'growth',start:0,end:10,multiplier:2,mode:'growth',targets:{memberIds:['a']}},
    {id:'transfer',start:0,end:10,multiplier:3,mode:'redistribute',targets:{memberIds:['b']}},
  ]}));
  const d=demandRates(c,0,{'b-west':2});
  assert.deepEqual(d.originalRates,{'a-east':50,'b-west':50});
  assert.deepEqual(d.baselineRates,{'a-east':75,'b-west':25});
  near(d.postShockRates['a-east'],350/3);near(d.postShockRates['b-west'],175/3);
  near(d.postFollowRates['a-east'],350/3);near(d.postFollowRates['b-west'],350/3);
  assert.deepEqual(d.finalRates,d.rates);
  assert.deepEqual(c.pools.map(p=>p.p),[.08,.08]);
  assert.deepEqual(demandRates(c,11).rates,{'a-east':75,'b-west':25});
});

test('member scheduled transfers precede report follow and legacy popularity is not applied a second time',()=>{
  const c=config({follow:{enabled:true,growthPerReport:1,maxMultiplier:5},memberWave:{enabled:true,
    releaseEnabled:false,probabilityEnabled:false,behavior:{enabled:true,baseMemberWeights:{a:99,b:1},
      plans:[{id:'plan',start:0,end:60,fraction:.5,mode:'redistribute',from:{memberIds:['a']},to:{memberIds:['b']}}],
      followRules:[{id:'report',source:{memberIds:['b']},from:{memberIds:['b']},to:{memberIds:['a']},mode:'redistribute',fractionPerReport:.2,maxFraction:1,delaySeconds:1,durationSeconds:30}]
    }}});
  const s=createWave(c,'new-stage-order');
  s.followActive['b-west']=1;
  s.memberBehavior.active.report=1;
  const snapshot=structuredClone(s), d=inspectWaveDemand(s);
  assert.deepEqual(d.baselineRates,{'a-east':75,'b-west':25});
  assert.deepEqual(d.postPlannedDemandRates,{'a-east':37.5,'b-west':62.5});
  assert.deepEqual(d.postFollowRates,{'a-east':37.5,'b-west':125});
  assert.deepEqual(d.rates,{'a-east':62.5,'b-west':100});
  assert.deepEqual(s,snapshot,'pure inspection must leave RNG and queues alone');
  assert.deepEqual(d.memberBehavior.effects.map(e=>e.id),['plan','report']);
});

test('baseline remains active without Member Wave and through demand/herding ablation flags',()=>{
  const a=createWave(config(),'independent');
  const b=createWave(config({memberWave:{enabled:false,behavior:{enabled:true,baseMemberWeights:{a:0,b:100}}}}),'independent');
  const c=createWave(config({memberWave:{enabled:true,demandEnabled:false,herdingEnabled:false,
    behavior:{enabled:true,baseMemberWeights:{a:0,b:100}}}}),'independent');
  for(const s of [a,b,c])assert.deepEqual(inspectWaveDemand(s).rates,{'a-east':75,'b-west':25});
});

test('disabled explicit baseline suppresses old popularity, absent baseline keeps old behavior and shape',()=>{
  const legacy=config({memberWave:{enabled:true,behavior:{enabled:true,baseMemberWeights:{a:3,b:1}}}});
  delete legacy.baselineDemand;
  const previous=createWave(legacy,'legacy');
  assert.deepEqual(inspectWaveDemand(previous).rates,{'a-east':75,'b-west':25});
  assert.equal(Object.hasOwn(previous.config,'baselineDemand'),false);
  assert.equal(Object.hasOwn(inspectWaveDemand(previous),'baselineRates'),false);
  const disabled=createWave({...legacy,baselineDemand:{enabled:false,memberWeights:{a:3,b:1}}},'legacy');
  assert.deepEqual(inspectWaveDemand(disabled).rates,{'a-east':50,'b-west':50});
});

test('growth budgets count raw baseline scale once; redistribute cannot inflate total budget',()=>{
  const growth=normalizeWaveConfig(config({baselineDemand:{mode:'growth',memberWeights:{a:3,b:1}}}));
  assert.equal(baselineGrowthBound(growth),2);
  assert.equal(inspectWaveDemand(createWave(growth,'budget')).totalRate,200);
  assert.equal(baselineGrowthBound(normalizeWaveConfig(config())),1);
  assert.equal(baselineGrowthBound(normalizeWaveConfig(config({baselineDemand:{mode:'growth',memberWeights:{a:.5,b:.5}}}))),1);
  assert.throws(()=>normalizeWaveConfig(config({durationMinutes:1000,baseEntriesPerMinute:101,
    baselineDemand:{mode:'growth',memberWeights:{a:100,b:100}}})),/workload/);
});

test('workload bounds include sequential plan and report growth cross terms only in the new pipeline',()=>{
  const memberWave={enabled:true,behavior:{enabled:true,
    plans:[{id:'plan-growth',start:0,end:60,mode:'growth',fraction:1,to:{memberIds:['a']}}],
    followRules:[{id:'report-growth',source:{memberIds:['a']},mode:'growth',fractionPerReport:1,maxFraction:1,to:{memberIds:['a']}}],
  }};
  const c=normalizeWaveConfig(config({memberWave}));
  assert.equal(memberBehaviorGrowthBound(c.memberWave.behavior,c.memberWave),3);
  assert.equal(memberBehaviorGrowthBound(c.memberWave.behavior,c.memberWave,{sequential:true}),4);
  const s=createWave(c,'sequential-growth');
  s.memberBehavior.active['report-growth']=1;
  assert.equal(inspectWaveDemand(s).totalRate,400);
  const large=config({baseEntriesPerMinute:50000,memberWave});
  assert.throws(()=>normalizeWaveConfig(large),/workload/);
  delete large.baselineDemand;
  assert.doesNotThrow(()=>normalizeWaveConfig(large),'legacy3x budget remains compatible');
});

test('real arrivals follow baseline shares over a long run while probabilities remain fixed',()=>{
  const s=runWave(config(),'baseline-population-validation');
  assert.ok(s.pools['a-east'].entries>4000 && s.pools['a-east'].entries<5000);
  assert.ok(s.pools['b-west'].entries>1200 && s.pools['b-west'].entries<1800);
  for(const p of s.config.pools){
    const ledger=s.pools[p.id];
    assert.ok(Math.abs(ledger.wins/ledger.entries-.08)<.025);
    assert.equal(ledger.wins+ledger.available+ledger.unreleased+ledger.discarded,p.capacity);
    assert.equal(inspectWavePool(s,p.id).configuredP,.08);
  }
  assert.ok(replayWave(s).valid);
  assert.equal(inspectWaveDemand(s).totalRate,0);
  assert.deepEqual(inspectWaveDemand(s).finalRates,{'a-east':0,'b-west':0});
});

test('baseline changes no decision RNG at the same time; zero-interval draws and paced replay are deterministic',()=>{
  const raw=config({baseEntriesPerMinute:0});
  let baseline=createWave(raw,'draw-invariance');
  const oldRaw=structuredClone(raw);delete oldRaw.baselineDemand;
  let legacy=createWave(oldRaw,'draw-invariance');
  for(let i=0;i<100;i++){
    baseline=manualWaveDraw(baseline,'a-east',{advanceSeconds:0});
    legacy=manualWaveDraw(legacy,'a-east',{advanceSeconds:0});
    assert.equal(baseline.manual.history.at(-1).outcome,legacy.manual.history.at(-1).outcome);
    assert.equal(baseline.manual.history.at(-1).effectiveP,.08);
  }
  assert.equal(baseline.nowSeconds,0);
  assert.ok(replayWave(baseline).valid);
  let paced=createWave(config(),'paced-baseline');
  paced=advanceWaveSeconds(paced,30*60);
  for(let i=0;i<20;i++)paced=manualWaveDraw(paced,'a-east',{advanceSeconds:3});
  assert.ok(replayWave(paced).valid);
});
