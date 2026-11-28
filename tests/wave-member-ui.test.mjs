import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import suiatsu from '../dist/suiatsu.js';
import { runMemberComparisonAsync, runMemberSensitivityAsync } from '../dist/wave-member-analysis.js';
import { replayWave } from '../dist/wave-engine.js';
const dom=new JSDOM('<div id="root"></div>',{url:'https://raffle.test/'});
Object.assign(globalThis,{window:dom.window,document:dom.window.document,localStorage:dom.window.localStorage,CSS:{escape:x=>x}});
window.scrollTo=()=>{};
const errors=[];window.addEventListener('error',e=>{errors.push(e.error);e.preventDefault();});
const {mountWaveLab}=await import('../dist/wave-ui.js');
const host=document.querySelector('#root'),$=s=>host.querySelector(s),key='raffle-wave-v1:'+suiatsu.id;
let cleanup;
const stored=()=>JSON.parse(localStorage.getItem(key));
function mount(locale='zh'){cleanup?.();cleanup=mountWaveLab(host,{event:suiatsu,locale,assumptions:{sales:suiatsu.sales,validRate:.9,useRate:.7,fulfillment:1,mode:'estimated'}});}
function click(s){assert.ok($(s),'Missing '+s);$(s).click();assert.equal(errors.length,0,errors.map(String).join('\n'));}
function change(s,value){assert.ok($(s),'Missing '+s);$(s).value=String(value);$(s).dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(errors.length,0,errors.map(String).join('\n'));}
function toggle(s,checked){assert.ok($(s));$(s).checked=checked;$(s).dispatchEvent(new window.Event('change',{bubbles:true}));assert.equal(errors.length,0,errors.map(String).join('\n'));}
function open(s){$(s).open=true;$(s).dispatchEvent(new window.Event('toggle'));}
const members=['Lee Know','HAN','Bang Chan'];
function config(extra={}){return {eventId:suiatsu.id,eventLabel:suiatsu.album,startDateTime:'2030-01-01T12:00',utcOffsetMinutes:540,durationMinutes:120,model:'A',baseEntriesPerMinute:0,reportProbability:1,reportDelayMin:0,reportDelayMax:0,follow:{enabled:false},pools:members.map(member=>{const p=suiatsu.pools.find(p=>!p.isGroup&&p.memberIds?.includes(member));return {...p,p:.2,capacity:100,weight:1,releases:[],probabilitySchedule:[],winningPositions:[]};}),...extra};}
function apply(c=config()){ $('#wave-config').value=JSON.stringify(c);$('#wave-config').dispatchEvent(new window.Event('input',{bubbles:true}));$('#wave-seed').value='member-ui';click('#wave-apply');return stored().session;}
mount();
await test('member rule form changes only the draft and an applied multiplier changes the real selected-pool decision',()=>{
  const initial=apply();change('#wave-time-mode','0');
  open('#wm-config-panel');toggle('#wm-enabled',true);toggle('#wm-probability-enabled',true);click('#wm-add-probability');
  change('#wm-rule-0-target','Lee Know');change('#wm-rule-0-multiplier',5);
  assert.deepEqual(stored().session,initial);
  assert.equal(stored().draft.memberWave.rules[0].multiplier,5);
  assert.equal(stored().dirty,true);
  click('#wm-apply');
  change('#wave-pool',initial.config.pools[0].id);
  assert.match($('#wm-current-policy').textContent,/100%/);
  assert.match($('#wave-current-opportunity').textContent,/100%/);
  click('#wave-draw');
  const state=stored().session,h=state.manual.history[0];
  assert.equal(h.effectiveP,1);assert.equal(h.outcome,true);
  assert.equal(h.memberPolicy.multiplier,5);
  assert.ok(replayWave(state).valid);
});
await test('member form supports venue overrides, weighted groups and quota windows without changing prior history until apply',()=>{
  const before=stored().session;
  click('#wm-add-release');
  change('#wm-rule-1-target','Lee Know');change('#wm-rule-1-group','weighted');change('#wm-rule-1-weight',.25);
  const venue=suiatsu.pools.find(p=>p.memberIds?.includes('Lee Know')&&!p.isGroup).venue;
  change('#wm-rule-1-venue',venue);change('#wm-rule-1-amount',.4);toggle('#wm-rule-1-rollover',false);toggle('#wm-release-enabled',true);
  assert.deepEqual(stored().session,before);
  const draft=stored().draft.memberWave.rules[1];
  assert.deepEqual(draft.venues,[venue]);assert.equal(draft.groupWeight,.25);assert.equal(draft.rollover,false);
  click('#wm-apply');
  assert.equal(stored().session.manual.count,0);
  const id=stored().session.config.pools.find(p=>p.memberIds.includes('Lee Know')&&!p.isGroup&&p.venue===venue).id;
  change('#wave-pool',id);click('#wave-draw');
  const h=stored().session.manual.history[0];assert.equal(h.before.available,40);assert.equal(h.after.available,39);
});
await test('observation reference preset adds all three targets, preserves active records until apply, and extends the late-evening horizon',()=>{
  const subset=config();subset.pools=subset.pools.filter(p=>!p.memberIds.includes('HAN'));apply(subset);change('#wave-time-mode','0');click('#wave-draw');
  const before=stored().session;
  assert.ok(!before.config.pools.some(p=>p.memberIds.includes('HAN')));
  click('#wm-preset-observed');
  assert.deepEqual(stored().session,before);
  const draft=stored().draft;
  assert.ok(draft.durationMinutes>=600);assert.equal(draft.utcOffsetMinutes,540);
  assert.deepEqual(stored().memberView.phases.map(p=>p.memberId),members);
  assert.deepEqual(stored().memberView.phases.map(p=>p.start),[180,360,510]);
  assert.ok(stored().memberView.phases.every(p=>p.minReports===1));
  for(const member of members)assert.ok(draft.pools.some(p=>p.memberIds.includes(member)&&!p.isGroup));
  assert.ok(new Set(draft.pools.filter(p=>!p.isGroup&&p.memberIds.includes('HAN')).map(p=>p.venue)).size>=2);
  assert.equal(draft.memberWave.probabilityEnabled,false);
  assert.equal(draft.memberWave.behavior.plans.length,3);
  assert.equal(draft.memberWave.behavior.followRules.length,3);
  click('#wm-apply');
  assert.equal(stored().session.config.durationMinutes,600);assert.equal(stored().session.manual.count,0);
  open('#wm-analysis-panel');
  assert.match(host.textContent,/125不是官方中奖人数/);
});
const messages=[];
class ComputeWorker{constructor(){this.closed=false;}terminate(){this.closed=true;}async postMessage(message){messages.push(message);try{const run=message.type==='sensitivity'?runMemberSensitivityAsync:runMemberComparisonAsync;const result=await run(message.config,message.options,{onProgress:p=>{if(!this.closed)this.onmessage?.({data:{type:'progress',...p}});}});if(!this.closed)this.onmessage?.({data:{type:'result',result}});}catch(error){if(!this.closed)this.onmessage?.({data:{type:'error',error:error.message}});}}}
async function waitFor(selector){for(let i=0;i<400;i++){if($(selector))return;await new Promise(resolve=>setTimeout(resolve,5));}assert.fail('Missing '+selector+' '+host.textContent.slice(-1500));}
function smallConfigured(){const c=config({durationMinutes:6,baseEntriesPerMinute:12});c.memberWave={enabled:true,releaseEnabled:true,probabilityEnabled:false,demandEnabled:true,herdingEnabled:true,combination:'max',rules:members.flatMap((id,i)=>[{id:'release-'+i,kind:'release',scope:'member',targetIds:[id],start:i,end:i+1,amountMode:'fraction',amount:.5,rollover:true},{id:'probability-'+i,kind:'probability',scope:'member',targetIds:[id],start:i,end:i+1,multiplier:2}]),behavior:{enabled:true,plans:members.map((id,i)=>({id:'plan-'+i,start:i,end:i+1,from:{},to:{memberIds:[id]},mode:'redistribute',fraction:.6})),followRules:[]}};return c;}
await test('member timeline, decomposition and four-scenario worker compare actual applied snapshots without consuming live inventory',async()=>{
  globalThis.Worker=ComputeWorker;
  apply(smallConfigured());open('#wm-analysis-panel');
  for(let i=0;i<3;i++){change(`#wm-phase-${i}-member`,members[i]);change(`#wm-phase-${i}-start`,`2030-01-01T12:0${i}`);change(`#wm-phase-${i}-end`,`2030-01-01T12:0${i+1}`);}
  change('#wm-trials',2);change('#wm-seed','member-worker-ui');
  click('[data-wave-advance="5"]');
  const live=stored().session;
  assert.ok(host.querySelectorAll('[data-member-line]').length>=3);
  assert.ok($('#wm-decomposition-table'));
  click('#wm-run');await waitFor('#wm-results');
  assert.equal(host.querySelectorAll('[data-member-result]').length,4);
  assert.equal(messages.at(-1).config.memberWave.enabled,true);
  assert.deepEqual(stored().session,live);
  assert.match($('#wm-results').textContent,/member-worker-ui/);
  change('#wm-sensitivity-parameter','probabilityMultiplier');change('#wm-sensitivity-values','1,2');click('#wm-sensitivity-run');await waitFor('#wm-sensitivity-results');
  assert.equal(messages.at(-1).options.ablations,true);
  assert.deepEqual(stored().session,live);
});
await test('current opportunity and current-demand table use the same live member policy as the engine',()=>{
  const c=smallConfigured();c.memberWave.releaseEnabled=false;apply(c);change('#wave-time-mode','0');
  const rates=[...host.querySelectorAll('[data-current-demand-rate]')].map(node=>Number(node.textContent));
  assert.deepEqual(rates,[8.8,1.6,1.6]);
  assert.ok(Math.abs(rates.reduce((a,b)=>a+b,0)-12)<1e-10);
  assert.match($('#wave-current-opportunity').textContent,/20%/);
  click('#wave-draw');
  assert.equal(stored().session.manual.history.at(-1).effectiveP,.2);
  assert.match($('#wave-current-opportunity').textContent,/20%/);
});
await test('observation overlays never create the 125-image reference as reports and keep real rates unknown',()=>{
  toggle('#wm-observed',true);
  assert.equal(host.querySelectorAll('[data-observed-member]').length,0);
  assert.match($('#wm-observation-note').textContent,/不会自动生成数据/);
  assert.ok($('#wm-observed-pattern'));
});
await test('real report overlays share the predeclared windows without shrinking their denominator to the chart member filter',()=>{
  const pool=suiatsu.pools.find(p=>!p.isGroup&&p.memberIds?.includes('Lee Know'));
  localStorage.setItem('raffle-lab-wave-observations-v1',JSON.stringify({[suiatsu.id]:{rows:['Lee Know','HAN'].map((member,i)=>({id:'member-observed-'+i,eventId:suiatsu.id,member,prize:pool.prizeName,venue:pool.venue,reportedAt:'2030-01-01T12:00:30+09:00',appliedAt:null,entries:null,wins:null,outcome:'win',source:'manual evidence'}))}}));
  change('#wm-member-filter','Lee Know');
  assert.equal(host.querySelectorAll('[data-observed-member]').length,1);
  assert.match($('#wm-observed-pattern').textContent,/50%/);
  assert.match($('#wm-observation-note').textContent,/不输出真实中奖率/);
  change('#wm-member-filter','');
});
await test('member fields and open analysis survive locale changes without mutating clock, RNG or logs',()=>{
  const live=stored().session;
  for(const locale of ['en','ja','zh']){mount(locale);assert.deepEqual(stored().session,live);assert.equal($('#wm-analysis-panel').open,true);assert.ok($('#wm-timeline-chart'));if(locale==='en')assert.match(host.textContent,/Member timeline/);if(locale==='ja')assert.match(host.textContent,/メンバー別当選/);}
});
await test('a late member worker response cannot overwrite the results after a new configuration is applied',()=>{
  const workers=[];globalThis.Worker=class{constructor(){workers.push(this);}postMessage(){}terminate(){this.terminated=true;}};
  click('#wm-run');const worker=workers.at(-1);assert.ok(worker);
  apply(smallConfigured());
  worker.onmessage({data:{type:'result',result:{models:[],seed:'obsolete',trials:1}}});
  assert.equal(worker.terminated,true);assert.equal($('#wm-results'),null);
});
await test('invalid member comparison settings in a backup are rejected before replacing active state',async()=>{
  const before=stored(), backup={...before,type:'raffle-wave',version:1,eventId:suiatsu.id,memberView:{...before.memberView,phases:[{memberId:'unknown-member',start:0,end:1,minReports:1,minShare:.2}]}};
  const input=$('#wave-import-file');Object.defineProperty(input,'files',{value:[{size:100,text:async()=>JSON.stringify(backup)}],configurable:true});
  input.dispatchEvent(new window.Event('change',{bubbles:true}));await new Promise(resolve=>setTimeout(resolve,10));
  assert.deepEqual(stored().session,before.session);
  assert.match(host.textContent,/Invalid member comparison windows/);
});
await test('Apply includes an edited focused numeric value without requiring a separate blur',()=>{
  const c=smallConfigured();c.memberWave.releaseEnabled=false;c.memberWave.probabilityEnabled=true;apply(c);
  const input=$('#wm-rule-1-multiplier');input.focus();input.value='5';
  assert.equal(stored().session.config.memberWave.rules[1].multiplier,2);
  click('#wm-apply');
  assert.equal(stored().session.config.memberWave.rules[1].multiplier,5);
  assert.match($('#wave-current-opportunity').textContent,/100%/);
});
await test('changing the declared report pattern clears completed results and cancels late worker responses without touching the live simulation',()=>{
  const workers=[];globalThis.Worker=class{constructor(){workers.push(this);}postMessage(){}terminate(){this.terminated=true;}};
  apply(smallConfigured());open('#wm-analysis-panel');
  const live=stored().session;
  const complete=()=>{click('#wm-run');const worker=workers.at(-1);worker.onmessage({data:{type:'result',result:{models:[],seed:'pattern-snapshot',trials:1}}});assert.ok($('#wm-results'));};
  complete();
  change('#wm-member-filter','Lee Know');assert.ok($('#wm-results'),'display-only member filter keeps results');
  const edits=[
    ()=>change('#wm-phase-0-member','HAN'),
    ()=>change('#wm-phase-0-start','2030-01-01T12:01'),
    ()=>change('#wm-phase-0-end','2030-01-01T12:03'),
    ()=>change('#wm-phase-0-count',7),
    ()=>change('#wm-phase-0-share',.7),
    ()=>change('#wm-venue-filter',$('#wm-venue-filter').options[1].value),
    ()=>change('#wm-prize-filter',$('#wm-prize-filter').options[1].value),
    ()=>change('#wm-attribution','separate'),
    ()=>click('#wm-add-phase'),
    ()=>click('[data-wm-remove-phase="3"]'),
  ];
  for(const edit of edits){if(!$('#wm-results'))complete();edit();assert.equal($('#wm-results'),null);assert.equal($('#wm-sensitivity-results'),null);assert.deepEqual(stored().session,live);}
  click('#wm-run');const pending=workers.at(-1);
  change('#wm-phase-0-count',8);
  assert.equal(pending.terminated,true);
  pending.onmessage({data:{type:'result',result:{models:[],seed:'obsolete-pattern',trials:1}}});
  assert.equal($('#wm-results'),null);assert.deepEqual(stored().session,live);
  complete();click('#wm-preset-generic');assert.equal($('#wm-results'),null);assert.deepEqual(stored().session,live);
  for(let i=0;i<3;i++)change(`#wm-phase-${i}-member`,members[i]);
  complete();click('#wm-preset-observed');assert.equal($('#wm-results'),null);assert.deepEqual(stored().session,live);
});
await test('comparison window controls stay within the engine limit of two through eight windows',()=>{
  apply(smallConfigured());
  while(host.querySelectorAll('[data-wm-remove-phase]').length>2)click('[data-wm-remove-phase="0"]');
  assert.ok([...host.querySelectorAll('[data-wm-remove-phase]')].every(el=>el.disabled));
  for(let i=2;i<8;i++)click('#wm-add-phase');
  assert.equal(host.querySelectorAll('[data-wm-remove-phase]').length,8);
  assert.equal($('#wm-add-phase').disabled,true);
});
test.after(()=>{cleanup?.();dom.window.close();});
