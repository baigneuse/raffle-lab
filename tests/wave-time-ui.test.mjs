import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import suiatsu from '../dist/suiatsu.js';
import { createWave, manualWaveDraw, replayWave } from '../dist/wave-engine.js';
import { runEntryComparisonAsync } from '../dist/wave-entry-analysis.js';
import { renderWaveTimeLab, normalizeTimeView, stopTimeExperiment } from '../dist/wave-time-ui.js';

const dom=new JSDOM('<div id="root"></div>',{url:'https://raffle.test/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document});
const host=document.querySelector('#root'),$=selector=>host.querySelector(selector);
const errors=[];window.addEventListener('error',event=>{errors.push(event.error);event.preventDefault();});
const pool=suiatsu.pools.find(pool=>pool.memberIds?.includes('HAN')&&!pool.isGroup);
const config={eventId:suiatsu.id,eventLabel:suiatsu.album,startDateTime:'2033-01-02T12:00',utcOffsetMinutes:540,durationMinutes:180,
 model:'A',baseEntriesPerMinute:3,reportProbability:.5,reportDelayMin:0,reportDelayMax:0,temporal:{enabled:true},
 follow:{enabled:false,growthPerReport:.1,delayMinutes:1,durationMinutes:10,maxMultiplier:3},
 pools:[{...pool,p:.2,capacity:500,weight:1,releases:[{minute:0,amount:500}],probabilitySchedule:[],winningPositions:[]}]};
let runtime,locale='zh',saved=0,prepared=null;
const clone=value=>JSON.parse(JSON.stringify(value));
function setup(){runtime={session:createWave(config,'time-ui'),draft:clone(config),selectedPool:pool.id,timeView:normalizeTimeView(null,config)};saved=0;prepared=null;locale='zh';render();}
function render(){renderWaveTimeLab(host,{runtime,event:suiatsu,locale,label:p=>p.label||p.member||p.id,save:()=>saved++,
 editDraft:fn=>{fn(runtime.draft);render();},
 onApplyScenario:value=>{prepared=value;runtime.session=value.state;runtime.draft=clone(value.config);runtime.selectedPool=value.poolId;runtime.entryScenario={entrySnapshot:value.entrySnapshot,entryMinute:value.entryMinute,tickets:value.tickets,manualStartCount:value.state.manual.count};render();},
 download:()=>{},
 });}
function click(selector){assert.ok($(selector),'Missing '+selector);$(selector).click();assert.deepEqual(errors,[]);}
function change(selector,value){assert.ok($(selector),'Missing '+selector);$(selector).value=String(value);$(selector).dispatchEvent(new window.Event('change',{bubbles:true}));assert.deepEqual(errors,[]);}
function open(){const panel=$('#wt-panel');panel.open=true;panel.dispatchEvent(new window.Event('toggle'));}
async function until(fn){for(let i=0;i<500;i++){if(fn())return;await new Promise(resolve=>setTimeout(resolve,5));}assert.fail('Timed out '+host.textContent.slice(-1500));}

await test('response shape controls are advanced-only and edit the draft without rewriting the active world',()=>{
 setup();const live=clone(runtime.session);
 assert.equal($('#wt-panel').open,false);assert.equal($('#wt-duration'),null);open();
 assert.equal($('#wt-duration').value,'120');assert.ok($('#wt-response-chart'));
 change('#wt-curve-type','burst-decay');change('#wt-half-life',15);change('#wt-delay',2);
 click('#wt-write-draft');
 assert.deepEqual(runtime.session,live);assert.equal(runtime.draft.follow.durationMinutes,120);
 assert.equal(runtime.draft.follow.delayMinutes,2);assert.equal(runtime.draft.follow.responseCurve.decayHalfLifeSeconds,900);
 assert.equal(runtime.draft.pools[0].p,.2);assert.equal(runtime.draft.follow.enabled,true);assert.ok(saved>0);
});

await test('focused fields are captured before applying a curve and invalid custom data never mutates the draft',()=>{
 setup();open();$('#wt-duration').value='90';$('#wt-peak').value='20';click('#wt-write-draft');
 assert.equal(runtime.draft.follow.durationMinutes,90);assert.equal(runtime.draft.follow.responseCurve.peakSeconds,1200);
 const draft=clone(runtime.draft);change('#wt-curve-type','custom');$('#wt-custom-points').value='[{"offsetSeconds":0,"intensity":2}]';
 click('#wt-write-draft');assert.deepEqual(runtime.draft,draft);assert.ok($('#wt-error'));
 $('#wt-custom-points').value='[{"offsetSeconds":0,"intensity":0.1},{"offsetSeconds":900,"intensity":1},{"offsetSeconds":2700,"intensity":0.2}]';
 click('#wt-write-draft');assert.equal(runtime.draft.follow.responseCurve.points.length,3);assert.equal($('#wt-error'),null);
});

await test('the runnable example actually advances competitors to the chosen entry time before manual tickets',async()=>{
 setup();open();change('#wt-entry-minute',30);change('#wt-interval',3);change('#wt-mechanism','release-follow');
 $('#wt-start').value='2033-01-02T18:00';click('#wt-enter-example');await until(()=>prepared!==null);
 assert.equal(prepared.state.nowSeconds,1800);assert.equal(prepared.state.manual.count,0);
 assert.ok(prepared.state.totalEntries>0);assert.ok(prepared.state.totalWins>0);
 assert.equal(prepared.intervalSeconds,3);assert.equal(prepared.entrySnapshot.second,1800);
 assert.equal(prepared.entrySnapshot.ledger.wins,prepared.state.pools[pool.id].wins);
 assert.equal(prepared.config.temporal.reportSignals[0].count,1);
 assert.match(host.textContent,/起始消息是实验条件/);assert.match($('#wt-entry-progress').textContent,/0 \/ 60/);
 runtime.session=manualWaveDraw(runtime.session,pool.id,{advanceSeconds:3});render();
 assert.match($('#wt-entry-progress').textContent,/1 \/ 60/);assert.equal(runtime.session.nowSeconds,1803);
 assert.ok(replayWave(runtime.session).valid);
});

const messages=[];
class ComputeWorker {
 constructor(){this.closed=false;}
 terminate(){this.closed=true;}
 async postMessage(message){messages.push(message);try{const result=await runEntryComparisonAsync(message.config,message.options,{onProgress:progress=>{if(!this.closed)this.onmessage?.({data:{type:'progress',...progress}});}});if(!this.closed)this.onmessage?.({data:{type:'result',result}});}catch(error){if(!this.closed)this.onmessage?.({data:{type:'error',error:error.message}});}}
}
await test('the entry-time comparison executes all 15 cases with actual results without consuming the active world',async()=>{
 setup();open();globalThis.Worker=ComputeWorker;change('#wt-trials',1);change('#wt-interval',0);change('#wt-seed','entry-ui-comparison');
 const live=clone(runtime.session);click('#wt-run');await until(()=>$('#wt-results'));
 assert.equal(host.querySelectorAll('[data-entry-result]').length,15);
 assert.deepEqual(messages.at(-1).options.entryMinutes,[5,15,30,60,90]);
 assert.equal(messages.at(-1).options.intervalSeconds,0);
 assert.equal(messages.at(-1).config.temporal.reportSignals.length,1);
 assert.deepEqual(runtime.session,live);assert.ok($('#wt-paired-results'));assert.match($('#wt-results').textContent,/entry-ui-comparison/);
 assert.ok(runtime.timeResult.models.every(model=>model.entries.every(row=>row.runs[0].tickets===60)));
});

await test('changing the time scenario cancels pending work and rejects late results while preserving manual progress',()=>{
 setup();open();const workers=[];globalThis.Worker=class{constructor(){workers.push(this);}postMessage(message){this.message=message;}terminate(){this.closed=true;}};
 const live=clone(runtime.session);click('#wt-run');const worker=workers.at(-1);assert.ok(worker);
 change('#wt-entry-minute',15);assert.equal(worker.closed,true);assert.equal(runtime.timeResult,null);
 worker.onmessage({data:{type:'result',result:{models:[],trials:1,seed:'stale'}}});
 assert.equal(runtime.timeResult,null);assert.deepEqual(runtime.session,live);
 for(const [next,text]of [['en','Follower response and entry-time experiments'],['ja','追随応答と参加時刻の比較実験'],['zh','跟投响应曲线与入场时间对照']]){locale=next;render();assert.equal($('#wt-panel').open,true);assert.match($('#wt-panel').textContent,new RegExp(text));assert.deepEqual(runtime.session,live);}
});

test.after(()=>{stopTimeExperiment(runtime);dom.window.close();delete globalThis.Worker;});
