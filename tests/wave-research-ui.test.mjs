import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import suiatsu from '../dist/suiatsu.js';
import {makeResearchStudy} from '../dist/wave-research-preset.js';
import {renderResearchLab,normalizeResearchView} from '../dist/wave-research-ui.js';
const dom=new JSDOM('<main id="root"></main>',{url:'https://raffle.test/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document});
const host=document.querySelector('#root'),q=id=>host.querySelector('#'+id),study=makeResearchStudy();
const result={studyId:study.id,parameterVersion:study.parameterVersion,trials:10000,seed:study.seed,rows:study.models.flatMap(model=>study.cases.flatMap(entry=>[30,60].map(tickets=>({caseId:entry.id,modelId:model.id,tickets,trials:10000,configuredP:.03557,atLeastOneProbability:entry.id==='felix'?.65:.8,noWinProbability:entry.id==='felix'?.35:.2,medianFirstWinAmongWinners:12,censoredMedianFirstWin:20,meanWins:2,meanEntryAvailable:600,entryAvailableRange:{min:580,max:620},entryEffectiveProbabilityRange:{min:.03557,max:.03557},drawEffectiveProbabilityRange:{min:.03557,max:.03557},meanBackgroundEntries:1000,meanBackgroundWins:50,interval:{low:.64,high:.66}}))))};
let runtime,loads,restored,downloads,saves,loader,locale;
const errors=[];window.addEventListener('error',e=>{errors.push(e.error);e.preventDefault();});
function render(event=suiatsu){renderResearchLab(host,{runtime,event,locale,save:()=>saves++,download:(name,data)=>downloads.push({name,data}),onRestore:async value=>restored=value,resultsLoader:()=>{loads++;return loader();}});}
function setup(){dom.reconfigure({url:'https://raffle.test/'});runtime={session:{sentinel:'old session'},draft:{sentinel:'old draft'}};loads=0;restored=null;downloads=[];saves=0;locale='zh';loader=async()=>structuredClone(result);render();}
async function tick(){await new Promise(resolve=>setTimeout(resolve,0));}
async function open(){q('wr-panel').open=true;q('wr-panel').dispatchEvent(new window.Event('toggle'));await tick();assert.deepEqual(errors,[]);}
function change(id,value){q(id).value=value;q(id).dispatchEvent(new window.Event('change',{bubbles:true}));}

await test('saved research is lazy, event-scoped and never replaces the running world merely by opening',async()=>{
 setup();assert.equal(loads,0);assert.equal(q('wr-restore'),null);const old=structuredClone(runtime);await open();
 assert.equal(loads,1);assert.deepEqual(runtime.session,old.session);assert.deepEqual(runtime.draft,old.draft);assert.equal(restored,null);
 assert.equal(host.querySelectorAll('[data-research-result]').length,24);assert.match(q('wr-trials').textContent,/10,000/);
 render({...suiatsu,id:'another-event'});assert.equal(host.innerHTML,'');
});
await test('restore passes exact selected config, target and entry time without mutating the saved study',async()=>{
 setup();await open();change('wr-model','member-release');change('wr-case','seungmin');q('wr-restore').click();await tick();
 assert.equal(restored.entryMinute,605);assert.equal(restored.poolId,study.cases.find(c=>c.id==='seungmin').poolId);
 assert.deepEqual(restored.config,study.models.find(m=>m.id==='member-release').config);assert.match(restored.seed,/:interactive:seungmin$/);
 assert.equal(restored.config.follow.enabled,false);assert.equal(restored.config.memberWave.probabilityEnabled,false);
 restored.config.pools[0].p=1;assert.notEqual(makeResearchStudy().models[2].config.pools[0].p,1);
 assert.equal(runtime.researchView.modelId,'member-release');assert.equal(runtime.researchView.caseId,'seungmin');assert.ok(saves>=3);
});
await test('preset and actual result downloads use the host name/data contract',async()=>{
 setup();await open();q('wr-download-preset').click();q('wr-download-results').click();
 assert.equal(downloads[0].name,study.id+'.preset.json');assert.equal(downloads[0].data.id,study.id);
 assert.equal(downloads[1].name,study.id+'.results.json');assert.equal(downloads[1].data.rows.length,24);
});
await test('unavailable or mismatched results show an honest error and remain retryable without preventing restore',async()=>{
 setup();loader=async()=>{throw Error('offline');};await open();assert.ok(q('wr-retry'));assert.equal(host.querySelectorAll('[data-research-result]').length,0);assert.ok(q('wr-restore'));
 loader=async()=>({...result,studyId:'other-study'});q('wr-retry').click();await tick();assert.match(q('wr-results').textContent,/Study ID mismatch/);
 loader=async()=>structuredClone(result);q('wr-retry').click();await tick();assert.equal(host.querySelectorAll('[data-research-result]').length,24);
});
await test('censored and conditional first-win medians remain distinct and are not replaced by zero',async()=>{
 setup();loader=async()=>({...structuredClone(result),rows:result.rows.map(row=>({...row,medianFirstWinAmongWinners:null,censoredMedianFirstWin:null}))});await open();
 const row=host.querySelector('[data-research-result]');assert.equal(row.cells[4].textContent,'—');assert.equal(row.cells[5].textContent,'>30');
 assert.match(q('wr-results').textContent,/已中奖者/);assert.match(q('wr-results').textContent,/95% CI/);
});
await test('direct study links open once; locale and presentation changes preserve selections and live state',async()=>{
 setup();dom.reconfigure({url:'https://raffle.test/?study='+study.id});delete runtime.researchDeepLinked;render();await tick();assert.equal(q('wr-panel').open,true);
 change('wr-case','talk-seungmin-time');const live=structuredClone(runtime.session);
 for(const nextLocale of ['en','ja','zh']){locale=nextLocale;render();await tick();assert.equal(q('wr-case').value,'talk-seungmin-time');assert.deepEqual(runtime.session,live);}
 q('wr-panel').open=false;q('wr-panel').dispatchEvent(new window.Event('toggle'));render();assert.equal(q('wr-panel').open,false);
 assert.deepEqual(normalizeResearchView({open:true,caseId:'bad',modelId:'bad'}),{open:true,caseId:'felix',modelId:'fixed'});
});
await test('the published ten-thousand-trial artifact renders all measured rows with its matching parameter fingerprint',async()=>{
 const {readFile}=await import('node:fs/promises');
 const actual=JSON.parse(await readFile(new URL('../dist/research/suiatsu-demand-study-20261128-v1.results.json',import.meta.url),'utf8'));
 setup();loader=async()=>actual;await open();
 assert.equal(q('wr-retry'),null);assert.equal(host.querySelectorAll('[data-research-result]').length,24);
 assert.equal(actual.parameterVersion,study.parameterVersion);assert.equal(actual.trials,10000);
 for(const row of actual.rows){const element=host.querySelector(`[data-research-result="${row.modelId}:${row.caseId}:${row.tickets}"]`);assert.ok(element);assert.equal(element.cells[3].textContent,new Intl.NumberFormat('zh-CN',{style:'percent',maximumFractionDigits:2}).format(row.noWinProbability));}
 assert.match(q('wr-quota-finding').textContent,/没有观察到释放时点/);
});
