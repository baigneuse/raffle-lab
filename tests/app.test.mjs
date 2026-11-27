import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {readFile} from 'node:fs/promises';
import suiatsu from '../dist/suiatsu.js';
import {monteCarlo} from '../dist/engine.js';

// DOM integration checks, not a substitute for device/browser layout QA.
const dom = new JSDOM(await readFile(new URL('../dist/index.html',import.meta.url),'utf8'),{url:'https://raffle.test/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,localStorage:dom.window.localStorage});
window.scrollTo=()=>{};
window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new window.Event('close'));};
const uiErrors=[];
window.addEventListener('error',e=>{uiErrors.push(e.error);e.preventDefault();});
globalThis.Worker=class{
  postMessage({configs,options}){queueMicrotask(()=>{try{this.onmessage({data:{results:configs.map(c=>({...monteCarlo(c,options),model:c.model,p:c.p}))}});}catch(e){this.onerror(e);}});}
  terminate(){}
};
await import('../dist/app.js');
const $=s=>document.querySelector(s);
function click(s){assert.ok($(s),`Missing ${s}`);$(s).click();assert.equal(uiErrors.length,0,uiErrors.map(String).join('\n'));}
function change(s,value){assert.ok($(s),`Missing ${s}`);$(s).value=String(value);$(s).dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(uiErrors.length,0,uiErrors.map(String).join('\n'));}
function nav(p){click(`nav [data-page="${p}"]`);}
function stored(){return JSON.parse(localStorage.getItem('raffle-lab-v1'));}
function current(){const s=stored();return s.sessions[s.poolIds[s.eventId]];}
function text(){return document.body.textContent;}

await test('SUIATSU interface supports 100 real clicks and retains independent pool histories',()=>{
 assert.equal($('.event.selected').dataset.event,'skz-suiatsu');
 assert.match(text(),/53 个奖池/);
 for(let i=0;i<100;i++)click('#draw');
 assert.equal(current().count,100);assert.equal(current().wins+current().losses,100);
 const originalMember=$('#member').value,originalId=stored().poolIds['skz-suiatsu'];
 const originalP=current().history[0].config.p;
 change('#member','Lee Know');click('#draw');
 assert.equal(current().count,1);assert.notEqual(current().history[0].config.p,originalP);
 change('#member',originalMember);assert.equal(current().count,100);
 assert.equal(stored().sessions[originalId].count,100);
 click('#replay');assert.match($('dialog').textContent,/重算一致/);click('#close-replay');
});

await test('probability and model settings change actual manual outcomes',()=>{
 nav('settings');change('#prob-mode','uniform');change('#uniformP',100);
 nav('sim');click('#draw');assert.equal(current().history.at(-1).outcome,true);
 nav('settings');change('#uniformP',0);nav('sim');
 for(let i=0;i<10;i++)click('#draw');
 assert.ok(current().history.slice(-10).every(x=>!x.outcome&&x.config.p===0));
 nav('settings');change('#model','sequence');change('#winningNumbers','2,5');nav('sim');click('#reset');
 for(let i=0;i<5;i++)click('#draw');
 assert.deepEqual(current().history.map(x=>x.outcome),[false,true,false,false,true]);
 nav('settings');change('#model','codes');change('#winningCodes','TEST-WINNER');nav('sim');click('#reset');
 $('#entry-code').value='TEST-WINNER';click('#draw');assert.equal(current().wins,1);
 $('#entry-code').value='TEST-WINNER';click('#draw');assert.equal(current().wins,1);assert.equal(current().losses,1);
});

await test('specified seed, replay and repeated UI experiments preserve parameters and history',async()=>{
 nav('settings');change('#model','fixed');change('#uniformP',20);$('#seed').value='ui-integration-seed';click('#apply-seed');nav('sim');
 for(let i=0;i<12;i++)click('#draw');
 const sequence=current().history.map(x=>x.random);
 nav('settings');click('#repeat');nav('sim');
 for(let i=0;i<12;i++)click('#draw');
 assert.deepEqual(current().history.map(x=>x.random),sequence);
 const before=JSON.stringify(current());nav('analysis');change('#trials',100);change('#draws',100);click('#run');
 await new Promise(resolve=>queueMicrotask(resolve));
 assert.match($('#experiment-results').textContent,/10,000 抽/);
 assert.equal(JSON.stringify(current()),before);
 nav('sources');assert.match(text(),/833,268/);assert.match(text(),/速報/);
 for(const id of ['niziu-awake','jo1-where-do-we-go','skz-suiatsu']){click(`[data-event="${id}"]`);assert.ok($('.source-event'));}
 nav('sim');assert.equal(current().count,12);
});

await test('exported SUIATSU event structure can be manually extended including unknown mail dates',async()=>{
 nav('sources');click('#import-event');
 const e=structuredClone(suiatsu);e.id='custom-suiatsu';e.pools.forEach(p=>p.id='custom-'+p.id);
 const input=$('#import-file');Object.defineProperty(input,'files',{value:[{size:1000,text:async()=>JSON.stringify(e)}],configurable:true});
 await input.onchange();
 assert.equal($('.event.selected').dataset.event,'custom-suiatsu', $('#toast').textContent);
 nav('sim');assert.doesNotMatch($('.pool-panel').textContent,/已核验/,'Imported evidence must remain unverified');
});

await test('full backup import restores probability assumptions and selected pool through the UI',async()=>{
 nav('settings');change('#prob-mode','uniform');change('#uniformP',12.5);nav('sim');click('#draw');
 const saved=structuredClone(stored());
 nav('settings');change('#uniformP',77);nav('sim');change('#member','Lee Know');click('#draw');nav('sources');click('#import-session');
 const input=$('#import-file');Object.defineProperty(input,'files',{value:[{size:10000,text:async()=>JSON.stringify({version:1,type:'raffle-backup',state:saved})}],configurable:true});
 await input.onchange();
 assert.equal(stored().assumptions['custom-suiatsu'].uniformP,.125,$('#toast').textContent);
 assert.equal(stored().eventId,saved.eventId);
 assert.deepEqual(stored().sessions,saved.sessions);
 assert.deepEqual(stored().poolIds,saved.poolIds);
 const before=JSON.stringify(stored()),bad=structuredClone(saved);bad.assumptions['custom-suiatsu'].uniformP=2;
 click('#import-session');const invalid=$('#import-file');Object.defineProperty(invalid,'files',{value:[{size:1000,text:async()=>JSON.stringify({version:1,type:'raffle-backup',state:bad})}],configurable:true});
 await invalid.onchange();assert.match($('#toast').textContent,/导入失败/);assert.equal(JSON.stringify(stored()),before);
});
