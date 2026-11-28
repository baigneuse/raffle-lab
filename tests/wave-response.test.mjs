import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeResponseCurve, responseChanges, responseIntensity } from '../dist/wave-response.js';
import { normalizeMemberBehavior, createMemberBehaviorState, memberBehaviorOnReport, advanceMemberBehavior, memberBehaviorRates, nextMemberBehaviorBoundary } from '../dist/wave-member-behavior.js';
import { demandRates } from '../dist/wave-demand.js';
const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<1e-9,`${actual} != ${expected}`);

test('response windows use simulated offsets and expire at their exclusive end',()=>{
  assert.equal(normalizeResponseCurve(undefined,7200),undefined);
  const curve=normalizeResponseCurve({type:'uniform'},7200);
  assert.deepEqual(curve,{type:'uniform'});
  assert.deepEqual(responseChanges(curve,7200,3),[{offsetSeconds:0,delta:3},{offsetSeconds:7200,delta:-3}]);
  for(const second of [0,1,900,1800,3600,7199])assert.equal(responseIntensity(curve,7200,second),1);
  assert.equal(responseIntensity(curve,7200,-1),0);
  assert.equal(responseIntensity(curve,7200,7200),0);
});

test('burst-decay and delayed peak retain distinct temporal demand with bounded amplitude',()=>{
  const decay=normalizeResponseCurve({type:'burst-decay',stepSeconds:60,decayHalfLifeSeconds:1800},7200);
  near(responseIntensity(decay,7200,0),1);
  near(responseIntensity(decay,7200,1800),.5);
  near(responseIntensity(decay,7200,3600),.25);
  const delayed=normalizeResponseCurve({type:'delayed-peak',stepSeconds:60,peakSeconds:1800},7200);
  near(responseIntensity(delayed,7200,0),0);
  near(responseIntensity(delayed,7200,900),.5);
  near(responseIntensity(delayed,7200,1800),1);
  near(responseIntensity(delayed,7200,4500),.5);
  for(const shape of [decay,delayed]){
    const changes=responseChanges(shape,7200);
    near(changes.reduce((sum,c)=>sum+c.delta,0),0);
    assert.ok(changes.length<245);
    for(let second=0;second<=7200;second+=30){const v=responseIntensity(shape,7200,second);assert.ok(v>=0&&v<=1);}
  }
});

test('custom response steps preserve user-specified quiet periods and multiple peaks',()=>{
  const curve={type:'custom',points:[{offsetSeconds:0,intensity:.2},{offsetSeconds:900,intensity:1},{offsetSeconds:2700,intensity:.4},{offsetSeconds:4200,intensity:0},{offsetSeconds:5400,intensity:.7}]};
  assert.deepEqual(normalizeResponseCurve(curve,7200),curve);
  for(const [at,value]of [[0,.2],[899,.2],[900,1],[2700,.4],[4200,0],[5399,0],[5400,.7],[7200,0]])near(responseIntensity(curve,7200,at),value);
  assert.throws(()=>normalizeResponseCurve({type:'custom',points:[{offsetSeconds:10,intensity:1}]},7200),/start at zero/);
  assert.throws(()=>normalizeResponseCurve({type:'custom',points:[{offsetSeconds:0,intensity:1.2}]},7200),/intensity/);
  assert.throws(()=>normalizeResponseCurve({type:'custom',points:[{offsetSeconds:0,intensity:1},{offsetSeconds:0,intensity:0}]},7200),/strictly ordered/);
  assert.throws(()=>normalizeResponseCurve({type:'burst-decay',stepSeconds:1},7200),/step seconds/);
  assert.throws(()=>normalizeResponseCurve({type:'delayed-peak',peakSeconds:7200},7200),/peak seconds/);
});

const pools=[{id:'a',memberIds:['a'],prizeId:'touch',venue:'east',p:.1,weight:1},{id:'b',memberIds:['b'],prizeId:'touch',venue:'east',p:.2,weight:1}];
function setup(responseCurve){
  const rule={id:'follow-a-to-b',source:{memberIds:['a']},from:{},to:{memberIds:['b']},mode:'growth',fractionPerReport:.1,maxFraction:.6,delaySeconds:0,durationSeconds:7200,...(responseCurve?{responseCurve}:{})};
  const config={durationMinutes:240,pools:structuredClone(pools),baseEntriesPerMinute:100,traffic:[],demandShocks:[],memberWave:{enabled:true,herdingEnabled:true,behavior:normalizeMemberBehavior({enabled:true,followRules:[rule]},pools,240)}};
  return {config,state:createMemberBehaviorState(config.memberWave.behavior)};
}
const rates=({config,state},second)=>memberBehaviorRates(config,second,demandRates(config,Math.floor(second/60)),state);

test('member follower curve starts after a published report and distributes demand across two hours without changing p',()=>{
  const testWorld=setup({type:'delayed-peak',stepSeconds:60,peakSeconds:1800});
  const before=structuredClone(testWorld.config);
  assert.equal(rates(testWorld,0).totalRate,100);
  memberBehaviorOnReport(testWorld.config,testWorld.state,0,'a',2);
  advanceMemberBehavior(testWorld.state,0);
  assert.equal(rates(testWorld,0).totalRate,100);
  const measured=[];
  for(const second of [1,901,1801,3601,5401,7201]){
    advanceMemberBehavior(testWorld.state,second);measured.push(rates(testWorld,second).totalRate);
  }
  measured.forEach((value,index)=>near(value,[100,110,120,100+20*2/3,100+20/3,100][index]));
  assert.deepEqual(testWorld.config,before);
  assert.deepEqual(testWorld.state.changes,{});
  assert.equal(testWorld.state.active['follow-a-to-b'],0);
});

test('multiple published reports superpose on one member demand queue and respect the existing response cap',()=>{
  const world=setup({type:'burst-decay',stepSeconds:60,decayHalfLifeSeconds:1800});
  memberBehaviorOnReport(world.config,world.state,0,'a',4);
  advanceMemberBehavior(world.state,1);near(rates(world,1).totalRate,140);
  advanceMemberBehavior(world.state,1801);near(rates(world,1801).totalRate,120);
  memberBehaviorOnReport(world.config,world.state,1801,'a',10);
  assert.equal(nextMemberBehaviorBoundary(world.config.memberWave.behavior,world.state,1801),1802);
  advanceMemberBehavior(world.state,1802);near(rates(world,1802).totalRate,160);
  assert.equal(rates(world,1802).memberBehavior.effects[0].fraction,.6);
  advanceMemberBehavior(world.state,9002);near(rates(world,9002).totalRate,100);
  assert.equal(world.state.active['follow-a-to-b'],0);
});

test('response queues give the same demand state whether advanced in one step or split around boundaries',()=>{
  const a=setup({type:'custom',points:[{offsetSeconds:0,intensity:.5},{offsetSeconds:600,intensity:1},{offsetSeconds:1200,intensity:.1},{offsetSeconds:3600,intensity:0}]});
  memberBehaviorOnReport(a.config,a.state,0,'a',4);
  const b=structuredClone(a);
  advanceMemberBehavior(a.state,1800);
  for(const second of [0,1,600,601,1200,1201,1800])advanceMemberBehavior(b.state,second);
  assert.deepEqual(a,b);assert.deepEqual(rates(a,1800),rates(b,1800));
});

test('legacy member follower rules retain their original shape and rectangular queue',()=>{
  const world=setup();
  assert.equal(Object.hasOwn(world.config.memberWave.behavior.followRules[0],'responseCurve'),false);
  const boundaries=memberBehaviorOnReport(world.config,world.state,0,'a',2);
  assert.deepEqual(boundaries,[1,7201]);
  assert.deepEqual(world.state.changes,{1:{'follow-a-to-b':2},7201:{'follow-a-to-b':-2}});
});
