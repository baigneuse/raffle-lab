import test from 'node:test';
import assert from 'node:assert/strict';
import suiatsu from '../dist/suiatsu.js';
import {probability} from '../dist/engine.js';
test('SUIATSU official counts reconcile across all 53 pools and 7 prizes', () => {
  assert.equal(suiatsu.pools.length,53);
  assert.equal(new Set(suiatsu.pools.map(p=>p.id)).size,53);
  const totals = Object.fromEntries([...new Set(suiatsu.pools.map(p=>p.prizeId))].map(id=>[id,suiatsu.pools.filter(p=>p.prizeId===id).reduce((s,p)=>s+p.seats,0)]));
  assert.deepEqual(totals,{'hi-touch':10400,sign:1600,unit:1600,'all-sign':60,talk:1000,postcard:100,cheki:8});
  assert.equal(suiatsu.pools.reduce((s,p)=>s+p.seats,0),14768);
});
test('SUIATSU sales snapshot and real mixed announcement mechanism stay explicit', () => {
  assert.equal(suiatsu.sales,833268);
  assert.equal(suiatsu.salesStatus,'interim');
  assert.equal(suiatsu.pools.filter(p=>p.resultTiming==='instant').length,42);
  assert.equal(suiatsu.pools.filter(p=>p.resultTiming==='later').length,2);
  assert.equal(suiatsu.pools.filter(p=>p.resultTiming==='delivery').length,9);
  assert.ok(suiatsu.sources.every(s=>s.status==='verified'&&s.updated===null));
});
test('SUIATSU member and venue assumptions produce distinct per-pool probabilities', () => {
  const probs=suiatsu.pools.map(p=>probability(suiatsu,p,{validRate:.9,useRate:.7,fulfillment:1}).p);
  assert.ok(new Set(probs).size>20);
  assert.ok(probs.every(p=>p>0&&p<1));
});
