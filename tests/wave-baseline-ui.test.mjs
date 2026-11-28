import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import suiatsu from '../dist/suiatsu.js';
import { createWave } from '../dist/wave-engine.js';
import { baselineDemandRates } from '../dist/wave-demand.js';
import { renderBaselineDemand, normalizeBaselineView } from '../dist/wave-baseline-ui.js';

const dom=new JSDOM('<div id="root"></div>',{url:'https://raffle.test/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document});
const host=document.querySelector('#root'),$=selector=>host.querySelector(selector);
const clone=value=>JSON.parse(JSON.stringify(value));
const members=[...new Set(suiatsu.pools.flatMap(p=>p.memberIds || []))];
const choose=member=>suiatsu.pools.find(p=>!p.isGroup&&p.memberIds?.includes(member));
const individual=[choose('Felix'),choose('Lee Know'),choose('Changbin')];
const group=suiatsu.pools.find(p=>p.isGroup&&p.memberIds?.includes('Felix'));
const pools=[...individual,group].map(p=>({...p,p:.0479,capacity:1000,weight:1,releases:[{minute:0,amount:1000}],probabilitySchedule:[],winningPositions:[]}));
const config={eventId:suiatsu.id,eventLabel:suiatsu.album,startDateTime:'2033-01-02T12:00',utcOffsetMinutes:540,durationMinutes:180,
 model:'A',baseEntriesPerMinute:40,reportProbability:.5,reportDelayMin:0,reportDelayMax:0,temporal:{enabled:true},
 follow:{enabled:false,growthPerReport:.1,delayMinutes:1,durationMinutes:10,maxMultiplier:3},pools};
const errors=[];window.addEventListener('error',event=>{errors.push(event.error);event.preventDefault();});
let runtime,locale='zh',applied=null,saved=0;
function render(){renderBaselineDemand(host,{runtime,event:suiatsu,locale,label:p=>p.label || p.member || p.id,save:()=>saved++,
 editDraft:fn=>{runtime.captureBaselineDraft?.();fn(runtime.draft);runtime.dirty=true;render();},
 onApply:()=>{runtime.captureBaselineDraft?.();applied=clone(runtime.draft);},
});}
function setup(overrides={}){const draft={...clone(config),...clone(overrides)};runtime={draft,session:createWave(draft,'baseline-ui'),baselineView:normalizeBaselineView(null)};applied=null;saved=0;locale='zh';render();}
function open(){const panel=$('#wb-panel');panel.open=true;panel.dispatchEvent(new window.Event('toggle'));assert.deepEqual(errors,[]);}
function change(selector,value){const input=$(selector);assert.ok(input,'Missing '+selector);input.value=String(value);input.dispatchEvent(new window.Event('change',{bubbles:true}));assert.deepEqual(errors,[]);}
function click(selector){assert.ok($(selector),'Missing '+selector);$(selector).click();assert.deepEqual(errors,[]);}
const weight=member=>`[data-baseline-member="${member}"]`;

await test('the independent panel shows every campaign member with no time bounds and does not alter the active run',()=>{
 setup();const live=clone(runtime.session),draft=clone(runtime.draft);
 assert.equal($('#wb-panel').open,false);assert.equal($('#wb-enabled'),null);open();
 assert.equal(host.querySelectorAll('[data-baseline-member]').length,members.length);
 assert.equal(members.length,8);assert.equal(host.querySelectorAll('input[type="datetime-local"]').length,0);
 assert.match($('#wb-pool-count').textContent,/4 \/ 53/);
 assert.deepEqual(runtime.draft,draft);assert.deepEqual(runtime.session,live);
 assert.equal($('#wb-total').textContent.includes('40'),true);
});

await test('legacy weights migrate on edit into the independent draft and exact preview rates come from the engine',()=>{
 setup({memberWave:{enabled:true,releaseEnabled:false,probabilityEnabled:false,demandEnabled:true,herdingEnabled:false,rules:[],behavior:{enabled:true,baseMemberWeights:{Felix:3,'Lee Know':2.8,Changbin:1},plans:[],followRules:[]}}});
 const live=clone(runtime.session);open();assert.ok($('#wb-legacy'));assert.equal($(weight('Felix')).value,'3');assert.equal(runtime.draft.baselineDemand,undefined);
 click('#wb-apply');assert.equal(applied.baselineDemand,undefined); // viewing/applying without an edit preserves legacy configuration
 change(weight('Felix'),4);
 assert.equal(runtime.draft.baselineDemand.memberWeights.Felix,4);assert.equal(runtime.draft.baselineDemand.memberWeights['Lee Know'],2.8);
 assert.equal(runtime.draft.memberWave.behavior.baseMemberWeights.Felix,3);assert.deepEqual(runtime.session,live);
 const rates=baselineDemandRates(runtime.draft,40);
 for(const pool of pools)assert.equal(Number($(`[data-baseline-rate="${pool.id}"]`).textContent),Number(rates.rates[pool.id].toFixed(3)));
 assert.ok(Math.abs(rates.totalRate-40)<1e-10);assert.ok(runtime.draft.pools.every(p=>p.p===.0479));
 assert.equal($('#wb-legacy'),null);
});

await test('Apply captures all focused fields without requiring blur and does not erase the current world',()=>{
 setup();open();const live=clone(runtime.session);
 $(weight('Felix')).value='3';$(weight('Lee Know')).value='2.8';$(weight('Changbin')).value='1';$('#wb-mode').value='growth';
 $(weight('Lee Know')).focus();click('#wb-apply');
 assert.equal(applied.baselineDemand.memberWeights.Felix,3);assert.equal(applied.baselineDemand.memberWeights['Lee Know'],2.8);assert.equal(applied.baselineDemand.mode,'growth');
 assert.ok(baselineDemandRates(applied,40).totalRate>40);assert.deepEqual(runtime.session,live);
 assert.equal(applied.baselineDemand.memberWeights.Changbin,undefined);assert.ok(saved>0);
});

await test('group, venue and absolute pool overrides use the same inheritance and validation as the engine',()=>{
 setup();open();change(weight('Felix'),3);change('#wb-mode','growth');
 const venue=group.venue;change(`[data-baseline-venue="${venue}"]`,2);change(`[data-baseline-group="${group.groupId}"]`,4);
 let rates=baselineDemandRates(runtime.draft,40);assert.equal(rates.multipliers[group.id],8);
 change(`[data-baseline-override="${group.id}"]`,5);rates=baselineDemandRates(runtime.draft,40);assert.equal(rates.multipliers[group.id],5);
 const before=clone(runtime.draft);change(weight('Felix'),60);
 assert.deepEqual(runtime.draft,before);assert.equal($('#wb-error').hidden,false);assert.match($('#wb-error').textContent,/100/);
 click('#wb-apply');assert.equal(applied,null);
});

await test('weights for unselected members remain saved and affect only enabled pools',()=>{
 setup({pools:[pools[0]]});open();change(weight('Lee Know'),2.8);
 assert.equal(runtime.draft.pools.length,1);assert.equal(runtime.draft.baselineDemand.memberWeights['Lee Know'],2.8);
 assert.equal(Number($(`[data-baseline-rate="${pools[0].id}"]`).textContent),40);
 assert.match($(weight('Lee Know')).closest('div').textContent,/当前未启用关联奖池/);
 const inactive=baselineDemandRates(runtime.draft,40).inactiveWeights.memberWeights;assert.ok(inactive.includes('Lee Know'));
 runtime.draft.pools.push(clone(pools[1]));render();
 const rates=baselineDemandRates(runtime.draft,40);assert.ok(rates.rates[pools[1].id]>rates.rates[pools[0].id]);
 assert.equal($(weight('Lee Know')).value,'2.8');
});

await test('capture hooks are idempotent, preserve advanced JSON when untouched, and localized controls retain progress',()=>{
 setup();open();runtime.draft.baselineDemand={enabled:true,mode:'growth',memberWeights:{Felix:7}};
 runtime.captureBaselineDraft();assert.equal(runtime.draft.baselineDemand.memberWeights.Felix,7);
 $(weight('Felix')).value='3';$(weight('Felix')).dispatchEvent(new window.Event('input',{bubbles:true}));
 assert.equal(runtime.draft.baselineDemand.memberWeights.Felix,7); // preview only until captured
 runtime.captureBaselineDraft();runtime.captureBaselineDraft();assert.equal(runtime.draft.baselineDemand.memberWeights.Felix,3);
 const live=clone(runtime.session),draft=clone(runtime.draft);
 for(const [next,text] of [['en','Long-term member weights'],['ja','メンバーの長期基礎倍率'],['zh','成员长期基础倍率']]) {
   locale=next;render();assert.equal($('#wb-panel').open,true);assert.ok(host.textContent.includes(text));assert.equal($(weight('Felix')).value,'3');
 }
 assert.deepEqual(runtime.session,live);assert.deepEqual(runtime.draft,draft);assert.deepEqual(errors,[]);
});

await test('dormant composed weights remain editable and imported invalid active settings fail locally without replacing the draft',()=>{
 const dormant=pools[1],active=pools[0];
 setup({pools:[active],baselineDemand:{enabled:true,mode:'growth',memberWeights:{'Lee Know':60},venueWeights:{[active.venue]:2}}});
 open();assert.equal($('#wb-config-invalid'),null);assert.equal($(weight('Lee Know')).value,'60');
 change(weight('Felix'),3);assert.equal(runtime.draft.baselineDemand.memberWeights['Lee Know'],60);
 assert.equal(baselineDemandRates(runtime.draft,40).multipliers[active.id],6);
 runtime.draft.pools.push(clone(dormant));const invalid=clone(runtime.draft),live=clone(runtime.session);
 assert.doesNotThrow(render);assert.ok($('#wb-config-invalid'));assert.equal($('#wb-error').hidden,false);
 assert.equal($('#wb-enabled'),null);runtime.captureBaselineDraft();
 assert.deepEqual(runtime.draft,invalid);assert.deepEqual(runtime.session,live);
 runtime.draft.baselineDemand=null;assert.doesNotThrow(render);assert.ok($('#wb-config-invalid'));
 assert.equal(runtime.draft.baselineDemand,null);assert.deepEqual(runtime.session,live);
});

await test('an empty pool selection retains a usable editor without manufacturing preview entries',()=>{
 setup();runtime.draft.pools=[];render();open();
 assert.ok($('#wb-empty-preview'));assert.equal(host.querySelectorAll('[data-baseline-rate]').length,0);
 change(weight('Felix'),3);assert.equal(runtime.draft.baselineDemand.memberWeights.Felix,3);
 assert.equal(runtime.draft.pools.length,0);assert.ok($('#wb-empty-preview'));assert.equal($('#wb-error').hidden,true);
 assert.ok($('#wb-panel').classList.contains('content-panel'));assert.ok($('#wb-apply').classList.contains('wave-primary'));
});

await test('legacy separate-group attribution migrates without introducing member inheritance for groups',()=>{
 setup({memberWave:{enabled:true,releaseEnabled:false,probabilityEnabled:false,demandEnabled:true,herdingEnabled:false,rules:[],behavior:{enabled:true,groupAttribution:'separate',baseMemberWeights:{Felix:3},plans:[],followRules:[]}}});
 open();assert.equal($('#wb-combination').value,'none');change(weight('Felix'),4);
 assert.equal(runtime.draft.baselineDemand.groupCombination,'none');assert.equal(baselineDemandRates(runtime.draft,40).multipliers[group.id],1);
});

test.after(()=>dom.window.close());
