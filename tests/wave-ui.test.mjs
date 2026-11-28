import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import suiatsu from "../dist/suiatsu.js";
import {
  advanceWave,
  manualWaveDraw,
  replayWave,
} from "../dist/wave-engine.js";

const dom = new JSDOM(
  '<!doctype html><html><body><div id="wave-root"></div></body></html>',
  { url: "https://raffle.test/" },
);
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  localStorage: dom.window.localStorage,
  CSS: { escape: (v) => String(v).replace(/[^a-zA-Z0-9_-]/g, (c) => "\\" + c) },
});
window.scrollTo = () => {};
const errors = [],
  notifications = [];
window.addEventListener("error", (e) => {
  errors.push(e.error);
  e.preventDefault();
});
const { mountWaveLab } = await import("../dist/wave-ui.js");
const { getObservationRows } = await import("../dist/wave-observation-ui.js");
let cleanup;
const container = document.querySelector("#wave-root"),
  $ = (s) => container.querySelector(s);
function mount(locale = "zh") {
  cleanup?.();
  cleanup = mountWaveLab(container, {
    event: suiatsu,
    assumptions: {
      sales: suiatsu.sales,
      validRate: 0.9,
      useRate: 0.7,
      fulfillment: 1,
      mode: "estimated",
    },
    locale,
    onNotify: (m) => notifications.push(m),
  });
}
function click(s) {
  assert.ok($(s), "Missing " + s);
  $(s).click();
  assert.equal(errors.length, 0, errors.map(String).join("\n"));
}
function change(s, value) {
  assert.ok($(s), "Missing " + s);
  $(s).value = String(value);
  $(s).dispatchEvent(new window.Event("change", { bubbles: true }));
  assert.equal(errors.length, 0, errors.map(String).join("\n"));
}
function draft(config) {
  $("#wave-config").value = JSON.stringify(config);
  $("#wave-config").dispatchEvent(new window.Event("input", { bubbles: true }));
}
const stored = () =>
  JSON.parse(localStorage.getItem("raffle-wave-v1:" + suiatsu.id));
const sampleConfig = (overrides = {}) => ({
  durationMinutes: 20,
  startDateTime: "2030-04-03T12:00",
  utcOffsetMinutes: 540,
  model: "A",
  baseEntriesPerMinute: 8,
  traffic: [],
  reportProbability: 1,
  reportDelayMin: 2,
  reportDelayMax: 2,
  rollover: true,
  follow: {
    enabled: false,
    growthPerReport: 0.1,
    delayMinutes: 1,
    durationMinutes: 4,
    maxMultiplier: 3,
  },
  pools: suiatsu.pools.slice(0, 2).map((p, i) => ({
    id: p.id,
    label: p.member,
    p: 0.25,
    capacity: 40,
    weight: i + 1,
    releases: [
      { minute: 0, amount: 10 },
      { minute: 7, amount: 30 },
    ],
    probabilitySchedule: [{ start: 5, end: 10, p: 0.7 }],
    winningPositions: [2, 8, 20],
  })),
  ...overrides,
});
function apply(config, seed = "ui-wave") {
  draft(config);
  $("#wave-seed").value = seed;
  click("#wave-apply");
  return stored().session;
}
mount();

await test("Wave UI manually submits exactly one ticket while competitors advance and basic records remain separate", () => {
  const basic = "basic-record-sentinel";
  localStorage.setItem("raffle-lab-v1", basic);
  const start = apply(sampleConfig());
  change("#wave-time-mode", "60"); // Explicit one-minute experiment; new runs default to 3 seconds.
  const poolId = stored().selectedPool;
  click("#wave-draw");
  const after = stored().session;
  assert.equal(after.manual.count, 1);
  assert.equal(after.now, 1);
  assert.ok(
    after.totalEntries > after.manual.count,
    "other participants must actually submit",
  );
  const expected = manualWaveDraw(start, poolId, { advanceMinutes: 1 });
  assert.deepEqual(after, expected);
  click('[data-wave-advance="5"]');
  assert.deepEqual(stored().session, advanceWave(expected, 5));
  assert.ok(replayWave(stored().session).valid);
  assert.equal(localStorage.getItem("raffle-lab-v1"), basic);
});

await test("draft edits do not rewrite active probability and apply restarts explicitly", () => {
  const c = sampleConfig({ baseEntriesPerMinute: 0 });
  c.pools = c.pools.map((p) => ({ ...p, p: 1 }));
  apply(c);
  const old = stored().session;
  draft({ ...c, pools: c.pools.map((p) => ({ ...p, p: 0 })) });
  assert.deepEqual(stored().session, old);
  click("#wave-draw");
  assert.equal(
    stored().session.manual.wins,
    1,
    "draft probability does not silently affect running world",
  );
  // Re-enter the draft after a draw, then explicitly apply it.
  draft({ ...c, pools: c.pools.map((p) => ({ ...p, p: 0 })) });
  click("#wave-apply");
  assert.equal(stored().session.manual.count, 0);
  click("#wave-draw");
  assert.equal(stored().session.manual.wins, 0);
  const before = stored().session;
  draft({ ...c, pools: [{ ...c.pools[0], p: 2 }] });
  click("#wave-apply");
  assert.deepEqual(
    stored().session,
    before,
    "invalid draft must leave active world unchanged",
  );
  apply(c);
});

await test("three-language remount preserves current world, manual history and random state", () => {
  click("#wave-draw");
  const before = stored().session;
  for (const locale of ["en", "ja", "zh"]) {
    mount(locale);
    assert.deepEqual(stored().session, before);
    assert.ok($("#wave-draw"));
    assert.equal($("#wave-model").options.length, 4);
    assert.equal($("#wave-scenario").options.length, 5);
    if (locale === "en")
      assert.match(container.textContent, /Virtual participants/);
    if (locale === "ja") assert.match(container.textContent, /仮想参加者/);
  }
  click("#wave-draw");
  assert.deepEqual(
    stored().session,
    manualWaveDraw(before, stored().selectedPool, { advanceMinutes: 1 }),
  );
});

await test("same-seed restart reproduces the complete interaction path and charts expose distinct report and win-rate metrics", () => {
  const c = sampleConfig();
  apply(c, "ui-repeat");
  click("#wave-draw");
  click('[data-wave-advance="5"]');
  click("#wave-draw");
  const original = stored().session;
  click("#wave-repeat");
  click("#wave-draw");
  click('[data-wave-advance="5"]');
  click("#wave-draw");
  assert.deepEqual(stored().session, original);
  for (const metric of ["entries", "wins", "rate", "reports", "remaining"]) {
    change("#wave-metric", metric);
    assert.equal($("#wave-metric").value, metric);
    assert.ok(container.querySelector("svg"));
  }
  const raw = container.textContent;
  assert.match(raw, /125/);
  assert.match(raw, /不是官方中奖人数|尚未核验/);
});

await test("observation entry keeps unknown counts and timestamps unfilled, with evidence in the current event only", () => {
  mount("en");
  $("#ob-posted").value = "2030-04-03T12:05+09:00";
  $("#ob-outcome").value = "win";
  $("#ob-source").value = "Manual QA source";
  const form = $('[data-ob="form"]');
  form.dispatchEvent(
    new window.Event("submit", { bubbles: true, cancelable: true }),
  );
  assert.equal(errors.length, 0, errors.map(String).join("\n"));
  const records = getObservationRows(suiatsu.id);
  assert.equal(records.length, 1);
  assert.equal(records[0].eventId, suiatsu.id);
  assert.equal(records[0].entries, null);
  assert.equal(records[0].wins, null);
  assert.equal(records[0].appliedAt, null);
  assert.equal(getObservationRows("jo1-where-do-we-go").length, 0);
  // Canonical access is deliberately used rather than reconstructing a population denominator.
  assert.match(container.textContent, /selected|denominator|probability/i);
});

await test("malformed Wave backup is rejected without replacing the current seeded world", async () => {
  apply(sampleConfig(), "preserve-current");
  click("#wave-draw");
  const before = stored().session;
  const another = apply(sampleConfig(), "other-valid-world");
  apply(sampleConfig(), "preserve-current");
  click("#wave-draw");
  assert.deepEqual(stored().session, before);
  const bad = {
    type: "raffle-wave",
    version: 1,
    eventId: suiatsu.id,
    session: another,
    draft: { ...sampleConfig(), pools: [{ ...sampleConfig().pools[0], p: 2 }] },
  };
  const file = { size: 1000, text: async () => JSON.stringify(bad) };
  Object.defineProperty($("#wave-import-file"), "files", {
    configurable: true,
    value: [file],
  });
  $("#wave-import-file").dispatchEvent(
    new window.Event("change", { bubbles: true }),
  );
  await new Promise((resolve) => setTimeout(resolve, 0));
  // Remount flushes the runtime state to persistence, exposing partial mutation on a failed import.
  mount("en");
  assert.deepEqual(stored().session, before);
});

await test("comparison buttons execute current snapshots and distinguish all three demand explanations", async () => {
  const { runComparison } = await import("../dist/wave-experiments.js");
  const messages = [];
  globalThis.Worker = class {
    postMessage(data) {
      messages.push(data);
      queueMicrotask(() => {
        if (this.stopped) return;
        try {
          this.onmessage({
            data: {
              type: "progress",
              completed: 0,
              total: data.options.trials,
            },
          });
          this.onmessage({
            data: {
              type: "result",
              result: runComparison(data.config, data.options),
            },
          });
        } catch (error) {
          this.onmessage({ data: { type: "error", error: error.message } });
        }
      });
    }
    terminate() {
      this.stopped = true;
    }
  };
  mount("en");
  apply(sampleConfig(), "ui-comparison");
  click("#wave-draw");
  const before = stored().session;
  $("#wave-trials").value = "2";
  $("#wave-target-start").value = "5";
  $("#wave-target-end").value = "10";
  $("#wave-target-count").value = "1";
  $("#wave-contrast").value = "0";
  click("#wave-experiment-run");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(stored().session, before);
  assert.equal(messages[0].options.trials, 2);
  assert.match(
    $("#wave-comparison-results").textContent,
    /Repeated experiments completed/,
  );
  click("#wave-demand-comparison");
  await new Promise((resolve) => setTimeout(resolve, 0));
  const resultText = $("#wave-comparison-results").textContent;
  assert.match(resultText, /Demand only/);
  assert.match(resultText, /Probability only/);
  assert.match(resultText, /Demand \+ probability/);
  assert.deepEqual(stored().session, before);
  assert.deepEqual(messages[1].options.scenarios, [
    "demand-only",
    "probability-only",
    "combined",
  ]);
});

await test("Demand Shock editor targets a pool and applies participant growth without changing its configured probability", () => {
  mount("en");
  const config = sampleConfig({ reportProbability: 0 });
  apply(config, "demand-ui");
  const before = stored().session;
  change("#wave-shock-dimension", "poolIds");
  $("#wave-shock-enabled").checked = true;
  $("#wave-shock-enabled").dispatchEvent(
    new window.Event("change", { bubbles: true }),
  );
  change("#wave-shock-target", config.pools[0].id);
  change("#wave-shock-mode", "growth");
  change("#wave-shock-multiplier", 3);
  change("#wave-shock-start", "2030-04-03T12:00");
  change("#wave-shock-end", "2030-04-03T12:05");
  change("#wave-shock-title", "External event hypothesis");
  change("#wave-shock-source", "https://example.org/evidence");
  change("#wave-shock-status", "reported");
  click("#wave-apply");
  const applied = stored().session;
  assert.deepEqual(
    applied.config.pools.map((p) => p.p),
    before.config.pools.map((p) => p.p),
  );
  assert.equal(applied.config.demandShocks.length, 1);
  assert.deepEqual(applied.config.demandShocks[0].targets.poolIds, [
    config.pools[0].id,
  ]);
  assert.equal(
    applied.config.demandShocks[0].source.evidenceStatus,
    "reported",
    JSON.stringify(applied.config.demandShocks[0]),
  );
  click('[data-wave-advance="5"]');
  const row = stored().session.series[0];
  assert.ok(
    Math.abs(row.pools[config.pools[0].id].expectedEntries - 8) < 1e-10,
  );
  assert.ok(
    Math.abs(row.pools[config.pools[1].id].expectedEntries - 16 / 3) < 1e-10,
  );
  assert.deepEqual(
    stored().session.config.pools.map((p) => p.p),
    before.config.pools.map((p) => p.p),
  );
});

await test("enable all immediately makes every event pool selectable and the last pool can accept an entry", () => {
  const c = sampleConfig({ durationMinutes: 420 });
  c.pools.push({ ...c.pools[0], id: suiatsu.pools[2].id });
  apply(c);
  click("#wave-draw");
  assert.equal($("#wave-pool").options.length, 3);
  click("#wave-pools-all");
  const active = stored().session;
  assert.equal(active.config.pools.length, suiatsu.pools.length);
  assert.equal($("#wave-pool").options.length, suiatsu.pools.length);
  assert.equal(active.manual.count, 0);
  assert.equal(active.now, 0);
  assert.match($("#wave-active-pool-count").textContent, /53 \/ 53/);
  assert.equal($("#wave-pool-pending").hidden, true);
  const lastId = suiatsu.pools.at(-1).id;
  change("#wave-pool", lastId);
  click("#wave-draw");
  assert.equal(stored().session.manual.history.at(-1).poolId, lastId);
  assert.ok(replayWave(stored().session).valid);
});

await test("all-pools shortcut preserves pending JSON parameters and adds valid pools to a short experiment", () => {
  const c = sampleConfig({ model: "B", baseEntriesPerMinute: 17 });
  c.pools[0].p = 0.123456789;
  c.pools[0].weight = 87;
  apply(sampleConfig());
  draft(c);
  assert.equal($("#wave-pool-pending").hidden, false);
  click("#wave-pools-all-near");
  const active = stored().session;
  assert.equal(active.config.pools.length, suiatsu.pools.length);
  assert.equal(active.config.baseEntriesPerMinute, 17);
  assert.equal(active.config.pools[0].p, c.pools[0].p);
  assert.equal(active.config.pools[0].weight, 87);
  assert.deepEqual(active.config.pools[0].releases, c.pools[0].releases);
  assert.equal(active.config.durationMinutes, 20);
  assert.equal(active.config.model, "B");
  assert.ok(active.config.pools.at(-1).releases.every((r) => r.minute < 20));
  for (const locale of ["en", "ja", "zh"]) {
    mount(locale);
    assert.equal($("#wave-pool").options.length, suiatsu.pools.length);
    assert.match($("#wave-active-pool-count").textContent, /53 \/ 53/);
  }
});

await test("checkbox and clear actions override JSON selection but preserve active history until explicit apply", () => {
  apply(sampleConfig());
  click("#wave-draw");
  const active = stored().session;
  draft(sampleConfig({ baseEntriesPerMinute: 17 }));
  click(`[data-wave-enabled="${suiatsu.pools[2].id}"]`);
  assert.equal(stored().draft.pools.length, 3);
  assert.equal(stored().draft.baseEntriesPerMinute, 17);
  assert.deepEqual(stored().session, active);
  assert.equal($("#wave-pool").options.length, 2);
  assert.equal($("#wave-pool-pending").hidden, false);
  click("#wave-apply-near-pool");
  assert.equal($("#wave-pool").options.length, 3);
  assert.equal(stored().session.manual.count, 0);
  assert.equal($("#wave-pool-pending").hidden, true);
  draft(sampleConfig());
  click("#wave-pools-none");
  assert.equal(stored().draft.pools.length, 0);
  assert.equal($("#wave-pool").options.length, 3);
  click(`[data-wave-enabled="${suiatsu.pools.at(-1).id}"]`);
  click("#wave-pools-apply");
  assert.equal($("#wave-pool").options.length, 1);
  assert.equal($("#wave-pool").value, suiatsu.pools.at(-1).id);
});

await test("invalid pending JSON cannot reset the running world through enable all", () => {
  apply(sampleConfig());
  click("#wave-draw");
  const active = stored().session;
  const invalid = sampleConfig();
  invalid.pools[0].p = 2;
  draft(invalid);
  click("#wave-pools-all");
  assert.deepEqual(stored().session, active);
  assert.equal($("#wave-config").value, JSON.stringify(invalid));
  assert.equal($("#wave-pool").options.length, 2);
  $("#wave-config").value = "{invalid";
  $("#wave-config").dispatchEvent(new window.Event("input", { bubbles: true }));
  click("#wave-pools-all-near");
  assert.deepEqual(stored().session, active);
  assert.equal($("#wave-config").value, "{invalid");
});

test.after(() => {
  cleanup?.();
  dom.window.close();
});
