/** Multiple exogenous events; permanent baseline demand lives in its own panel. */
import { normalizeDemandShocks } from './wave-demand.js';
import { poolWaveConfig } from './wave-presets.js';
import { translateData } from './data-i18n.js';

const dimensions = ['memberIds', 'poolIds', 'groupIds', 'prizeIds', 'venues'];
const clone = value => JSON.parse(JSON.stringify(value));
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const localAt = (config, minute) => {
  const date = new Date(Date.parse(config.startDateTime + 'Z') + minute * 60000);
  return Number.isFinite(date.valueOf()) ? date.toISOString().slice(0, 16) : '';
};
const minuteAt = (config, value) => (Date.parse(value + 'Z') - Date.parse(config.startDateTime + 'Z')) / 60000;
const field = (id, title, value, type = 'text', attributes = '') => `<label class="wave-field">${esc(title)}<input id="${id}" type="${type}" value="${esc(value)}" ${attributes}></label>`;
const select = (id, title, values, selected) => `<label class="wave-field">${esc(title)}<select id="${id}">${values.map(([value, label]) => `<option value="${esc(value)}" ${value === selected ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></label>`;

export function normalizeShockView(raw) {
  return { open: raw?.open === true, selectedId: typeof raw?.selectedId === 'string' && raw.selectedId.length <= 160 ? raw.selectedId : '' };
}

// Presentation matching mirrors the existing engine's AND-between-dimensions rule.
// All execution and parameter validation still use normalizeDemandShocks/demandRates.
function matches(shock, pool) {
  const t = shock.targets || {};
  if (t.poolIds?.length && !t.poolIds.includes(pool.id)) return false;
  if (t.prizeIds?.length && !t.prizeIds.includes(pool.prizeId)) return false;
  if (t.venues?.length && !t.venues.includes(pool.venue)) return false;
  if (t.groupIds?.length && (!pool.isGroup || !t.groupIds.includes(pool.groupId))) return false;
  if (t.memberIds?.length) {
    if (!pool.memberIds?.some(id => t.memberIds.includes(id))) return false;
    if (pool.isGroup && !shock.spreadToGroups && !t.poolIds?.includes(pool.id) && !t.groupIds?.includes(pool.groupId)) return false;
  }
  return dimensions.some(key => t[key]?.length);
}
function nextId(events) {
  const ids = new Set(events.map(event => event.id));
  let index = 1;
  while (ids.has(`demand-${index}`)) index++;
  return `demand-${index}`;
}

/** Returns a capture() hook for the parent's global Apply action, including unblurred fields. */
export function renderDemandShocks(host, { runtime: r, event, locale = 'zh', label = pool => pool.label || pool.id, save = () => {}, editDraft, onApply, assumptions = {} }) {
  r.shockView = normalizeShockView(r.shockView);
  const view = r.shockView;
  const config = r.draft;
  const tr = (zh, en, ja) => locale === 'ja' ? ja : locale === 'en' ? en : zh;
  const tx = value => translateData(value, locale);
  const canonical = event.pools || [];
  const events = config.demandShocks || [];
  if (!events.some(shock => shock.id === view.selectedId)) view.selectedId = events[0]?.id || '';
  const selectedId = view.selectedId;
  const selectedEvent = events.find(shock => shock.id === selectedId);
  const members = [...new Set(canonical.flatMap(pool => pool.memberIds || []))];
  const options = {
    memberIds: members.map(id => [id, tx(id)]),
    poolIds: canonical.map(pool => [pool.id, label(pool)]),
    groupIds: [...new Map(canonical.filter(pool => pool.isGroup && pool.groupId).map(pool => [pool.groupId, tx(pool.member || pool.groupId)])).entries()],
    prizeIds: [...new Map(canonical.map(pool => [pool.prizeId, tx(pool.prizeName || pool.prizeId)])).entries()],
    venues: [...new Set(canonical.map(pool => pool.venue).filter(Boolean))].map(id => [id, tx(id)]),
  };
  const titles = {
    memberIds: tr('成员（可多选）', 'Members (multiple)', 'メンバー（複数可）'),
    poolIds: tr('具体奖池（可多选）', 'Specific pools (multiple)', '個別抽選枠（複数可）'),
    groupIds: tr('组合（可多选）', 'Groups (multiple)', 'ユニット（複数可）'),
    prizeIds: tr('奖项（可多选）', 'Prize categories (multiple)', '賞区分（複数可）'),
    venues: tr('会场（可多选）', 'Venues (multiple)', '会場（複数可）'),
  };
  const modeName = value => value === 'redistribute' ? tr('重新分配固定总量', 'Redistribute a fixed total', '総応募数を保って再配分') : tr('额外增加总量', 'Increase total entries', '総応募数を増加');
  function targetSummary(shock) {
    return dimensions.filter(key => shock.targets?.[key]?.length).map(key => shock.targets[key].map(id => options[key].find(([value]) => value === id)?.[1] || id).join(' / ')).join(' ∩ ');
  }
  function multi(key, selected) {
    const known = new Set(options[key].map(([id]) => id));
    const values = [...options[key], ...selected.filter(id => !known.has(id)).map(id => [id, `${id} (${tr('原配置值', 'saved value', '保存済みの値')})`])];
    return `<label class="wave-field">${esc(titles[key])}<select id="ws-target-${key}" multiple size="${Math.min(5, Math.max(2, values.length))}" aria-describedby="ws-target-help">${values.map(([id, name]) => `<option value="${esc(id)}" ${selected.includes(id) ? 'selected' : ''}>${esc(name)}</option>`).join('')}</select><button class="secondary ws-clear-target" type="button" data-clear-target="${key}">${tr('清除此条件', 'Clear this filter', 'この条件を解除')}</button></label>`;
  }
  function editor(shock) {
    if (!shock) return `<p class="wave-note">${tr('还没有需求冲击事件。先添加事件，或为每位成员各建一条草稿。', 'No demand shock events yet. Add an event or create one draft per member.', '需要ショックはまだありません。イベントを追加するか、メンバーごとの下書きを作成してください。')}</p>`;
    const source = shock.source || {};
    return `<section class="ws-editor" aria-labelledby="ws-editor-title"><h3 id="ws-editor-title">${tr('编辑选中事件', 'Edit selected event', '選択したイベントを編集')}</h3>
      <div class="wave-grid">${field('ws-label', tr('事件名称', 'Event name', 'イベント名'), shock.label || shock.id, 'text', 'maxlength="400"')}
      <label class="wave-check"><input id="ws-enabled" type="checkbox" ${shock.enabled !== false ? 'checked' : ''}>${tr('启用此事件', 'Enable this event', 'このイベントを有効にする')}</label>
      ${field('ws-multiplier', tr('需求倍率（0–100）', 'Demand multiplier (0–100)', '需要倍率（0〜100）'), shock.multiplier ?? 1, 'number', 'min="0" max="100" step="0.1"')}
      ${select('ws-mode', tr('応募量模式', 'Entry volume mode', '応募量の方式'), ['growth', 'redistribute'].map(value => [value, modeName(value)]), shock.mode || 'growth')}
      ${field('ws-start', tr('影响开始（模拟本地时间）', 'Starts (simulation local time)', '影響開始（シミュレーション現地時刻）'), localAt(config, shock.start ?? 0), 'datetime-local', 'step="60"')}
      ${field('ws-end', tr('影响结束（不含此时刻）', 'Ends (exclusive)', '影響終了（この時刻を含まない）'), localAt(config, shock.end ?? config.durationMinutes), 'datetime-local', 'step="60"')}
      </div><p class="wave-subtle" id="ws-target-help">${tr('同一条件内可多选；不同条件之间取交集。空条件表示不限制，至少选择一个目标。成员只影响个人奖池，除非启用组合扩散或明确选择组合／组合奖池。', 'Select multiple values within a filter. Different filters intersect. Empty filters impose no restriction; at least one target is required. Member targets affect individual pools unless group spreading is enabled or a group/pool is explicitly targeted.', '各条件は複数選択でき、異なる条件はすべて満たす必要があります。空欄は制限なしですが、少なくとも1つの対象が必要です。メンバー指定は原則個人枠のみで、ユニットへの波及を有効にするか、ユニット／ユニット枠を明示した場合に関連枠も対象になります。')}</p>
      <div class="wave-grid ws-targets">${dimensions.map(key => multi(key, shock.targets?.[key] || [])).join('')}</div>
      <label class="wave-check"><input id="ws-spread" type="checkbox" ${shock.spreadToGroups ? 'checked' : ''}>${tr('成员需求扩散至包含该成员的组合奖池', 'Spread member demand to groups containing that member', '対象メンバーを含むユニット枠へ需要を波及')}</label>
      <p id="ws-matched" class="wave-note"></p><button id="ws-include-pools" type="button" class="secondary">${tr('将此事件的匹配奖池加入草稿', 'Include this event’s matching pools in draft', 'このイベントの対象枠を下書きに追加')}</button>
      <details class="ws-source"><summary>${tr('事件来源与证据（可选）', 'Event source and evidence (optional)', '出来事の出典と証拠（任意）')}</summary><div class="wave-grid">
      ${field('ws-occurred', tr('事件发生日期／时间', 'Occurrence date / time', '出来事の発生日／時刻'), shock.occurredAt || '', 'text', 'placeholder="YYYY-MM-DD"')}
      ${select('ws-evidence', tr('证据状态', 'Evidence status', '証拠の状態'), [['assumption', tr('研究假设', 'Assumption', '研究仮説')], ['reported', tr('待核实报告', 'Reported, unverified', '未確認の報告')], ['verified', tr('已核实来源', 'Verified source', '出典を確認済み')]], source.evidenceStatus || 'assumption')}
      ${field('ws-source-url', tr('来源 URL', 'Source URL', '出典URL'), source.url || '', 'url', 'maxlength="2000"')}
      ${field('ws-source-title', tr('来源标题', 'Source title', '出典の名称'), source.title || '', 'text', 'maxlength="1000"')}
      ${field('ws-published', tr('来源发布时间', 'Source publication date', '出典の公開日時'), source.published || '', 'text', 'maxlength="100"')}
      </div><label class="wave-field">${tr('证据说明与假设参数', 'Evidence notes and assumptions', '証拠のメモと仮定')}<textarea id="ws-notes" rows="3" maxlength="8000">${esc(source.notes || '')}</textarea></label><p class="wave-subtle">${tr('证据状态描述事件来源，不证明需求倍率或真实抽选机制。', 'Evidence status describes the source; it does not establish a demand multiplier or the real draw mechanism.', '証拠の状態は出典の確認状況です。需要倍率や実際の抽選方式を証明するものではありません。')}</p></details>
      <div class="wave-actions"><button id="ws-save-draft" type="button" class="secondary">${tr('保存此事件到草稿', 'Save event to draft', 'イベントを下書きに保存')}</button><button id="ws-duplicate" type="button" class="secondary">${tr('复制事件', 'Duplicate event', 'イベントを複製')}</button><button id="ws-remove" type="button" class="secondary">${tr('删除事件', 'Remove event', 'イベントを削除')}</button></div>
      </section>`;
  }
  const mode = shock => modeName(shock.mode || 'growth');
  host.innerHTML = `<details id="ws-panel" class="panel content-panel wave-shock-panel" ${view.open ? 'open' : ''}><summary>${tr('Demand Shock · 多事件需求冲击', 'Demand Shock · Multiple events', 'Demand Shock・複数の需要イベント')} · ${events.length}/100</summary>${view.open ? `<p>${tr('这里配置有时间窗口的外生需求事件。长期基础人气请使用独立的“基础需求权重”面板。事件先作用于基础応募分配，报告触发跟投再单独计算；不会直接修改中奖概率。', 'Configure time-limited external demand events here. Use Baseline Demand Weight for lasting popularity. Events act on baseline entry allocation, followed by separate report-driven following; they never directly change win probability.', 'ここでは期間限定の外生的な需要イベントを設定します。長期的な人気は独立した「基礎需要ウェイト」で設定してください。基礎応募配分にイベントを重ね、報告による追随は別に計算します。当選確率を直接変更しません。')}</p>
    <p class="wave-subtle">${tr('新增事件默认为1倍、中性、覆盖当前模拟全程；不会自动应用。可为各成员分别设置时间窗口。所有修改先存入草稿，应用后才开始新实验。', 'New events default to a neutral 1× multiplier for the full simulated period and are not applied automatically. Set a separate window for each member. Changes stay in the draft until you apply and restart.', '新規イベントは中立の1倍・現在の全期間で作成され、自動適用されません。メンバーごとに期間を設定できます。変更は下書きに保存され、適用して再開するまで現在の実験を変えません。')}</p>
    <div class="wave-actions"><button id="ws-add" type="button" class="secondary">${tr('添加事件', 'Add event', 'イベントを追加')}</button><button id="ws-add-members" type="button" class="secondary" ${!members.length ? 'disabled' : ''}>${tr(`为 ${members.length} 位成员各添加一条`, `Add one event for each of ${members.length} members`, `${members.length}人のメンバーごとに追加`)}</button>${events.length ? `<button id="ws-include-all-pools" type="button" class="secondary">${tr('将全部事件的目标奖池加入草稿', 'Include target pools for all events', '全イベントの対象枠を下書きに追加')}</button>` : ''}</div>
    ${events.length ? `<div class="table-wrap ws-overview"><table><caption>${tr('全部事件草稿：点击名称切换编辑', 'All draft events: select a name to edit', '全イベントの下書き：名前を選択して編集')}</caption><thead><tr><th>${tr('事件／目标', 'Event / targets', 'イベント／対象')}</th><th>${tr('影响时段', 'Window', '影響期間')}</th><th>${tr('需求', 'Demand', '需要')}</th></tr></thead><tbody>${events.map(shock => `<tr data-shock-id="${esc(shock.id)}" ${shock.id === selectedId ? 'class="ws-selected"' : ''}><td><button type="button" class="ws-event-button" data-select-shock="${esc(shock.id)}" ${shock.id === selectedId ? 'aria-current="true"' : ''}>${esc(shock.label || shock.id)} · ${shock.enabled === false ? tr('停用', 'Off', '無効') : tr('启用', 'On', '有効')}</button><small>${esc(targetSummary(shock))}</small></td><td>${esc(localAt(config, shock.start ?? 0).replace('T', ' '))}<br>— ${esc(localAt(config, shock.end ?? config.durationMinutes).replace('T', ' '))}</td><td>${esc(shock.multiplier ?? 1)}×<small>${esc(mode(shock))}</small></td></tr>`).join('')}</tbody></table></div>
    ${select('ws-event-select', tr('选中要编辑的事件', 'Event to edit', '編集するイベント'), events.map(shock => [shock.id, shock.label || shock.id]), selectedId)}` : ''}
    ${editor(selectedEvent)}<p id="ws-error" class="wave-error" role="alert" hidden></p><p id="ws-status" class="wave-subtle" role="status"></p>
    <button id="ws-apply" type="button" class="wave-primary">${tr('应用全部草稿并重新开始', 'Apply all drafts and restart', '全下書きを適用して再開')}</button>
    <p class="wave-subtle">${tr('此按钮会同时应用页面上的其他草稿设置，并开始新实验。已有来源字段与多目标配置会保留。', 'This also applies other draft settings on this page and starts a new experiment. Existing source fields and multiple targets are preserved.', 'このボタンはページ内の他の下書き設定も適用して、新しい実験を開始します。既存の出典情報と複数対象は維持されます。')}</p>` : ''}</details>`;

  const formSignature = () => JSON.stringify([...host.querySelectorAll('.ws-editor input, .ws-editor select, .ws-editor textarea')].map(element => [element.id, element.type === 'checkbox' ? element.checked : element.multiple ? [...element.selectedOptions].map(option => option.value) : element.value]));
  const initialSignature = formSignature();
  const formChanged = () => formSignature() !== initialSignature;
  function capture() {
    const result = clone(r.draft.demandShocks || []);
    const index = result.findIndex(shock => shock.id === selectedId);
    if (index < 0 || !host.querySelector('#ws-label') || !formChanged()) return result;
    const read = id => host.querySelector('#' + id).value;
    const current = result[index];
    const start = minuteAt(r.draft, read('ws-start'));
    const end = minuteAt(r.draft, read('ws-end'));
    const multiplierText = read('ws-multiplier');
    const multiplier = Number(multiplierText);
    if (!Number.isFinite(start) || !Number.isFinite(end) || !Number.isInteger(start) || !Number.isInteger(end)) throw new Error(tr('请填写有效的开始和结束时间（精确到分钟）。', 'Enter valid start and end times at minute precision.', '分単位の有効な開始・終了時刻を入力してください。'));
    if (!multiplierText.trim() || !Number.isFinite(multiplier)) throw new Error(tr('请填写有效的需求倍率。', 'Enter a valid demand multiplier.', '有効な需要倍率を入力してください。'));
    const targets = { ...current.targets };
    for (const key of dimensions) targets[key] = [...host.querySelector('#ws-target-' + key).selectedOptions].map(option => option.value);
    result[index] = { ...current, label: read('ws-label'), enabled: host.querySelector('#ws-enabled').checked,
      multiplier, mode: read('ws-mode'), start, end, spreadToGroups: host.querySelector('#ws-spread').checked, targets,
      occurredAt: read('ws-occurred') || null,
      source: { ...current.source, evidenceStatus: read('ws-evidence'), url: read('ws-source-url'), title: read('ws-source-title'), published: read('ws-published') || null, notes: read('ws-notes') },
    };
    return result;
  }
  function error(message = '') {
    const element = host.querySelector('#ws-error');
    if (element) { element.textContent = message; element.hidden = !message; }
  }
  function refreshMatches() {
    const element = host.querySelector('#ws-matched');
    if (!element) return;
    try {
      const shock = capture().find(item => item.id === selectedId);
      const matched = canonical.filter(pool => matches(shock, pool));
      const active = new Set(r.draft.pools.map(pool => pool.id));
      const missing = matched.filter(pool => !active.has(pool.id));
      element.textContent = tr(`匹配 ${matched.length} 个活动奖池；草稿已包含 ${matched.length - missing.length} 个，尚未包含 ${missing.length} 个。未包含的奖池不会参与模拟，可用下方按钮加入。`, `${matched.length} matching campaign pools; ${matched.length - missing.length} included in draft, ${missing.length} not included. Omitted pools do not participate; include them below.`, `対象は${matched.length}枠。下書きに含まれるのは${matched.length - missing.length}枠、含まれないのは${missing.length}枠です。含まれない枠は実験に参加しません。下のボタンで追加できます。`);
      if (!matched.length) element.textContent += ' ' + tr('当前条件没有匹配奖池，请检查交集。', 'No pools match; check intersecting filters.', '一致する枠がありません。条件の組み合わせを確認してください。');
      host.querySelector('#ws-include-pools').disabled = missing.length === 0;
    } catch (issue) { element.textContent = issue.message; }
  }
  function commit(transform = () => {}, { validate = false } = {}) {
    const previousSelectedId = selectedId;
    try {
      const next = clone(r.draft);
      next.demandShocks = capture();
      transform(next);
      if (next.demandShocks.length > 100) throw new Error(tr('最多支持100条需求冲击事件；未修改草稿。', 'Up to 100 demand shock events are supported; the draft was not changed.', '需要イベントは100件までです。下書きは変更していません。'));
      if (validate) {
        const unmatched = next.demandShocks.filter(shock => !next.pools.some(pool => matches(shock, pool)));
        if (unmatched.length) throw new Error(tr(`${unmatched.map(shock => shock.label || shock.id).join('、')}：没有匹配已启用的奖池。请检查目标条件，或将全部事件的目标奖池加入草稿。`, `${unmatched.map(shock => shock.label || shock.id).join(', ')}: no included pool matches. Check target filters or include target pools for all events.`, `${unmatched.map(shock => shock.label || shock.id).join('、')}：対象枠が下書きにありません。条件を確認するか、全イベントの対象枠を下書きに追加してください。`));
        normalizeDemandShocks(next.demandShocks, next.pools, next.durationMinutes);
      }
      error();
      const currentPoolIds = new Set(r.draft.pools.map(pool => pool.id));
      const addedPools = next.pools.filter(pool => !currentPoolIds.has(pool.id));
      editDraft(draft => {
        draft.demandShocks = next.demandShocks;
        const existing = new Set(draft.pools.map(pool => pool.id));
        for (const pool of addedPools) if (!existing.has(pool.id)) draft.pools.push(pool);
      });
      return true;
    } catch (issue) { view.selectedId = previousSelectedId; error(issue.message); return false; }
  }
  function createEvent(existing, member) {
    const id = nextId(existing);
    return { id, label: member ? `${tx(member)} · ${tr('需求事件', 'demand event', '需要イベント')}` : tr('新需求事件', 'New demand event', '新しい需要イベント'),
      enabled: true, start: 0, end: config.durationMinutes, multiplier: 1, mode: 'growth', spreadToGroups: false,
      occurredAt: null, targets: { memberIds: member ? [member] : [], poolIds: member ? [] : [r.selectedPool && canonical.some(pool => pool.id === r.selectedPool) ? r.selectedPool : canonical[0]?.id].filter(Boolean), groupIds: [], prizeIds: [], venues: [] },
      source: { evidenceStatus: 'assumption', url: '', title: '', published: null, notes: '' } };
  }
  function choose(id) {
    const previous = view.selectedId;
    view.selectedId = id;
    if (formChanged() && r.advancedText == null) {
      if (!commit()) view.selectedId = previous;
      else save();
    } else {
      save();
      renderDemandShocks(host, { runtime: r, event, locale, label, save, editDraft, onApply, assumptions });
    }
  }
  host.querySelector('#ws-panel').addEventListener('toggle', event => {
    if (view.open === event.currentTarget.open) return;
    if (!event.currentTarget.open && formChanged() && r.advancedText == null && !commit()) { event.currentTarget.open = true; return; }
    view.open = event.currentTarget.open;
    r.shockView = view;
    save();
    renderDemandShocks(host, { runtime: r, event: eventData, locale, label, save, editDraft, onApply, assumptions });
  });
  // Keep the campaign separate from DOM event variables in toggle handlers.
  const eventData = event;
  const captureChanged = () => formChanged() ? capture() : undefined;
  r.captureShockDraft = () => { const next = captureChanged(); if (next !== undefined) r.draft.demandShocks = next; };
  if (!view.open) return { capture: captureChanged };
  host.querySelector('#ws-add').onclick = () => commit(next => {
    const shock = createEvent(next.demandShocks);
    next.demandShocks.push(shock); view.selectedId = shock.id;
  });
  host.querySelector('#ws-add-members').onclick = () => commit(next => {
    let first = '';
    for (const member of members) {
      const shock = createEvent(next.demandShocks, member); next.demandShocks.push(shock); first ||= shock.id;
    }
    if (first) view.selectedId = first;
  });
  if (host.querySelector('#ws-include-all-pools')) host.querySelector('#ws-include-all-pools').onclick = () => commit(next => {
    const existing = new Set(next.pools.map(pool => pool.id));
    for (const pool of canonical) if (!existing.has(pool.id) && next.demandShocks.some(shock => matches(shock, pool))) next.pools.push(poolWaveConfig(event, pool, assumptions, next.durationMinutes));
  });
  for (const button of host.querySelectorAll('[data-select-shock]')) button.onclick = () => choose(button.dataset.selectShock);
  if (host.querySelector('#ws-event-select')) host.querySelector('#ws-event-select').onchange = event => choose(event.target.value);
  if (selectedEvent) {
    host.querySelector('#ws-save-draft').onclick = () => commit();
    host.querySelector('#ws-duplicate').onclick = () => commit(next => {
      const original = next.demandShocks.find(shock => shock.id === selectedId);
      const duplicate = { ...clone(original), id: nextId(next.demandShocks), label: `${original.label || original.id} · ${tr('副本', 'copy', 'コピー')}`.slice(0, 400) };
      next.demandShocks.push(duplicate); view.selectedId = duplicate.id;
    });
    host.querySelector('#ws-remove').onclick = () => commit(next => {
      next.demandShocks = next.demandShocks.filter(shock => shock.id !== selectedId);
      view.selectedId = next.demandShocks[0]?.id || '';
    });
    host.querySelector('#ws-include-pools').onclick = () => commit(next => {
      const shock = next.demandShocks.find(item => item.id === selectedId);
      const existing = new Set(next.pools.map(pool => pool.id));
      for (const pool of canonical) if (matches(shock, pool) && !existing.has(pool.id)) next.pools.push(poolWaveConfig(event, pool, assumptions, next.durationMinutes));
    });
    for (const button of host.querySelectorAll('[data-clear-target]')) button.onclick = () => {
      const target = host.querySelector('#ws-target-' + button.dataset.clearTarget);
      for (const option of target.options) option.selected = false;
      refreshMatches(); pending();
    };
    function pending() {
      error();
      host.querySelector('#ws-status').textContent = tr('当前事件有待保存的编辑；切换事件、保存草稿或应用时会一并记录。', 'This event has pending edits. They are captured when switching events, saving the draft or applying.', 'このイベントに未保存の編集があります。イベント切替、下書き保存、または適用時に記録されます。');
    }
    for (const input of host.querySelectorAll('.ws-editor input, .ws-editor select, .ws-editor textarea')) {
      input.addEventListener('input', () => { pending(); refreshMatches(); });
      input.addEventListener('change', () => { pending(); refreshMatches(); });
    }
    refreshMatches();
  }
  host.querySelector('#ws-apply').onclick = () => {
    // Full JSON is authoritative when pending; the parent's Apply validates that document.
    // An untouched (or stale) card must never overwrite its demandShocks or pools.
    if (r.advancedText !== null && r.advancedText !== undefined) { onApply?.(); return; }
    if (commit(() => {}, { validate: true })) onApply?.();
  };
  return { capture: captureChanged };
}
