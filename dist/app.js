import { events as baseEvents } from "./data.js";
import suiatsu from "./suiatsu.js";
import { restoreBackup, validateCustomEvent } from "./backup.js";
import {
  probability,
  newSession,
  draw,
  replay,
  randomSeed,
  MODELS,
} from "./engine.js";
const $ = (s) => document.querySelector(s),
  esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (c) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[c],
    );
const paths = {
  ticket: "M4 4h16v5a3 3 0 0 0 0 6v5H4v-5a3 3 0 0 0 0-6V4Zm10 0v3m0 3v4m0 3v3",
  grid: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
  sliders: "M4 7h8m4 0h4M4 17h3m4 0h9M12 4v6M7 14v6",
  chart: "M4 3v17h17M8 15l4-6 4 3 5-8",
  book: "M3 4h7l2 2 2-2h7v15h-7l-2 2-2-2H3zM12 6v15",
  info: "M12 10v7m0-10v1M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
  refresh: "M20 7V2m0 5h-5M4 17v5m0-5h5M20 7a9 9 0 0 0-16 1m0 9a9 9 0 0 0 16-1",
  download: "M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5",
  check: "m5 12 4 4L19 6",
  chevron: "m9 5 7 7-7 7",
  spark: "m12 2 2.7 7.3L22 12l-7.3 2.7L12 22l-2.7-7.3L2 12l7.3-2.7Z",
  play: "m8 4 12 8-12 8V4Z",
  close: "m5 5 14 14M19 5 5 19",
};
const icon = (n) =>
  `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[n] || paths.ticket}"/></svg>`;
const titles = {
  sim: "抽选模拟器",
  settings: "概率与模型",
  analysis: "统计实验室",
  sources: "数据与来源",
};
const models = {
  fixed: "固定概率随机数",
  sequence: "预设中奖序号",
  codes: "预设中奖代码",
  finite: "有限中奖名额",
  time: "分时配额",
  dynamic: "动态概率",
};
const descriptions = {
  fixed:
    "每次独立抽选，中奖率不会因之前落选而上升。可以首抽中奖，也可能连续上百次落选。",
  sequence:
    "仅预设序号中奖，其他序号落选。这是确定性研究模型，不服从所配置的固定概率；序号不代表真实后台规则。",
  codes:
    "只有命中预设代码且未使用过才中奖。该模型由代码集合决定，不使用基础概率；请勿输入真实序列码。",
  finite:
    "以基础概率抽选，当前独立模拟中奖数达到名额后归零。名额可能未发满；不模拟其他用户竞争。",
  time: "每个模拟时段具有配额，同时受总名额限制。手动指定时段；实验中按每时段応募张数推进。",
  dynamic:
    "中奖率按応募序号调整对数几率，与连续落选无关。正漂移会上升，负漂移会下降；没有人为保底。",
};
const defaults = (e) => ({
  mode: "estimated",
  sales: e.sales,
  validRate: 0.9,
  useRate: 0.7,
  uniformP: 0.01,
  fulfillment: 1,
  prizeRates: {},
  poolRates: {},
  weights: {},
  prizeShares: {},
});
let events = [suiatsu, ...baseEvents],
  page = "sim",
  state = {
    eventId: suiatsu.id,
    poolIds: {},
    assumptions: {},
    sessions: {},
    models: {},
    customEvents: [],
  },
  experiment = null,
  compare = null,
  job = null;
try {
  const saved = JSON.parse(localStorage.getItem("raffle-lab-v1"));
  if (saved && saved.sessions && saved.assumptions) {
    state = { ...state, ...saved };
    events = [...events, ...(state.customEvents || [])];
  }
} catch {}
if (!events.some((e) => e.id === state.eventId)) state.eventId = events[0].id;
const event = () => events.find((e) => e.id === state.eventId);
const pool = () =>
  event().pools.find((p) => p.id === state.poolIds[event().id]) ||
  event().pools.find((p) => p.prizeId === "C") ||
  event().pools[0];
const assumptions = () => state.assumptions[event().id] || defaults(event());
const session = () => state.sessions[pool().id] || newSession();
const model = () => ({
  model: "fixed",
  winningNumbers: [25, 80, 150],
  winningCodes: ["LAB-WIN-001"],
  windowSize: 100,
  windowQuota: 2,
  drift: -0.2,
  ...state.models[pool().id],
});
const config = () => ({
  ...model(),
  p: probability(event(), pool(), assumptions()).p,
  seats: Math.floor(pool().seats * assumptions().fulfillment),
});
function persist() {
  try {
    localStorage.setItem("raffle-lab-v1", JSON.stringify(state));
  } catch {
    toast("浏览器存储已满，请导出记录备份");
  }
}
function ensure() {
  state.poolIds[event().id] = pool().id;
  if (!state.sessions[pool().id]) state.sessions[pool().id] = newSession();
  if (!state.assumptions[event().id])
    state.assumptions[event().id] = defaults(event());
}
function toast(s) {
  $("#toast").textContent = s;
  $("#toast").classList.add("show");
  setTimeout(() => $("#toast").classList.remove("show"), 3000);
}
const pct = (p) => (p * 100).toFixed(2) + "%",
  num = (n) => Number(n).toLocaleString("zh-CN", { maximumFractionDigits: 0 });
const options = (values, current) =>
  values
    .map(
      (v) =>
        `<option value="${esc(v.value ?? v)}" ${String(v.value ?? v) === String(current) ? "selected" : ""}>${esc(v.label ?? v)}</option>`,
    )
    .join("");
const unique = (items, key) => [...new Set(items.map((x) => x[key]))];
function field(label, id, value, type = "number", extra = "") {
  return `<div class="form-field"><label for="${id}">${label}</label><input id="${id}" type="${type}" value="${esc(value)}" ${extra}></div>`;
}
function select(label, id, values, value) {
  return `<div class="form-field"><label for="${id}">${label}</label><select id="${id}">${options(values, value)}</select></div>`;
}
function render() {
  ensure();
  const e = event(),
    p = pool();
  $("#app").innerHTML =
    `<aside><div class="brand"><div class="brandmark">${icon("ticket")}</div><span>Raffle Lab<span style="color:#ad9dd4">.</span></span></div><div class="brand-sub">A LITTLE POSSIBILITY</div><div class="nav-label">实验工作台</div><nav>${Object.entries(
      titles,
    )
      .map(
        ([id, title], i) =>
          `<button data-page="${id}" class="${page === id ? "active" : ""}">${icon(["grid", "sliders", "chart", "book"][i])}<span>${title}</span></button>`,
      )
      .join(
        "",
      )}</nav><div class="nav-bottom"><div class="lab-note">${icon("spark")}<strong>让每一种可能，发生。</strong>这里没有保底，也没有剧本。<br>只有你与概率的一次相遇。</div><div class="version"><span>RAFFLE LAB</span><span>v1.0 beta</span></div></div></aside><div class="shell"><header class="topbar"><div class="breadcrumb"><span class="mobile-brand">Raffle Lab</span><span>工作台</span>${icon("chevron")}<strong>${titles[page]}</strong></div><div class="top-actions"><span class="saved"><i></i>本地自动保存</span><span class="avatar">RL</span></div></header><main><div class="page-head"><div><div class="eyebrow">YOUR PERSONAL RAFFLE SANDBOX</div><h1>${titles[page]}<span style="color:#a48bdd">.</span></h1><p class="subtitle">${page === "sim" ? "一次応募，一种可能。亲手体验随机性，不设保底。" : page === "settings" ? "把未知变成可调整的假设，让每个奖池拥有自己的概率。" : page === "analysis" ? "用重复实验验证长期行为，让偶然与统计各归其位。" : "每一项事实都有出处，每一种推测都有标记。"}</p></div><button class="outline" id="export-all">${icon("download")}导出实验</button></div>${eventSelector()}${page === "sim" ? simView() : page === "settings" ? settingsView() : page === "analysis" ? analysisView() : sourcesView()}<div class="notice">${icon("info")}<span>独立研究工具 · 所有中奖概率均为模型估计，并非官方公布概率。不代表、预测或破解任何真实平台的抽选机制；模拟不消耗真实シリアル。</span></div><footer class="footer"><span>© 2026 Raffle Lab · Made for possibilities.</span><span>真实数据 · 透明假设 · 独立随机</span></footer></main></div><input type="file" accept="application/json" id="import-file" class="import-input">`;
  bind();
}
function eventSelector() {
  return `<section><div class="section-heading"><h2>${page === "sim" ? '<span class="step">1</span>' : ""}选择活动</h2><small>${events.length} 个真实活动蓝本 · 可扩展</small></div><div class="events" style="${events.length > 2 ? "grid-template-columns:repeat(" + events.length + ",minmax(0,1fr))" : ""}">${events.map((e) => `<button data-event="${esc(e.id)}" class="event ${e.id === event().id ? "selected" : ""}"><div class="album-art ${e.artist === "JO1" ? "where" : e.album === "SUIATSU" ? "suiatsu" : "awake"}"><b>${e.album === "WHERE DO WE GO" ? "WHERE<br>DO WE GO" : esc(e.album)}</b><small>${esc(e.artist)}</small></div><div class="event-info"><div class="event-artist">${esc(e.artist)} · ${e.year}</div><div class="event-title">${esc(e.album)}</div><div class="event-meta"><span>${e.pools.length} 个奖池</span><span class="tag ${e.id === event().id ? "purple" : ""}">${e.id === event().id ? "当前选择" : "切换活动"}</span></div></div>${e.id === event().id ? `<span class="event-check">${icon("check")}</span>` : ""}</button>`).join("")}</div></section>`;
}
function poolFields() {
  const e = event(),
    p = pool(),
    prizes = unique(e.pools, "prizeId");
  return (
    select(
      "奖项",
      "prize",
      prizes.map((id) => ({
        value: id,
        label: e.pools.find((p) => p.prizeId === id).prizeName,
      })),
      p.prizeId,
    ) +
    select(
      "成员 / 组合",
      "member",
      unique(
        e.pools.filter((x) => x.prizeId === p.prizeId),
        "member",
      ),
      p.member,
    ) +
    select(
      "会场 / 场次",
      "venue",
      unique(
        e.pools.filter((x) => x.prizeId === p.prizeId && x.member === p.member),
        "venue",
      ),
      p.venue,
    )
  );
}
function simView() {
  const p = pool(),
    e = event(),
    s = session(),
    m = model(),
    prob = probability(e, p, assumptions()),
    last = s.history.at(-1);
  return `<div class="workspace"><section class="panel pool-panel"><div class="section-heading"><h2><span class="step">2</span> 选择奖池</h2><small>独立记录</small></div>${poolFields()}<div class="pool-divider"></div><div class="pool-stat"><span>官方中奖名额</span><strong>${num(p.seats)} 名 <span class="tag ${state.customEvents.some((e) => e.id === event().id) ? "purple" : "green"}">${state.customEvents.some((e) => e.id === event().id) ? "待核验" : "已核验"}</span></strong></div><div class="pool-stat"><span>预计応募量</span><strong>${num(prob.expectedEntries)} 张</strong></div>${p.resultTiming ? `<div class="pool-stat"><span>官方揭晓方式</span><strong>${{ instant: "即时显示", later: "后日通知", delivery: "邮送揭晓" }[p.resultTiming]}</strong></div>` : ""}<div class="pool-stat"><span>活动日期</span><strong>${esc(p.date || "官方未公布")}</strong></div><div class="probability-box"><div><span class="field-label">当前单次基础中奖率 <span class="tag purple">估计</span></span><div class="big">${(prob.p * 100).toFixed(2)}<span>%</span></div></div><p>${prob.warning || (["sequence", "codes"].includes(m.model) ? "此模型按预设判定，基础概率不参与抽选。" : `约每 ${prob.p ? num(1 / prob.p) : "∞"} 张中 1 张，仅为长期均值。`)}</p><button class="text-button" data-page="settings" style="margin-top:13px">调整概率假设 ${icon("sliders")}</button></div><p class="pool-foot">切换奖池不会清除记录。<br>各奖池的概率与抽选进度彼此独立。</p></section><section class="panel sim-panel"><div class="sim-top"><h2><span style="color:#a296b8;margin-right:7px">✧</span> 応募实验</h2><button class="text-button model-badge" data-page="settings"><i></i>${models[m.model]}</button></div><div class="sim-body"><div class="ticket"><div class="ticket-main"><div class="ticket-caption"><span>RAFFLE ENTRY TICKET</span><span>${esc(p.prizeId)} PRIZE</span></div><h3>${esc(p.member)}</h3><p>${esc(p.prizeName)} · ${esc(p.venue)}</p><span class="ticket-stamp">${icon("ticket")}</span></div><div class="ticket-bottom"><span>${esc(e.artist)} / ${esc(e.album)}</span><span class="barcode"></span></div></div><div id="result" class="result ${last ? (last.outcome ? "win" : "lose") : ""}" role="status" aria-live="polite"><strong>${last ? (last.outcome ? "当选！这一刻，属于你。" : "落选 · 下一张，仍是新的可能。") : "准备好，迎接你的下一种可能"}</strong><small>${last ? `第 ${s.count} 抽 · 本次判定概率 ${pct(last.effectiveP)} · ${esc(models[last.config.model])}` : "每点击一次，执行一次当前模型的模拟応募"}</small></div>${m.model === "codes" ? `<div class="code-inputs">${field("模拟応募代码（非真实シリアル）", "entry-code", "", "text", 'placeholder="例如 LAB-WIN-001" maxlength="120"')}</div>` : ""}${m.model === "time" ? `<div class="code-inputs">${field("模拟时段标识 · 相同时段共用配额", "entry-slot", "1", "text", 'maxlength="40"')}</div>` : ""}<button class="draw-btn" id="draw">${icon("ticket")}応募 <span style="opacity:.5;font-size:12px;font-weight:400;margin-left:7px">1 张</span></button><p class="draw-hint">不设保底 · 不保证当选 · 仅为模拟体验</p></div><div class="stats"><div class="stat"><label>累计応募</label><strong>${s.count}</strong><span>张</span></div><div class="stat"><label>累计落选</label><strong>${s.losses}</strong><span>次</span></div><div class="stat"><label>累计当选</label><strong class="win">${s.wins}</strong><span>次</span></div><div class="stat"><label>首次当选</label><strong>${s.firstWin ?? "—"}</strong><span>${s.firstWin ? "张" : "未当选"}</span></div></div><div class="session-tools"><span class="seed">SEED · ${esc(s.seed)}</span><button id="reset">${icon("refresh")}重新开始</button></div></section></div><section class="panel history"><div class="section-heading"><h2>抽选历史 <small>${s.count} 条记录</small></h2><div class="history-actions"><button class="text-button" id="replay">${icon("play")}历史回放</button><button class="text-button" id="export-history">${icon("download")}导出</button></div></div>${
    s.count
      ? `<div class="history-grid">${s.history
          .slice(-120)
          .map(
            (h) =>
              `<button class="draw-chip ${h.outcome ? "won" : ""}" data-record="${h.index}" title="第 ${h.index} 抽：${h.outcome ? "当选" : "落选"} · ${pct(h.effectiveP)}">${String(h.index).padStart(2, "0")}</button>`,
          )
          .join("")}</div>`
      : `<div class="history-empty">${icon("ticket")} &nbsp; 第一张応募，从这里开始。</div>`
  }<div class="history-footer"><span>${s.count > 120 ? "展示最近 120 抽，完整记录可导出" : "每次结果都保留当时的概率与模型快照"}</span><div class="legend"><span>落选</span><span>当选</span></div></div></section>${e.mechanism ? `<p class="subtitle" style="font-size:11px">原活动规则：${esc(e.mechanism)}</p>` : ""}`;
}
function settingsView() {
  const e = event(),
    p = pool(),
    a = assumptions(),
    m = model();
  return `<section class="panel content-panel"><h2>概率配置</h2><p>调整后立即重新计算全部奖池。既有记录保留原始参数，新的応募使用当前设置。</p><div class="settings-grid">${select(
    "配置方式",
    "prob-mode",
    [
      { value: "estimated", label: "按预计応募量反推" },
      { value: "uniform", label: "全部奖池统一固定概率" },
      { value: "prize", label: "按奖项分别固定概率" },
      { value: "pool", label: "按具体奖池固定概率" },
    ],
    a.mode,
  )}${field("销量参照（可人工补录）", "sales", a.sales, "number", 'min="1" max="100000000" step="1"')}${field("有效シリアル比例（%）", "validRate", a.validRate * 100, "number", 'min="0" max="100" step="1"')}${field("实际使用率（%）", "useRate", a.useRate * 100, "number", 'min="0" max="100" step="1"')}${field("预计名额发放比例（%）", "fulfillment", a.fulfillment * 100, "number", 'min="0" max="100" step="1"')}${a.mode === "uniform" ? field("统一单次概率（%）", "uniformP", a.uniformP * 100, "number", 'min="0" max="100" step="0.01"') : ""}</div><div class="model-help">预计応募量 = 销量 × 有效码比例 × 使用率 × 归一化奖项份额 × 该奖池需求权重占比。反推概率 = min(1, 官方名额 × 预计发放比例 ÷ 预计応募量)。<br>销量只是一项参照；热度、份额、使用率均为假设。${esc(e.assumptionsNote || "")}</div><div class="table-wrap"><table><thead><tr><th>奖项</th><th>需求份额权重</th><th>固定中奖率 %</th><th>奖池数</th></tr></thead><tbody>${unique(
    e.pools,
    "prizeId",
  )
    .map((id) => {
      const v = e.pools.find((p) => p.prizeId === id);
      return `<tr><td>${esc(v.prizeName)}</td><td><input class="input" type="number" min="0" max="100" step=".01" data-share="${esc(id)}" value="${a.prizeShares[id] ?? v.prizeShare}"></td><td><input class="input" type="number" min="0" max="100" step=".01" data-prate="${esc(id)}" value="${((a.prizeRates[id] ?? probability(e, v, a).estimatedP) * 100).toFixed(3)}" ${a.mode === "prize" ? "" : "disabled"}></td><td>${e.pools.filter((p) => p.prizeId === id).length}</td></tr>`;
    })
    .join(
      "",
    )}</tbody></table></div></section><section class="panel content-panel"><h2>当前奖池与后台研究模型</h2><p>每个奖池保存独立模型。改变模型会改变实际判定逻辑，不会清除历史。</p><div class="settings-grid">${poolFields()}${select(
    "抽选逻辑",
    "model",
    MODELS.map((v) => ({ value: v, label: models[v] })),
    m.model,
  )}${field("当前奖池需求权重", "pool-weight", a.weights[p.id] ?? p.demandWeight, "number", 'min="0" max="100" step="0.1"')}${field("当前奖池固定概率（%）", "pool-rate", (a.poolRates[p.id] ?? probability(e, p, a).p) * 100, "number", `min="0" max="100" step="0.01" ${a.mode === "pool" ? "" : "disabled"}`)}${m.model === "sequence" ? field("中奖序号（逗号分隔）", "winningNumbers", m.winningNumbers.join(", "), "text") : ""}${m.model === "codes" ? field("中奖代码（逗号分隔）", "winningCodes", m.winningCodes.join(", "), "text") : ""}${["time", "dynamic"].includes(m.model) ? field("每模拟时段応募张数", "windowSize", m.windowSize, "number", 'min="1" max="100000"') : ""}${m.model === "time" ? field("每时段最多中奖名额", "windowQuota", m.windowQuota, "number", 'min="0" max="100000"') : ""}${m.model === "dynamic" ? field("每时段对数几率漂移", "drift", m.drift, "number", 'min="-10" max="10" step="0.1"') : ""}</div><div class="model-help">${descriptions[m.model]}<br>有限名额与时段配额在此属于单个奖池、单条模拟轨迹，不是平台所有用户共享的真实库存。</div><div class="inline-fields">${field("可复现的随机种子", "seed", session().seed, "text", 'maxlength="80"')}<button class="secondary" id="apply-seed">使用此种子重新开始</button><button class="secondary" id="repeat">原种子重跑</button></div></section><section class="panel content-panel"><h2>全部奖池 · 实时概率</h2><p>${e.pools.length} 个独立参数组合。点击奖池名称即可进入逐张模拟。</p>${poolTable()}</section>`;
}
function poolTable() {
  return `<div class="table-wrap"><table><thead><tr><th>奖项 / 成员</th><th>会场</th><th>官方名额</th><th>预计応募</th><th>基础概率</th><th>已抽 / 当选</th></tr></thead><tbody>${event()
    .pools.map((p) => {
      const q = probability(event(), p, assumptions()),
        s = state.sessions[p.id];
      return `<tr><td><button class="text-button" data-pool="${esc(p.id)}">${esc(p.prizeId)} · ${esc(p.member)}</button></td><td>${esc(p.venue)}</td><td>${p.seats}</td><td>${num(q.expectedEntries)}</td><td style="color:var(--purple)">${pct(q.p)}</td><td>${s?.count || 0} / ${s?.wins || 0}</td></tr>`;
    })
    .join("")}</tbody></table></div>`;
}
function curve(p, n = 100) {
  const xs = [0, 20, 40, 60, 80, 100];
  const line = Array.from(
    { length: 101 },
    (_, i) =>
      `${i ? "L" : "M"}${45 + i * 5.2},${195 - (1 - (1 - p) ** ((i * n) / 100)) * 165}`,
  ).join(" ");
  return `<svg class="chart" viewBox="0 0 610 230" role="img" aria-label="固定概率下累计中奖率随応募次数的变化"><defs><linearGradient id="fill" x2="0" y2="1"><stop stop-color="#ab8bea" stop-opacity=".25"/><stop offset="1" stop-color="#ab8bea" stop-opacity="0"/></linearGradient></defs>${[0, 0.25, 0.5, 0.75, 1].map((y) => `<path class="grid" d="M45 ${195 - y * 165}H565"/><text x="2" y="${199 - y * 165}">${y * 100}%</text>`).join("")}<path d="${line}L565 195H45Z" fill="url(#fill)"/><path d="${line}" fill="none" stroke="#9674de" stroke-width="2.5"/>${xs.map((x) => `<text x="${40 + x * 5.2}" y="218">${Math.round((x * n) / 100)}</text>`).join("")}</svg>`;
}
function analysisView() {
  const p = probability(event(), pool(), assumptions()).p;
  return `<section class="panel content-panel"><h2>${esc(pool().member)} · ${esc(pool().prizeName)} · ${esc(pool().venue)}</h2><p>以下理论曲线仅适用于独立固定概率 ${pct(p)}；其他模型请使用下方重复实验。</p><div class="analysis-metrics"><div class="analysis-metric"><label>100 抽至少当选一次</label><strong>${pct(1 - (1 - p) ** 100)}</strong></div><div class="analysis-metric"><label>100 抽全灭概率</label><strong>${pct((1 - p) ** 100)}</strong></div><div class="analysis-metric"><label>首次中奖期望张数</label><strong>${p ? num(1 / p) : "∞"} <span style="font-size:12px">张</span></strong></div></div>${curve(p)}<div class="model-help">累计中奖概率 = 1 − (1 − p)ⁿ；全灭概率 = (1 − p)ⁿ。首次中奖服从几何分布 P(T=k)=(1−p)ᵏ⁻¹p，期望 1/p 不是中奖期限。</div></section><section class="panel content-panel"><h2>Monte Carlo 实验</h2><p>使用独立工作线程进行重复模拟，不影响手动応募历史。当前模型：${models[model().model]}。</p><div class="inline-fields">${field("重复实验次数", "trials", 1000, "number", 'min="1" max="100000" step="1"')}${field("每次实验応募张数", "draws", 100, "number", 'min="1" max="100000" step="1"')}${field("实验种子", "experiment-seed", "raffle-lab-2026", "text", 'maxlength="80"')}<button class="primary-small" id="run" ${job ? "disabled" : ""}>${job ? "实验运行中…" : "运行实验"}</button><button class="secondary" id="compare" ${job ? "disabled" : ""}>比较六种模型</button></div><p style="font-size:11px;margin:0">每批最多 1,000 万次応募。代码模型默认使用 SIM 序列，不含预设中奖码，无法推断现实代码中奖率。</p><div id="experiment-results">${experimentMarkup()}</div></section><section class="panel content-panel"><h2>奖池独立记录与概率比较</h2><p>所有记录均来自你的逐张応募；批量实验与手动记录分开存储。</p>${poolTable()}</section>`;
}
function experimentMarkup() {
  let html = "";
  if (experiment) {
    const r = experiment;
    html = `<div class="analysis-metrics"><div class="analysis-metric"><label>实验中奖率 · ${num(r.total)} 抽</label><strong>${pct(r.rate)}</strong></div><div class="analysis-metric"><label>全灭实验占比</label><strong>${pct(r.zeroRate)}</strong></div><div class="analysis-metric"><label>中奖实验内首次中奖均值</label><strong>${r.meanFirst?.toFixed(1) ?? "—"}</strong></div></div><p class="run-result">配置：${models[r.model]} · 基础概率 ${pct(r.p)} · 种子 ${esc(r.seed)}<br>${r.model === "fixed" ? `观测中奖率标准误差约 ${pct(Math.sqrt((r.p * (1 - r.p)) / r.total))}。长期频率趋近配置概率，短期偏差正常。` : "该模型不是独立同分布的伯努利试验，整体中奖率不要求趋近基础概率。"}${r.warning ? "<br>" + esc(r.warning) : ""}</p><h3>首次中奖张数分布</h3><p class="subtitle" style="font-size:11px">仅包含实验期限内中奖的轨迹；未中奖实验保留在全灭占比中。</p>${histogram(r)}`;
  }
  if (compare)
    html += `<div class="table-wrap"><table><thead><tr><th>模型</th><th>中奖率</th><th>全灭占比</th><th>首次中奖均值（已中奖）</th></tr></thead><tbody>${compare.map((r) => `<tr><td>${models[r.model]}</td><td>${pct(r.rate)}</td><td>${pct(r.zeroRate)}</td><td>${r.meanFirst?.toFixed(1) ?? "—"}</td></tr>`).join("")}</tbody></table></div>`;
  return html;
}
function histogram(r) {
  const bins = Array(20).fill(0);
  for (const [k, v] of Object.entries(r.firstHistogram))
    bins[Math.min(19, Math.floor(((+k - 1) / r.draws) * 20))] += v;
  const max = Math.max(...bins, 1);
  return `<svg class="chart" viewBox="0 0 610 220" role="img" aria-label="首次中奖张数分布">${bins.map((v, i) => `<rect x="${40 + i * 27}" y="${180 - (v / max) * 140}" width="21" height="${(v / max) * 140}" rx="3" fill="#b09bde"><title>${Math.floor((i * r.draws) / 20) + 1}–${Math.floor(((i + 1) * r.draws) / 20)} 张：${v} 次实验</title></rect>`).join("")}<text x="40" y="205">第 1 张</text><text x="500" y="205">第 ${r.draws} 张</text></svg>`;
}
function sourcesView() {
  const e = event();
  return `<section class="panel content-panel"><h2 class="source-event">${esc(e.artist)} — ${esc(e.album)}</h2><div class="model-help">${esc(e.description)}<br>${esc(e.mechanism)}<br>数据核验于 2026-11-27。报名状态与最新安排请以官方页面为准。</div><div class="analysis-metrics"><div class="analysis-metric"><label>官方奖池</label><strong>${e.pools.length}</strong></div><div class="analysis-metric"><label>官方总名额</label><strong>${num(e.pools.reduce((s, p) => s + p.seats, 0))}</strong></div><div class="analysis-metric"><label>销量参照 · 非有效码总量</label><strong>${num(e.sales)}</strong></div></div>${e.sources.map((s) => `<article class="source"><span class="tag ${s.status === "verified" ? "green" : "purple"}">${s.status === "verified" ? "已核验来源" : "待人工核验"}</span><h3>${esc(s.title)}</h3><p>${esc(s.note)}</p><a href="${safeUrl(s.url)}" target="_blank" rel="noopener noreferrer">查看原始来源</a><div class="source-meta"><span>发布：${esc(s.published || "未注明")}</span><span>原文更新：${esc(s.updated || "未注明")}</span><span>本次核验：${esc(s.checked || "未核验")}</span></div></article>`).join("")}</section><section class="panel content-panel"><h2>事实与假设分开记录</h2><p>官方事实：活动规则、成员与组合、会场、名额。销量统计：所列期间销量，未必全部附带有效码，也不代表全周期销量。模型假设：有效码比例、实际使用率、需求权重、奖项份额、发放率与后台逻辑。</p><div class="model-help">${esc(e.assumptionsNote)}<br>本产品没有连接真实抽选平台，也没有已知的真实中奖序号、代码、时段配额或动态参数。</div><h3>人工补录与活动扩展</h3><p>下载当前活动 JSON 作为模板，修改唯一 id、来源与奖池配置后导入。人工导入的数据统一标为待核验；无须依赖抓取。</p><div style="display:flex;gap:10px;flex-wrap:wrap"><button class="secondary" id="export-event">下载活动配置模板</button><button class="secondary" id="import-event">导入活动 JSON</button><button class="secondary" id="import-session">导入实验备份</button></div></section>`;
}
function safeUrl(url) {
  try {
    const u = new URL(url);
    return ["http:", "https:"].includes(u.protocol) ? esc(url) : "#";
  } catch {
    return "#";
  }
}
function bind() {
  document.querySelectorAll("[data-page]").forEach(
    (b) =>
      (b.onclick = () => {
        page = b.dataset.page;
        render();
        window.scrollTo(0, 0);
      }),
  );
  document.querySelectorAll("[data-event]").forEach(
    (b) =>
      (b.onclick = () => {
        state.eventId = b.dataset.event;
        experiment = null;
        compare = null;
        persist();
        render();
      }),
  );
  document.querySelectorAll("[data-pool]").forEach(
    (b) =>
      (b.onclick = () => {
        state.poolIds[event().id] = b.dataset.pool;
        page = "sim";
        persist();
        render();
        window.scrollTo(0, 0);
      }),
  );
  for (const key of ["prize", "member", "venue"])
    if ($("#" + key))
      $("#" + key).onchange = () => {
        const p = pool();
        let candidates = event().pools.filter(
          (x) =>
            x.prizeId === (key === "prize" ? $("#prize").value : p.prizeId),
        );
        if (key !== "prize")
          candidates = candidates.filter(
            (x) =>
              x.member === (key === "member" ? $("#member").value : p.member),
          );
        const next =
          candidates.find(
            (x) => x.venue === (key === "venue" ? $("#venue").value : p.venue),
          ) || candidates[0];
        state.poolIds[event().id] = next.id;
        experiment = null;
        compare = null;
        persist();
        render();
      };
  on("draw", () => {
    const code = $("#entry-code")?.value,
      slot = $("#entry-slot")?.value;
    if (model().model === "codes" && !code?.trim()) {
      toast("请输入一个模拟応募代码");
      return;
    }
    state.sessions[pool().id] = draw(session(), config(), {
      code,
      ...(slot !== undefined ? { slot } : {}),
    });
    persist();
    render();
    if ($("#entry-slot")) $("#entry-slot").value = slot;
    $("#draw").focus({ preventScroll: true });
  });
  on("reset", () => {
    state.sessions[pool().id] = newSession();
    persist();
    render();
    toast("当前奖池已重新开始，已生成新随机种子");
  });
  on("export-all", () =>
    download("raffle-lab-backup.json", {
      version: 1,
      type: "raffle-backup",
      state,
    }),
  );
  on("export-history", () =>
    download(pool().id + "-history.json", {
      version: 1,
      type: "raffle-session",
      poolId: pool().id,
      session: session(),
    }),
  );
  on("replay", () => showReplay());
  document
    .querySelectorAll("[data-record]")
    .forEach((b) => (b.onclick = () => showReplay(Number(b.dataset.record))));
  on(
    "prob-mode",
    () => {
      assumptions().mode = $("#prob-mode").value;
      persist();
      render();
    },
    "change",
  );
  for (const k of ["sales", "validRate", "useRate", "fulfillment", "uniformP"])
    on(
      k,
      () => {
        if (!$("#" + k).checkValidity()) return;
        assumptions()[k] = Number($("#" + k).value) / (k === "sales" ? 1 : 100);
        persist();
        render();
      },
      "change",
    );
  for (const [sel, key] of [
    ["share", "prizeShares"],
    ["prate", "prizeRates"],
  ])
    document.querySelectorAll("[data-" + sel + "]").forEach(
      (n) =>
        (n.onchange = () => {
          if (!n.checkValidity()) return;
          assumptions()[key][n.dataset[sel]] =
            Number(n.value) / (sel === "prate" ? 100 : 1);
          persist();
          render();
        }),
    );
  on(
    "pool-weight",
    () => {
      if (!$("#pool-weight").checkValidity()) return;
      assumptions().weights[pool().id] = Number($("#pool-weight").value);
      persist();
      render();
    },
    "change",
  );
  on(
    "pool-rate",
    () => {
      if (!$("#pool-rate").checkValidity()) return;
      assumptions().poolRates[pool().id] = Number($("#pool-rate").value) / 100;
      persist();
      render();
    },
    "change",
  );
  for (const k of [
    "model",
    "winningNumbers",
    "winningCodes",
    "windowSize",
    "windowQuota",
    "drift",
  ])
    on(
      k,
      () => {
        if (!$("#" + k).checkValidity()) return;
        let v = $("#" + k).value;
        if (k === "winningNumbers")
          v = v
            .split(/[,，\s]+/)
            .filter(Boolean)
            .map(Number)
            .filter((n) => Number.isInteger(n) && n > 0);
        else if (k === "winningCodes")
          v = v
            .split(/[,，]+/)
            .map((s) => s.trim())
            .filter(Boolean);
        else if (k !== "model") v = Number(v);
        state.models[pool().id] = { ...model(), [k]: v };
        persist();
        render();
      },
      "change",
    );
  on("apply-seed", () => {
    const seed = $("#seed").value.trim();
    if (!seed) return toast("请输入随机种子");
    state.sessions[pool().id] = newSession(seed);
    persist();
    render();
    toast("新实验已使用指定种子");
  });
  on("repeat", () => {
    state.sessions[pool().id] = newSession(session().seed);
    persist();
    render();
    toast("已清零；相同参数和输入将得到相同序列");
  });
  on("run", () => runExperiment(false));
  on("compare", () => runExperiment(true));
  on("export-event", () => download(event().id + ".json", event()));
  on("import-event", () => importFile("event"));
  on("import-session", () => importFile("session"));
}
function on(id, fn, kind = "click") {
  if ($("#" + id)) $("#" + id).addEventListener(kind, fn);
}
function download(name, data) {
  const b = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    }),
    u = URL.createObjectURL(b),
    a = document.createElement("a");
  a.href = u;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
}
function showReplay(index) {
  const s = session(),
    r = replay(s);
  if (!s.count) {
    toast("尚无抽选记录，先応募一张吧");
    return;
  }
  const d = document.createElement("dialog");
  d.style.cssText =
    "border:1px solid #e5dcf3;border-radius:16px;padding:25px;width:480px;max-width:92vw;color:#60506e";
  d.innerHTML = `<div class="section-heading"><h2>历史回放</h2><button class="secondary" id="close-replay">关闭</button></div><p class="subtitle">${r.valid ? "种子与每次参数快照重算一致 ✓" : "检测到记录不一致，请检查备份"}</p><div id="replay-detail" class="model-help" style="margin-top:18px"></div><label class="field-label" for="replay-slider">拖动查看每一张応募</label><input id="replay-slider" type="range" min="1" max="${s.count}" value="${index || s.count}" style="width:100%;margin-top:15px;accent-color:#7355df"><p class="subtitle">回放不更改当前记录，也不消耗新的随机数。</p>`;
  document.body.append(d);
  const update = () => {
    const h = s.history[Number($("#replay-slider").value) - 1];
    $("#replay-detail").innerHTML =
      `第 ${h.index} 抽 · <strong>${h.outcome ? "当选" : "落选"}</strong><br>模型：${models[h.config.model]}<br>有效概率：${pct(h.effectiveP)}<br>随机数：${h.random.toFixed(8)}<br>${esc(h.reason)}${h.input.code ? "<br>代码：" + esc(h.input.code) : ""}`;
  };
  $("#replay-slider").oninput = update;
  $("#close-replay").onclick = () => d.close();
  d.addEventListener("close", () => d.remove());
  update();
  d.showModal();
}
function runExperiment(all) {
  if (job) return;
  const trials = Number($("#trials").value),
    draws = Number($("#draws").value),
    seed = $("#experiment-seed").value;
  if (
    !Number.isInteger(trials) ||
    !Number.isInteger(draws) ||
    trials < 1 ||
    draws < 1 ||
    trials > 100000 ||
    draws > 100000 ||
    trials * draws > 10000000
  ) {
    toast("请输入正整数，每批不超过 1,000 万抽");
    return;
  }
  const c = config(),
    eventId = event().id,
    poolId = pool().id;
  job = new Worker("./worker.js", { type: "module" });
  $("#run").disabled = true;
  $("#compare").disabled = true;
  $("#run").textContent = "实验运行中…";
  job.onmessage = ({ data }) => {
    job.terminate();
    job = null;
    if (data.error) {
      toast(data.error);
    } else if (event().id === eventId && pool().id === poolId) {
      if (all) compare = data.results;
      else experiment = data.results[0];
    }
    if (page === "analysis") render();
    toast("实验完成，手动抽选记录保持独立");
  };
  job.onerror = () => {
    job.terminate();
    job = null;
    toast("实验执行失败，请缩小实验规模后重试");
    if (page === "analysis") render();
  };
  job.postMessage({
    configs: all ? MODELS.map((model) => ({ ...c, model })) : [c],
    options: { trials, draws, seed },
  });
}
function importFile(kind) {
  const input = $("#import-file");
  input.value = "";
  input.onchange = async () => {
    try {
      const f = input.files[0];
      if (!f) return;
      if (f.size > 15000000) throw Error("文件超过 15 MB");
      const data = JSON.parse(await f.text());
      if (kind === "event") {
        const e = validateCustomEvent(data, events);
        state.customEvents.push(e);
        events.push(e);
        state.eventId = e.id;
        persist();
        render();
        toast("活动已导入，来源状态为待核验");
      } else {
        const restored = restoreBackup(data, state, [suiatsu, ...baseEvents]);
        state = restored.state;
        events = restored.events;
        experiment = null;
        compare = null;
        persist();
        render();
        toast(
          "已验证并恢复 " +
            restored.count +
            " 个奖池记录" +
            (data.type === "raffle-backup" ? "及全部实验配置" : ""),
        );
      }
    } catch (e) {
      toast("导入失败：" + e.message);
    }
  };
  input.click();
}
render();
