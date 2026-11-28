import test from 'node:test';
import assert from 'node:assert/strict';
import {createWaveClock} from '../dist/wave-clock.js';
import {createWave,advanceWaveSeconds,manualWaveDraw,replayWave} from '../dist/wave-engine.js';

function fakeTime(){
  let time=0,next=1;
  const tasks=new Map();
  const scheduler={setTimeout(fn,delay){const id=next++;tasks.set(id,{fn,due:time+delay});return id;},clearTimeout(id){tasks.delete(id);}};
  const nextTask=()=>[...tasks.entries()].sort((a,b)=>a[1].due-b[1].due||a[0]-b[0])[0];
  function one(){const task=nextTask();if(!task)return false;tasks.delete(task[0]);time=Math.max(time,task[1].due);task[1].fn();return true;}
  return {now:()=>time,scheduler,tasks,one,jump:ms=>{time+=ms;},elapse(ms){const end=time+ms;let limit=100000;while(nextTask()?.[1].due<=end){if(--limit===0)throw Error('Runaway scheduler');one();}time=end;}};
}
function fixture(extra={}){
  return {durationMinutes:10,eventId:'clock-event',startDateTime:'2030-01-01T18:00',model:'A',
    baseEntriesPerMinute:120,reportProbability:.8,reportDelayMin:0,reportDelayMax:0,
    pools:[{id:'pool',p:.5,capacity:1000,weight:1}],...extra};
}
function setup({config=fixture(),speed=1,maxChunkSeconds=30,tickMilliseconds=100,advance:custom,...options}={}){
  const time=fakeTime(),errors=[],statuses=[];
  let state=createWave(config,'playback-seed');
  const controller=createWaveClock({getState:()=>state,advance:seconds=>{state=custom?custom(state,seconds):advanceWaveSeconds(state,seconds);},onError:e=>errors.push(e),onStatus:s=>statuses.push(s),speed,maxChunkSeconds,tickMilliseconds,now:time.now,scheduler:time.scheduler,...options});
  return {time,controller,errors,statuses,get state(){return state;},set state(value){state=value;}};
}

test('playback processes real population events without any manual clicks and is exactly replayable',()=>{
  const a=setup({speed:60});a.controller.start();a.time.elapse(30000);
  assert.equal(a.state.nowSeconds,600);assert.equal(a.state.manual.count,0);
  assert.ok(a.state.totalEntries>1000);assert.ok(a.state.totalWins>0);
  assert.ok(a.state.totalWins<=1000);assert.equal(a.controller.status.reason,'ended');
  assert.equal(a.time.tasks.size,0);assert.ok(replayWave(a.state).valid);
  const b=setup({speed:60});b.controller.start();b.time.elapse(30000);
  assert.deepEqual(b.state,a.state);
});

test('paused zero-second draws preserve processed background demand and no hidden catchup happens',()=>{
  const h=setup({speed:60});h.controller.start();h.time.elapse(3000);h.controller.pause();
  const enteredAt=h.state.nowSeconds,background=h.state.totalEntries;
  assert.equal(enteredAt,180);assert.ok(background>0);
  for(let i=0;i<60;i++)h.controller.runAction(()=>{h.state=manualWaveDraw(h.state,'pool',{advanceSeconds:0});});
  assert.equal(h.state.nowSeconds,enteredAt);assert.equal(h.state.totalEntries,background+60);
  h.time.elapse(60000);assert.equal(h.state.nowSeconds,enteredAt);
  h.controller.setHidden(true);assert.equal(h.controller.start(),false);
  h.time.elapse(60000);h.controller.setHidden(false);assert.equal(h.controller.status.playing,false);
  h.controller.start();h.time.elapse(1000);assert.equal(h.state.nowSeconds,enteredAt+60);
  assert.ok(replayWave(h.state).valid);
});

test('manual three-second intervals share serialized ordering with due playback and playback continues after clicks stop',()=>{
  const h=setup({speed:1});h.controller.start();h.time.jump(2500);
  h.controller.runAction(()=>{h.state=manualWaveDraw(h.state,'pool',{advanceSeconds:3});});
  assert.equal(h.state.manual.history[0].second,2);
  assert.equal(h.state.nowSeconds,5);assert.ok(h.state.totalEntries>1);
  h.time.elapse(500);assert.equal(h.state.nowSeconds,6);
  h.controller.runAction(()=>{h.state=manualWaveDraw(h.state,'pool',{advanceSeconds:0});});
  assert.equal(h.state.manual.history[1].second,6);
  h.time.elapse(4000);assert.equal(h.state.nowSeconds,10);
  assert.ok(replayWave(h.state).valid);
});

test('speed changes preserve fractional elapsed time at the old speed, and horizon clamping never over-advances',()=>{
  const h=setup({config:fixture({durationMinutes:1}),speed:1});h.controller.start();h.time.jump(500);h.controller.setSpeed(10);
  h.time.elapse(100);assert.equal(h.state.nowSeconds,1);
  assert.ok(Math.abs(h.controller.status.pendingSeconds-.5)<1e-8);
  h.controller.setSpeed(300);h.time.elapse(1000);
  assert.equal(h.state.nowSeconds,60);assert.equal(h.controller.status.reason,'ended');
  assert.equal(h.controller.start(),false);assert.equal(h.time.tasks.size,0);
});

test('a delayed timer yields bounded chunks; paused or disposed stale callbacks cannot move the world',()=>{
  const h=setup({speed:60,maxChunkSeconds:7});h.controller.start();
  const stale=[...h.time.tasks.values()][0].fn;
  h.time.jump(10000);h.time.one();
  assert.equal(h.state.nowSeconds,7);assert.ok(h.controller.status.pendingSeconds>500);
  h.time.one();assert.equal(h.state.nowSeconds,14);
  h.controller.pause();stale();assert.equal(h.state.nowSeconds,14);
  assert.equal(h.controller.status.pendingSeconds,0);
  h.controller.start();const finalCallback=[...h.time.tasks.values()][0].fn;h.controller.dispose();finalCallback();
  assert.equal(h.state.nowSeconds,14);assert.equal(h.controller.start(),false);assert.equal(h.time.tasks.size,0);
});

test('clock failure pauses and reports once; synchronous engine work does not become runaway wall-time debt',()=>{
  const bad=setup({advance(){throw Error('engine failed');}});bad.controller.start();bad.time.elapse(1000);
  assert.equal(bad.errors.length,1);assert.equal(bad.controller.status.playing,false);assert.equal(bad.controller.status.reason,'error');
  assert.equal(bad.time.tasks.size,0);assert.equal(bad.state.nowSeconds,0);
  const h=setup({speed:10});h.controller.start();h.time.jump(1000);
  h.controller.runAction(()=>{h.time.jump(5000);h.state=manualWaveDraw(h.state,'pool',{advanceSeconds:3});});
  assert.equal(h.state.nowSeconds,13);
  h.time.elapse(100);assert.equal(h.state.nowSeconds,14);
});

test('invalid inputs and noncommitting asynchronous adapters fail without continuing timer loops',()=>{
  const time=fakeTime();let state=createWave(fixture(),'invalid-clock');
  const failures=[];
  const clock=createWaveClock({getState:()=>state,advance:()=>Promise.resolve(),onError:e=>failures.push(e),now:time.now,scheduler:time.scheduler});
  clock.start();time.elapse(1000);assert.equal(clock.status.reason,'error');assert.equal(failures.length,1);assert.equal(time.tasks.size,0);
  assert.throws(()=>clock.setSpeed(0),/speed/);
  assert.throws(()=>createWaveClock({getState:()=>state,advance(){},maxChunkSeconds:.5}),/chunk/);
  assert.equal(state.nowSeconds,0);
});


test('production defaults schedule a 250ms tick and cap each engine request at five seconds',()=>{
  const time=fakeTime();let state=createWave(fixture(),'default-clock');
  const clock=createWaveClock({getState:()=>state,advance:seconds=>{state=advanceWaveSeconds(state,seconds);},speed:60,now:time.now,scheduler:time.scheduler});
  clock.start();assert.equal([...time.tasks.values()][0].due,250);
  time.jump(1000);time.one();assert.equal(state.nowSeconds,5);
  assert.ok(clock.status.pendingSeconds>=55);
  clock.dispose();
});
