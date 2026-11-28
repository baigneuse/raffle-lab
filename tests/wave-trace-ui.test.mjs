import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import suiatsu from '../dist/suiatsu.js';
import { manualWaveDraw, replayWave } from '../dist/wave-engine.js';
import { createWave as legacyCreate, manualWaveDraw as legacyDraw } from '../dist/wave-engine-v1.js';
import { translateData } from '../dist/data-i18n.js';
import { runTimingComparisonAsync, estimateRunRarityAsync } from '../dist/wave-trace-analysis.js';

const dom = new JSDOM('<div id="root"></div>', { url:'https://raffle.test/' });
Object.assign(globalThis, {window:dom.window,document:dom.window.document,localStorage:dom.window.localStorage,CSS:{escape:x=>x}});
window.scrollTo=()=>{};
const errors=[];
window.addEventListener('error', event=>{errors.push(event.error);event.preventDefault();});
let { mountWaveLab } = await import('../dist/wave-ui.js');
let cleanup;
const host=document.querySelector('#root');
const $=selector=>host.querySelector(selector);
const key='raffle-wave-v1:'+suiatsu.id;
const stored=()=>JSON.parse(localStorage.getItem(key));
function mount(locale='zh') {cleanup?.();cleanup=mountWaveLab(host,{event:suiatsu,locale,assumptions:{sales:suiatsu.sales,validRate:.9,useRate:.7,fulfillment:1,mode:'estimated'}});}
function click(selector){assert.ok($(selector),'Missing '+selector);$(selector).click();assert.equal(errors.length,0,errors.map(String).join('\n'));}
function change(selector,value){$(selector).value=String(value);$(selector).dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(errors.length,0,errors.map(String).join('\n'));}
function openTrace(){const panel=$('#wave-trace-panel');panel.open=true;panel.dispatchEvent(new window.Event('toggle'));}
function config(extra={}) {return {eventId:suiatsu.id,eventLabel:suiatsu.album,model:'A',startDateTime:'2030-04-03T12:00',utcOffsetMinutes:540,durationMinutes:120,baseEntriesPerMinute:0,reportProbability:0,reportDelayMin:0,reportDelayMax:0,traffic:[],follow:{enabled:false},pools:[{id:suiatsu.pools[0].id,label:'HAN test pool',p:.2,capacity:10000,weight:1,releases:[{minute:0,amount:5000},{minute:1,amount:5000}],probabilitySchedule:[{start:1,end:120,p:1}],winningPositions:[2,7]}],...extra};}
function apply(c=config(), seed='trace-ui'){$('#wave-config').value=JSON.stringify(c);$('#wave-config').dispatchEvent(new window.Event('input',{bubbles:true}));$('#wave-seed').value=seed;click('#wave-apply');}
mount();

await test('same-time mode keeps the clock fixed for 100 clicks and mode changes preserve complete history and RNG',()=>{
  apply();change('#wave-time-mode','0');
  for(let i=0;i<100;i++)click('#wave-draw');
  const initial=stored().session;
  assert.equal(initial.nowSeconds,0);assert.equal(initial.manual.count,100);assert.equal(initial.totalEntries,100);
  for(const seconds of [1,5,10,30,60,300]){change('#wave-time-mode',seconds);assert.deepEqual(stored().session,initial);}
  change('#wave-time-mode','custom');change('#wave-click-seconds',13);
  assert.deepEqual(stored().session,initial);
  click('#wave-draw');assert.equal(stored().session.nowSeconds,13);
  assert.deepEqual(stored().session,manualWaveDraw(initial,initial.config.pools[0].id,{advanceSeconds:13}));
});

await test('trace chart and detail use immutable draw snapshots, remain open after clicks and show a flat fixed-p curve',()=>{
  apply();change('#wave-time-mode','10');
  for(let i=0;i<5;i++)click('#wave-draw');
  openTrace();
  assert.equal($('#wave-trace-panel').open,true);
  assert.equal(host.querySelectorAll('[data-trace-row]').length,5);
  assert.ok([...host.querySelectorAll('[data-trace-value]')].every(node=>Number(node.dataset.traceValue)===.2));
  const before=stored().session.manual.history[0];
  click('[data-trace-detail="1"]');
  assert.match($('#wave-trace-detail').textContent,/2030-04-03T12:00:00\+09:00/);
  assert.match($('#wave-trace-detail').textContent,/RNG/);
  click('#wave-draw');
  assert.equal($('#wave-trace-panel').open,true);
  assert.equal(host.querySelectorAll('[data-trace-row]').length,6);
  assert.deepEqual(stored().session.manual.history[0],before);
  assert.match($('#wave-clock').textContent,/12:01:00/);
  assert.match($('#wave-result').textContent,/12:00:50/);
  assert.match($('#wave-result').textContent,/本张判定概率/);
  assert.ok(replayWave(stored().session).valid);
});

await test('scheduled probabilities and sequence decisions are presented from each draw rather than current state',()=>{
  apply(config({model:'D',pools:[{...config().pools[0],p:0}]}));change('#wave-time-mode','30');
  for(let i=0;i<3;i++)click('#wave-draw');openTrace();
  assert.deepEqual(stored().session.manual.history.map(row=>row.effectiveP),[0,0,1]);
  assert.deepEqual([...host.querySelectorAll('[data-trace-value]')].map(node=>Number(node.dataset.traceValue)),[0,0,1]);
  assert.equal(stored().session.manual.firstWin,3);
  assert.match($('#wave-trace-explanation').textContent,/第 3 张首次中奖/);
  assert.match($('#wave-result').textContent,/12:01:00/);
  assert.match($('#wave-clock').textContent,/12:01:30/);
  apply(config({model:'C'}));change('#wave-time-mode','0');click('#wave-draw');click('#wave-draw');openTrace();
  assert.equal($('#wave-trace-chart'),null);
  assert.ok([...host.querySelectorAll('[data-trace-p]')].every(node=>node.textContent==='—'));
  click('[data-trace-detail="2"]');assert.match($('#wave-trace-detail').textContent,/累计応募序号 2/);
  assert.match($('#wave-trace-detail').textContent,/不适用：按累计応募序号判定/);
});

const messages=[];
class TestWorker {
  constructor(){this.closed=false;}
  terminate(){this.closed=true;}
  async postMessage(message){messages.push(message);try{
    const run=message.type==='timing'?runTimingComparisonAsync:estimateRunRarityAsync;
    const result=await run(message.type==='timing'?message.snapshot:message.state,message.options,{onProgress:p=>{if(!this.closed)this.onmessage?.({data:{type:'progress',...p}});}});
    if(!this.closed)this.onmessage?.({data:{type:'result',result}});
  }catch(error){if(!this.closed)this.onmessage?.({data:{type:'error',error:error.message}});}}
}
async function waitFor(selector){for(let i=0;i<100;i++){if($(selector))return;await new Promise(resolve=>setTimeout(resolve,5));}assert.fail('Missing '+selector+' '+host.textContent.slice(-800));}

await test('saved timing scenes retain exact capture time and inventory while all four strategies execute without altering the live run',async()=>{
  globalThis.Worker=TestWorker;
  apply();change('#wave-time-mode','60');click('#wave-draw');
  openTrace();click('#wave-timing-capture');
  const snapshot=stored().trace.snapshot;
  assert.match($('#wave-timing-snapshot').textContent,/12:01:00\+09:00/);
  assert.notEqual(snapshot.state.nowSeconds,snapshot.state.manual.history.at(-1).second);
  click('#wave-draw');const active=stored().session;
  assert.deepEqual(stored().trace.snapshot,snapshot);
  change('#wave-timing-trials',2);change('#wave-timing-seed','ui-strategy-seed');click('#wave-timing-run');
  await waitFor('#wave-timing-results');
  assert.equal(host.querySelectorAll('[data-timing-strategy]').length,4);
  assert.deepEqual(messages.at(-1).snapshot,snapshot);
  assert.deepEqual(stored().session,active);
  assert.match($('#wave-timing-results').textContent,/ui-strategy-seed/);
  click('#wave-rarity-run');await waitFor('#wave-rarity-result');
  assert.deepEqual(stored().session,active);
});

await test('invalid unapplied drafts and old minute-based histories survive a full module reload',async()=>{
  apply();change('#wave-time-mode','0');click('#wave-draw');
  const active=stored().session;
  click('#wave-pools-none');assert.equal(stored().draft.pools.length,0);
  cleanup();({mountWaveLab}=await import('../dist/wave-ui.js?trace-reload-1'));cleanup=null;mount();
  assert.deepEqual(stored().session,active);
  assert.equal(JSON.parse($('#wave-config').value).pools.length,0);
  assert.match($('#wave-draft-status').textContent,/草稿已修改/);
  cleanup();cleanup=null;
  let legacy=legacyCreate(config({model:'C'}),'legacy-ui');legacy=legacyDraw(legacy,legacy.config.pools[0].id,{advanceMinutes:0});
  localStorage.setItem(key,JSON.stringify({version:1,draft:legacy.config,session:legacy,selectedPool:legacy.config.pools[0].id,clickMinutes:0,scenario:'random'}));
  ({mountWaveLab}=await import('../dist/wave-ui.js?trace-reload-2'));mount();
  const migrated=stored().session;
  assert.equal(migrated.version,2);assert.deepEqual(migrated.manual.history,legacy.manual.history);
  assert.equal(migrated.config.eventId,suiatsu.id);
  openTrace();assert.match($('#wave-trace-explanation').textContent,/旧版记录/);
  assert.equal($('#wave-rarity-run').disabled,true);
  assert.equal($('[data-trace-p]').textContent,'—');
  click('#wave-draw');assert.equal(stored().session.manual.count,2);
  assert.equal(stored().session.manual.history.at(-1).traceVersion,2);
  assert.ok(replayWave(stored().session).valid);
});

await test('trace labels and open state survive all three locales without changing experiment records',()=>{
  const c=config();
  const official=suiatsu.pools[0];
  c.pools[0].label=`${official.prizeName} · ${official.member} · ${official.venue}`;
  apply(c);change('#wave-time-mode','0');click('#wave-draw');openTrace();
  const before=stored().session;
  for(const [locale,label] of [['en','Entry trace and timing analysis'],['ja','応募過程と時間比較の分析'],['zh','抽选过程分析与时间对照']]){
    mount(locale);assert.equal($('#wave-trace-panel').open,true);assert.match($('#wave-trace-panel').textContent,new RegExp(label));assert.deepEqual(stored().session,before);
    assert.ok($('#wave-trace-table').textContent.includes(translateData(official.prizeName,locale)));
  }
});

await test('late timing and rarity responses cannot overwrite a new snapshot or restarted round',()=>{
  const workers=[];
  class DelayedWorker {
    constructor(){workers.push(this);this.closed=false;}
    postMessage(message){this.message=message;}
    terminate(){this.closed=true;}
    emit(){this.onmessage?.({data:{type:'result',result:{unexpected:true}}});}
  }
  globalThis.Worker=DelayedWorker;
  apply();change('#wave-time-mode','0');click('#wave-draw');openTrace();
  click('#wave-timing-capture');click('#wave-timing-run');
  const timing=workers.at(-1);assert.equal(timing.message.type,'timing');
  click('#wave-draw');click('#wave-timing-capture');
  assert.equal(timing.closed,true);timing.emit();assert.equal($('#wave-timing-results'),null);
  click('#wave-rarity-run');const rarity=workers.at(-1);assert.equal(rarity.message.type,'rarity');
  click('#wave-repeat');assert.equal(rarity.closed,true);rarity.emit();assert.equal($('#wave-rarity-result'),null);
  assert.equal(stored().session.manual.count,0);assert.equal(errors.length,0);
});

await test('a corrupt snapshot backup is rejected before changing the active experiment',async()=>{
  globalThis.Worker=TestWorker;
  apply();change('#wave-time-mode','0');click('#wave-draw');openTrace();click('#wave-timing-capture');
  const saved=stored(), before=saved.session;
  const broken={...saved,type:'raffle-wave',eventId:suiatsu.id};
  broken.trace.snapshot.state.pools[broken.selectedPool].available++;
  const content=JSON.stringify(broken);
  Object.defineProperty($('#wave-import-file'),'files',{configurable:true,value:[{size:content.length,text:async()=>content}]});
  $('#wave-import-file').dispatchEvent(new window.Event('change',{bubbles:true}));
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual(stored().session,before);
  assert.match(host.textContent,/Invalid saved timing snapshot/);
});

await test('member details use the historical policy snapshot after the probability window ends',()=>{
  const pool={...config().pools[0],memberIds:['member-x'],prizeId:'touch',venue:'east'};
  apply(config({pools:[pool],memberWave:{enabled:true,releaseEnabled:false,probabilityEnabled:true,rules:[{id:'first-window',kind:'probability',scope:'member',targetIds:['member-x'],start:0,end:1,multiplier:3}]}}));
  change('#wave-time-mode','60');click('#wave-draw');click('#wave-draw');openTrace();
  const history=stored().session.manual.history;
  assert.ok(Math.abs(history[0].effectiveP-.6)<1e-12);assert.equal(history[1].effectiveP,.2);
  click('[data-trace-detail="1"]');
  assert.equal($('[data-trace-member-probability]').textContent,'20% × 3');
  assert.equal($('[data-trace-member-rules]').textContent,'first-window');
  click('[data-trace-detail="2"]');
  assert.equal($('[data-trace-member-probability]').textContent,'20% × 1');
  assert.equal($('[data-trace-member-rules]').textContent,'无');
  assert.deepEqual(stored().session.manual.history,history);
});

test.after(()=>{cleanup?.();dom.window.close();delete globalThis.Worker;});
