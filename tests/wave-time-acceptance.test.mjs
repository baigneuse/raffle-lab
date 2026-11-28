import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createWave, advanceWaveSeconds, manualWaveDraw, replayWave,
  inspectWaveDemand, inspectWaveRecent, createWaveRunner, enableTemporalTracking,
} from '../dist/wave-engine.js';
import { createWaveClock } from '../dist/wave-clock.js';

const fixture=(extra={})=>({
  eventId:'independent-time-acceptance',startDateTime:'2031-02-03T18:00',utcOffsetMinutes:540,
  durationMinutes:180,model:'A',baseEntriesPerMinute:30,
  reportProbability:0,reportDelayMin:0,reportDelayMax:0,
  pools:[{id:'target',memberIds:['member-x'],prizeId:'touch',venue:'east',p:.15,capacity:100000,weight:1}],
  temporal:{enabled:true,reportSignals:[{second:0,poolId:'target',count:1,source:'scenario-assumption',label:'Assumed initial report'}]},
  follow:{enabled:true,growthPerReport:2,delayMinutes:0,durationMinutes:120,maxMultiplier:5,
    responseCurve:{type:'custom',points:[{offsetSeconds:0,intensity:.2},{offsetSeconds:900,intensity:1},{offsetSeconds:2700,intensity:.6},{offsetSeconds:5400,intensity:.1}]}},
  ...extra,
});
const withoutActions=s=>{const x=structuredClone(s);delete x.actions;return x;};
const window=(recent,minutes)=>recent.windows.find(row=>row.minutes===minutes);
const conserve=s=>{for(const p of s.config.pools){const l=s.pools[p.id];assert.equal(l.wins+l.available+l.unreleased+l.discarded,p.capacity);assert.equal(l.remaining,l.available+l.unreleased);assert.ok(l.available>=0&&l.wins<=p.capacity);}};
function fakeTime(){
  let now=0,id=0;const jobs=new Map();
  const next=()=>[...jobs.entries()].sort((a,b)=>a[1].at-b[1].at||a[0]-b[0])[0];
  return {now:()=>now,scheduler:{setTimeout(fn,ms){const key=++id;jobs.set(key,{at:now+ms,fn});return key;},clearTimeout(key){jobs.delete(key);}},
    elapse(ms){const end=now+ms;let budget=100000;while(next()?.[1].at<=end){assert.ok(--budget>0);const [key,job]=next();jobs.delete(key);now=Math.max(now,job.at);job.fn();}now=end;}};
}

test('time acceptance: an assumed report creates a two-hour arrival response without fabricating actual reports or changing fixed p',()=>{
  let s=createWave(fixture(),'two-hour-demand');
  assert.equal(s.totalReports,0);assert.equal(s.totalWins,0);assert.equal(s.totalEntries,0);
  s=advanceWaveSeconds(s,1);assert.ok(Math.abs(inspectWaveDemand(s).rates.target-42)<1e-10);
  s=advanceWaveSeconds(s,900);assert.ok(Math.abs(inspectWaveDemand(s).rates.target-90)<1e-10);
  assert.ok(s.totalEntries>300);assert.ok(s.totalWins>0);assert.equal(s.manual.count,0);
  s=advanceWaveSeconds(s,899);const entered=structuredClone(s);
  const frozen=inspectWaveRecent(s,'target');
  for(let i=0;i<60;i++)s=manualWaveDraw(s,'target',{advanceSeconds:0});
  assert.equal(s.nowSeconds,1800);assert.equal(s.totalEntries,entered.totalEntries+60);
  assert.equal(s.pools.target.entries-s.pools.target.manualEntries,entered.pools.target.entries);
  assert.equal(s.totalReports,0,'External scenario signals must not become simulated winning reports.');
  assert.ok(s.manual.history.every(row=>row.second===1800&&row.effectiveP===.15));
  assert.deepEqual(s.manual.history[0].recentActivity,frozen);
  const history=structuredClone(s.manual.history);
  s=advanceWaveSeconds(s,5401);
  assert.ok(s.totalEntries>entered.totalEntries+60,'Following continues after manual input stops.');
  assert.equal(inspectWaveDemand(s).rates.target,30,'The original response ends after its declared duration.');
  assert.deepEqual(s.manual.history,history);assert.ok(replayWave(s).valid);conserve(s);
});

test('time acceptance: exact recent background windows equal actual counters and exclude the current manual decision',()=>{
  const c=fixture({baseEntriesPerMinute:120,reportProbability:1,follow:{enabled:false},temporal:{enabled:true},
    pools:[{...fixture().pools[0],p:1}]});
  let s=createWave(c,'window-denominators');
  const checkpoints=new Map([[0,{entries:0,wins:0,reports:0}]]);
  for(const at of [900,1500,1800]){
    s=advanceWaveSeconds(s,at-s.nowSeconds);
    checkpoints.set(at,{entries:s.totalEntries,wins:s.totalWins,reports:s.totalReports});
  }
  const recent=inspectWaveRecent(s,'target'),current=checkpoints.get(1800);
  for(const minutes of [5,15,30]){
    const row=window(recent,minutes),previous=checkpoints.get(1800-minutes*60);
    assert.equal(row.complete,true);assert.equal(row.endSecond,1800);assert.equal(row.startSecond,1800-minutes*60);
    for(const metric of ['entries','wins','reports']){
      assert.equal(row.pool[metric],current[metric]-previous[metric]);
      assert.equal(row.all[metric],row.pool[metric]);
    }
  }
  s=manualWaveDraw(s,'target',{advanceSeconds:3});
  const row=s.manual.history[0];
  assert.deepEqual(row.recentActivity,recent);assert.equal(row.second,1800);assert.equal(row.outcome,true);
  assert.equal(row.before.wins,current.wins);assert.equal(row.after.wins,current.wins+1);
  assert.equal(s.nowSeconds,1803);assert.ok(s.totalEntries>current.entries+1);
  const later=window(inspectWaveRecent(s,'target'),5);
  assert.equal(later.pool.actualWins,later.pool.wins+1);
  assert.equal(later.pool.visibleReports,later.pool.reports+1);
  assert.ok(replayWave(s).valid);
});

test('time acceptance: independent playback advances a real world, then paused same-second bursts preserve its spent quota',()=>{
  const time=fakeTime();let s=createWave(fixture(),'independent-playback');
  const clock=createWaveClock({getState:()=>s,advance:seconds=>{s=advanceWaveSeconds(s,seconds);},now:time.now,scheduler:time.scheduler,speed:60,maxChunkSeconds:30,tickMilliseconds:500});
  clock.start();time.elapse(30000);clock.pause();
  assert.equal(s.nowSeconds,1800);assert.equal(s.manual.count,0);assert.ok(s.totalWins>0);
  const entrants=s.totalEntries,consumed=s.pools.target.wins;
  for(let i=0;i<60;i++)clock.runAction(()=>{s=manualWaveDraw(s,'target',{advanceSeconds:0});});
  assert.equal(s.nowSeconds,1800);assert.equal(s.totalEntries,entrants+60);assert.ok(s.pools.target.wins>=consumed);
  time.elapse(120000);assert.equal(s.nowSeconds,1800);
  clock.start();time.elapse(1000);assert.equal(s.nowSeconds,1860);
  assert.ok(s.totalEntries>entrants+60);clock.dispose();assert.ok(replayWave(s).valid);conserve(s);
});

test('time acceptance: quota releases and response changes are chunk-invariant, including three-second manual intervals',()=>{
  const c=fixture({model:'B',durationMinutes:90,baseEntriesPerMinute:60,
    pools:[{...fixture().pools[0],p:.5,capacity:80,releases:[{minute:0,amount:10},{minute:15,amount:40},{minute:60,amount:30}]}],
    follow:{...fixture().follow,responseCurve:{type:'delayed-peak',stepSeconds:60,peakSeconds:1800}}});
  const initial=createWave(c,'split-release-response');
  let whole=advanceWaveSeconds(initial,1800),split=createWave(c,'split-release-response');
  for(const delta of [1,59,840,1,899])split=advanceWaveSeconds(split,delta);
  assert.deepEqual(withoutActions(split),withoutActions(whole));
  for(let i=0;i<60;i++){
    whole=manualWaveDraw(whole,'target',{advanceSeconds:3});
    split=manualWaveDraw(split,'target',{advanceSeconds:0});
    for(let second=0;second<3;second++)split=advanceWaveSeconds(split,1);
  }
  assert.deepEqual(withoutActions(split),withoutActions(whole));
  split=advanceWaveSeconds(split,3600-split.nowSeconds);assert.equal(split.pools.target.unreleased,0);
  assert.ok(split.pools.target.available<=30);conserve(split);assert.ok(replayWave(split).valid);
});

test('time acceptance: an old live world can enable tracing without replacing its old history or guessing previous participation',()=>{
  const c=fixture({temporal:undefined,follow:{enabled:false},baseEntriesPerMinute:0,reportProbability:1,reportDelayMin:2,reportDelayMax:2,
    pools:[{...fixture().pools[0],p:1}]});
  let s=manualWaveDraw(createWave(c,'late-tracking'),'target',{advanceSeconds:10});
  const old=structuredClone(s.manual.history);
  s=enableTemporalTracking(s);assert.equal(s.nowSeconds,10);assert.deepEqual(s.manual.history,old);
  assert.equal(inspectWaveRecent(s,'target').tracked,true);
  assert.equal(window(inspectWaveRecent(s,'target'),5).complete,false);
  s=advanceWaveSeconds(s,111);
  const recent=window(inspectWaveRecent(s,'target'),5);
  assert.equal(recent.pool.reports,null,'An old pending report has no known manual/background origin.');
  s=manualWaveDraw(s,'target',{advanceSeconds:0});
  assert.deepEqual(s.manual.history[0],old[0]);assert.ok(s.manual.history[1].recentActivity);
  assert.ok(replayWave(s).valid);
});

test('time acceptance: the hot-path runner preserves immutable semantics and rolls back invalid operations',()=>{
  const original=createWave(fixture(),'owned-world'),untouched=structuredClone(original);
  const runner=createWaveRunner(original);
  assert.notEqual(runner.state,original);
  let immutable=advanceWaveSeconds(original,1800);runner.advance(1800);
  for(let i=0;i<8;i++){
    immutable=manualWaveDraw(immutable,'target',{advanceSeconds:i%2?3:0});
    runner.draw('target',{advanceSeconds:i%2?3:0});
  }
  assert.deepEqual(runner.state,immutable);
  const frozen=runner.state.manual.history[0],reference=structuredClone(frozen);
  runner.advance(60);immutable=advanceWaveSeconds(immutable,60);
  assert.deepEqual(runner.state,immutable);assert.deepEqual(frozen,reference);
  assert.deepEqual(original,untouched,'The UI runner must own a detached world.');
  const before=structuredClone(runner.state);
  assert.throws(()=>runner.draw('missing-pool',{advanceSeconds:3}),/pool/i);
  assert.deepEqual(runner.state,before);
  assert.throws(()=>runner.advance(999999),/horizon|advance/i);
  assert.deepEqual(runner.state,before);assert.ok(replayWave(runner.state).valid);
});
