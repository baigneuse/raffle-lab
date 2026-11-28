/** Presentation for immutable manual-draw snapshots and isolated timing experiments. */
import { randomSeed } from './engine.js';
import { recentActivityTable } from './wave-recent-ui.js';
import { replayWave } from './wave-engine.js';
import { analyzeManualTrace, captureTimingSnapshot } from './wave-trace-analysis.js';

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clone = value => JSON.parse(JSON.stringify(value));
const palette = ['#7956c8','#2f948b','#be7752','#537eb7','#ac5b88','#75964e'];
const timeOf = row => row.timestamp || `${row.minute ?? 0} min`;
const range = (value, pct) => value ? `${pct(value.min)} – ${pct(value.max)}` : '—';

export function normalizeTraceSettings(raw, event) {
  if (!raw || typeof raw !== 'object') return undefined;
  let snapshot = null;
  if (raw.snapshot) {
    const candidate = raw.snapshot;
    const known = new Set(event.pools.map(pool => pool.id));
    if (candidate.version !== 1 || candidate.eventId !== event.id ||
        !candidate.state?.config?.pools?.every(pool => known.has(pool.id)) ||
        !candidate.state.config.pools.some(pool => pool.id === candidate.poolId) ||
        !replayWave(candidate.state).valid) throw Error('Invalid saved timing snapshot.');
    snapshot = clone(candidate);
  }
  return {
    open: raw.open === true,
    metric: ['probability','available','unreleased','otherWins'].includes(raw.metric) ? raw.metric : 'probability',
    page: Number.isInteger(raw.page) && raw.page >= 0 ? raw.page : 0,
    selected: Number.isInteger(raw.selected) ? raw.selected : null,
    snapshot,
    trials: Number.isInteger(raw.trials) && raw.trials >= 1 && raw.trials <= 10000 ? raw.trials : 100,
    seed: typeof raw.seed === 'string' && raw.seed.length <= 100 ? raw.seed : 'timing-comparison',
  };
}
const snapshotTime = state => {
  const time = new Date(Date.parse(state.config.startDateTime + 'Z') + (state.nowSeconds ?? state.now * 60) * 1000);
  if (!Number.isFinite(time.valueOf())) return `t+${state.nowSeconds ?? state.now * 60}s`;
  const offset = state.config.utcOffsetMinutes;
  const zone = `${offset >= 0 ? '+' : '-'}${String(Math.floor(Math.abs(offset) / 60)).padStart(2,'0')}:${String(Math.abs(offset) % 60).padStart(2,'0')}`;
  return `${time.toISOString().slice(0,19)}${zone}`;
};

export function renderWaveTrace(host, { runtime: r, event, locale, label, save, notify, download }) {
  r.trace ||= { open: false, metric: 'probability', page: 0, selected: null, snapshot: null, trials: 100, seed: 'timing-comparison' };
  const view = r.trace;
  const tr = (zh, en, ja) => locale === 'ja' ? ja : locale === 'en' ? en : zh;
  const num = n => new Intl.NumberFormat(locale === 'zh' ? 'zh-CN' : locale === 'ja' ? 'ja-JP' : 'en-US', { maximumFractionDigits: 3 }).format(n ?? 0);
  const pct = n => n === null || n === undefined ? '—' : new Intl.NumberFormat(locale === 'zh' ? 'zh-CN' : locale === 'ja' ? 'ja-JP' : 'en-US', { style: 'percent', maximumFractionDigits: 3 }).format(n);
  let analysis, records=[], pageCount=1, rows=[];
  function readAnalysis() {
    analysis=analyzeManualTrace(r.session);records=analysis.records;
    pageCount=Math.max(1,Math.ceil(records.length/200));
    view.page=Math.max(0,Math.min(view.page || 0,pageCount-1));
    const end=records.length-view.page*200;
    rows=records.slice(Math.max(0,end-200),end);
  }
  const known = id => r.session.config.pools.find(p => p.id === id) || { id, label: id };
  const displayPool = row => {
    const canonical = event.pools.find(pool => pool.id === row.poolId);
    const originalLabel = canonical ? `${canonical.prizeName} · ${canonical.member} · ${canonical.venue}` : null;
    return !row.poolLabel || row.poolLabel === originalLabel ? label(known(row.poolId)) : row.poolLabel;
  };
  const metricLabel = id => ({ probability: tr('本次判定概率', 'Effective probability for this entry', 'この応募の判定確率'), available: tr('抽选前可用名额', 'Available inventory before entry', '応募前の利用可能枠'), unreleased: tr('抽选前待释放名额', 'Unreleased inventory before entry', '応募前の未解放枠'), otherWins: tr('其他参与者累计中奖', 'Cumulative wins by other participants', '他の参加者の累計当選') })[id];
  const strategyLabel = id => ({ instant: tr('同一时刻连续抽', 'Same-time burst', '同時刻に連続応募'), 'ten-seconds': tr('每张间隔 10 秒', '10 seconds per entry', '1回ごとに10秒'), minute: tr('每张间隔 1 分钟', '1 minute per entry', '1回ごとに1分'), 'wait-thirty': tr('等待 30 分钟后连抽', 'Wait 30 minutes, then burst', '30分待って連続応募') })[id] || id;
  function metricValue(row) {
    if (view.metric === 'probability') return row.model === 'C' ? null : row.effectiveP;
    if (!row.hasTrace) return null;
    return view.metric === 'otherWins' ? row.background?.wins : row.before?.[view.metric];
  }
  function plot() {
    if (!rows.length) return `<p class="wave-empty">${tr('点击応募后，这里会显示每一张实际使用的参数。', 'Submit an entry to see the parameters actually used for each ticket.', '応募すると、各回で実際に使用したパラメータを表示します。')}</p>`;
    const values = rows.map(metricValue).filter(v => typeof v === 'number' && Number.isFinite(v));
    if (!values.length) return `<p class="wave-note">${tr('这些记录没有此概率或完整快照。序号模型按累计応募位置判定，不显示伪造的概率。', 'These records have no probability parameter or complete snapshot for this metric. The position model uses entry indices, not a probability.', 'この指標に該当する確率または完全な記録がありません。番号モデルは累計応募番号で判定し、確率を表示しません。')}</p>`;
    const max = Math.max(...values, view.metric === 'probability' ? .01 : 1);
    const x = index => 55 + (index - rows[0].index) / Math.max(1, rows.at(-1).index - rows[0].index) * 665;
    const y = value => 200 - value / max * 160;
    const groups = [...new Set(rows.map(row => row.poolId))];
    return `<div class="wave-trace-chart-wrap"><svg id="wave-trace-chart" class="wave-trace-chart" viewBox="0 0 750 260" role="img" aria-label="${esc(metricLabel(view.metric))}"><line x1="55" y1="200" x2="720" y2="200" stroke="#dacfea"/><line x1="55" y1="40" x2="55" y2="200" stroke="#dacfea"/><text x="50" y="35" text-anchor="end">${esc(view.metric === 'probability' ? pct(max) : num(max))}</text><text x="45" y="204" text-anchor="end">0</text>${groups.map((poolId, gi) => {
      const points = rows.filter(row => row.poolId === poolId && typeof metricValue(row) === 'number');
      const path = points.map((row, i) => `${i ? 'L' : 'M'}${x(row.index)},${y(metricValue(row))}`).join(' ');
      return `<path data-trace-pool="${esc(poolId)}" d="${path}" fill="none" stroke="${palette[gi % palette.length]}" stroke-width="2"/>${points.map(row => `<circle data-trace-index="${row.index}" data-trace-value="${metricValue(row)}" cx="${x(row.index)}" cy="${y(metricValue(row))}" r="${row.outcome ? 4.5 : 2.5}" fill="${row.outcome ? '#278466' : palette[gi % palette.length]}" stroke="${row.outcome ? '#fff' : 'none'}"><title>${esc(`#${row.index} · ${timeOf(row)} · ${displayPool(row)} · ${row.outcome ? tr('当选','Won','当選') : tr('落选','Not selected','落選')} · ${view.metric === 'probability' ? pct(metricValue(row)) : num(metricValue(row))}`)}</title></circle>`).join('')}`;
    }).join('')}<text x="55" y="223">#${rows[0].index}</text><text x="720" y="223" text-anchor="end">#${rows.at(-1).index}</text><text x="390" y="249" text-anchor="middle">${tr('本人全局抽选序号（各奖池独立连线；绿色大点为当选）','Your global entry number (separate pool lines; green markers are wins)','自分の通算応募番号（枠ごとの線・緑の大きな点は当選）')}</text></svg></div><div class="wave-legend">${groups.map((id, i) => `<span><i style="background:${palette[i % palette.length]}"></i>${esc(displayPool(rows.find(row => row.poolId === id)))}</span>`).join('')}</div>`;
  }
  function explanation() {
    const a = analysis;
    if (!a.tickets) return '';
    const first = a.firstWin === null ? tr('本轮尚未中奖', 'No win in this run yet', 'この実験ではまだ当選なし') : tr(`第 ${a.firstWin} 张首次中奖`, `First win at entry ${a.firstWin}`, `${a.firstWin}回目に初当選`);
    return `<section class="wave-note" id="wave-trace-explanation"><h3>${esc(first)}</h3><p>${tr('本轮已发生的事实', 'What happened in this run', 'この実験で実際に起きたこと')}：${num(a.tickets)} ${tr('张', 'tickets', '回')} · ${num(a.wins)} ${tr('中', 'wins', '当選')} / ${num(a.losses)} ${tr('落', 'losses', '落選')}。</p><ul><li>${tr('本轮实际判定概率范围', 'Effective probability range', '実際の判定確率の範囲')}：${range(a.probabilityRange, pct)}；${tr('变化次数', 'changes', '変化回数')} ${num(a.probabilityChanges)}。</li><li>${tr('首次中奖前', 'Before the first win', '初当選まで')} ${num(a.beforeFirstWin.tickets)} ${tr('张的概率范围', 'tickets: probability range', '回の確率範囲')}：${range(a.beforeFirstWin.probabilityRange, pct)}；${tr('变化次数', 'changes', '変化回数')} ${num(a.beforeFirstWin.probabilityChanges)}。</li><li>${tr('応募时没有可用名额的张数', 'Entries with no available inventory', '応募時に利用可能枠がなかった回数')}：${num(a.inventory.depletedDraws)}；${tr('本人中奖后可用名额归零次数','Times your win emptied available inventory','自分の当選で利用可能枠が0になった回数')}：${num(a.inventory.exhaustedAfterDraws)}；${tr('记录间释放名额', 'Inventory released between recorded entries', '記録間に解放された枠')}：${num(a.inventory.releasedBetweenDraws)}。</li><li>${tr('首张之前其他参与者已中奖', 'Other wins before your first entry', '最初の応募前の他参加者の当選')}：${num(a.inventory.otherWinsAtFirstDraw)}；${tr('逐张记录之间其他参与者新增中奖', 'Additional other wins between recorded entries', '応募記録間に増えた他参加者の当選')}：${num(a.inventory.otherWinsBetweenDraws)}。</li></ul>${!a.complete ? `<p>${tr('包含旧版记录，部分抽前名额和判定依据未知；不会用当前参数补填。', 'Some legacy records lack inventory or decision snapshots; current parameters are never used to fill them.', '旧版の一部記録には応募前の枠数や判定根拠がありません。現在の設定で補完しません。')}</p>` : ''}${a.analytic?.eligible ? `<p id="wave-trace-analytic">${tr('独立固定概率且库存充足：', 'Independent fixed probability with sufficient inventory:', '独立・固定確率かつ十分な枠：')} p=${pct(a.analytic.p)}，${tr('连续落选', 'consecutive losses', '連続落選')} ${num(a.analytic.losses)} ${tr('张的概率', 'tickets probability', '回の確率')} = ${pct(a.analytic.allLossesProbability)}${a.firstWin !== null ? `；${tr('恰好该张首次中奖', 'first win exactly at that entry', 'ちょうどその回に初当選')} = ${pct(a.analytic.exactFirstWinProbability)}` : ''}。</p>` : `<p>${tr('这一轮涉及时变参数、共享名额或序号判定，需按实际机制重复模拟估计常见程度。', 'Time-varying parameters, shared inventory, or index decisions require mechanism-faithful reruns to estimate frequency.', '時変パラメータ・共有枠・番号判定などを含むため、実際の仕組みで反復して頻度を推定します。')}</p>`}<p class="wave-subtle">${tr('参数或名额发生了变化，可能影响结果分布；单次记录不能确定“第几张才中”的因果原因。跨奖池切换也可能改变概率，图表按奖池分别连线。', 'Parameter and inventory changes may affect the distribution; one run cannot establish why a particular ticket won. Switching pools can also change probability; each pool has its own line.', '設定や残枠の変化は分布に影響し得ますが、1回の実験で特定の応募が当選した原因を確定できません。枠の切替も確率を変え得るため、線は枠別です。')}</p></section>`;
  }
  function recordDetails() {
    const record = records.find(row => row.index === Number(view.selected));
    if (!record) return '';
    const d = record.decision;
    const before = record.before, after = record.after;
    const policy = record.memberPolicy;
    const ruleList = ids => esc(ids?.length ? ids.join(', ') : tr('无', 'None', 'なし'));
    const memberDetails = policy ? `<dt>${tr('本张成员规则：基础概率 × 倍率', 'Member policy for this entry: base p × multiplier', 'この応募のメンバー規則：基礎確率 × 倍率')}</dt><dd data-trace-member-probability>${record.model === 'C' ? tr('不适用（序号判定）', 'Not applicable (position rule)', '対象外（番号判定）') : `${pct(policy.baseProbability)} × ${num(policy.multiplier)}`}</dd><dt>${tr('本张命中的概率规则', 'Probability rules matched for this entry', 'この応募に適用された確率規則')}</dt><dd data-trace-member-rules>${ruleList(policy.ruleIds)}</dd><dt>${tr('当时的释放窗口 / 滚动规则', 'Release windows / carried rules at the decision time', '判定時の解放窓 / 繰越規則')}</dt><dd>${ruleList(policy.activeReleaseRuleIds)} / ${ruleList(policy.carriedReleaseRuleIds)}</dd><dt>${tr('当时中奖后的报告概率', 'Reporting probability after a win at that time', 'その時点の当選後報告確率')}</dt><dd>${pct(policy.reportProbability)}</dd>` : '';
    return `<section class="wave-trace-detail" id="wave-trace-detail"><h3>${tr('第', 'Entry', '第')} ${record.index} ${tr('张 · 判定时快照', '· decision-time snapshot', '回 · 判定時の記録')}</h3><dl><dt>${tr('模拟时间', 'Simulation time', 'シミュレーション時刻')}</dt><dd>${esc(timeOf(record))}</dd><dt>${tr('活动 / 奖池', 'Event / pool', 'イベント / 枠')}</dt><dd>${esc(record.eventLabel || record.eventId || tr('旧记录未保存', 'Not saved in legacy record', '旧記録には未保存'))}<br>${esc(displayPool(record))}</dd><dt>${tr('机制 / 参数版本', 'Model / parameter version', 'モデル / 設定バージョン')}</dt><dd>${esc(record.model || '—')} / ${esc(record.parameterVersion || '—')} · engine ${record.engineVersion ?? '—'}</dd><dt>${tr('配置概率 / 本次判定概率', 'Configured / effective probability', '設定確率 / この応募の判定確率')}</dt><dd>${record.model === 'C' ? tr('不适用：按累计応募序号判定', 'Not applicable: cumulative entry position', '対象外：累計応募番号で判定') : `${pct(record.configuredP)} / ${pct(record.effectiveP)}`}</dd>${memberDetails}<dt>${tr('抽前 → 抽后：可用 / 待释放 / 已中奖', 'Before → after: available / unreleased / awarded', '応募前 → 後：利用可能 / 未解放 / 当選済み')}</dt><dd>${before && after ? `${before.available} / ${before.unreleased} / ${before.wins} → ${after.available} / ${after.unreleased} / ${after.wins}` : tr('旧记录未保存', 'Not saved in legacy record', '旧記録には未保存')}</dd><dt>${tr('本次之前本人累计', 'Your totals before this entry', 'この応募までの自分の累計')}</dt><dd>${record.priorManual ? `${record.priorManual.count} ${tr('抽', 'entries', '応募')} · ${record.priorManual.wins} ${tr('中', 'wins', '当選')} / ${record.priorManual.losses} ${tr('落', 'losses', '落選')}` : '—'}</dd><dt>${tr('实际判定依据', 'Actual decision basis', '実際の判定根拠')}</dt><dd>${d ? d.kind === 'position' ? `${tr('奖池累计応募序号', 'Pool entry index', '枠の累計応募番号')} ${d.entryIndex} · ${tr('命中预设位置', 'Matched preset position', '指定当選番号と一致')}：${d.matched ? tr('是','Yes','はい') : tr('否','No','いいえ')} · ${tr('有可用名额', 'Inventory eligible', '利用可能枠あり')}：${d.inventoryEligible ? tr('是','Yes','はい') : tr('否','No','いいえ')}` : `u=${esc(d.random)} · RNG ${esc(d.rngBefore)} → ${esc(d.rngAfter)}` : tr('旧记录未保存完整依据', 'Complete basis absent in legacy record', '旧記録には完全な根拠なし')}</dd><dt>${tr('结果', 'Outcome', '結果')}</dt><dd>${record.outcome ? tr('当选','Won','当選') : tr('落选','Not selected','落選')}</dd></dl><details class="wave-recent-history"><summary>${tr('本张之前的 5／15／30 分钟','The 5 / 15 / 30 minutes before this ticket','この応募前の5・15・30分')}</summary>${recentActivityTable(record.recentActivity,locale)}</details><details><summary>${tr('完整原始快照 JSON', 'Complete raw snapshot JSON', '記録の完全なJSON')}</summary><pre>${esc(JSON.stringify(record, null, 2))}</pre></details></section>`;
  }
  function history() {
    return `<div class="wave-heading-row"><div class="wave-field"><label for="wave-trace-metric">${tr('曲线指标', 'Chart metric', 'グラフ指標')}</label><select id="wave-trace-metric">${['probability','available','unreleased','otherWins'].map(id => `<option value="${id}" ${view.metric === id ? 'selected' : ''}>${metricLabel(id)}</option>`).join('')}</select></div><p>${tr('显示全局抽序号', 'Showing global entry indices', '表示する通算応募番号')} ${rows[0]?.index ?? 0}–${rows.at(-1)?.index ?? 0} / ${r.session.manual.count}</p></div>${plot()}<div class="wave-actions"><button id="wave-trace-older" class="secondary" ${view.page >= pageCount - 1 ? 'disabled' : ''}>${tr('前 200 张', 'Earlier 200 tickets', '前の200回')}</button><button id="wave-trace-newer" class="secondary" ${view.page <= 0 ? 'disabled' : ''}>${tr('后 200 张', 'Later 200 tickets', '後の200回')}</button><button id="wave-trace-export" class="secondary">${tr('导出全部逐张快照', 'Export all entry snapshots', '全応募の記録を出力')}</button></div><div class="table-wrap wave-chart-table"><table id="wave-trace-table"><thead><tr>${[tr('第几抽','Entry','応募番号'),tr('模拟时间','Simulation time','模擬時刻'),tr('奖池','Pool','枠'),tr('判定概率','Effective p','判定確率'),tr('抽前可用 / 待释放','Before: available / unreleased','応募前：利用可能 / 未解放'),tr('其他累计中奖','Other cumulative wins','他参加者の累計当選'),tr('结果 / 依据','Outcome / basis','結果 / 根拠')].map(x => `<th>${x}</th>`).join('')}</tr></thead><tbody>${rows.map(row => `<tr data-trace-row="${row.index}"><td>${row.index}</td><td>${esc(timeOf(row))}</td><td>${esc(displayPool(row))}</td><td data-trace-p="${row.index}">${row.model === 'C' ? '—' : pct(row.effectiveP)}</td><td>${row.before ? `${row.before.available} / ${row.before.unreleased}` : '—'}</td><td>${row.background?.wins ?? '—'}</td><td><button class="text-button" data-trace-detail="${row.index}">${row.outcome ? tr('当选','Won','当選') : tr('落选','Not selected','落選')} · ${tr('详情','Details','詳細')}</button></td></tr>`).join('')}</tbody></table></div>${recordDetails()}`;
  }
  function timingResults() {
    const result = r.traceResult;
    if (!result) return '';
    return `<section id="wave-timing-results"><p>${tr('来源快照', 'Source snapshot', '比較元の記録')} ${esc(result.snapshotId)} · ${tr('模型','Model','モデル')} ${esc(result.model || '—')} · seed ${esc(result.seed)} · ${num(result.trials)} ${tr('次配对实验', 'paired trials', '対の反復')}</p><div class="table-wrap"><table><thead><tr>${[tr('时间策略','Timing strategy','時間戦略'),tr('至少中一次 / 95%区间','Any win / 95% interval','1回以上当選 / 95%区間'),tr('首次中奖（首轮）','First win (first trial)','初当選（最初の試行）'),tr('平均中奖 / 用券','Mean wins / tickets','平均当選 / 使用枚数'),tr('名额消耗 / 其他参与者','Inventory consumed / by others','消費枠 / 他参加者'),tr('判定概率范围','Effective probability range','判定確率の範囲')].map(x=>`<th>${x}</th>`).join('')}</tr></thead><tbody>${result.strategies.map(strategy => { const a = strategy.aggregate, first = strategy.runs?.[0]; return `<tr data-timing-strategy="${esc(strategy.id)}"><td>${strategyLabel(strategy.id)}</td><td>${pct(a.atLeastOneProbability)}<br>${pct(a.interval?.low)}–${pct(a.interval?.high)}</td><td>${first?.firstWin ?? tr('未中奖','No win','未当選')}</td><td>${num(a.meanWins)} / ${num(a.meanTickets)}</td><td>${num(a.meanInventoryConsumed)} / ${num(a.meanOtherWins)}</td><td>${range(a.probabilityRange,pct)}</td></tr>`; }).join('')}</tbody></table></div><p class="wave-subtle">${tr('首轮展示一次具体结果；总体中奖率及区间来自全部重复试验。券数不足表示已到模拟结束，不会虚构剩余抽选。名额消耗包括本人及其他参与者；过期额度与中奖消耗分别保存在原始结果中。', 'The first trial is one specific outcome; rates and intervals use all repeated trials. Fewer tickets means the simulation horizon was reached. Inventory consumption includes you and others; expiration and winning consumption are retained separately in raw results.', '最初の試行は個別結果で、割合と区間には全反復を使います。使用枚数の不足は期間終了によるものです。枠消費には自分と他参加者を含み、失効と当選消費は生データで区別します。')}</p>${result.pairedDifferences?.length ? `<h3>${tr('相对同刻连抽的中奖概率差', 'Win-probability difference versus same-time burst', '同時刻連続応募との当選率差')}</h3><ul>${result.pairedDifferences.map(d => `<li>${strategyLabel(d.strategyId)}：${pct(d.meanDifference)} · 95% ${tr('区间','interval','区間')} ${pct(d.interval.low)}–${pct(d.interval.high)}${!d.comparable ? ` · ${tr('券数不一致，不能确认策略差异','Ticket counts differ; strategy differences cannot be established','枚数が異なるため、戦略間の差を確認できません')}` : !d.differenceDetected ? ` · ${tr('尚不能确认存在差异','A difference is not established','差を確認できません')}` : ` · ${tr('在这些假设下检测到差异','A difference is detected under these assumptions','この仮定の下で差が検出されました')}`}</li>`).join('')}</ul>` : ''}<details><summary>${tr('各策略首次中奖分布及首轮明细','First-win distributions and first-trial detail','各戦略の初当選分布と最初の試行の詳細')}</summary><pre>${esc(JSON.stringify(result.strategies.map(s => ({strategy:strategyLabel(s.id), firstTrial:s.runs?.[0], firstWinDistribution:s.aggregate.firstWinDistribution, noWinCount:s.aggregate.noWinCount, censoredCount:s.aggregate.censoredCount})),null,2))}</pre></details></section>`;
  }
  function frequencyResult() {
    const result = r.traceRarity;
    if (!result) return '';
    return `<div class="wave-note" id="wave-rarity-result"><p>${tr('本轮重跑估计（依据', 'Rerun estimate (based on', '再実行による推定（')} ${num(r.traceRarityCount)} ${tr('张时保存的动作记录）','recorded entries)','回時点の操作記録）')} · ${num(result.trials)} ${tr('次', 'trials', '反復')} · seed ${esc(result.seed)}</p><p>${tr('至少连续落选', 'At least consecutive losses', '少なくとも連続落選')} ${num(result.thresholdLosses)}：${pct(result.tailProbability)} · 95% ${pct(result.tailInterval?.low)}–${pct(result.tailInterval?.high)}</p>${result.observedFirstWin !== null ? `<p>${tr('恰好在该张首次中奖的频率', 'Frequency of first win exactly at the observed entry', '観測と同じ回に初当選する頻度')}：${pct(result.exactFirstWinProbability)} · 95% ${pct(result.exactFirstWinInterval?.low)}–${pct(result.exactFirstWinInterval?.high)}</p>` : ''}<p class="wave-subtle">${tr('按本轮实际操作时间与机制重新模拟，保留共享名额竞争。结果是给定假设下的频率，不是对真实平台的因果结论。', 'Reruns use this run’s action times and mechanism, including shared-inventory competition. Frequencies are conditional on the assumptions, not causal findings about a real platform.', '実際の操作時刻と仕組みで共有枠の競合を含めて再実行します。仮定の下での頻度であり、実際のサービスの因果結論ではありません。')}</p></div>`;
  }
  function comparison() {
    const snapshot = view.snapshot, s = snapshot?.state;
    return `<section class="wave-trace-comparison"><h3>${tr('同一初始场景 · 时间策略对照','Same initial scene · timing comparison','同じ初期状態で時間戦略を比較')}</h3><p>${tr('先保存当前时刻的奖池与随机状态，再独立比较四种 60 张策略。保存后继续応募不会改变快照；对照保留库存、时刻及待发布事件，种子控制之后的随机事件。','Save the current inventory and random state, then compare four independent 60-ticket strategies. Continuing the live run does not change the snapshot. Comparisons retain inventory, time and pending reports; the seed controls future randomness.','現在の枠と乱数状態を保存して、4つの60枚戦略を独立に比較します。その後の応募で記録は変わりません。残枠・時刻・未投稿報告を維持し、シードは以後の乱数を制御します。')}</p><button class="secondary" id="wave-timing-capture">${snapshot ? tr('用当前场景替换快照','Replace snapshot with current scene','現在の状態で記録を更新') : tr('保存当前场景快照','Save current scene snapshot','現在の状態を保存')}</button>${snapshot ? `<p id="wave-timing-snapshot" class="wave-status">${tr('已保存','Saved','保存済み')}：${esc(snapshot.eventLabel || event.album)} · ${esc(displayPool({poolId:snapshot.poolId,poolLabel:s.config.pools.find(p=>p.id===snapshot.poolId)?.label}))}<br>${esc(snapshotTime(s))} · ${tr('模型','Model','モデル')} ${esc(s.config.model)} · engine ${s.version} · ${tr('距开始','Elapsed','開始から')} ${num(s.nowSeconds ?? s.now*60)} ${tr('秒','seconds','秒')} · seed ${esc(s.seed)}<br>${tr('快照编号','Snapshot ID','記録ID')} ${esc(snapshot.id)}</p>` : ''}<div class="wave-grid wave-trace-options"><div class="wave-field"><label for="wave-timing-trials">${tr('每种策略重复次数','Trials per strategy','戦略ごとの反復回数')}</label><input id="wave-timing-trials" type="number" min="1" max="10000" step="1" value="${view.trials}"></div><div class="wave-field"><label for="wave-timing-seed">${tr('重复实验随机种子','Repetition seed','反復実験の乱数シード')}</label><input id="wave-timing-seed" type="text" maxlength="100" value="${esc(view.seed)}"></div><button id="wave-timing-new-seed" class="secondary">${tr('换一个种子','Use a new seed','別のシードにする')}</button></div><div class="wave-actions"><button id="wave-timing-run" class="wave-primary" ${!snapshot || r.traceJob ? 'disabled' : ''}>${tr('比较四种 60 张策略','Compare four 60-ticket strategies','4つの60枚戦略を比較')}</button><button id="wave-rarity-run" class="secondary" ${!analysis.canEstimateRarity || r.traceJob ? 'disabled' : ''}>${tr('重跑本轮：估计这种结果多常见','Rerun this round: estimate frequency','この実験を再実行して頻度を推定')}</button>${r.traceJob ? `<button id="wave-timing-cancel" class="secondary">${tr('停止计算','Stop calculation','計算を停止')}</button>` : ''}</div>${r.traceProgress ? `<p role="status">${num(r.traceProgress.completed)} / ${num(r.traceProgress.total)}</p><progress max="${r.traceProgress.total || 1}" value="${r.traceProgress.completed || 0}"></progress>` : ''}${r.traceError ? `<p class="wave-error" role="alert">${esc(r.traceError)}</p>` : ''}${!analysis.canEstimateRarity && analysis.tickets ? `<p class="wave-subtle">${tr('旧记录或已有分叉缺少完整起点，无法可靠重跑整轮；可保存当前场景进行条件对照。','Legacy or forked runs lack a complete starting point for whole-run frequency estimates. Save the current scene for a conditional timing comparison.','旧記録や分岐済みの実験は完全な開始状態がないため、全体の頻度を正しく再推定できません。現在の状態を保存して条件付き比較を行えます。')}</p>` : ''}${timingResults()}${frequencyResult()}</section>`;
  }
  function content() { return `${explanation()}${history()}${comparison()}`; }
  function draw() {
    if(view.open)readAnalysis();
    host.innerHTML = `<details id="wave-trace-panel" class="panel content-panel wave-trace-panel" ${view.open ? 'open' : ''}><summary>${tr('抽选过程分析与时间对照','Entry trace and timing analysis','応募過程と時間比較の分析')} · ${num(r.session.manual.count)} ${tr('张真实记录','recorded entries','回の記録')}</summary><div class="wave-trace-content">${view.open ? content() : ''}</div></details>`;
    const panel = host.querySelector('#wave-trace-panel');
    panel.ontoggle = () => { if (panel.open === view.open) return; view.open = panel.open; save(); draw(); };
    if (!view.open) return;
    const on = (id, fn, type='click') => host.querySelector('#'+id)?.addEventListener(type, fn);
    on('wave-trace-metric', e => { view.metric=e.target.value; save(); draw(); }, 'change');
    on('wave-trace-older', () => { view.page++; save(); draw(); });
    on('wave-trace-newer', () => { view.page--; save(); draw(); });
    host.querySelectorAll('[data-trace-detail]').forEach(button => button.onclick = () => { view.selected=Number(button.dataset.traceDetail); save(); draw(); });
    on('wave-trace-export', () => download('wave-entry-traces-'+event.id+'.json', {eventId:event.id,seed:r.session.seed,records:r.session.manual.history}));
    on('wave-timing-capture', () => { if (r.traceJobType === 'timing') { r.traceJob?.terminate(); r.traceJob=null; r.traceJobType=null; r.traceProgress=null; } view.snapshot=captureTimingSnapshot(r.session,{eventId:event.id,eventLabel:event.album || event.id,poolId:r.selectedPool}); r.traceResult=null; r.traceError=''; save(); draw(); });
    const readOptions = () => { view.trials=Number(host.querySelector('#wave-timing-trials').value); view.seed=host.querySelector('#wave-timing-seed').value.trim(); save(); };
    on('wave-timing-trials', readOptions, 'change'); on('wave-timing-seed', readOptions, 'change');
    on('wave-timing-new-seed', () => { view.seed=randomSeed(); save(); draw(); });
    on('wave-timing-run', () => { readOptions(); run('timing'); });
    on('wave-rarity-run', () => { readOptions(); run('rarity'); });
    on('wave-timing-cancel', () => { r.traceJob?.terminate(); r.traceJob=null; r.traceJobType=null; r.traceProgress=null; draw(); });
  }
  function run(type) {
    if (r.traceJob) return;
    try {
      if (!Number.isInteger(view.trials) || view.trials < 1 || view.trials > 10000 || !view.seed)
        throw Error(tr('请输入 1–10000 次重复和非空种子。','Enter 1–10000 trials and a non-empty seed.','1〜10000回と空でないシードを指定してください。'));
      const worker = new Worker(new URL('./wave-timing-worker.js', import.meta.url), {type:'module'});
      const state = clone(r.session), snapshot = clone(view.snapshot);
      r.traceJob=worker; r.traceJobType=type; r.traceProgress={completed:0,total:view.trials}; r.traceError='';
      worker.onmessage = ({data}) => {
        if (r.traceJob !== worker) return;
        if (data.type === 'progress') r.traceProgress={completed:data.completed,total:data.total};
        else if (data.type === 'result') { if(type === 'timing') r.traceResult=data.result; else {r.traceRarity=data.result;r.traceRarityCount=state.manual.count;} worker.terminate();r.traceJob=null;r.traceJobType=null;r.traceProgress=null; }
        else if (data.type === 'error' || data.type === 'cancelled') {r.traceError=data.type === 'error' ? data.error : '';worker.terminate();r.traceJob=null;r.traceJobType=null;r.traceProgress=null;}
        r.traceRefresh?.();
      };
      worker.onerror = e => { if(r.traceJob!==worker)return; r.traceError=e.message || tr('实验计算失败','Experiment failed','計算に失敗しました');worker.terminate();r.traceJob=null;r.traceJobType=null;r.traceProgress=null;r.traceRefresh?.(); };
      worker.postMessage({id:randomSeed(),type,snapshot,state,options:{poolId:snapshot?.poolId || r.selectedPool,tickets:60,trials:view.trials,seed:view.seed}});
      draw();
    } catch(error) { r.traceError=error.message; draw(); }
  }
  r.traceRefresh=draw;
  draw();
  return () => { if(r.traceRefresh===draw) r.traceRefresh=null; };
}
