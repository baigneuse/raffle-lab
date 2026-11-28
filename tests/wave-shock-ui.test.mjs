import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import suiatsu from '../dist/suiatsu.js';
import { createWave } from '../dist/wave-engine.js';
import { makeWavePreset } from '../dist/wave-presets.js';
import { normalizeDemandShocks } from '../dist/wave-demand.js';
import { renderDemandShocks, normalizeShockView } from '../dist/wave-shock-ui.js';

const dom = new JSDOM('<main class="wave-lab"><div id="root"></div></main>', { url: 'https://raffle.test/' });
Object.assign(globalThis, { window: dom.window, document: dom.window.document });
const host = document.querySelector('#root'), $ = selector => host.querySelector(selector);
const clone = value => JSON.parse(JSON.stringify(value));
const errors = [];
window.addEventListener('error', event => { errors.push(event.error); event.preventDefault(); });
let runtime, applied, locale, saved, pendingOtherMutation;
const label = pool => `${pool.prizeName || pool.prizeId} · ${pool.member} · ${pool.venue}`;
function setup() {
  const config = makeWavePreset(suiatsu);
  runtime = { draft: clone(config), session: createWave(config, 'shock-ui'), selectedPool: config.pools[0].id, shockView: normalizeShockView(null), dirty: false };
  applied = 0; locale = 'zh'; saved = 0; pendingOtherMutation = null; render();
}
function render() {
  return renderDemandShocks(host, { runtime, event: suiatsu, locale, label, assumptions: {}, save: () => saved++,
    editDraft: mutate => { runtime.captureShockDraft?.(); pendingOtherMutation?.(runtime.draft); pendingOtherMutation = null; mutate(runtime.draft); runtime.dirty = true; render(); },
    onApply: () => {
      if (runtime.advancedText !== null && runtime.advancedText !== undefined) { runtime.draft = JSON.parse(runtime.advancedText); runtime.advancedText = null; }
      else runtime.captureShockDraft?.();
      runtime.session = createWave(runtime.draft, 'shock-ui'); applied++; render();
    },
  });
}
function click(selector) { assert.ok($(selector), selector); $(selector).click(); assert.deepEqual(errors, []); }
function change(selector, value) { $(selector).value = String(value); $(selector).dispatchEvent(new window.Event('change', { bubbles: true })); assert.deepEqual(errors, []); }
function multi(key, values) { const control = $('#ws-target-' + key); for (const option of control.options) option.selected = values.includes(option.value); control.dispatchEvent(new window.Event('change', { bubbles: true })); }
function open() { $('#ws-panel').open = true; $('#ws-panel').dispatchEvent(new window.Event('toggle')); }
function eventById(id) { return runtime.draft.demandShocks.find(shock => shock.id === id); }

await test('opening the separate shock editor preserves an absent legacy field and leaves the live experiment intact', () => {
  setup(); delete runtime.draft.demandShocks; const before = clone(runtime.session);
  let hook = render(); assert.equal(hook.capture(), undefined); runtime.captureShockDraft();
  assert.equal(Object.hasOwn(runtime.draft, 'demandShocks'), false);
  assert.equal($('#ws-add'), null); open();
  runtime.captureShockDraft(); assert.equal(Object.hasOwn(runtime.draft, 'demandShocks'), false);
  assert.ok(host.textContent.includes('长期基础人气'));
  $('#ws-panel').open = false; $('#ws-panel').dispatchEvent(new window.Event('toggle'));
  assert.equal(Object.hasOwn(runtime.draft, 'demandShocks'), false); assert.equal(runtime.dirty, false);
  assert.deepEqual(runtime.session, before); assert.equal(applied, 0);
});

await test('eight data-driven member events retain independent windows, targets and metadata without silently omitting pools', () => {
  setup(); open(); const before = clone(runtime.session);
  click('#ws-add-members'); assert.equal(runtime.draft.demandShocks.length, 8);
  const ids = runtime.draft.demandShocks.map(shock => shock.id);
  const members = runtime.draft.demandShocks.map(shock => shock.targets.memberIds[0]);
  assert.equal(new Set(members).size, 8);
  assert.ok(runtime.draft.demandShocks.every(shock => shock.multiplier === 1 && shock.start === 0 && shock.end === 420));
  // Every event exists before target pools are included; the editor never filters the array down to active members.
  assert.equal(runtime.draft.pools.length, 3);
  for (let i = 0; i < ids.length; i++) {
    change('#ws-event-select', ids[i]);
    const start = new Date(Date.parse('2026-11-28T12:00Z') + i * 15 * 60000).toISOString().slice(0, 16);
    const end = new Date(Date.parse('2026-11-28T12:00Z') + (i * 15 + 30) * 60000).toISOString().slice(0, 16);
    $('#ws-start').value = start; $('#ws-end').value = end; $('#ws-multiplier').value = String(i + 1);
    click('#ws-include-pools'); // Also captures focused fields before adding target pools.
    click('#ws-save-draft');
  }
  assert.deepEqual(runtime.draft.demandShocks.map(shock => shock.start), ids.map((_, i) => i * 15));
  assert.deepEqual(runtime.draft.demandShocks.map(shock => shock.multiplier), ids.map((_, i) => i + 1));
  assert.equal(normalizeDemandShocks(runtime.draft.demandShocks, runtime.draft.pools, 420).length, 8);
  assert.deepEqual(runtime.session, before); assert.equal(applied, 0);
  click('#ws-apply'); assert.equal(applied, 1); assert.equal(runtime.session.config.demandShocks.length, 8);
});

await test('a single explicit action includes targets for every member event without changing the running world', () => {
  setup(); open(); const before = clone(runtime.session); click('#ws-add-members');
  click('#ws-apply'); assert.equal(applied, 0); assert.match($('#ws-error').textContent, /目标奖池/);
  const originalPool = clone(runtime.draft.pools[0]);
  click('#ws-include-all-pools');
  assert.equal(normalizeDemandShocks(runtime.draft.demandShocks, runtime.draft.pools, 420).length, 8);
  assert.deepEqual(runtime.draft.pools.find(pool => pool.id === originalPool.id), originalPool);
  assert.ok(runtime.draft.pools.every(pool => !pool.isGroup));
  assert.deepEqual(runtime.session, before);
  click('#ws-apply'); assert.equal(applied, 1);
});

await test('imported multi-target events and unknown metadata survive edit, copy, independent disable and removal', () => {
  setup(); const singles = suiatsu.pools.filter(pool => !pool.isGroup && pool.memberIds?.length === 1);
  const memberIds = [...new Set(singles.map(pool => pool.memberIds[0]))].slice(0, 2);
  const venues = [...new Set(singles.filter(pool => memberIds.includes(pool.memberIds[0])).map(pool => pool.venue))];
  const original = { id: 'imported', label: '<saved event>', start: 0, end: 120, multiplier: 2, mode: 'redistribute', enabled: true, spreadToGroups: false,
    targets: { memberIds, venues, poolIds: [], groupIds: [], prizeIds: [], externalTargetMetadata: 'keep' },
    source: { url: 'https://example.org/evidence', title: 'Source', evidenceStatus: 'reported', published: '2026-10-20', notes: 'Unconfirmed effect', archiveId: 'archive-17' },
    extraResearchField: { confidence: 'unknown' }, occurredAt: '2026-10-19T11:30:00+09:00' };
  runtime.draft.demandShocks = [clone(original)]; render(); open();
  assert.equal($('#ws-target-memberIds').selectedOptions.length, 2);
  assert.deepEqual([...$('#ws-target-venues').selectedOptions].map(option => option.value), venues);
  $('#ws-multiplier').value = '3.5'; click('#ws-duplicate');
  const duplicate = runtime.draft.demandShocks[1]; assert.equal(duplicate.multiplier, 3.5);
  assert.equal(eventById('imported').multiplier, 3.5);
  assert.deepEqual(duplicate.targets, original.targets); assert.equal(duplicate.source.archiveId, 'archive-17');
  assert.equal(duplicate.occurredAt, original.occurredAt); assert.deepEqual(duplicate.extraResearchField, original.extraResearchField);
  $('#ws-enabled').checked = false; click('#ws-save-draft');
  assert.equal(eventById(duplicate.id).enabled, false); assert.equal(eventById('imported').enabled, true);
  click('#ws-remove'); assert.equal(runtime.draft.demandShocks.length, 1); assert.equal(runtime.draft.demandShocks[0].id, 'imported');
});

await test('focused global Apply capture works while untouched forms never overwrite authoritative configuration', () => {
  setup(); open(); click('#ws-add');
  const id = runtime.draft.demandShocks[0].id, active = clone(runtime.session);
  $('#ws-multiplier').value = '4.2'; $('#ws-source-title').value = 'Focused source';
  runtime.captureShockDraft();
  assert.equal(eventById(id).multiplier, 4.2); assert.equal(eventById(id).source.title, 'Focused source');
  assert.deepEqual(runtime.session, active);
  render(); // New capture baseline is the currently saved form.
  runtime.draft.demandShocks[0].multiplier = 7;
  runtime.captureShockDraft(); assert.equal(eventById(id).multiplier, 7);
  render(); $('#ws-multiplier').value = '2.3'; click('#ws-apply');
  assert.equal(applied, 1); assert.equal(runtime.session.config.demandShocks[0].multiplier, 2.3);
});

await test('panel Apply gives pending full configuration JSON priority over stale event cards', () => {
  setup(); open(); click('#ws-add');
  const config = clone(runtime.draft);
  config.demandShocks[0].multiplier = 6.7;
  config.pools[0].p = .123;
  runtime.advancedText = JSON.stringify(config);
  // A stale card would fail if captured/validated before the authoritative full JSON.
  $('#ws-end').value = '2026-11-28T10:00';
  $('#ws-multiplier').value = '99';
  click('#ws-apply');
  assert.equal(applied, 1);
  assert.equal(runtime.session.config.demandShocks[0].multiplier, 6.7);
  assert.equal(runtime.session.config.pools[0].p, .123);
  assert.deepEqual(runtime.draft, config);
});

await test('closing the panel and switching viewed events never clobber pending full JSON', () => {
  setup(); open(); click('#ws-add'); click('#ws-duplicate');
  const before = clone(runtime.draft), config = clone(runtime.draft);
  config.demandShocks[0].multiplier = 7.1;
  runtime.advancedText = JSON.stringify(config);
  $('#ws-multiplier').value = '99';
  change('#ws-event-select', runtime.draft.demandShocks[0].id);
  assert.deepEqual(runtime.draft, before);
  assert.equal(runtime.advancedText, JSON.stringify(config));
  $('#ws-multiplier').value = '88';
  $('#ws-panel').open = false; $('#ws-panel').dispatchEvent(new window.Event('toggle'));
  assert.deepEqual(runtime.draft, before);
  assert.equal(runtime.advancedText, JSON.stringify(config));
  open(); click('#ws-apply');
  assert.equal(applied, 1); assert.equal(runtime.session.config.demandShocks[0].multiplier, 7.1);
});

await test('target filters intersect, group spreading is explicit, and including pools preserves unrelated pending pool edits', () => {
  setup(); open(); click('#ws-add');
  const group = suiatsu.pools.find(pool => pool.isGroup && pool.memberIds?.length);
  assert.ok(group);
  multi('poolIds', []); multi('memberIds', [group.memberIds[0]]); multi('venues', [group.venue]);
  assert.equal($('#ws-spread').checked, false);
  click('#ws-include-pools');
  assert.ok(!runtime.draft.pools.some(pool => pool.id === group.id));
  $('#ws-spread').checked = true; $('#ws-spread').dispatchEvent(new window.Event('change', { bubbles: true }));
  const firstId = runtime.draft.pools[0].id;
  pendingOtherMutation = draft => { draft.pools.find(pool => pool.id === firstId).weight = 1234567; };
  click('#ws-include-pools');
  assert.ok(runtime.draft.pools.some(pool => pool.id === group.id));
  assert.equal(runtime.draft.pools.find(pool => pool.id === firstId).weight, 1234567);
  assert.ok(runtime.draft.pools.filter(pool => ![...runtime.session.config.pools].some(original => original.id === pool.id)).every(pool => pool.venue === group.venue));
  assert.equal(new Set(runtime.draft.pools.map(pool => pool.id)).size, runtime.draft.pools.length);
});

await test('invalid windows and event limits fail before applying, and locale changes retain selected event and metadata', () => {
  setup(); open(); click('#ws-add'); const before = clone(runtime.draft);
  $('#ws-end').value = '2026-11-28T11:00'; click('#ws-apply');
  assert.equal(applied, 0); assert.deepEqual(runtime.draft, before); assert.equal($('#ws-error').hidden, false);
  render(); $('#ws-source-url').value = 'javascript:alert(1)'; click('#ws-apply');
  assert.equal(applied, 0); assert.deepEqual(runtime.draft, before);
  render();
  const source = clone(runtime.draft.demandShocks[0]);
  runtime.draft.demandShocks = Array.from({ length: 99 }, (_, i) => ({ ...clone(source), id: 'limit-' + i }));
  render(); click('#ws-add-members');
  assert.equal(runtime.draft.demandShocks.length, 99); assert.match($('#ws-error').textContent, /100/);
  for (const next of ['en', 'ja', 'zh']) {
    locale = next; render(); assert.equal($('#ws-panel').open, true);
    assert.equal($('#ws-event-select').value, runtime.shockView.selectedId);
    assert.equal($('#ws-source-url').value, source.source.url);
    assert.ok($('#ws-add-members').textContent.includes('8'));
  }
  assert.ok(saved > 0); assert.deepEqual(errors, []);
});

test.after(() => dom.window.close());
