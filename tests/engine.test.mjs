import test from 'node:test';
import assert from 'node:assert/strict';
import {probability, newSession, draw, replay, monteCarlo} from '../dist/engine.js';

const event = {sales: 100000, pools: [
  {id:'a1',prizeId:'a',seats:100,demandWeight:3,prizeShare:0.6},
  {id:'a2',prizeId:'a',seats:100,demandWeight:1,prizeShare:0.6},
  {id:'b1',prizeId:'b',seats:1000,demandWeight:1,prizeShare:0.4}
]};
const assumptions = {mode:'estimated',validRate:0.8,useRate:0.5,fulfillment:1};
const run = (seed, config, n, inputs = []) => {
  let s = newSession(seed);
  for(let i=0;i<n;i++) s = draw(s,config,inputs[i]);
  return s;
};

test('forecast demand conserves serial volume and pools have distinct probabilities', () => {
  const values = event.pools.map(pool => probability(event,pool,assumptions));
  assert.equal(values.reduce((sum,v)=>sum+v.expectedEntries,0),40000);
  assert.equal(values[0].expectedEntries,18000);
  assert.equal(values[1].expectedEntries,6000);
  assert.ok(values[1].p > values[0].p);
  assert.equal(values[2].p,0.0625);
});
test('uniform, prize and pool configurations are independent and recomputable', () => {
  assert.equal(probability(event,event.pools[0],{...assumptions,mode:'uniform',uniformP:0.2}).p,0.2);
  assert.equal(probability(event,event.pools[0],{...assumptions,mode:'prize',prizeRates:{a:0.03}}).p,0.03);
  assert.equal(probability(event,event.pools[0],{...assumptions,mode:'pool',poolRates:{a1:0.04}}).p,0.04);
  assert.equal(probability(event,event.pools[0],{...assumptions,useRate:0.25}).p,2*probability(event,event.pools[0],assumptions).p);
  assert.equal(probability(event,event.pools[0],{...assumptions,fulfillment:0.5}).p,0.5*probability(event,event.pools[0],assumptions).p);
  const revised = event.pools.map(pool=>probability(event,pool,{...assumptions,prizeShares:{a:2,b:1},weights:{a1:1,a2:1}}));
  assert.ok(Math.abs(revised.reduce((s,v)=>s+v.expectedEntries,0)-40000)<1e-10);
  assert.equal(revised[0].p,revised[1].p);
});
test('zero demand is explicitly flagged and empty seats never win', () => {
  const p = probability(event,event.pools[0],{...assumptions,useRate:0});
  assert.equal(p.p,0); assert.ok(p.warning);
  assert.equal(run('none',{model:'finite',p:1,seats:0},5).wins,0);
});
test('fixed probability converges over 200000 trials and differing pools influence outcomes', () => {
  const low = monteCarlo({model:'fixed',p:0.01},{seed:'statistics',trials:2000,draws:100});
  const high = monteCarlo({model:'fixed',p:0.1},{seed:'statistics',trials:2000,draws:100});
  assert.equal(low.total,200000);
  assert.ok(Math.abs(low.rate-0.01)<0.001);
  assert.ok(Math.abs(high.rate-0.1)<0.003);
  assert.ok(high.wins>low.wins*8);
  assert.ok(Math.abs(low.zeroRate-Math.pow(0.99,100))<0.04);
});
test('seed is deterministic, independent pools do not mutate, and history snapshots survive config edits', () => {
  const config={p:0.1,model:'fixed'};
  const initial=newSession('repeat');
  const a=draw(initial,config);
  config.p=1;
  assert.equal(a.history[0].config.p,0.1);
  assert.equal(initial.count,0); assert.equal(initial.history.length,0);
  assert.deepEqual(run('repeat',{p:0.1,model:'fixed'},100),run('repeat',{p:0.1,model:'fixed'},100));
  const b=run('pool-b',{p:0.2,model:'fixed'},50);
  assert.equal(a.count,1); assert.equal(b.count,50);
});
test('a first-click win and a 100-click total loss are both possible without pity', () => {
  let first=false, allLost=false;
  for(let i=0;i<300;i++) {
    const s=run(String(i),{model:'fixed',p:0.01},100);
    first ||= s.firstWin===1;
    allLost ||= s.wins===0;
  }
  assert.ok(first); assert.ok(allLost);
});
test('sequence and unique code membership implement distinct deterministic mechanics', () => {
  const sequence=run('seq',{model:'sequence',p:0,winningNumbers:[2,5]},6);
  assert.deepEqual(sequence.history.map(x=>x.outcome),[false,true,false,false,true,false]);
  const codes=run('code',{model:'codes',p:1,winningCodes:['YES']},4,[{code:'NO'},{code:'YES'},{code:'YES'},{code:''}]);
  assert.deepEqual(codes.history.map(x=>x.outcome),[false,true,false,false]);
  assert.ok(replay(codes).valid);
});
test('finite and time models cap wins, allow exhaustion and do not force filling', () => {
  const finite=run('cap',{model:'finite',p:1,seats:2},10);
  assert.equal(finite.wins,2);
  assert.equal(finite.history[2].effectiveP,0);
  assert.equal(run('empty',{model:'finite',p:0,seats:100},100).wins,0);
  const time=run('time',{model:'time',p:1,seats:20,windowSize:3,windowQuota:1},6);
  assert.deepEqual(time.history.map(x=>x.outcome),[true,false,false,true,false,false]);
  const manual=run('time',{model:'time',p:1,seats:20,windowQuota:1},3,[{slot:'morning'},{slot:'morning'},{slot:'evening'}]);
  assert.equal(manual.wins,2); assert.ok(replay(manual).valid);
});
test('dynamic changes probability by application position, never loss count', () => {
  const s=run('dynamic',{model:'dynamic',p:0.1,drift:1,windowSize:10},20);
  assert.equal(s.history[0].effectiveP,0.10000000000000002);
  assert.ok(s.history[19].effectiveP>s.history[0].effectiveP);
  assert.ok(s.history.every(x=>x.effectiveP<1));
  const other=run('different-results',{model:'dynamic',p:0.1,drift:1,windowSize:10},20);
  assert.deepEqual(s.history.map(x=>x.effectiveP),other.history.map(x=>x.effectiveP));
});
test('replay audits changing settings and rejects altered history and counters', () => {
  let s=newSession('audit');
  s=draw(s,{model:'fixed',p:0.4});
  s=draw(s,{model:'sequence',winningNumbers:[2]});
  s=draw(s,{model:'dynamic',p:0.2,drift:-0.2});
  assert.ok(replay(s).valid);
  const tampered=structuredClone(s); tampered.history[1].outcome=false;
  assert.equal(replay(tampered).valid,false);
  assert.equal(replay({...s,wins:999}).valid,false);
});
test('repeated experiments reproduce results and codes require an explicit code stream', () => {
  const options={seed:'batch',trials:100,draws:20};
  assert.deepEqual(monteCarlo({p:0.04},options),monteCarlo({p:0.04},options));
  const code=monteCarlo({model:'codes',winningCodes:['A']},{trials:20,draws:5,codes:['A','B']});
  assert.equal(code.wins,20);
  assert.equal(code.meanFirst,1);
});

test('arbitrary time slot names cannot bypass quota through inherited object keys', () => {
  for (const slot of ['toString', '__proto__', 'constructor']) {
    const s=run('slot',{model:'time',p:1,seats:20,windowQuota:1},3,[{slot},{slot},{slot}]);
    assert.equal(s.wins,1);
    assert.ok(replay(s).valid);
  }
});
test('dynamic never exceeds the largest PRNG output unless configured p is exactly one', () => {
  const s=run('extreme',{model:'dynamic',p:0.99,drift:1000,windowSize:1},3);
  assert.ok(s.history.every(x=>x.effectiveP<=1-1/4294967296));
});
test('large code and time experiments use bounded per-draw operations', () => {
  const code=monteCarlo({model:'codes',winningCodes:['SIM-0-99999']},{trials:1,draws:100000});
  assert.equal(code.wins,1);
  const time=monteCarlo({model:'time',p:1,windowSize:1,windowQuota:1},{trials:1,draws:100000});
  assert.equal(time.wins,100000);
});
