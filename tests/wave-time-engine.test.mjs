import test from 'node:test';
import assert from 'node:assert/strict';
import {createWave as createLegacy,manualWaveDraw as drawLegacy} from '../dist/wave-engine-v1.js';
import {
  createWave, normalizeWaveConfig, advanceWaveSeconds, manualWaveDraw,
  enableTemporalTracking, inspectWaveRecent, inspectWaveDemand, inspectWavePool,
  createWaveRunner, replayWave,
} from '../dist/wave-engine.js';
const cfg=(extra={})=>({eventId:'generic-time',startDateTime:'2030-01-01T18:00',utcOffsetMinutes:540,
  durationMinutes:150,model:'A',baseEntriesPerMinute:60,reportProbability:1,reportDelayMin:0,reportDelayMax:0,
  follow:{enabled:false},temporal:{enabled:true},
  pools:[{id:'a',memberIds:['member-a'],p:.2,capacity:10000,weight:1},{id:'b',memberIds:['member-b'],p:.1,capacity:10000,weight:1}],...extra});
const withoutActions=state=>{const value=structuredClone(state);delete value.actions;return value;};
const conserve=state=>{for(const p of state.config.pools){const l=state.pools[p.id];assert.equal(l.wins+l.available+l.unreleased+l.discarded,p.capacity);assert.ok(l.wins<=p.capacity);}};

test('paused same-second entries preserve previous competition and capture separate background windows',()=>{
  let s=advanceWaveSeconds(createWave(cfg(),'arrival-before-entry'),1800);
  const priorEntries=s.totalEntries,priorWins=s.totalWins,remaining=s.pools.a.remaining;
  assert.ok(priorEntries>1500);assert.ok(priorWins>0);assert.ok(remaining<10000);
  const recent=inspectWaveRecent(s,'a');
  for(let i=0;i<60;i++)s=manualWaveDraw(s,'a',{advanceSeconds:0});
  assert.equal(s.nowSeconds,1800);assert.equal(s.totalEntries,priorEntries+60);
  assert.equal(s.manual.count,60);assert.equal(s.pools.b.manualEntries,0);
  assert.ok(s.manual.history.every(row=>row.second===1800&&row.effectiveP===.2));
  for(const row of s.manual.history)assert.deepEqual(row.recentActivity,recent,'currentsecond entries/reports are excluded from every pastwindow');
  assert.equal(s.manual.history[0].before.available,remaining);conserve(s);assert.ok(replayWave(s).valid);
});

test('three-second user spacing and independent clock chunks share deterministic population order',()=>{
  const c=cfg({follow:{enabled:true,growthPerReport:.05,delayMinutes:0,durationMinutes:120,maxMultiplier:3,responseCurve:{type:'delayed-peak',peakSeconds:900}}});
  let s=advanceWaveSeconds(createWave(c,'three-second-order'),1800);
  const entry=s;
  const runner=createWaveRunner(entry);
  for(let i=0;i<60;i++){
    s=manualWaveDraw(s,'a',{advanceSeconds:3});
    assert.equal(runner.draw('a',{advanceSeconds:3}),runner.state);
  }
  assert.deepEqual(runner.state,s);assert.equal(entry.manual.count,0,'runner owns one detached initialworld');
  assert.equal(s.nowSeconds,1980);assert.ok(s.totalEntries-entry.totalEntries>60);
  assert.deepEqual(s.manual.history.map(row=>row.second),Array.from({length:60},(_,i)=>1800+i*3));
  assert.ok(s.manual.history.every(row=>row.effectiveP===.2));
  const first=structuredClone(s.manual.history[0]);runner.advance(720);
  assert.deepEqual(runner.state.manual.history[0],first,'later arrivals do not rewrite manual snapshots');
  const whole=advanceWaveSeconds(createWave(c,'chunk-order'),2100);
  let split=createWave(c,'chunk-order');for(const seconds of [1,2,57,173,867,1000])split=advanceWaveSeconds(split,seconds);
  assert.deepEqual(withoutActions(split),withoutActions(whole));
  conserve(s);assert.ok(replayWave(runner.state).valid);
});

test('past5/15/30minute windows use exact seconds, exclude the current boundary, and separate manual reports',()=>{
  const c=cfg({durationMinutes:40,baseEntriesPerMinute:0,reportDelayMin:5,reportDelayMax:5,pools:[{id:'a',p:1,capacity:20}]});
  let s=manualWaveDraw(createWave(c,'manual-origin'),'a',{advanceSeconds:0});
  s=advanceWaveSeconds(s,300);
  let recent=inspectWaveRecent(s,'a').windows[0];
  assert.equal(s.totalReports,1,'report is already visible exactly at300');
  assert.equal(recent.pool.visibleReports,0,'pastwindow is[0,300),notinclusiveofcurrentboundary');
  assert.equal(recent.pool.actualWins,1);assert.equal(recent.pool.wins,0);assert.equal(recent.pool.entries,0);
  s=advanceWaveSeconds(s,1);recent=inspectWaveRecent(s,'a').windows[0];
  assert.equal(recent.startSecond,1);assert.equal(recent.pool.actualWins,0,'winat0fallsoutside[1,301)');
  assert.equal(recent.pool.visibleReports,1);assert.equal(recent.pool.reports,0,'manual-originreportdoesnotbecomebackgroundreport');
  s=advanceWaveSeconds(s,599);recent=inspectWaveRecent(s,'a');
  assert.equal(recent.windows[0].pool.visibleReports,0);assert.equal(recent.windows[1].pool.visibleReports,1);
  assert.equal(recent.windows[2].pool.visibleReports,1);assert.ok(replayWave(s).valid);
});

test('background actualwins and publishedreports match their own seconds and remain independent from manual inventory',()=>{
  const c=cfg({durationMinutes:40,baseEntriesPerMinute:240,reportDelayMin:1,reportDelayMax:1,
    traffic:[{start:1,end:40,multiplier:0}],pools:[{id:'a',p:1,capacity:10000}]});
  let s=advanceWaveSeconds(createWave(c,'background-window'),60);
  const entries=s.totalEntries;assert.ok(entries>150);assert.equal(s.totalWins,entries);
  const at60=inspectWaveRecent(s,'a').windows[0];
  assert.equal(at60.pool.entries,entries);assert.equal(at60.pool.wins,entries);assert.equal(at60.pool.reports,0);
  s=advanceWaveSeconds(s,60);const at120=inspectWaveRecent(s,'a').windows[0];
  assert.equal(at120.pool.reports,entries);assert.equal(at120.pool.visibleReports,entries);
  s=advanceWaveSeconds(s,1741);const late=inspectWaveRecent(s,'a').windows[2];
  assert.equal(late.pool.entries,0);assert.equal(late.pool.wins,0);
  assert.equal(Object.keys(s.temporalActivity.buckets).every(at=>Number(at)>=s.nowSeconds-1800),true,'oldsecondsareprunedfromboundedrollingstorage');
  assert.ok(replayWave(s).valid);
});

test('external report assumption drives a spread120minute response but creates no winningreports or probabilityboost',()=>{
  const c=cfg({baseEntriesPerMinute:30,reportProbability:0,pools:[{id:'a',p:.2,capacity:10000}],
    follow:{enabled:true,growthPerReport:1,delayMinutes:0,durationMinutes:120,maxMultiplier:4,responseCurve:{type:'custom',points:[{offsetSeconds:0,intensity:.1},{offsetSeconds:900,intensity:1},{offsetSeconds:2700,intensity:.5},{offsetSeconds:5400,intensity:.1}]}},
    temporal:{enabled:true,reportSignals:[{second:0,poolId:'a',count:2,source:'scenario-assumption',label:'Hypothetical public message'}]}});
  let s=createWave(c,'two-hour-follow');
  assert.equal(s.totalReports,0);assert.equal(s.totalWins,0);assert.equal(s.reportSignalsSeen.length,1);
  const rates=[];for(const target of [1,901,2701,5401,7201]){s=advanceWaveSeconds(s,target-s.nowSeconds);rates.push(inspectWaveDemand(s).totalRate);assert.equal(inspectWavePool(s,'a').configuredP,.2);}
  assert.deepEqual(rates,[36,90,60,36,30]);
  assert.equal(s.totalReports,0);assert.ok(s.totalEntries>3600);assert.ok(s.totalWins>0);
  assert.ok(s.series.slice(0,15).reduce((n,r)=>n+r.entries,0)>0);
  assert.ok(s.series.slice(90,120).reduce((n,r)=>n+r.entries,0)>0,'followerswerenotallappliedatonset');
  assert.equal(s.followActive.a,0);conserve(s);assert.ok(replayWave(s).valid);
});

test('multiple assumed signals stimulate separate peaks without adding realreports and quota releases still govern wins',()=>{
  const c=cfg({durationMinutes:10,model:'B',baseEntriesPerMinute:240,reportProbability:0,
    pools:[{id:'a',p:1,capacity:5,releases:[{minute:2,amount:2},{minute:6,amount:3}]}],
    follow:{enabled:true,growthPerReport:1,delayMinutes:0,durationMinutes:1,maxMultiplier:4,responseCurve:{type:'uniform'}},
    temporal:{enabled:true,reportSignals:[{second:0,poolId:'a',count:1},{second:300,poolId:'a',count:1}]}});
  let s=createWave(c,'quota-follow');s=advanceWaveSeconds(s,60);assert.equal(s.totalWins,0);assert.equal(s.totalReports,0);
  s=advanceWaveSeconds(s,121);assert.equal(s.totalWins,2);assert.equal(s.pools.a.available,0);
  s=advanceWaveSeconds(s,240);assert.equal(s.totalWins,5);assert.equal(s.reportSignalsSeen.length,2);
  assert.equal(s.pools.a.available,0);assert.equal(s.pools.a.unreleased,0);conserve(s);assert.ok(replayWave(s).valid);
});

test('tracking can start on an oldworld without changing existinglogs and unknown delayedreport origins are notinvented',()=>{
  const legacy=cfg({baseEntriesPerMinute:0,reportDelayMin:6,reportDelayMax:6,pools:[{id:'a',p:1,capacity:10}]});delete legacy.temporal;
  let s=manualWaveDraw(createWave(legacy,'enable-later'),'a',{advanceSeconds:0});
  assert.equal(s.temporalActivity,undefined);assert.equal(s.manual.history[0].recentActivity,undefined);
  const record=structuredClone(s.manual.history[0]),config=structuredClone(s.config);
  s=advanceWaveSeconds(s,120);assert.equal(inspectWaveRecent(s,'a').tracked,false);
  s=enableTemporalTracking(s);assert.deepEqual(s.config,config);assert.equal(s.actions.at(-1).type,'temporal-enable');
  assert.deepEqual(s.manual.history[0],record);
  s=advanceWaveSeconds(s,241);let recent=inspectWaveRecent(s,'a');
  assert.equal(recent.windows[0].complete,false);assert.equal(recent.windows[0].pool.entries,null);
  s=advanceWaveSeconds(s,60);recent=inspectWaveRecent(s,'a');
  assert.equal(recent.windows[0].complete,true);assert.equal(recent.windows[0].pool.reports,null);
  assert.equal(recent.windows[0].pool.unknownReportOrigins,1);assert.equal(recent.windows[0].pool.visibleReports,1);
  const runner=createWaveRunner(s);assert.equal(runner.enableTemporal().actions.length,s.actions.length,'reenableisno-op');
  assert.ok(replayWave(runner.state).valid);assert.deepEqual(runner.state.manual.history[0],record);
});

test('inplace runner rejects invalidsteps and preserves a validreplayable world',()=>{
  const initial=createWave(cfg(),'runner-validation'),runner=createWaveRunner(initial);
  runner.advance(60);runner.draw('a',{advanceSeconds:3});const retained=structuredClone(runner.state);
  for(const operation of [()=>runner.advance(-1),()=>runner.advance(999999),()=>runner.draw('missing',{advanceSeconds:0}),()=>runner.draw('a',{advanceSeconds:999999})]){
    assert.throws(operation);assert.deepEqual(runner.state,retained);assert.ok(replayWave(runner.state).valid);
  }
  assert.equal(initial.nowSeconds,0);assert.equal(initial.totalEntries,0);
  const old=createWave({...cfg(),temporal:undefined},'old-runner');
  const a=createWaveRunner(old);a.enableTemporal();a.advance(3);a.draw('a',{advanceSeconds:3});
  let b=enableTemporalTracking(old);b=advanceWaveSeconds(b,3);b=manualWaveDraw(b,'a',{advanceSeconds:3});
  assert.deepEqual(a.state,b);
});

test('invalid or excessive temporal input is rejected before creatinganyworld',()=>{
  for(const temporal of [[],{enabled:true,reportSignals:[{poolId:'missing',second:0,count:1}]},{enabled:true,reportSignals:[{poolId:'a',second:9000,count:1}]},{enabled:true,reportSignals:[{id:'x',poolId:'a'},{id:'x',poolId:'a'}]}])assert.throws(()=>normalizeWaveConfig(cfg({temporal})));
  assert.equal(normalizeWaveConfig({...cfg(),temporal:undefined}).temporal,undefined);
});

test('legacy minute migration does not claim second-level coverage for an already consumed minute',()=>{
  const c=cfg({durationMinutes:10,temporal:undefined});
  const legacy=drawLegacy(createLegacy(c,'legacy-coverage'),'a',{advanceMinutes:0});
  const s=enableTemporalTracking(legacy);
  assert.equal(s.temporalActivity.fromSecond,s.populationSkipUntilSeconds);
  assert.ok(s.temporalActivity.fromSecond>s.nowSeconds);
  const recent=inspectWaveRecent(s,'a');
  assert.ok(recent.windows.every(window=>!window.complete&&window.pool.entries===null));
  assert.ok(replayWave(s).valid);
});
