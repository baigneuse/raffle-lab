import test from "node:test";
import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import { File } from "node:buffer";
import { IDBFactory } from "fake-indexeddb";
import { JSDOM } from "jsdom";
import {
  storeObservationAttachment,
  getObservationAttachment,
  normalizeObservation,
  deduplicateObservations,
  exportObservationData,
  ATTACHMENT_MAX_BYTES,
} from "../dist/wave-observations.js";
import {
  mountObservationPanel,
  getObservationRows,
} from "../dist/wave-observation-ui.js";

// A complete 1×1 PNG, not a mocked digest or an invented OCR response.
const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jVqkAAAAASUVORK5CYII=",
  "base64",
);
const pngFile = (name = "evidence.png") =>
  new File([png], name, { type: "image/png" });
if (!globalThis.crypto?.subtle)
  Object.defineProperty(globalThis, "crypto", {
    value: webcrypto,
    configurable: true,
  });
const rowsInDatabase = () =>
  new Promise((resolve, reject) => {
    const request = indexedDB.open("raffle-lab-wave-evidence", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result,
        tx = db.transaction("attachments", "readonly"),
        read = tx.objectStore("attachments").getAll();
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(read.error);
      tx.oncomplete = () => db.close();
    };
  });

await test("real PNG evidence persists byte-for-byte and duplicate files share a SHA-256 key", async () => {
  globalThis.indexedDB = new IDBFactory();
  const first = await storeObservationAttachment(pngFile());
  const second = await storeObservationAttachment(
    pngFile("forwarded-copy.png"),
  );
  assert.equal(
    first.attachmentHash,
    createHash("sha256").update(png).digest("hex"),
  );
  assert.equal(second.attachmentHash, first.attachmentHash);
  const stored = await getObservationAttachment(first.attachmentHash);
  assert.equal(stored.mime, "image/png");
  assert.equal(stored.size, png.length);
  assert.deepEqual(Buffer.from(await stored.blob.arrayBuffer()), png);
  assert.equal((await rowsInDatabase()).length, 1);
  const records = [first, second].map((attachment, i) =>
    normalizeObservation({
      id: `image-${i}`,
      eventId: "evidence-event",
      ...attachment,
    }),
  );
  const audit = deduplicateObservations(records);
  assert.equal(audit.included.length, 1);
  assert.equal(audit.excluded.length, 1);
  assert.equal(audit.excluded[0].exclusionReason, "identical-image");
  assert.equal(records[0].wins, null);
  assert.equal(records[0].entries, null);
  assert.equal(records[0].appliedAt, null);
  assert.equal(records[0].reportedAt, null);
  const exported = exportObservationData(records);
  assert.equal(exported.attachmentsIncluded, false);
  assert.ok(
    exported.rows.every(
      (row) => !Object.hasOwn(row, "blob") && !Object.hasOwn(row, "dataUrl"),
    ),
  );
});

await test("unsupported images and oversize evidence are rejected before storage", async () => {
  globalThis.indexedDB = new IDBFactory();
  const valid = await storeObservationAttachment(pngFile());
  await assert.rejects(
    () =>
      storeObservationAttachment(
        new File(["<svg></svg>"], "image.svg", { type: "image/svg+xml" }),
      ),
    /PNG.*JPEG.*WebP/,
  );
  await assert.rejects(
    () =>
      storeObservationAttachment(
        new File([new Uint8Array(ATTACHMENT_MAX_BYTES + 1)], "large.png", {
          type: "image/png",
        }),
      ),
    /5 MB/,
  );
  assert.equal((await rowsInDatabase()).length, 1);
  const retained = await getObservationAttachment(valid.attachmentHash);
  assert.deepEqual(Buffer.from(await retained.blob.arrayBuffer()), png);
});

await test("upload and panel remount retain screenshot evidence without OCR or invented report fields", async () => {
  globalThis.indexedDB = new IDBFactory();
  const dom = new JSDOM('<main id="evidence"></main>', {
    url: "https://raffle.test/",
  });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    localStorage: dom.window.localStorage,
  });
  dom.window.HTMLDialogElement.prototype.showModal = function () {
    this.open = true;
  };
  dom.window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new dom.window.Event("close"));
  };
  const oldFetch = globalThis.fetch;
  let networkRequests = 0;
  globalThis.fetch = async () => {
    networkRequests++;
    throw Error("Evidence must stay local");
  };
  const container = document.querySelector("#evidence"),
    context = {
      eventId: "local-evidence-test",
      startDateTime: "2026-11-28T12:00",
      utcOffsetMinutes: 540,
      binMinutes: 15,
    };
  let cleanup = mountObservationPanel(container, { locale: "en", context });
  try {
    const upload = container.querySelector('[data-ob="screenshot"]');
    Object.defineProperty(upload, "files", {
      value: [pngFile("unknown-result.png")],
      configurable: true,
    });
    await upload.onchange();
    assert.match(
      container.querySelector('[data-ob="status"]').textContent,
      /Screenshot saved/,
    );
    assert.equal(container.querySelector('[data-ob="wins"]').value, "");
    assert.equal(container.querySelector('[data-ob="entries"]').value, "");
    container
      .querySelector('[data-ob="form"]')
      .onsubmit(new dom.window.Event("submit", { cancelable: true }));
    const records = getObservationRows(context.eventId);
    assert.equal(records.length, 1);
    const record = records[0];
    assert.equal(record.wins, null);
    assert.equal(record.entries, null);
    assert.equal(record.appliedAt, null);
    assert.equal(record.reportedAt, null);
    assert.equal(record.outcome, "unknown");
    assert.ok(record.attachmentHash);
    const beforeBytes = Buffer.from(
      await (
        await getObservationAttachment(record.attachmentHash)
      ).blob.arrayBuffer(),
    );
    cleanup();
    container.innerHTML = "";
    cleanup = mountObservationPanel(container, { locale: "ja", context });
    assert.equal(getObservationRows(context.eventId).length, 1);
    const preview = container.querySelector(
      `[data-ob-preview="${record.attachmentHash}"]`,
    );
    assert.ok(preview);
    await preview.onclick();
    assert.ok(container.querySelector("dialog[open] img"));
    assert.deepEqual(
      Buffer.from(
        await (
          await getObservationAttachment(record.attachmentHash)
        ).blob.arrayBuffer(),
      ),
      beforeBytes,
    );
    assert.deepEqual(beforeBytes, png);
    assert.equal(networkRequests, 0);
    assert.equal((await rowsInDatabase()).length, 1);
  } finally {
    cleanup();
    globalThis.fetch = oldFetch;
    dom.window.close();
  }
});
