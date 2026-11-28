import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import suiatsu from '../dist/suiatsu.js';
import { inspectWaveRecent, replayWave } from '../dist/wave-engine.js';

let serial=0;
const key='raffle-wave-v1:'+suiatsu.id;
function fakeClock(){
  let time=0,id=0;
  const tasks=new Map();
  const next=()=>[...tasks.entries()].sort((a,b)=>a[1].at-b[1].at||a[0]-b[0])[0];
  return {now:()=>time,tasks,scheduler:{setTimeout(fn,delay){const n=++id;tasks.set(n,{fn,at:time+delay});return n;},clearTimeout(n){tasks.delete(n);}},
    jump(ms){time+=ms;},elapse(ms){const target=time+ms;let budget=100000;while(next()?.[1].at<=target){if(--budget===0)throw Error('Clock did not yield');const [n,task]=next();tasks.delete(n);time=Math.max(time,task.at);task.fn();}time=target;}};
}
function config(extra={}){
  const pool=suiatsu.pools[0];
  return {eventId:suiatsu.id,eventLabel:suiatsu.album,startDateTime:'2030-01-01T18:00',utcOffsetMinutes:540,durationMinutes:120,
    model:'A',baseEntriesPerMinute:30,reportProbability:1,reportDelayMin:0,reportDelayMax:0,traffic:[],follow:{enabled:false},
    temporal:{enabled:true},pools:[{...pool,p:.2,capacity:100000,weight:1,releases:[],probabilitySchedule:[],winningPositions:[]}],...extra};
}
async function harness(t){
  const dom=new JSDOM('<div id="root"></div>',{url:'https://raffle.test/',pretendToBeVisual:true});
  Object.assign(globalThis,{window:dom.window,document:dom.window.document,localStorage:dom.window.localStorage,CSS:{escape:s=>s}});
  delete globalThis.indexedDB;
  window.scrollTo=()=>{};
  const errors=[],notifications=[],clock=fakeClock();
  window.addEventListener('error',event=>{errors.push(event.error);event.preventDefault();});
  const host=document.querySelector('#root'),$=s=>host.querySelector(s);
  let cleanup;
  async function mount(locale='zh'){
    cleanup?.();cleanup=null;
    const {mountWaveLab}=await import('../dist/wave-ui.js?clock-ui-'+(++serial));
    cleanup=mountWaveLab(host,{event:suiatsu,locale,assumptions:{sales:suiatsu.sales,validRate:.9,useRate:.7,fulfillment:1,mode:'estimated'},onNotify:s=>notifications.push(s),clockOptions:{scheduler:clock.scheduler,now:clock.now,tickMilliseconds:250,maxChunkSeconds:5}});
  }
  function click(s){assert.ok($(s),'Missing '+s);$(s).click();assert.deepEqual(errors,[]);}
  function change(s,value){assert.ok($(s),'Missing '+s);$(s).value=String(value);$(s).dispatchEvent(new window.Event('change',{bubbles:true}));assert.deepEqual(errors,[]);}
  function apply(c=config(),seed='clock-ui-seed'){$('#wave-config').value=JSON.stringify(c);$('#wave-config').dispatchEvent(new window.Event('input',{bubbles:true}));$('#wave-seed').value=seed;click('#wave-apply');}
  const stored=()=>JSON.parse(localStorage.getItem(key));
  const pause=()=>{if($('#wave-play-status').dataset.playing==='true')click('#wave-play-toggle');};
  const hide=value=>{Object.defineProperty(document,'hidden',{configurable:true,value});document.dispatchEvent(new window.Event('visibilitychange'));assert.deepEqual(errors,[]);};
  const unmount=()=>{cleanup?.();cleanup=null;};
  t.after(()=>{unmount();dom.window.close();});
  await mount();
  return {dom,host,$,clock,errors,notifications,click,change,apply,stored,pause,hide,mount,unmount};
}

await test('independent playback produces background entries and consumes real pool inventory without clicks',async t=>{
  const h=await harness(t),c=config({baseEntriesPerMinute:120});
  c.pools[0].p=1;c.pools[0].capacity=30;h.apply(c);
  assert.equal(h.$('#wave-time-mode').value,'3','New worlds default to a short personal interval.');
  h.change('#wave-clock-speed',60);h.click('#wave-play-toggle');h.clock.elapse(2000);h.pause();
  const state=h.stored().session;
  assert.equal(state.nowSeconds,120);assert.equal(state.manual.count,0);
  assert.ok(state.totalEntries>100);assert.equal(state.totalWins,30);
  assert.equal(state.pools[c.pools[0].id].available,0);
  assert.equal(h.$('#wave-play-status').dataset.playing,'false');
  assert.match(h.$('#wave-clock').textContent,/18:02:00/);
  assert.ok(replayWave(state).valid);
});

await test('pausing after independent progress permits sixty same-second clicks without duplicating background entries',async t=>{
  const h=await harness(t);h.apply();h.click('[data-wave-advance="15"]');h.click('[data-wave-advance="15"]');
  h.change('#wave-time-mode',0);
  const before=h.stored().session;
  assert.equal(before.nowSeconds,1800);assert.ok(before.totalEntries>0);assert.ok(before.totalWins>0);
  for(let i=0;i<60;i++)h.click('#wave-draw');
  const after=h.stored().session;
  assert.equal(after.nowSeconds,1800);assert.equal(after.manual.count,60);
  assert.equal(after.totalEntries,before.totalEntries+60);
  assert.equal(after.pools[after.config.pools[0].id].entries-after.manual.count,before.totalEntries);
  assert.ok(after.manual.history.every(row=>row.second===1800));
  assert.equal(h.$('[data-wave-advance="15"]').textContent.includes('15'),true);
  h.clock.elapse(10000);assert.deepEqual(h.stored().session,after);
  assert.ok(replayWave(after).valid);
});

await test('three-second entries and local-time jumps retain exact historical rolling activity snapshots',async t=>{
  const h=await harness(t);h.apply();h.change('#wave-time-mode',3);
  h.change('#wave-jump-time','2030-01-01T18:30:00');h.click('#wave-jump-time-button');
  let before=h.stored().session;
  assert.equal(before.nowSeconds,1800);assert.ok(before.totalEntries>0);
  const pool=before.config.pools[0].id;
  const firstExpected=inspectWaveRecent(before,pool);
  h.click('#wave-draw');
  let after=h.stored().session;
  assert.equal(after.nowSeconds,1803);assert.equal(after.manual.history[0].second,1800);
  assert.deepEqual(after.manual.history[0].recentActivity,firstExpected);
  before=after;const secondExpected=inspectWaveRecent(before,pool);h.click('#wave-draw');after=h.stored().session;
  assert.equal(after.nowSeconds,1806);assert.equal(after.manual.history[1].second,1803);
  assert.deepEqual(after.manual.history[1].recentActivity,secondExpected);
  assert.ok(after.manual.history.every(row=>row.effectiveP===.2));
  const panel=h.$('#wave-trace-panel');panel.open=true;panel.dispatchEvent(new window.Event('toggle'));h.click('[data-trace-detail="1"]');
  const cell=h.$('#wave-trace-detail [data-recent-scope="pool"] [data-recent-window="5"] [data-recent-field="entries"]');
  assert.ok(cell);assert.equal(Number(cell.textContent.replaceAll(',','')),firstExpected.windows[0].pool.entries);
  assert.ok(replayWave(after).valid);
});

await test('playing and drawing serialize correctly while hot updates preserve focused draft inputs and one handler per click',async t=>{
  const h=await harness(t);h.apply();h.change('#wave-time-mode',3);h.change('#wave-clock-speed',1);
  const field=h.$('#wave-seed');field.focus();field.value='unfinished-draft-seed';field.dispatchEvent(new window.Event('input',{bubbles:true}));
  h.click('#wave-play-toggle');h.clock.jump(2500);h.click('#wave-draw');
  let state=h.stored().session;
  assert.equal(state.manual.history[0].second,2);assert.equal(state.nowSeconds,5);
  assert.equal(h.$('#wave-seed'),field);assert.equal(field.value,'unfinished-draft-seed');assert.equal(document.activeElement,field);
  for(let i=0;i<20;i++){h.clock.elapse(250);h.click('#wave-draw');}
  h.pause();state=h.stored().session;
  assert.equal(state.manual.count,21,'Each freshly rendered draw control handles its click once.');
  assert.equal(h.$('#wave-seed'),field);assert.equal(field.value,'unfinished-draft-seed');
  assert.equal(document.activeElement,field);assert.equal(state.seed,'clock-ui-seed');
  assert.ok(state.nowSeconds>63);assert.ok(state.totalEntries>state.manual.count);assert.ok(replayWave(state).valid);
});

await test('backgrounding, unmounting and reloading pause playback without adding unseen elapsed time',async t=>{
  const h=await harness(t);h.apply();h.change('#wave-clock-speed',30);h.click('#wave-play-toggle');h.clock.elapse(1000);h.hide(true);
  const hidden=h.stored().session;
  assert.equal(hidden.nowSeconds,30);assert.equal(h.$('#wave-play-status').dataset.playing,'false');
  h.clock.elapse(60000);assert.deepEqual(h.stored().session,hidden);h.hide(false);h.clock.elapse(1000);assert.deepEqual(h.stored().session,hidden);
  assert.equal(h.$('#wave-play-status').dataset.playing,'false');
  h.click('#wave-play-toggle');h.clock.elapse(1000);h.unmount();
  const stopped=h.stored().session;
  assert.equal(stopped.nowSeconds,60);assert.equal(h.clock.tasks.size,0);
  h.clock.elapse(60000);await h.mount();
  assert.equal(h.$('#wave-play-status').dataset.playing,'false');
  assert.deepEqual(h.stored().session,stopped);h.clock.elapse(1000);assert.deepEqual(h.stored().session,stopped);
  assert.ok(replayWave(stopped).valid);
});

await test('a playback flush reaching the horizon cannot add a late manual ticket or overrun the clock',async t=>{
  const h=await harness(t);h.apply(config({durationMinutes:1}));h.change('#wave-time-mode',0);
  h.change('#wave-jump-time','2030-01-01T18:00:59');h.click('#wave-jump-time-button');
  h.click('#wave-play-toggle');h.clock.jump(2000);h.click('#wave-draw');
  const state=h.stored().session;
  assert.equal(state.nowSeconds,60);assert.equal(state.manual.count,0);
  assert.equal(h.$('#wave-draw').disabled,true);assert.equal(h.$('#wave-play-status').dataset.playing,'false');
  assert.equal(h.clock.tasks.size,0);assert.ok(replayWave(state).valid);
});

await test('playback and manual hot updates preserve an unfinished advanced response field',async t=>{
  const h=await harness(t);h.apply();
  const panel=h.$('#wt-panel');panel.open=true;panel.dispatchEvent(new window.Event('toggle'));
  const field=h.$('#wt-duration');field.focus();field.value='91';
  h.click('#wave-play-toggle');h.clock.elapse(2000);h.click('#wave-draw');h.pause();
  assert.equal(h.$('#wt-duration'),field);assert.equal(field.value,'91');assert.equal(document.activeElement,field);
  assert.equal(h.stored().session.nowSeconds,5);assert.equal(h.stored().session.manual.count,1);
  assert.match(h.$('#wave-clock').textContent,/18:00:05/);
  h.click('#wt-write-draft');assert.equal(h.stored().draft.follow.durationMinutes,91);
});
