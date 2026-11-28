import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import {
  normalizeObservation,
  deduplicateObservations,
  aggregateObservations,
  observationSummary,
  parseObservationTime,
  importObservationText,
  observationsToCSV,
  exportObservationData,
  storeObservationAttachment,
} from "../dist/wave-observations.js";
const record = (id, overrides = {}) => ({
  id,
  eventId: "skz-suiatsu",
  reportedAt: "2026-11-28T15:10",
  prize: "sign",
  member: "A",
  venue: "Tokyo",
  ...overrides,
});

test("unknown screenshot evidence never invents wins or an entry denominator", () => {
  const r = normalizeObservation(
    record("image", { attachmentHash: "a".repeat(64) }),
  );
  assert.equal(r.entries, null);
  assert.equal(r.wins, null);
  assert.equal(r.outcome, null);
  assert.ok(r.missing.includes("entries"));
  assert.ok(r.missing.includes("appliedAt"));
  const s = observationSummary([r]);
  assert.equal(s.rawRows, 1);
  assert.equal(s.rawImageRows, 1);
  assert.equal(s.knownWins, 0);
  assert.equal(s.unknownWinRows, 1);
  assert.equal(s.populationWinRate, null);
  const explicitLoss = normalizeObservation(
    record("loss", { outcome: "loss", wins: 0, entries: 64 }),
  );
  assert.equal(explicitLoss.wins, 0);
  assert.equal(explicitLoss.entries, 64);
  assert.equal(observationSummary([explicitLoss]).populationWinRate, null);
});

test("deduplication is auditable and does not collapse distinct reports at identical times", () => {
  const rows = [
    record("a", { attachmentHash: "a".repeat(64), wins: 1 }),
    record("b", { attachmentHash: "a".repeat(64), wins: 1 }),
    record("c", { wins: 2 }),
    record("d", { wins: 1, forwarded: true }),
    record("e", { duplicateOf: "a" }),
    record("a"),
  ];
  const before = JSON.stringify(rows),
    r = deduplicateObservations(rows);
  assert.equal(r.included.length, 2);
  assert.equal(r.excluded.length, 4);
  assert.deepEqual(
    r.excluded.map((r) => r.exclusionReason),
    ["identical-image", "forwarded", "marked-duplicate", "repeated-id"],
  );
  assert.equal(r.records.length, 6);
  assert.equal(JSON.stringify(rows), before);
  assert.equal(observationSummary(rows).knownWins, 3);
});

test("calendar validation and explicit offsets are independent of browser time zone", () => {
  assert.equal(
    parseObservationTime("2026-11-28T15:00", 540),
    parseObservationTime("2026-11-28T06:00Z", -300),
  );
  assert.equal(
    parseObservationTime("2026-11-28T15:00+09:00", 0),
    parseObservationTime("2026-11-28T06:00Z", 0),
  );
  assert.throws(() => parseObservationTime("2026-02-30T10:00", 540));
  assert.throws(() => parseObservationTime("2026-11-28T24:00", 540));
  assert.throws(() => parseObservationTime("2026-11-28T15:00+14:30", 540));
  assert.throws(() => parseObservationTime("2026-11-28T15:00"));
  assert.throws(() =>
    normalizeObservation(record("bad", { entries: 1, wins: 2 })),
  );
  assert.throws(() =>
    normalizeObservation(record("bad", { wins: 1, outcome: "loss" })),
  );
  assert.throws(() =>
    normalizeObservation(record("bad", { forwarded: "maybe" })),
  );
});

test("time aggregation separates posted reports from actual application times and missing data", () => {
  const rows = [
    record("a", {
      appliedAt: "2026-11-28T14:50",
      reportedAt: "2026-11-28T15:10",
      wins: 1,
      entries: 64,
    }),
    record("b", { reportedAt: "2026-11-28T15:12", outcome: "win" }),
    record("c", { reportedAt: null, outcome: "loss", wins: 0 }),
  ];
  const opts = {
    startDateTime: "2026-11-28T15:00",
    utcOffsetMinutes: 540,
    binMinutes: 15,
  };
  const posted = aggregateObservations(rows, opts),
    applied = aggregateObservations(rows, { ...opts, timeBasis: "appliedAt" });
  assert.equal(posted.bins[0].minute, 0);
  assert.equal(posted.bins[0].reportRows, 2);
  assert.equal(posted.bins[0].winningReportRows, 2);
  assert.equal(posted.bins[0].knownWins, 1);
  assert.equal(posted.bins[0].unknownWinRows, 1);
  assert.deepEqual(posted.unplaced, ["c"]);
  assert.equal(applied.bins[0].minute, -15);
  assert.deepEqual(applied.unplaced, ["b", "c"]);
  assert.equal(posted.summary.populationWinRate, null);
});

test("CSV/JSON imports preserve missingness, quoted source text and stable event scope", () => {
  const rows = [
    record("a", {
      source: 'A, B "quoted"\nsecond line',
      entries: null,
      wins: null,
    }),
    record("b", { entries: 0, wins: 0, forwarded: true }),
  ];
  const csv = observationsToCSV(rows),
    restored = importObservationText(csv, "csv");
  assert.deepEqual(restored, rows.map(normalizeObservation));
  const json = exportObservationData(restored);
  assert.equal(json.attachmentsIncluded, false);
  assert.deepEqual(importObservationText(JSON.stringify(json)), restored);
  assert.match(
    observationsToCSV([record("formula", { source: "=CMD()" })]),
    /\'=CMD\(\)/,
  );
  assert.throws(() => importObservationText("id,wins\nx,1,2", "csv"));
  assert.throws(() => importObservationText('id,wins\nx,"1', "csv"));
  const anonymous = importObservationText(
    JSON.stringify([{ wins: null }, { wins: null }]),
    "json",
    { batchId: "batch" },
  );
  assert.notEqual(anonymous[0].id, anonymous[1].id);
  assert.equal(deduplicateObservations(anonymous).included.length, 2);
});

test("screenshots reject unsupported type/oversize before interpreting evidence", async () => {
  await assert.rejects(
    storeObservationAttachment({ type: "text/html", size: 100 }),
    /PNG/,
  );
  await assert.rejects(
    storeObservationAttachment({ type: "image/png", size: 6 * 1024 * 1024 }),
    /5 MB/,
  );
});

test("observation panel keeps event ledgers separate, supports corrections, and renders imported text safely", async () => {
  const dom = new JSDOM('<div id="a"></div><div id="b"></div>', {
    url: "https://wave.test",
  });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    localStorage: dom.window.localStorage,
  });
  const { mountObservationPanel, getObservationRows, getObservationReference } =
    await import("../dist/wave-observation-ui.js");
  let latest;
  let cleanup = mountObservationPanel(document.querySelector("#a"), {
    locale: "en",
    context: {
      eventId: "skz-suiatsu",
      startDateTime: "2026-11-28T12:00",
      utcOffsetMinutes: 540,
    },
    onChange: (r) => (latest = r),
  });
  assert.equal(getObservationReference("skz-suiatsu").count, 125);
  assert.equal(latest.rows.length, 0);
  assert.equal(latest.reference.end, null);
  const q = (k) => document.querySelector(`[data-ob="${k}"]`);
  q("posted").value = "2026-11-28T15:05";
  q("source").value = "<img src=x onerror=alert(1)>";
  q("outcome").value = "win";
  q("form").dispatchEvent(
    new dom.window.Event("submit", { bubbles: true, cancelable: true }),
  );
  assert.equal(getObservationRows("skz-suiatsu").length, 1);
  assert.equal(latest.summary.knownWins, 0);
  assert.equal(latest.summary.winningReportRows, 1);
  assert.equal(document.querySelector("img"), null);
  document.querySelector("[data-ob-edit]").click();
  q("forwarded").checked = true;
  q("form").dispatchEvent(
    new dom.window.Event("submit", { bubbles: true, cancelable: true }),
  );
  assert.equal(latest.summary.excludedRows, 1);
  cleanup();
  cleanup = mountObservationPanel(document.querySelector("#a"), {
    locale: "ja",
    context: {
      eventId: "jo1-where-do-we-go",
      startDateTime: "2026-11-28T12:00",
      utcOffsetMinutes: 540,
    },
    onChange: (r) => (latest = r),
  });
  assert.equal(latest.rows.length, 0);
  assert.equal(latest.reference.count, null);
  assert.equal(getObservationRows("skz-suiatsu").length, 1);
  cleanup();
  dom.window.close();
});
