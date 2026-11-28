/** Observation evidence is a selected report sample, never a complete entry denominator. */
export const OBSERVATION_VERSION = 1;
export const ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;
const copy = (value) => JSON.parse(JSON.stringify(value));
const fail = (message) => {
  throw new Error(message);
};
const text = (value, label, limit = 2000) => {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > limit)
    fail(`${label}: invalid text`);
  return value.trim();
};
const nullableCount = (value, name) => {
  if (value === null || value === undefined || value === "") return null;
  const n =
    typeof value === "number"
      ? value
      : /^\d+$/.test(value)
        ? Number(value)
        : NaN;
  if (!Number.isSafeInteger(n) || n < 0 || n > 100000000)
    fail(`${name}: expected a nonnegative integer or null`);
  return n;
};
const flag = (value, name) => {
  if (value === true || value === "true" || value === "1") return true;
  if (
    value === false ||
    value === "false" ||
    value === "0" ||
    value === "" ||
    value === undefined ||
    value === null
  )
    return false;
  fail(`${name}: expected true or false`);
};

/** Local timestamps are interpreted only when an explicit UTC offset is supplied. */
export function parseObservationTime(value, utcOffsetMinutes) {
  if (typeof value !== "string") fail("Timestamp must be text");
  const m =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})?$/.exec(
      value,
    );
  if (!m) fail("Use YYYY-MM-DDTHH:mm[:ss] with an optional Z or UTC offset");
  const [year, month, day, hour, minute, second] = m
    .slice(1, 7)
    .map((v, i) => (v === undefined && i === 5 ? 0 : Number(v)));
  const d = new Date(0);
  d.setUTCFullYear(year, month - 1, day);
  d.setUTCHours(hour, minute, second, 0);
  if (
    year < 1900 ||
    year > 2200 ||
    d.getUTCFullYear() !== year ||
    d.getUTCMonth() !== month - 1 ||
    d.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  )
    fail("Invalid calendar timestamp");
  let offset = utcOffsetMinutes;
  if (m[7] === "Z") offset = 0;
  else if (m[7]) {
    const sign = m[7][0] === "+" ? 1 : -1,
      h = Number(m[7].slice(1, 3)),
      mins = Number(m[7].slice(4));
    if (h > 14 || mins > 59 || (h === 14 && mins)) fail("Invalid UTC offset");
    offset = sign * (h * 60 + mins);
  }
  if (!Number.isInteger(offset) || offset < -840 || offset > 840)
    fail("An explicit UTC offset in minutes is required");
  return d.getTime() - offset * 60000;
}
function timestamp(value) {
  if (value === null || value === undefined || value === "") return null;
  const t = text(value, "timestamp", 40);
  parseObservationTime(t, 0);
  return t;
}

export function normalizeObservation(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    fail("Observation must be an object");
  const id = text(raw.id, "id", 160);
  if (!id) fail("Observation id is required");
  const row = {
    id,
    eventId: text(raw.eventId, "eventId", 160) || null,
    appliedAt: timestamp(raw.appliedAt),
    reportedAt: timestamp(raw.reportedAt),
    prize: text(raw.prize, "prize", 200),
    member: text(raw.member, "member", 200),
    venue: text(raw.venue, "venue", 200),
    entries: nullableCount(raw.entries, "entries"),
    wins: nullableCount(raw.wins, "wins"),
    outcome: text(raw.outcome, "outcome", 20) || null,
    source: text(raw.source, "source", 4000),
    attachmentHash: text(raw.attachmentHash, "attachmentHash", 80) || null,
    attachmentName: text(raw.attachmentName, "attachmentName", 240) || null,
    duplicateOf: text(raw.duplicateOf, "duplicateOf", 160) || null,
    forwarded: flag(raw.forwarded, "forwarded"),
    notes: text(raw.notes, "notes", 8000),
    missing: [],
  };
  if (row.attachmentHash && !/^[a-f0-9]{64}$/i.test(row.attachmentHash))
    fail("Invalid SHA-256 attachment hash");
  if (row.attachmentHash) row.attachmentHash = row.attachmentHash.toLowerCase();
  if (row.outcome && !["win", "loss", "unknown"].includes(row.outcome))
    fail("outcome must be win, loss, or unknown");
  if (row.entries !== null && row.wins !== null && row.wins > row.entries)
    fail("Known wins cannot exceed known entries");
  if (row.outcome === "loss" && row.wins !== null && row.wins > 0)
    fail("A loss report cannot contain positive known wins");
  if (row.outcome === "win" && row.wins === 0)
    fail("A win report cannot contain zero known wins");
  for (const field of [
    "appliedAt",
    "reportedAt",
    "prize",
    "member",
    "venue",
    "entries",
    "wins",
    "source",
  ])
    if (row[field] === null || row[field] === "") row.missing.push(field);
  return row;
}

/** Keep all evidence, including excluded records. Same timestamp is not a duplicate. */
export function deduplicateObservations(
  rows,
  { excludeForwarded = true } = {},
) {
  if (!Array.isArray(rows) || rows.length > 20000)
    fail("At most 20,000 observation records are supported");
  const byId = new Map(),
    byHash = new Map(),
    records = [],
    included = [],
    excluded = [];
  rows.forEach((raw, index) => {
    const row = normalizeObservation(raw);
    let reason = null,
      canonicalId = null;
    if (row.duplicateOf) {
      reason = "marked-duplicate";
      canonicalId = row.duplicateOf;
    } else if (byId.has(row.id)) {
      reason = "repeated-id";
      canonicalId = byId.get(row.id);
    } else if (row.attachmentHash && byHash.has(row.attachmentHash)) {
      reason = "identical-image";
      canonicalId = byHash.get(row.attachmentHash);
    } else if (excludeForwarded && row.forwarded) reason = "forwarded";
    if (!reason) {
      included.push(row);
      byId.set(row.id, row.id);
      if (row.attachmentHash) byHash.set(row.attachmentHash, row.id);
    } else excluded.push({ ...row, exclusionReason: reason, canonicalId });
    records.push({ row, index, included: !reason, reason, canonicalId });
  });
  return { included, excluded, records };
}

export function observationSummary(rows, options = {}) {
  const d = deduplicateObservations(rows, options),
    included = d.included;
  const knownWins = included.reduce((n, r) => n + (r.wins ?? 0), 0);
  const knownEntries = included.reduce((n, r) => n + (r.entries ?? 0), 0);
  return {
    rawRows: rows.length,
    rawImageRows: rows.filter((r) => r.attachmentHash).length,
    includedRows: included.length,
    excludedRows: d.excluded.length,
    includedImageRows: included.filter((r) => r.attachmentHash).length,
    winningReportRows: included.filter(
      (r) => r.outcome === "win" || (r.wins ?? 0) > 0,
    ).length,
    losingReportRows: included.filter(
      (r) => r.outcome === "loss" || r.wins === 0,
    ).length,
    unknownOutcomeRows: included.filter(
      (r) => !(r.outcome === "win" || r.outcome === "loss") && r.wins === null,
    ).length,
    knownWins,
    knownEntries,
    knownWinRows: included.filter((r) => r.wins !== null).length,
    unknownWinRows: included.filter((r) => r.wins === null).length,
    missingTimeRows: included.filter((r) => !r.reportedAt).length,
    populationWinRate: null,
    denominatorStatus: "selected-reports-not-population",
  };
}

/** Aggregation intentionally has no inferred population win-rate output. */
export function aggregateObservations(
  rows,
  {
    startDateTime,
    utcOffsetMinutes,
    binMinutes = 15,
    timeBasis = "reportedAt",
    excludeForwarded = true,
  } = {},
) {
  if (!["reportedAt", "appliedAt"].includes(timeBasis))
    fail("Unknown observation time basis");
  if (!Number.isInteger(binMinutes) || binMinutes < 1 || binMinutes > 1440)
    fail("Invalid time bin");
  const start = parseObservationTime(startDateTime, utcOffsetMinutes),
    d = deduplicateObservations(rows, { excludeForwarded }),
    bins = new Map(),
    unplaced = [];
  for (const row of d.included) {
    if (!row[timeBasis]) {
      unplaced.push(row.id);
      continue;
    }
    const minute = Math.floor(
        (parseObservationTime(row[timeBasis], utcOffsetMinutes) - start) /
          60000,
      ),
      index = Math.floor(minute / binMinutes),
      key = index * binMinutes;
    if (!bins.has(key))
      bins.set(key, {
        minute: key,
        endMinute: key + binMinutes,
        reportRows: 0,
        imageRows: 0,
        winningReportRows: 0,
        losingReportRows: 0,
        knownWins: 0,
        knownEntries: 0,
        unknownWinRows: 0,
        unknownEntryRows: 0,
        pools: {},
      });
    const b = bins.get(key);
    b.reportRows++;
    if (row.attachmentHash) b.imageRows++;
    if (row.outcome === "win" || (row.wins ?? 0) > 0) b.winningReportRows++;
    if (row.outcome === "loss" || row.wins === 0) b.losingReportRows++;
    b.knownWins += row.wins ?? 0;
    b.knownEntries += row.entries ?? 0;
    if (row.wins === null) b.unknownWinRows++;
    if (row.entries === null) b.unknownEntryRows++;
    const pool = JSON.stringify([row.prize, row.member, row.venue]);
    b.pools[pool] = (b.pools[pool] || 0) + 1;
  }
  return {
    bins: [...bins.values()].sort((a, b) => a.minute - b.minute),
    unplaced,
    summary: observationSummary(rows, { excludeForwarded }),
    excluded: d.excluded,
    timeBasis,
    binMinutes,
    utcOffsetMinutes,
  };
}

const CSV_FIELDS = [
  "id",
  "eventId",
  "appliedAt",
  "reportedAt",
  "prize",
  "member",
  "venue",
  "entries",
  "wins",
  "outcome",
  "source",
  "attachmentHash",
  "attachmentName",
  "duplicateOf",
  "forwarded",
  "notes",
];
export function observationsToCSV(rows) {
  const cell = (v) => {
    let s = String(v ?? "");
    if (/^[=+@\-\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  };
  return [
    CSV_FIELDS.map(cell).join(","),
    ...rows.map((raw) => {
      const r = normalizeObservation(raw);
      return CSV_FIELDS.map((k) => cell(r[k])).join(",");
    }),
  ].join("\r\n");
}
function parseCSV(source) {
  const result = [];
  let row = [],
    cell = "",
    quoted = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') {
      if (cell) fail("Malformed CSV quoting");
      quoted = true;
    } else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && source[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((v) => v !== "")) result.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (quoted) fail("Unclosed CSV quote");
  row.push(cell);
  if (row.some((v) => v !== "")) result.push(row);
  return result;
}
export function importObservationText(
  source,
  format = "json",
  { batchId = "import" } = {},
) {
  if (typeof source !== "string" || source.length > 20000000)
    fail("Observation import exceeds 20 MB");
  let rows;
  if (format === "csv") {
    const parsed = parseCSV(source.replace(/^\uFEFF/, ""));
    const header = parsed.shift() || [];
    if (
      !header.length ||
      new Set(header).size !== header.length ||
      header.some((k) => !CSV_FIELDS.includes(k))
    )
      fail("Invalid CSV columns");
    rows = parsed.map((cells, i) => {
      if (cells.length !== header.length) fail("CSV column count mismatch");
      return Object.fromEntries(header.map((k, j) => [k, cells[j]]));
    });
  } else {
    const data = JSON.parse(source);
    rows = Array.isArray(data) ? data : data?.rows;
    if (!Array.isArray(rows))
      fail("JSON must contain an observation array or rows array");
  }
  if (rows.length > 20000) fail("At most 20,000 observations may be imported");
  return rows.map((r, i) => {
    if (!r || typeof r !== "object" || Array.isArray(r))
      fail("Each observation must be an object");
    return normalizeObservation({ ...r, id: r.id || `${batchId}-${i + 1}` });
  });
}

/** Files stay in this browser. No upload, OCR, or inferred fields. */
export async function storeObservationAttachment(file) {
  if (!file || !["image/png", "image/jpeg", "image/webp"].includes(file.type))
    fail("Only PNG, JPEG and WebP screenshots are supported");
  if (file.size > ATTACHMENT_MAX_BYTES)
    fail("Each screenshot must be at most 5 MB");
  if (!globalThis.crypto?.subtle)
    fail("Secure browser crypto is required for screenshot evidence");
  const bytes = await file.arrayBuffer(),
    hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("");
  await attachmentOperation("readwrite", (store) =>
    store.put({
      hash,
      blob: file,
      name: file.name,
      mime: file.type,
      size: file.size,
    }),
  );
  return { attachmentHash: hash, attachmentName: file.name };
}
function attachmentOperation(mode, operation) {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error("IndexedDB unavailable; screenshot was not stored"));
      return;
    }
    const open = indexedDB.open("raffle-lab-wave-evidence", 1);
    open.onupgradeneeded = () =>
      open.result.createObjectStore("attachments", { keyPath: "hash" });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result,
        tx = db.transaction("attachments", mode);
      let result;
      try {
        const request = operation(tx.objectStore("attachments"));
        request.onsuccess = () => {
          result = request.result;
        };
        request.onerror = () => reject(request.error);
      } catch (e) {
        db.close();
        reject(e);
        return;
      }
      tx.oncomplete = () => {
        db.close();
        resolve(result);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
      tx.onabort = () => {
        db.close();
        reject(tx.error || new Error("Screenshot storage aborted"));
      };
    };
  });
}
export async function getObservationAttachment(hash) {
  return attachmentOperation("readonly", (store) => store.get(hash));
}
export function exportObservationData(rows) {
  return {
    type: "wave-observations",
    version: OBSERVATION_VERSION,
    rows: rows.map(normalizeObservation),
    attachmentsIncluded: false,
    notice:
      "Screenshot bytes stay in the original browser; this export contains only evidence hashes and metadata.",
  };
}
