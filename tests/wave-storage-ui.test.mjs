import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { IDBFactory } from 'fake-indexeddb';
import suiatsu from '../dist/suiatsu.js';
import { createWave, manualWaveDraw, replayWave } from '../dist/wave-engine.js';
import { makeWavePreset, poolWaveConfig } from '../dist/wave-presets.js';
import { createWaveStorage } from '../dist/wave-storage.js';

const assumptions={sales:suiatsu.sales,validRate:.9,useRate:.7,fulfillment:1,mode:'estimated'};
const key='raffle-wave-v1:'+suiatsu.id;
let serial=0;
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(predicate,message){
  for(let i=0;i<400;i++){if(await predicate())return;await wait(5);}
  assert.fail(message);
}
function onePool(){
  const config=makeWavePreset(suiatsu,assumptions);
  config.pools=config.pools.slice(0,1);config.baseEntriesPerMinute=0;
  config.follow.enabled=false;config.reportProbability=0;
  return config;
}
function savedRecord(state){
  return {version:1,draft:state.config,session:state,selectedPool:state.config.pools[0].id,
    clickSeconds:0,clickMinutes:0,timeMode:'0',scenario:'random',dirty:false};
}
async function harness(t,{factory=new IDBFactory(),storage}={}){
  const dom=new JSDOM('<div id="root"></div>',{url:'https://raffle.test/',storageQuota:5000000});
  const local=storage?storage(dom.window.localStorage):dom.window.localStorage;
  Object.assign(globalThis,{window:dom.window,document:dom.window.document,localStorage:local,indexedDB:factory,CSS:{escape:value=>String(value)}});
  dom.window.scrollTo=()=>{};
  const errors=[],notifications=[];
  dom.window.addEventListener('error',event=>{errors.push(event.error);event.preventDefault();});
  const host=document.querySelector('#root');
  const $=selector=>host.querySelector(selector);
  let cleanup=null,module;
  async function mount(){
    if(cleanup){cleanup();cleanup=null;await wait(0);}
    module=await import('../dist/wave-ui.js?storage-ui-'+(++serial));
    cleanup=module.mountWaveLab(host,{event:suiatsu,assumptions,locale:'zh',onNotify:value=>notifications.push(value)});
  }
  function click(selector){assert.ok($(selector),'Missing '+selector);$(selector).click();assert.deepEqual(errors,[]);}
  function change(selector,value){assert.ok($(selector),'Missing '+selector);$(selector).value=String(value);$(selector).dispatchEvent(new window.Event('change',{bubbles:true}));assert.deepEqual(errors,[]);}
  function apply(config,seed='storage-ui'){
    $('#wave-config').value=JSON.stringify(config);
    $('#wave-config').dispatchEvent(new window.Event('input',{bubbles:true}));
    $('#wave-seed').value=seed;click('#wave-apply');
  }
  async function ready(){await until(()=>$('#wave-draw'),'Interactive controls did not become ready: '+host.textContent);}
  async function saved(){await until(()=>$('#wave-storage-status')?.dataset.state==='saved','Latest progress was not saved: '+host.textContent.slice(0,1200));}
  async function read(){return createWaveStorage(suiatsu.id,{indexedDB:factory,localStorage:local}).load();}
  t.after(async()=>{cleanup?.();await wait(0);dom.window.close();delete globalThis.indexedDB;});
  return {dom,host,$,click,change,apply,mount,ready,saved,read,local,factory,errors,notifications};
}

await test('a full 53-pool timing snapshot survives applying one pool and reloading under the local-storage quota',async t=>{
  const h=await harness(t);
  h.local.setItem('raffle-lab-v1',JSON.stringify({sentinel:'basic history'}));
  h.local.setItem('raffle-lab-wave-observations-v1',JSON.stringify({sentinel:{rows:[]}}));
  h.local.setItem('raffle-wave-v1:other-event','other event history');
  await h.mount();await h.ready();
  const full=makeWavePreset(suiatsu,assumptions);
  full.model='B';full.pools=suiatsu.pools.map(p=>poolWaveConfig(suiatsu,p,assumptions,420));
  h.apply(full);h.click('#wave-end');
  const panel=h.$('#wave-trace-panel');panel.open=true;panel.dispatchEvent(new window.Event('toggle'));
  h.click('#wave-timing-capture');await h.saved();
  const large=await h.read();
  const snapshot=large.trace.snapshot;
  assert.equal(snapshot.state.config.pools.length,53);
  assert.equal(snapshot.state.nowSeconds,420*60);
  assert.ok(JSON.stringify(snapshot).length>5000000,'The fixture must exceed real localStorage character limits.');
  h.apply(onePool());h.change('#wave-time-mode','0');h.click('#wave-draw');await h.saved();
  const before=await h.read();
  assert.equal(before.session.config.pools.length,1);
  assert.equal(before.session.manual.count,1);
  assert.deepEqual(before.trace.snapshot,snapshot);
  assert.ok(replayWave(before.session).valid);
  assert.ok(replayWave(before.trace.snapshot.state).valid);
  assert.equal(h.local.getItem(key),null,'Only the migrated event copy is removed after IndexedDB commits.');
  await h.mount();await h.ready();await h.saved();
  const after=await h.read();
  assert.deepEqual(after.session,before.session);
  assert.deepEqual(after.trace.snapshot,snapshot);
  assert.equal(h.$('#wave-pool').options.length,1);
  assert.equal(h.local.getItem('raffle-wave-v1:other-event'),'other event history');
  assert.equal(h.local.getItem('raffle-lab-v1'),JSON.stringify({sentinel:'basic history'}));
  assert.equal(h.local.getItem('raffle-lab-wave-observations-v1'),JSON.stringify({sentinel:{rows:[]}}));
  assert.equal(h.notifications.filter(message=>/存储空间不足/.test(message)).length,0);
});

await test('a single-pool run saves through IndexedDB when localStorage rejects every Wave write',async t=>{
  const h=await harness(t,{storage:local=>({
    getItem:key=>local.getItem(key),removeItem:key=>local.removeItem(key),
    setItem:(key,value)=>{if(key.startsWith('raffle-wave-v1:'))throw new DOMException('Full','QuotaExceededError');local.setItem(key,value);},
  })});
  await h.mount();await h.ready();h.apply(onePool());h.change('#wave-time-mode','0');
  for(let i=0;i<8;i++)h.click('#wave-draw');
  await h.saved();
  const before=await h.read();
  assert.equal(before.session.manual.count,8);
  assert.equal(before.session.nowSeconds,0);
  assert.equal(before.session.config.pools.length,1);
  assert.ok(replayWave(before.session).valid);
  await h.mount();await h.ready();await h.saved();
  assert.deepEqual((await h.read()).session,before.session);
  assert.ok(h.$('#wave-storage-status'));
  assert.equal(h.notifications.filter(message=>/存储空间不足/.test(message)).length,0);
});

await test('failed async hydration gates draws and retry restores existing progress before allowing new entries',async t=>{
  const factory=new IDBFactory();
  let denied=false;
  const gate={open(...args){if(denied)throw new DOMException('Permission denied','SecurityError');return factory.open(...args);}};
  const h=await harness(t,{factory:gate});
  let state=createWave(onePool(),'existing-storage-world');
  for(let i=0;i<7;i++)state=manualWaveDraw(state,state.config.pools[0].id,{advanceSeconds:0});
  const existing=createWaveStorage(suiatsu.id,{indexedDB:factory,localStorage:null});
  await existing.load();assert.equal(await existing.save(savedRecord(state)),true);
  denied=true;await h.mount();
  assert.equal(h.$('#wave-draw'),null,'A new default world must not become interactive before restore finishes.');
  await until(()=>h.$('#wave-storage-retry'),'Missing recovery control');
  assert.equal(h.$('#wave-draw'),null);
  assert.doesNotMatch(h.$('#wave-storage-status').textContent,/存储空间不足/);
  denied=false;h.click('#wave-storage-retry');await h.ready();await h.saved();
  assert.deepEqual((await h.read()).session,state);
  h.click('#wave-draw');await h.saved();
  const after=await h.read();
  assert.equal(after.session.manual.count,8);
  assert.deepEqual(after.session.manual.history.slice(0,7),state.manual.history);
});

await test('blocked browser storage offers explicit memory-only use and exports new progress without quota toast spam',async t=>{
  const h=await harness(t,{
    factory:{open(){throw new DOMException('Permission denied','SecurityError');}},
    storage:()=>({getItem(){throw new DOMException('Permission denied','SecurityError');},setItem(){throw new DOMException('Permission denied','SecurityError');},removeItem(){throw new DOMException('Permission denied','SecurityError');}}),
  });
  await h.mount();await until(()=>h.$('#wave-storage-memory'),'Missing explicit memory-only option');
  assert.equal(h.$('#wave-draw'),null);
  assert.doesNotMatch(h.$('#wave-storage-status').textContent,/存储空间不足/);
  h.click('#wave-storage-memory');await h.ready();h.apply(onePool());h.change('#wave-time-mode','0');
  for(let i=0;i<3;i++)h.click('#wave-draw');
  assert.notEqual(h.$('#wave-storage-status').dataset.state,'saved');
  assert.match(h.$('#wave-storage-status').textContent,/本次|当前页面|关闭|未保存/);
  assert.equal(h.notifications.filter(message=>/存储空间不足/.test(message)).length,0);
  const createURL=URL.createObjectURL,revokeURL=URL.revokeObjectURL;
  let exported;
  URL.createObjectURL=blob=>{exported=blob;return 'blob:storage-ui-export';};URL.revokeObjectURL=()=>{};
  h.dom.window.HTMLAnchorElement.prototype.click=()=>{};
  t.after(()=>{URL.createObjectURL=createURL;URL.revokeObjectURL=revokeURL;});
  h.click('#wave-storage-export');
  assert.ok(exported,'Memory-only progress must remain exportable.');
  const backup=JSON.parse(await exported.text());
  assert.equal(backup.type,'raffle-wave');
  assert.equal(backup.session.manual.count,3);
  assert.equal(backup.session.config.pools.length,1);
  assert.ok(replayWave(backup.session).valid);
});
