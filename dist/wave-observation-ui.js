import {
  normalizeObservation,
  deduplicateObservations,
  aggregateObservations,
  observationSummary,
  importObservationText,
  observationsToCSV,
  exportObservationData,
  storeObservationAttachment,
  getObservationAttachment,
} from "./wave-observations.js";

const KEY = "raffle-lab-wave-observations-v1";
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const clone = (v) => JSON.parse(JSON.stringify(v));
const freshId = () =>
  globalThis.crypto?.randomUUID?.() ||
  `observation-${Date.now()}-${Math.random().toString(36).slice(2)}`;
function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    return saved && typeof saved === "object" && !Array.isArray(saved)
      ? saved
      : {};
  } catch {
    return {};
  }
}
function referenceDefault(eventId) {
  return eventId === "skz-suiatsu"
    ? {
        date: "2026-11-28",
        start: "15:00",
        end: null,
        count: 125,
        metric: "screenshots",
        verified: false,
        approximateEnd: true,
        note: "用户提供：15:00 至 16 点多约 125 张群聊中奖截图。尚未排除重复、转发、跨奖池与发布时间延迟；时区为 JST（UTC+09:00）。",
      }
    : {
        date: null,
        start: null,
        end: null,
        count: null,
        metric: "screenshots",
        verified: false,
        approximateEnd: false,
        note: "",
      };
}
export function getObservationRows(eventId = "default") {
  const rows = load()[eventId]?.rows;
  try {
    return Array.isArray(rows) ? rows.map(normalizeObservation) : [];
  } catch {
    return [];
  }
}
export function getObservationReference(eventId = "default") {
  return { ...referenceDefault(eventId), ...load()[eventId]?.reference };
}
const labels = {
  title: ["真实观察与证据", "観測データと証拠", "Observations & evidence"],
  notice: [
    "报告样本不是完整応募总体。没有完整分母，不能从群聊图片频率推断真实中奖概率。",
    "報告サンプルは応募全体ではありません。完全な分母がなければ、投稿頻度から実際の当選確率は推定できません。",
    "Reports are a selected sample, not all entries. Without a complete denominator, chat-image frequency cannot estimate the actual win probability.",
  ],
  raw: ["原始记录", "元の記録", "Raw records"],
  unique: ["纳入记录", "集計対象", "Included records"],
  known: ["已知中奖数", "既知の当選数", "Known reported wins"],
  unknown: ["中奖数未知记录", "当選数不明の記録", "Unknown-win records"],
  excluded: [
    "排除但保留审计",
    "除外・監査用に保持",
    "Excluded, retained for audit",
  ],
  manual: ["手动录入 / 修正", "手入力・修正", "Add / correct a report"],
  apply: [
    "实际応募时间（未知留空）",
    "実際の応募時刻（不明なら空欄）",
    "Actual entry time (blank if unknown)",
  ],
  posted: [
    "群聊发布时间（未知留空）",
    "投稿時刻（不明なら空欄）",
    "Chat publication time (blank if unknown)",
  ],
  prize: ["奖项", "賞", "Prize"],
  member: ["成员 / 组合", "メンバー・ユニット", "Member / unit"],
  venue: ["会场", "会場", "Venue"],
  entries: [
    "投入张数（未知留空）",
    "応募枚数（不明なら空欄）",
    "Entries spent (blank if unknown)",
  ],
  wins: [
    "中奖数量（未知留空）",
    "当選数（不明なら空欄）",
    "Wins (blank if unknown)",
  ],
  outcome: ["报告类型", "報告の種類", "Report type"],
  notKnown: ["未知", "不明", "Unknown"],
  win: ["中奖报告", "当選報告", "Win report"],
  loss: ["落选报告", "落選報告", "Loss report"],
  source: [
    "截图出处 / 来源",
    "画像の出典・情報源",
    "Screenshot provenance / source",
  ],
  notes: ["备注 / 缺失说明", "メモ・欠損情報", "Notes / missing information"],
  duplicate: [
    "重复于记录 ID（确认后填写）",
    "重複先の記録 ID（確認後に入力）",
    "Duplicate of record ID (only if confirmed)",
  ],
  forwarded: ["转发记录", "転送された報告", "Forwarded report"],
  save: ["保存记录", "記録を保存", "Save record"],
  cancel: ["取消修正", "編集を取消", "Cancel edit"],
  attach: [
    "附上截图（PNG / JPEG / WebP ≤5 MB）",
    "画像を添付（PNG / JPEG / WebP・5 MB 以下）",
    "Attach screenshot (PNG / JPEG / WebP ≤5 MB)",
  ],
  fileHint: [
    "截图仅保存在当前浏览器；不会自动识别或补全时间、人数、中奖数。",
    "画像はこのブラウザーだけに保存されます。時刻・人数・当選数を自動認識・補完しません。",
    "Screenshots stay in this browser. No OCR or automatic completion of times, participants, or wins.",
  ],
  saved: ["记录已保存", "記録を保存しました", "Report saved"],
  savedReference: [
    "观察摘要已保存",
    "観測メモを保存しました",
    "Observation summary saved",
  ],
  bad: ["操作失败", "操作に失敗しました", "Operation failed"],
  attached: [
    "截图已保存；请填写你能确认的字段，其余留空。",
    "画像を保存しました。確認できる項目だけ入力してください。",
    "Screenshot saved. Fill only fields you can verify; leave the rest blank.",
  ],
  import: ["导入 JSON / CSV", "JSON / CSV を読み込む", "Import JSON / CSV"],
  json: ["导出 JSON", "JSON を書き出す", "Export JSON"],
  csv: ["导出 CSV", "CSV を書き出す", "Export CSV"],
  exportNote: [
    "导出仅包含记录和截图哈希，不包含图片文件。换设备时需另行保存原始截图。",
    "書き出しには記録と画像ハッシュのみが含まれ、画像本体は含まれません。端末移行時は原画像を別途保管してください。",
    "Exports contain records and image hashes, not image files. Keep original screenshots separately when moving devices.",
  ],
  imported: [
    "导入完成；重复项已保留并分类。",
    "読み込み完了。重複記録は保持し分類しました。",
    "Imported. Duplicates are retained and classified.",
  ],
  evidence: [
    "证据与去重审计",
    "証拠と重複監査",
    "Evidence & deduplication audit",
  ],
  edit: ["修正", "編集", "Edit"],
  preview: ["查看截图", "画像を表示", "View screenshot"],
  close: ["关闭", "閉じる", "Close"],
  noEvidence: [
    "此浏览器没有该截图文件。元数据可能来自其他设备。",
    "このブラウザーに画像ファイルがありません。メタデータは別端末由来かもしれません。",
    "This browser does not have the image file. Metadata may have come from another device.",
  ],
  missing: ["缺失", "欠損", "Missing"],
  included: ["纳入", "集計対象", "Included"],
  excludedLabel: ["排除", "除外", "Excluded"],
  empty: [
    "尚未录入逐条报告。观察摘要不会自动生成记录。",
    "個別報告はまだありません。観測メモから記録を自動生成しません。",
    "No individual reports entered. The aggregate note does not create report records.",
  ],
  recent: [
    "仅展示最近 200 条，导出包含全部记录。",
    "直近 200 件のみ表示。書き出しには全記録を含みます。",
    "Showing the latest 200 records; exports include every record.",
  ],
  reference: [
    "独立观察摘要（未经核验）",
    "独立した観測メモ（未検証）",
    "Separate observation note (unverified)",
  ],
  referenceHelp: [
    "这里只保存原始观察计数，不把截图数变成官方中奖人数，也不自动补出逐条数据。",
    "元の観測数だけを保存します。画像数を公式当選人数に置き換えたり、個別記録を補ったりしません。",
    "This stores the original observed count. It does not turn screenshots into official winners or synthesize individual records.",
  ],
  refDate: ["观察日期", "観測日", "Observation date"],
  refStart: ["开始时间", "開始時刻", "Start time"],
  refEnd: [
    "精确结束时间（不明留空）",
    "正確な終了時刻（不明なら空欄）",
    "Exact end time (blank if unknown)",
  ],
  refCount: ["原始截图数量", "元の画像枚数", "Raw screenshot count"],
  refNote: [
    "原始描述 / 不确定性",
    "元の説明・不確実性",
    "Original description / uncertainty",
  ],
  saveRef: ["保存观察摘要", "観測メモを保存", "Save observation note"],
  approx: [
    "“16 点多”是模糊观察，不等于精确 16:30。实验窗口由你另外设定。",
    "「16 時過ぎ」は曖昧な観測で、16:30 を意味しません。実験の時間窓は別途設定します。",
    "“Some time after 16:00” is imprecise, not exactly 16:30. Set the experimental window separately.",
  ],
  bins: [
    "按发布时间聚合",
    "投稿時刻別に集計",
    "Aggregation by publication time",
  ],
  binMinute: ["相对开始分钟", "開始からの分", "Minutes from start"],
  reports: ["报告记录数", "報告記録数", "Report rows"],
  winReports: [
    "可辨识中奖报告",
    "識別できる当選報告",
    "Identifiable win reports",
  ],
  images: ["截图记录数", "画像付き記録数", "Image records"],
  knownEntries: [
    "报告中的已知投入",
    "報告内の既知応募数",
    "Known reported entries",
  ],
  unplaced: [
    "缺少发布时间，未放入时间轴",
    "投稿時刻不明のため時間軸に未配置",
    "Missing publication time; not placed on timeline",
  ],
  timezone: [
    "未带 UTC 偏移的时间按实验设置解释",
    "UTC オフセットなしの時刻は実験設定で解釈",
    "Times without a UTC offset use the experiment setting",
  ],
  "marked-duplicate": [
    "人工确认重复",
    "手動確認の重複",
    "Manually marked duplicate",
  ],
  "repeated-id": ["相同记录 ID", "同じ記録 ID", "Repeated record ID"],
  "identical-image": [
    "完全相同图片哈希",
    "同一画像ハッシュ",
    "Identical image hash",
  ],
  forwarded: ["转发记录", "転送報告", "Forwarded report"],
  referenceOriginal: [
    "用户提供：15:00 至 16 点多约 125 张群聊中奖截图。尚未排除重复、转发、跨奖池与发布时间延迟；时区为 JST（UTC+09:00）。",
    "ユーザーの観測：15:00 から 16 時過ぎに約 125 枚の当選画像。重複・転送・異なる抽選枠・投稿遅延は未排除。時刻は JST（UTC+09:00）。",
    "User observation: about 125 winning screenshots between 15:00 and some time after 16:00. Duplicates, forwards, different pools and reporting delays are not yet resolved. Times are JST (UTC+09:00).",
  ],
};

export function mountObservationPanel(
  container,
  { locale = "zh", context = {}, onChange = () => {} } = {},
) {
  const lang = ["zh", "ja", "en"].includes(locale) ? locale : "zh",
    li = { zh: 0, ja: 1, en: 2 }[lang],
    L = (key) => labels[key]?.[li] || key;
  const eventId = context.eventId || "default";
  let rows = getObservationRows(eventId),
    reference = getObservationReference(eventId),
    editing = null,
    pendingAttachment = null,
    disposed = false;
  const urls = new Set();
  const q = (id) => container.querySelector(`[data-ob="${id}"]`);
  function summaryResult() {
    let aggregation = null;
    try {
      if (context.startDateTime)
        aggregation = aggregateObservations(rows, {
          ...context,
          timeBasis: "reportedAt",
          binMinutes: context.binMinutes || 15,
        });
    } catch {}
    return {
      rows: clone(rows),
      summary: observationSummary(rows),
      aggregation,
      reference: clone(reference),
    };
  }
  function changed() {
    onChange(summaryResult());
  }
  function persist() {
    const all = load();
    all[eventId] = { rows, reference };
    try {
      localStorage.setItem(KEY, JSON.stringify(all));
    } catch (e) {
      throw new Error(
        "Browser storage unavailable; export evidence before leaving",
      );
    }
    changed();
  }
  function status(message) {
    if (q("status")) q("status").textContent = message;
  }
  function field(key, type = "text", value = "", extra = "") {
    return `<div class="form-field"><label for="ob-${key}">${esc(L(key))}</label><input id="ob-${key}" data-ob="${key}" type="${type}" value="${esc(value)}" ${extra}></div>`;
  }
  function render() {
    const { summary, aggregation } = summaryResult(),
      audit = deduplicateObservations(rows),
      edit = editing === null ? {} : rows[editing];
    const refNote =
      reference.note === labels.referenceOriginal[0]
        ? L("referenceOriginal")
        : reference.note;
    container.innerHTML = `<section class="panel content-panel wave-observations"><h2>${L("title")}</h2><p>${L("notice")}</p><div class="analysis-metrics"><div class="analysis-metric"><label>${L("raw")} / ${L("unique")}</label><strong>${summary.rawRows} / ${summary.includedRows}</strong></div><div class="analysis-metric"><label>${L("known")} / ${L("unknown")}</label><strong>${summary.knownWins} / ${summary.unknownWinRows}</strong></div><div class="analysis-metric"><label>${L("excluded")}</label><strong>${summary.excludedRows}</strong></div></div><details class="wave-ob-details" open><summary>${L("reference")}</summary><p class="subtitle">${L("referenceHelp")}</p><form data-ob="reference-form"><div class="settings-grid">${field("refDate", "date", reference.date || "")}${field("refStart", "time", reference.start || "")}${field("refEnd", "time", reference.end || "")}${field("refCount", "number", reference.count ?? "", 'min="0" max="100000000" step="1"')}<div class="form-field wide"><label for="ob-refNote">${L("refNote")}</label><textarea id="ob-refNote" data-ob="refNote" rows="3" maxlength="8000">${esc(refNote)}</textarea></div></div>${eventId === "skz-suiatsu" && !reference.end ? `<p class="subtitle">${L("approx")}</p>` : ""}<button class="secondary" type="submit">${L("saveRef")}</button></form></details><details class="wave-ob-details" open><summary>${L("manual")}</summary><p class="subtitle">${L("timezone")} (UTC ${context.utcOffsetMinutes >= 0 ? "+" : ""}${(context.utcOffsetMinutes ?? 0) / 60}).</p><form data-ob="form"><div class="settings-grid">${field("apply", "text", edit.appliedAt || "", 'placeholder="YYYY-MM-DDTHH:mm+09:00" maxlength="40"')}${field("posted", "text", edit.reportedAt || "", 'placeholder="YYYY-MM-DDTHH:mm+09:00" maxlength="40"')}${field("prize", "text", edit.prize || "", 'maxlength="200"')}${field("member", "text", edit.member || "", 'maxlength="200"')}${field("venue", "text", edit.venue || "", 'maxlength="200"')}${field("entries", "number", edit.entries ?? "", 'min="0" max="100000000" step="1"')}${field("wins", "number", edit.wins ?? "", 'min="0" max="100000000" step="1"')}<div class="form-field"><label for="ob-outcome">${L("outcome")}</label><select id="ob-outcome" data-ob="outcome">${["unknown", "win", "loss"].map((v) => `<option value="${v}" ${(edit.outcome || "unknown") === v ? "selected" : ""}>${L(v === "unknown" ? "notKnown" : v)}</option>`).join("")}</select></div>${field("source", "text", edit.source || "", 'maxlength="4000"')}${field("duplicate", "text", edit.duplicateOf || "", 'maxlength="160"')}<div class="form-field"><label><input data-ob="forwarded" type="checkbox" ${edit.forwarded ? "checked" : ""}> ${L("forwarded")}</label></div><div class="form-field wide"><label for="ob-notes">${L("notes")}</label><textarea id="ob-notes" data-ob="notes" rows="2" maxlength="8000">${esc(edit.notes || "")}</textarea></div><div class="form-field wide"><label for="ob-file">${L("attach")}</label><input id="ob-file" data-ob="screenshot" type="file" accept="image/png,image/jpeg,image/webp"><small>${L("fileHint")}</small><span data-ob="attachment-name">${esc(pendingAttachment?.attachmentName || edit.attachmentName || "")}</span></div></div><button class="primary-small" type="submit" data-ob="save">${L("save")}</button> ${editing === null ? "" : `<button class="secondary" type="button" data-ob="cancel">${L("cancel")}</button>`}</form></details><div data-ob="status" role="status" aria-live="polite" class="run-result"></div><div class="wave-ob-tools"><button class="secondary" data-ob="import">${L("import")}</button><button class="secondary" data-ob="json">${L("json")}</button><button class="secondary" data-ob="csv">${L("csv")}</button><input data-ob="import-file" type="file" accept="application/json,text/csv,.json,.csv" hidden></div><p class="subtitle">${L("exportNote")}</p><h3 style="margin-top:22px">${L("evidence")}</h3><div class="table-wrap"><table><thead><tr><th>ID</th><th>${L("posted")}</th><th>${L("prize")} / ${L("member")} / ${L("venue")}</th><th>${L("entries")} / ${L("wins")}</th><th>${L("missing")}</th><th>${L("included")}</th><th></th></tr></thead><tbody>${audit.records
      .slice(-200)
      .map(
        (a) =>
          `<tr><td><code>${esc(a.row.id)}</code></td><td>${esc(a.row.reportedAt || "—")}</td><td>${esc(a.row.prize || "—")} / ${esc(a.row.member || "—")} / ${esc(a.row.venue || "—")}</td><td>${a.row.entries ?? "—"} / ${a.row.wins ?? "—"}</td><td title="${esc(a.row.missing.join(", "))}">${a.row.missing.length}</td><td>${a.included ? L("included") : L(a.reason)}${a.canonicalId ? ` <code>${esc(a.canonicalId)}</code>` : ""}</td><td><button class="text-button" data-ob-edit="${a.index}">${L("edit")}</button>${a.row.attachmentHash ? ` <button class="text-button" data-ob-preview="${esc(a.row.attachmentHash)}">${L("preview")}</button>` : ""}</td></tr>`,
      )
      .join(
        "",
      )}</tbody></table></div>${rows.length ? "" : `<p class="subtitle">${L("empty")}</p>`}${rows.length > 200 ? `<p class="subtitle">${L("recent")}</p>` : ""}${aggregation ? `<h3 style="margin-top:22px">${L("bins")}</h3><p class="subtitle">${aggregation.unplaced.length} ${L("unplaced")}</p><div class="table-wrap"><table><thead><tr><th>${L("binMinute")}</th><th>${L("reports")}</th><th>${L("images")}</th><th>${L("winReports")}</th><th>${L("known")}</th><th>${L("knownEntries")}</th></tr></thead><tbody>${aggregation.bins.map((b) => `<tr><td>${b.minute}–${b.endMinute}</td><td>${b.reportRows}</td><td>${b.imageRows}</td><td>${b.winningReportRows}</td><td>${b.knownWins}</td><td>${b.knownEntries}</td></tr>`).join("")}</tbody></table></div>` : ""}</section>`;
    bind();
  }
  function bind() {
    q("form").onsubmit = (e) => {
      e.preventDefault();
      try {
        const old = editing === null ? {} : rows[editing];
        const row = normalizeObservation({
          ...old,
          id: old.id || freshId(),
          eventId,
          appliedAt: q("apply").value,
          reportedAt: q("posted").value,
          prize: q("prize").value,
          member: q("member").value,
          venue: q("venue").value,
          entries: q("entries").value,
          wins: q("wins").value,
          outcome: q("outcome").value,
          source: q("source").value,
          duplicateOf: q("duplicate").value,
          forwarded: q("forwarded").checked,
          notes: q("notes").value,
          ...pendingAttachment,
        });
        if (rows.length >= 20000 && editing === null)
          throw Error("At most 20,000 records");
        if (editing === null) rows = [...rows, row];
        else rows = rows.map((r, i) => (i === editing ? row : r));
        editing = null;
        pendingAttachment = null;
        persist();
        render();
        status(L("saved"));
      } catch (error) {
        status(`${L("bad")}: ${error.message}`);
      }
    };
    if (q("cancel"))
      q("cancel").onclick = () => {
        editing = null;
        pendingAttachment = null;
        render();
      };
    q("screenshot").onchange = async () => {
      const file = q("screenshot").files[0];
      if (!file) return;
      q("save").disabled = true;
      try {
        pendingAttachment = await storeObservationAttachment(file);
        if (disposed) return;
        q("attachment-name").textContent = pendingAttachment.attachmentName;
        status(L("attached"));
      } catch (error) {
        status(`${L("bad")}: ${error.message}`);
      } finally {
        if (!disposed && q("save")) q("save").disabled = false;
      }
    };
    q("reference-form").onsubmit = (e) => {
      e.preventDefault();
      try {
        const count = q("refCount").value,
          date = q("refDate").value,
          start = q("refStart").value,
          end = q("refEnd").value;
        if (
          count !== "" &&
          (!Number.isSafeInteger(Number(count)) || Number(count) < 0)
        )
          throw Error("Invalid count");
        reference = {
          ...reference,
          date: date || null,
          start: start || null,
          end: end || null,
          count: count === "" ? null : Number(count),
          note:
            q("refNote").value ===
            (reference.note === labels.referenceOriginal[0]
              ? L("referenceOriginal")
              : reference.note)
              ? reference.note
              : q("refNote").value,
          verified: false,
          approximateEnd: !end,
        };
        persist();
        status(L("savedReference"));
      } catch (error) {
        status(`${L("bad")}: ${error.message}`);
      }
    };
    q("import").onclick = () => q("import-file").click();
    q("import-file").onchange = async () => {
      try {
        const f = q("import-file").files[0];
        if (!f) return;
        if (f.size > 20000000) throw Error("Import exceeds 20 MB");
        const added = importObservationText(
          await f.text(),
          f.name.toLowerCase().endsWith(".csv") ? "csv" : "json",
          { batchId: freshId() },
        );
        if (added.some((r) => r.eventId && r.eventId !== eventId))
          throw Error("Observation belongs to a different activity");
        if (rows.length + added.length > 20000)
          throw Error("At most 20,000 records");
        rows = [...rows, ...added.map((r) => ({ ...r, eventId }))];
        persist();
        render();
        status(L("imported"));
      } catch (error) {
        status(`${L("bad")}: ${error.message}`);
      }
    };
    q("json").onclick = () =>
      download(
        "wave-observations.json",
        JSON.stringify(
          { ...exportObservationData(rows), eventId, reference },
          null,
          2,
        ),
        "application/json",
      );
    q("csv").onclick = () =>
      download(
        "wave-observations.csv",
        observationsToCSV(rows),
        "text/csv;charset=utf-8",
      );
    container.querySelectorAll("[data-ob-edit]").forEach(
      (b) =>
        (b.onclick = () => {
          editing = Number(b.dataset.obEdit);
          pendingAttachment = null;
          render();
          q("apply").focus();
        }),
    );
    container.querySelectorAll("[data-ob-preview]").forEach(
      (b) =>
        (b.onclick = async () => {
          try {
            const file = await getObservationAttachment(b.dataset.obPreview);
            if (!file?.blob) {
              status(L("noEvidence"));
              return;
            }
            const url = URL.createObjectURL(file.blob);
            urls.add(url);
            const d = document.createElement("dialog");
            d.className = "wave-evidence-preview";
            d.innerHTML = `<button class="secondary">${L("close")}</button><img alt="${esc(file.name || "Screenshot evidence")}" src="${url}">`;
            container.append(d);
            d.querySelector("button").onclick = () => d.close();
            d.addEventListener("close", () => {
              URL.revokeObjectURL(url);
              urls.delete(url);
              d.remove();
            });
            d.showModal();
          } catch (error) {
            status(`${L("bad")}: ${error.message}`);
          }
        }),
    );
  }
  function download(name, content, type) {
    const u = URL.createObjectURL(new Blob([content], { type }));
    urls.add(u);
    const a = document.createElement("a");
    a.href = u;
    a.download = name;
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(u);
      urls.delete(u);
    }, 1000);
  }
  render();
  changed();
  return () => {
    disposed = true;
    for (const u of urls) URL.revokeObjectURL(u);
    urls.clear();
    container.innerHTML = "";
  };
}
