import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {IDBFactory} from 'fake-indexeddb';
import suiatsu from '../dist/suiatsu.js';
import {createWave, manualWaveDraw, replayWave} from '../dist/wave-engine.js';
import {createWaveStorage} from '../dist/wave-storage.js';
import {makeResearchStudy, RESEARCH_PRESET_ID, RESEARCH_MEMBER_WEIGHTS} from '../dist/wave-research-preset.js';

const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function until(predicate,message){
  for(let i=0;i<600;i++){if(await predicate())return;await pause(10);}
  assert.fail(message);
}
const key='raffle-wave-v1:'+suiatsu.id;
function installDom(html,url='https://raffle.test/'){
  const dom=new JSDOM(html,{url});
  const factory=new IDBFactory();
  Object.assign(globalThis,{window:dom.window,document:dom.window.document,localStorage:dom.window.localStorage,indexedDB:factory,
    CSS:{escape:value=>String(value)},fetch:async()=>({ok:false,status:503})});
  window.scrollTo=()=>{};
  const errors=[];
  window.addEventListener('error',event=>{errors.push(event.error);event.preventDefault();});
  return {dom,factory,errors};
}
function savedRecord(session){return {version:1,draft:session.config,session,selectedPool:session.config.pools[0].id,
  clickSeconds:0,clickMinutes:0,timeMode:'0',scenario:'random',dirty:false};}

await test('saved research restoration executes the complete pre-entry world and preserves same-time manual replay',async t=>{
  const {dom,factory,errors}=installDom('<div id="root"></div>');
  const local=localStorage,host=document.querySelector('#root'),$=selector=>host.querySelector(selector),notices=[];
  const basic='unrelated basic simulation history';local.setItem('raffle-lab-v1',basic);
  local.setItem('raffle-wave-v1:another-campaign','other event sentinel');
  const {mountWaveLab}=await import('../dist/wave-ui.js?research-integration');
  const cleanup=mountWaveLab(host,{event:suiatsu,locale:'zh',onNotify:value=>notices.push(value)});
  t.after(async()=>{cleanup();await pause(0);dom.window.close();delete globalThis.indexedDB;});
  const read=()=>createWaveStorage(suiatsu.id,{indexedDB:factory,localStorage:local}).load();
  async function saved(){await until(()=>$('#wave-storage-status')?.dataset.state==='saved','Research state did not finish saving.');return read();}
  await until(()=>$('#wave-draw'),'Wave controls did not initialize.');
  const before=await read();
  $('#wr-panel').open=true;$('#wr-panel').dispatchEvent(new window.Event('toggle'));
  await until(()=>$('#wr-restore'),'Research controls did not open.');
  assert.equal((await read())?.session?.manual?.count,before?.session?.manual?.count,'Opening a research panel must not overwrite the current world.');
  $('#wr-model').value='member-release';$('#wr-model').dispatchEvent(new window.Event('change'));
  $('#wr-case').value='felix';$('#wr-case').dispatchEvent(new window.Event('change'));
  await $('#wr-restore').onclick();
  const entry=await saved();
  const study=makeResearchStudy(),row=study.cases.find(item=>item.id==='felix'),poolId=row.poolId;
  assert.equal(entry.session.nowSeconds,550*60);
  assert.equal(entry.session.config.startDateTime,'2026-11-28T14:30');
  assert.equal(entry.session.config.utcOffsetMinutes,540);
  assert.equal(entry.session.config.durationMinutes,660);
  assert.equal(entry.session.config.pools.length,53);
  assert.deepEqual(entry.session.config.baselineDemand.memberWeights,RESEARCH_MEMBER_WEIGHTS);
  assert.equal(entry.session.config.baselineDemand.mode,'redistribute');
  assert.equal(entry.session.config.baselineDemand.groupCombination,'mean');
  assert.equal(entry.session.config.demandShocks.length,6);
  assert.equal(entry.session.config.follow.enabled,false);
  assert.equal(entry.session.config.memberWave.herdingEnabled,false);
  assert.equal(entry.session.config.memberWave.probabilityEnabled,false);
  assert.equal(entry.session.config.model,'B','Member releases are not the position-based model C.');
  assert.equal(entry.selectedPool,poolId);
  assert.equal(entry.clickSeconds,0);
  assert.equal($('#wave-time-mode').value,'0');
  assert.ok(entry.session.totalEntries>10000,'Every background pool must have run before entry.');
  const ledger=entry.session.pools[poolId];
  assert.ok(ledger.entries>0);
  assert.ok(ledger.wins>0,'Target quota must be consumed by simulated competitors.');
  assert.equal(ledger.unreleased,0,'Felix second tranche was released at 23:30 before entry.');
  assert.equal(ledger.available,650-ledger.wins);
  assert.equal(entry.session.manual.count,0);
  assert.deepEqual(entry.session.actions,[{type:'advance',seconds:550*60}]);
  const configuredP=study.models[0].config.pools.find(pool=>pool.id===poolId).p;
  assert.equal(entry.session.config.pools.find(pool=>pool.id===poolId).p,configuredP);
  for(let i=0;i<3;i++)$('#wave-draw').click();
  const after=await saved();
  assert.equal(after.session.nowSeconds,550*60);
  assert.equal(after.session.manual.count,3);
  assert.equal(after.session.totalEntries,entry.session.totalEntries+3);
  assert.equal(after.session.pools[poolId].entries,ledger.entries+3);
  assert.deepEqual(after.session.manual.history.map(record=>record.effectiveP),[configuredP,configuredP,configuredP]);
  assert.ok(after.session.manual.history.every(record=>record.second===550*60));
  assert.ok(replayWave(after.session).valid,'Restored research paths must replay through the full existing engine.');
  await $('#wr-restore').onclick();
  const repeated=await saved();
  assert.equal(repeated.session.totalEntries,entry.session.totalEntries);
  assert.deepEqual(repeated.session.pools[poolId],entry.session.pools[poolId]);
  for(let i=0;i<3;i++)$('#wave-draw').click();
  const repeatedDraws=await saved();
  assert.deepEqual(repeatedDraws.session.manual.history,after.session.manual.history);
  assert.equal(local.getItem('raffle-lab-v1'),basic);
  assert.equal(local.getItem('raffle-wave-v1:another-campaign'),'other event sentinel');
  assert.equal(local.getItem(key),null,'The large research world persists through IndexedDB instead of exceeding localStorage.');
  assert.deepEqual(errors,[]);
  assert.ok(notices.some(value=>value.includes('入场前')));
});

await test('a study deep link opens the intended activity and panel without replacing saved draw history',async t=>{
  const html=await readFile(new URL('../dist/index.html',import.meta.url),'utf8');
  const {dom,factory,errors}=installDom(html,`https://raffle.test/?study=${RESEARCH_PRESET_ID}`);
  const local=localStorage;
  const config={...makeResearchStudy().models[0].config,pools:makeResearchStudy().models[0].config.pools.slice(0,1),demandShocks:[],baseEntriesPerMinute:0};
  let existing=createWave(config,'existing-before-study-link');
  existing=manualWaveDraw(existing,config.pools[0].id,{advanceSeconds:0});
  local.setItem(key,JSON.stringify(savedRecord(existing)));
  window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  window.HTMLDialogElement.prototype.close=function(){this.open=false;};
  t.after(async()=>{document.querySelector('nav [data-page="sim"]')?.click();await pause(0);dom.window.close();delete globalThis.indexedDB;});
  await import('../dist/app.js?study-deep-link-integration');
  await until(()=>document.querySelector('#wr-restore'),'Study link did not open the research panel.');
  assert.equal(document.querySelector('nav [data-page="wave"]').classList.contains('active'),true);
  assert.equal(document.querySelector('.event.selected').dataset.event,suiatsu.id);
  assert.equal(document.querySelector('#wr-panel').open,true);
  const restored=await createWaveStorage(suiatsu.id,{indexedDB:factory,localStorage:local}).load();
  assert.deepEqual(restored.session,existing,'Opening a published study link must not apply the preset automatically.');
  assert.deepEqual(errors,[]);
});
