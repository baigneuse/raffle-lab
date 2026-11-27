import test from 'node:test';
import assert from 'node:assert/strict';
import { events } from '../dist/data.js';

test('verified official pool totals and seat counts reconcile', () => {
  const expected = [
    {pools:52,seats:3670,prizes:{A:200,B:120,C:900,D:1800,E:450,F:200}},
    {pools:90,seats:12640,prizes:{CAM:440,S:100,A:660,B:6600,C:440,D:4400}},
  ];
  events.forEach((event, i) => {
    assert.equal(event.pools.length, expected[i].pools);
    assert.equal(event.pools.reduce((n, p) => n + p.seats, 0), expected[i].seats);
    for (const [prize, seats] of Object.entries(expected[i].prizes)) {
      assert.equal(event.pools.filter(p => p.prizeId === prize).reduce((n,p) => n+p.seats,0), seats);
    }
  });
});

test('every activity × prize × member/group × venue is unique and traceable', () => {
  const pools = events.flatMap(e => e.pools);
  assert.equal(new Set(pools.map(p => p.id)).size, 142);
  for (const event of events) {
    assert.equal(new Set(event.pools.map(p => `${p.prizeId}|${p.member}|${p.venue}`)).size, event.pools.length);
    assert.ok(event.sources.every(s => /^https:\/\//.test(s.url) && s.published && s.checked && s.status === 'verified'));
    assert.ok(event.pools.every(p => p.id.startsWith(event.id) && p.seats > 0 && Number.isInteger(p.seats) && p.demandWeight > 0));
    const shares = [...new Map(event.pools.map(p=>[p.prizeId,p.prizeShare])).values()];
    assert.ok(Math.abs(shares.reduce((a,b)=>a+b,0)-1)<1e-12);
    assert.ok(event.assumptionsNote.includes('假设'));
  }
});

test('NiziU combinations and venue dates retain official structure', () => {
  const e = events[0];
  assert.equal(e.pools.filter(p=>p.prizeId==='B').length,4);
  assert.ok(e.pools.filter(p=>p.prizeId==='A'&&p.venue==='东京').every(p=>p.date==='2025-05-10'));
  assert.ok(e.pools.filter(p=>['B','C','D'].includes(p.prizeId)&&p.venue==='东京').every(p=>p.date==='2025-05-11'));
  assert.ok(events[1].mechanism.includes('非') || events[1].mechanism.includes('改编'));
});
