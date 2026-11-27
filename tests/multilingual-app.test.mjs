import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {readFile} from 'node:fs/promises';
import {draw,monteCarlo} from '../dist/engine.js';
import {events} from '../dist/data.js';

// Integration checks exercise actual event handlers, not browser layout.
const dom=new JSDOM(await readFile(new URL('../dist/index.html',import.meta.url),'utf8'),{url:'https://raffle.test/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,localStorage:dom.window.localStorage});
window.scrollTo=()=>{};
window.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new window.Event('close'));};
const uiErrors=[];
window.addEventListener('error',e=>{uiErrors.push(e.error);e.preventDefault();});
globalThis.Worker=class{postMessage({configs,options}){queueMicrotask(()=>{try{this.onmessage({data:{results:configs.map(c=>({...monteCarlo(c,options),model:c.model,p:c.p}))}});}catch(e){this.onerror(e);}});}terminate(){}};
await import('../dist/app.js');
const $=s=>document.querySelector(s);
const text=()=>{const body=document.body.cloneNode(true);body.querySelector('#language')?.remove();return body.textContent;};
function click(s){assert.ok($(s),`Missing ${s}`);$(s).click();assert.equal(uiErrors.length,0,uiErrors.map(String).join('\n'));}
function change(s,v){assert.ok($(s),`Missing ${s}`);$(s).value=String(v);$(s).dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(uiErrors.length,0,uiErrors.map(String).join('\n'));}
const nav=p=>click(`nav [data-page="${p}"]`);
const locale=l=>change('#language',l);
const stored=()=>JSON.parse(localStorage.getItem('raffle-lab-v1'));
const current=()=>{const s=stored();return s.sessions[s.poolIds[s.eventId]];};
const originalJapaneseNames=[...new Set(events.flatMap(e=>e.pools.map(p=>p.member)))].filter(x=>/[\u3400-\u9fff]/.test(x)&&!x.includes('全员'));
function assertEnglish(s,label){let cleaned=s;for(const name of originalJapaneseNames)cleaned=cleaned.replaceAll(name,'');assert.doesNotMatch(cleaned,/[\u3400-\u9fff\u3040-\u30ff]/,label);}

await test('language selector translates every page and all built-in event data',()=>{
 for(const lang of ['zh','ja','en']){
  locale(lang);
  assert.equal($('#language').value,lang);
  assert.equal(localStorage.getItem('raffle-lab-locale'),lang);
  assert.equal(document.documentElement.lang,({zh:'zh-CN',ja:'ja-JP',en:'en-US'})[lang]);
  assert.ok(document.title.includes('Raffle Lab'));
  assert.ok(document.querySelector('meta[name="description"]').content.length>15);
  for(const page of ['sim','settings','analysis','sources']){
   nav(page);
   assert.ok($('h1').textContent.trim().length>2);
   if(lang==='en')assertEnglish(text(),`Untranslated English ${page}`);
   if(lang==='ja')assert.doesNotMatch(text(),/奖池|抽选模拟|中奖率|数据与来源|当前活动|调整概率|导入活动|导出实验/);
  }
 }
 for(const id of ['skz-suiatsu','niziu-awake','jo1-where-do-we-go']){
  click(`[data-event="${id}"]`);
  for(const page of ['sim','settings','analysis','sources']){nav(page);assertEnglish(text(),`Untranslated English data: ${id}/${page}`);}
 }
 click('[data-event="skz-suiatsu"]');nav('sim');
});

await test('changing language preserves session and consumes no PRNG draw',()=>{
 locale('en');click('#draw');
 const before=structuredClone(current());
 for(const lang of ['ja','zh','en']){locale(lang);assert.deepEqual(current(),before);}
 click('#draw');const after=current(),last=after.history.at(-1);
 const expected=draw(before,last.config,last.input);
 assert.equal(after.state,expected.state);assert.equal(last.random,expected.history.at(-1).random);assert.equal(after.count,before.count+1);
 click('#replay');assertEnglish($('dialog').textContent,'Replay dialog');click('#close-replay');
});

await test('pending code and slot survive locale switches and retain actual draw behavior',()=>{
 nav('settings');change('#model','codes');change('#winningCodes','LOCALE-WINNER');nav('sim');
 $('#entry-code').value='LOCALE-WINNER';locale('ja');assert.equal($('#entry-code').value,'LOCALE-WINNER');locale('en');assert.equal($('#entry-code').value,'LOCALE-WINNER');
 click('#draw');assert.equal(current().history.at(-1).outcome,true);
 nav('settings');change('#model','time');nav('sim');$('#entry-slot').value='test-slot-42';locale('ja');assert.equal($('#entry-slot').value,'test-slot-42');locale('en');assert.equal($('#entry-slot').value,'test-slot-42');
 click('#draw');assert.equal(current().history.at(-1).input.slot,'test-slot-42');
});

await test('English analysis results and dynamic feedback are localized without changing manual history',async()=>{
 nav('settings');change('#model','fixed');change('#prob-mode','uniform');change('#uniformP',3);nav('sim');click('#draw');
 const before=JSON.stringify(current());nav('analysis');change('#trials',100);change('#draws',20);click('#run');await new Promise(resolve=>queueMicrotask(resolve));
 assertEnglish($('#experiment-results').textContent,'Experiment results');assertEnglish($('#toast').textContent,'Experiment toast');assert.equal(JSON.stringify(current()),before);
 nav('sim');click('#reset');assertEnglish($('#toast').textContent,'Reset toast');
});
