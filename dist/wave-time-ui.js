/** Advanced follower-window and entry-time controls. The shared engine decides every ticket. */
import { randomSeed } from './engine.js';
import { normalizeResponseCurve, responseChanges } from './wave-response.js';
import { makeEntryWaveScenario, prepareEntryScenario } from './wave-entry-presets.js';

const clone = value => JSON.parse(JSON.stringify(value));
const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const input = (id,title,value,type='number',extra='') => `<label class="wave-field">${esc(title)}<input id="${id}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const select = (id,title,options,value) => `<label class="wave-field">${esc(title)}<select id="${id}">${options.map(([key,label])=>`<option value="${esc(key)}" ${String(key)===String(value)?'selected':''}>${esc(label)}</option>`).join('')}</select></label>`;
const curveTypes = ['uniform','burst-decay','delayed-peak','custom'];
const mechanisms = ['fixed-follow','release-follow','multiplier-follow'];
const entryMinutes = [5,15,30,60,90];
function defaultTimeView(config={}) {
  const curve=config.follow?.responseCurve;
  return {open:false,startDateTime:`${String(config.startDateTime || '2030-01-01').slice(0,10)}T18:00`,entryMinute:30,intervalSeconds:3,
    mechanism:'fixed-follow',durationMinutes:120,delayMinutes:0,curveType:curve?.type || 'delayed-peak',stepSeconds:curve?.stepSeconds || 60,
    halfLifeMinutes:(curve?.decayHalfLifeSeconds || 1800)/60,peakMinutes:(curve?.peakSeconds || 1800)/60,
    customPoints:JSON.stringify(curve?.points || [{offsetSeconds:0,intensity:.2},{offsetSeconds:900,intensity:1},{offsetSeconds:2700,intensity:.5},{offsetSeconds:5400,intensity:.1}],null,2),
    trials:100,seed:'entry-time-comparison'};
}
export function normalizeTimeView(raw,config={}) {
  const out=defaultTimeView(config);
  if (!raw || typeof raw!=='object' || Array.isArray(raw)) return out;
  out.open=raw.open===true;
  if (typeof raw.startDateTime==='string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw.startDateTime) && Number.isFinite(Date.parse(raw.startDateTime+'Z')))out.startDateTime=raw.startDateTime;
  if(entryMinutes.includes(raw.entryMinute))out.entryMinute=raw.entryMinute;
  if([0,3].includes(raw.intervalSeconds))out.intervalSeconds=raw.intervalSeconds;
  if(mechanisms.includes(raw.mechanism))out.mechanism=raw.mechanism;
  if(curveTypes.includes(raw.curveType))out.curveType=raw.curveType;
  for(const [key,min,max] of [['durationMinutes',1,1440],['delayMinutes',0,1440],['stepSeconds',1,86400],['halfLifeMinutes',1/60,1440],['peakMinutes',1/60,1440],['trials',1,10000]]) {
    if(typeof raw[key]==='number'&&Number.isFinite(raw[key])&&raw[key]>=min&&raw[key]<=max&&(!['durationMinutes','delayMinutes','stepSeconds','trials'].includes(key)||Number.isInteger(raw[key])))out[key]=raw[key];
  }
  if(typeof raw.customPoints==='string'&&raw.customPoints.length<=20000)out.customPoints=raw.customPoints;
  if(typeof raw.seed==='string'&&raw.seed.length>0&&raw.seed.length<=100)out.seed=raw.seed;
  return out;
}
export function stopTimeExperiment(runtime) {
  runtime.timeJob?.terminate();runtime.timeJob=null;runtime.timeJobToken=null;runtime.timeProgress=null;runtime.timePreparing=false;runtime.timePrepareToken=null;
}
export function invalidateTimeExperiment(runtime) {
  stopTimeExperiment(runtime);runtime.timeResult=null;runtime.timeResultConfig=null;runtime.timeError='';
}
export function renderWaveTimeLab(host,{runtime:r,event,locale='zh',label,assumptions={},save=()=>{},editDraft,onApplyScenario,download}) {
  r.timeView ||= normalizeTimeView(null,r.session.config);
  const view=r.timeView;
  const tr=(zh,en,ja)=>locale==='ja'?ja:locale==='en'?en:zh;
  const number=value=>typeof value==='number'&&Number.isFinite(value)?new Intl.NumberFormat(locale==='zh'?'zh-CN':locale==='ja'?'ja-JP':'en-US',{maximumFractionDigits:2}).format(value):'—';
  const percent=value=>typeof value==='number'&&Number.isFinite(value)?new Intl.NumberFormat(locale==='zh'?'zh-CN':locale==='ja'?'ja-JP':'en-US',{style:'percent',maximumFractionDigits:2}).format(value):'—';
  const names={
    'fixed-follow':tr('固定概率＋跟投','Fixed probability + following','固定確率＋追随'),
    'release-follow':tr('分时放奖＋跟投','Scheduled releases + following','時刻別解放＋追随'),
    'multiplier-follow':tr('成员概率倍率＋跟投','Member probability multiplier + following','メンバー確率倍率＋追随'),
  };
  const curveNames={uniform:tr('均匀分布','Uniform response','均等な応答'),'burst-decay':tr('立即爆发后衰减','Immediate burst then decay','即時の集中後に減衰'),'delayed-peak':tr('延迟后达到高峰','Rise to a delayed peak','遅れてピークに達する'),custom:tr('自定义时变强度','Custom time-varying intensity','時間別の強度を指定')};
  const sourceKey=`${r.session.parameterVersion || JSON.stringify(r.session.config)}:${r.selectedPool}`;
  if(r.timeSourceKey && r.timeSourceKey!==sourceKey)invalidateTimeExperiment(r);
  r.timeSourceKey=sourceKey;
  function captureFields() {
    let changed=false;
    const stringFields=[['wt-curve-type','curveType'],['wt-mechanism','mechanism'],['wt-start','startDateTime'],['wt-custom-points','customPoints'],['wt-seed','seed']];
    const numberFields=[['wt-duration','durationMinutes'],['wt-delay','delayMinutes'],['wt-step','stepSeconds'],['wt-half-life','halfLifeMinutes'],['wt-peak','peakMinutes'],['wt-entry-minute','entryMinute'],['wt-interval','intervalSeconds'],['wt-trials','trials']];
    for(const [list,numeric] of [[stringFields,false],[numberFields,true]])for(const [id,key]of list){const element=host.querySelector('#'+id);if(!element)continue;const value=numeric?Number(element.value):element.value;if(view[key]!==value){view[key]=value;changed=true;}}
    if(changed){invalidateTimeExperiment(r);save();}
  }
  function curve() {
    const duration=Number(view.durationMinutes)*60;
    const raw=view.curveType==='custom'?{type:'custom',points:JSON.parse(view.customPoints)}:
      view.curveType==='burst-decay'?{type:view.curveType,stepSeconds:Number(view.stepSeconds),decayHalfLifeSeconds:Number(view.halfLifeMinutes)*60}:
      view.curveType==='delayed-peak'?{type:view.curveType,stepSeconds:Number(view.stepSeconds),peakSeconds:Number(view.peakMinutes)*60}:{type:'uniform'};
    return normalizeResponseCurve(raw,duration);
  }
  function preview() {
    try {
      const duration=view.durationMinutes*60,points=responseChanges(curve(),duration);
      let level=0,position=0;
      const commands=['M45,150'];
      for(const point of points){
        position=45+point.offsetSeconds/duration*530;commands.push(`L${position},${150-level*105}`);level+=point.delta;commands.push(`L${position},${150-level*105}`);
      }
      commands.push('L575,150');
      return `<svg id="wt-response-chart" viewBox="0 0 620 192" role="img" aria-label="${esc(tr('单条已发布报告的预期跟投强度','Expected follow-on intensity from one published report','投稿済み報告1件による期待追随強度'))}"><line x1="45" y1="150" x2="575" y2="150" stroke="#d8cce7"/><text x="35" y="48" text-anchor="end">1</text><text x="35" y="154" text-anchor="end">0</text><path d="${commands.join(' ')}" fill="none" stroke="#7956c8" stroke-width="2.5"/><text x="45" y="175">0</text><text x="575" y="175" text-anchor="end">${number(view.durationMinutes)} ${tr('分钟','min','分')}</text></svg>`;
    }catch(error){return `<p class="wave-error" id="wt-curve-error">${esc(error.message)}</p>`;}
  }
  function responseEditor() {
    return `<section class="wave-time-section"><h3>${tr('群体跟投窗口','Follower response window','群体の追随応答時間')}</h3><p>${tr('这条曲线控制每条已发布中奖消息如何在未来一段时间带来応募。它独立于本人抽选间隔；多条消息的响应可叠加，并受已有跟投上限约束。','This curve controls how each published win report brings entries over time. It is independent of your draw interval. Responses to multiple reports can overlap, subject to the existing follow-on cap.','この曲線は、投稿された当選報告ごとに、その後どの時刻に応募が増えるかを制御します。自分の応募間隔とは独立しています。複数報告の応答は重なり、既存の追随上限が適用されます。')}</p><div class="wave-grid">${select('wt-curve-type',tr('响应曲线','Response curve','応答曲線'),curveTypes.map(id=>[id,curveNames[id]]),view.curveType)}${input('wt-duration',tr('跟投持续时间（分钟）','Response duration (minutes)','追随の継続時間（分）'),view.durationMinutes,'number','min="1" max="1440" step="1"')}${input('wt-delay',tr('看到消息后的等待（分钟）','Delay after a report (minutes)','報告後の待機時間（分）'),view.delayMinutes,'number','min="0" max="1440" step="1"')}${['burst-decay','delayed-peak'].includes(view.curveType)?input('wt-step',tr('曲线分段宽度（秒）','Curve segment width (seconds)','曲線の区間幅（秒）'),view.stepSeconds,'number','min="1" max="86400" step="1"'):''}${view.curveType==='burst-decay'?input('wt-half-life',tr('衰减半程时间（分钟）','Decay half-life (minutes)','減衰の半減時間（分）'),view.halfLifeMinutes,'number','min="0.0166667" step="0.5"'):''}${view.curveType==='delayed-peak'?input('wt-peak',tr('窗口内高峰时间（分钟）','Peak within the window (minutes)','窓内のピーク時刻（分）'),view.peakMinutes,'number','min="0.0166667" step="0.5"'):''}</div>${view.curveType==='custom'?`<label class="wave-field">${tr('分段 JSON：offsetSeconds 从响应开始计秒，intensity 为0–1','Piecewise JSON: offsetSeconds from response start; intensity 0–1','区間JSON：offsetSecondsは応答開始からの秒、intensityは0〜1')}<textarea id="wt-custom-points" rows="7" spellcheck="false">${esc(view.customPoints)}</textarea></label>`:''}${preview()}<p class="wave-subtle">${tr('图中是预期强度，不是保证到达的人数。曲线按峰值归一化；改变形状也可能改变总跟投量。实际応募继续随机生成。0分钟延迟从报告后的下一模拟秒开始。','The chart is expected intensity, not a guaranteed headcount. Curves are peak-normalized, so their total follow-on volume may differ. Actual entries remain stochastic. Zero-minute delay begins in the next simulated second after the report.','図は期待強度であり、到着人数の保証ではありません。ピークで正規化するため、形状によって総追随量も変わり得ます。実際の応募は確率的に発生します。待機0分でも報告の次の模擬秒から始まります。')}</p><button id="wt-write-draft" class="secondary">${tr('将响应曲线写入草稿','Write response curve to draft','応答曲線を下書きに反映')}</button><p class="wave-subtle">${tr('此按钮只修改草稿；使用页面上方“应用配置并重新开始”才会改变当前模拟。不会重写已完成记录。','This changes the draft only. Use Apply configuration and restart above to change the active simulation. Completed records are not rewritten.','このボタンは下書きのみ変更します。現在の実験を変えるには上の「設定を適用して開始」を使用します。完了済み記録は書き換えません。')}</p></section>`;
  }
  function scenarioOptions() {
    return {baseConfig:clone(r.session.config),startDateTime:view.startDateTime,entryMinute:view.entryMinute,
      intervalSeconds:view.intervalSeconds,mechanism:view.mechanism,responseCurve:curve(),
      followDurationMinutes:view.durationMinutes,followDelayMinutes:view.delayMinutes};
  }
  function scenario() {
    const pool=event.pools.find(p=>p.id===r.selectedPool) || r.session.config.pools.find(p=>p.id===r.selectedPool);
    if(!pool)throw Error(tr('请先选择奖池。','Select a pool first.','先に枠を選択してください。'));
    return makeEntryWaveScenario(event,pool,assumptions,scenarioOptions());
  }
  function joinExample() {
    const selectedPool=r.session.config.pools.find(p=>p.id===r.selectedPool);
    const entry=r.entryScenario;
    const consumed=entry?Math.max(0,r.session.manual.count-(entry.manualStartCount||0)):0;
    return `<section class="wave-time-section"><h3>${tr('可运行示例：报告出现后再入场','Runnable example: join after reports appear','実行例：報告が出てから参加')}</h3><p>${tr('以当前已应用参数为蓝本，从下方起点重新运行。起点放入1条明确标注的外部消息刺激，再按所选时间实际模拟其他粉丝的応募，最后停在你的入场时刻。','Using the applied parameters as a starting point, restart at the time below. One explicitly labeled external report stimulus is added at the start. Other fans are simulated up to your chosen entry time, then the clock pauses for you.','適用済み設定を元に、下の開始時刻から再実行します。開始時に仮定と明記した外部報告の刺激を1件置き、参加時刻まで他のファンの応募を実際に処理して停止します。')}</p><p class="wave-note">${tr('起始消息是实验条件，不伪造本活动已经中奖的人数或群聊报告。示例不会保证中奖；0秒连抽也会保留入场前已发生的竞争和名额消耗。','The initial report is a scenario assumption, not an invented winner or generated chat report. No win is guaranteed. A zero-second burst retains all competition and inventory consumption before your arrival.','最初の報告は実験上の仮定であり、この活動の当選者や生成報告を捏造しません。当選は保証されません。0秒連続応募でも、入場前の競合と枠の消費は残ります。')}</p><p>${tr('目标奖池','Target pool','対象枠')}：<strong>${esc(selectedPool?label(selectedPool):'—')}</strong></p><div class="wave-grid">${input('wt-start',tr('示例开始时间（模拟当地时间）','Example start (simulated local time)','例の開始時刻（模擬現地時刻）'),view.startDateTime,'datetime-local')}${select('wt-entry-minute',tr('消息出现后何时入场','Join after the initial report','最初の報告から参加まで'),entryMinutes.map(n=>[n,`${n} ${tr('分钟','minutes','分')}`]),view.entryMinute)}${select('wt-interval',tr('示例中本人的每张间隔','Your ticket interval in the example','例での自分の1枚ごとの間隔'),[[0,tr('0秒：同一时刻','0 seconds: same time','0秒：同時刻')],[3,tr('3秒','3 seconds','3秒')]],view.intervalSeconds)}${select('wt-mechanism',tr('手动示例的机制','Mechanism for the manual example','手動例の仕組み'),mechanisms.map(id=>[id,names[id]]),view.mechanism)}</div><button id="wt-enter-example" class="wave-primary" ${r.timePreparing?'disabled':''}>${r.timePreparing?tr('正在模拟入场前的応募…','Simulating entries before you join…','参加前の応募を処理中…'):tr('重新运行示例并停在入场时刻','Restart example and pause at entry','例を再実行して参加時刻で停止')}</button>${entry?`<p id="wt-entry-progress" class="wave-status">${tr('本次入场后的本人応募','Your entries since joining','今回の参加後の自分の応募')}：${number(consumed)} / ${number(entry.tickets || 60)} · ${tr('60张是比较预算，可主动停止或继续。','60 tickets is a comparison budget; you may stop or continue.','60枚は比較の予算です。途中で止めることも続けることもできます。')}</p>`:''}</section>`;
  }
  function average(runs,read) {const values=(runs||[]).map(read).filter(n=>typeof n==='number'&&Number.isFinite(n));return values.length?values.reduce((a,b)=>a+b,0)/values.length:null;}
  function results() {
    const result=r.timeResult;
    if(!result)return '';
    return `<section id="wt-results"><p>${tr('已运行结果','Completed result','実行済みの結果')} · seed ${esc(result.seed)} · ${number(result.trials)} ${tr('次重复','repetitions','回反復')} · ${number(result.intervalSeconds)} ${tr('秒／张','seconds / ticket','秒／枚')}</p><div class="table-wrap"><table><thead><tr>${[tr('机制','Mechanism','仕組み'),tr('入场时点','Entry time','参加時刻'),tr('至少中奖一次 / 95%区间','Any win / 95% interval','1回以上当選 / 95%区間'),tr('首轮首次中奖张数','First winning ticket in first run','最初の試行の初当選枚数'),tr('平均中奖 / 用券','Mean wins / tickets','平均当選 / 使用枚数'),tr('入场时可用 / 待释放','Available / unreleased at entry','参加時の利用可能 / 未解放'),tr('抽选期间他人中奖','Other wins while entering','応募中の他参加者の当選'),tr('实际判定概率范围','Effective probability range','実際の判定確率範囲')].map(name=>`<th>${esc(name)}</th>`).join('')}</tr></thead><tbody>${result.models.flatMap(model=>(model.entries||[]).map(row=>{const a=row.aggregate||{},first=row.runs?.[0],pr=a.probabilityRange;const avail=a.meanEntryAvailable??average(row.runs,r=>r.entryInventory?.available),unreleased=a.meanEntryUnreleased??average(row.runs,r=>r.entryInventory?.unreleased);return `<tr data-entry-result="${esc(model.id+':'+row.entryMinute)}"><td>${esc(names[model.id]||model.id)}</td><td>${number(row.entryMinute)} ${tr('分钟后','min later','分後')}</td><td>${percent(a.atLeastOneProbability)}<br>${percent(a.interval?.low)}–${percent(a.interval?.high)}</td><td>${first?.firstWin??tr('未中奖','No win','未当選')}</td><td>${number(a.meanWins)} / ${number(a.meanTickets)}</td><td>${number(avail)} / ${number(unreleased)}</td><td>${number(a.meanOtherWins)}</td><td>${pr?`${percent(pr.min)}–${percent(pr.max)}`:'—'}</td></tr>`;})).join('')}</tbody></table></div>${pairedResults(result)}<details><summary>${tr('各机制实际使用的参数','Parameters actually used by each mechanism','各仕組みで実際に使った設定')}</summary><pre>${esc(JSON.stringify(result.models.map(model=>({mechanism:model.id,...model.configSummary})),null,2))}</pre></details><details><summary>${tr('首次中奖位置分布','First winning position distributions','初当選の位置分布')}</summary><pre>${esc(JSON.stringify(result.models.map(model=>({mechanism:model.id,entries:model.entries.map(row=>({entryMinute:row.entryMinute,distribution:row.aggregate?.firstWinDistribution}))})),null,2))}</pre></details><p class="wave-subtle">${tr('首次中奖张数的首轮值只是一次具体结果；频率与区间来自全部重复。未中奖不会被改为保底中奖。','The first-run winning ticket is one specific outcome; frequencies and intervals use all repetitions. Losing runs are never converted into guaranteed wins.','初当選枚数の最初の試行は1つの結果です。頻度と区間は全反復から計算し、未当選を救済当選に変更しません。')}</p></section>`;
  }
  function pairedResults(result) {
    if(!result.pairedDifferences?.length)return '';
    return `<details id="wt-paired-results"><summary>${tr('入场时间是否产生稳定差异？','Do entry times produce a detectable difference?','参加時刻による差を検出できるか？')}</summary><p>${tr('比较每个入场时点与5分钟入场的“至少中一次”概率差。区间覆盖0时，本次重复实验不足以判定稳定差异；不代表两者永远相同。','Compare each entry time with joining after 5 minutes for the probability of any win. An interval including zero does not establish a stable difference in these repetitions; it does not prove equality.','各参加時刻と5分後参加の「1回以上当選」の確率差を比較します。区間に0を含む場合、この反復では安定した差を判断できません。同一であることの証明でもありません。')}</p><div class="table-wrap"><table><thead><tr><th>${tr('机制','Mechanism','仕組み')}</th><th>${tr('入场时点','Entry time','参加時刻')}</th><th>${tr('概率差 / 同时95%区间','Difference / simultaneous 95% interval','確率差 / 同時95%区間')}</th><th>${tr('区间是否排除0','Does the interval exclude zero?','区間は0を含まないか')}</th></tr></thead><tbody>${result.pairedDifferences.map(row=>`<tr><td>${esc(names[row.modelId]||row.modelId)}</td><td>${number(row.entryMinute)} / ${number(row.referenceMinute)} ${tr('分钟','minutes','分')}</td><td>${percent(row.meanDifference)}<br>${percent(row.interval?.low)}–${percent(row.interval?.high)}</td><td>${row.differenceDetected?tr('是，仅限当前假设','Yes, under these assumptions','はい・現在の仮定に限る'):tr('否','No','いいえ')}</td></tr>`).join('')}</tbody></table></div><p class="wave-subtle">${tr('使用配对种子及保守的多重比较区间。它不判断真实平台的内部机制。','Uses paired seeds and conservative intervals adjusted for multiple comparisons. It does not identify a real platform mechanism.','対のシードと多重比較を調整した保守的な区間を使います。実サービスの内部機構を特定するものではありません。')}</p></details>`;
  }
  function comparisons() {
    return `<section class="wave-time-section"><h3>${tr('五种入场时点 × 三种机制','Five entry times × three mechanisms','5つの参加時刻 × 3つの仕組み')}</h3><p>${tr('独立重跑同一示例起点，比较消息后5、15、30、60、90分钟入场，各投入60张。使用相同总名额、基准参与参数和配对种子；可用名额何时释放由各机制决定。不同机制可自然产生不同报告和后续跟投。不会消耗当前手动实验的名额。','Restart the same example independently and compare joining 5, 15, 30, 60 or 90 minutes after the report, using 60 tickets each. Total capacities, baseline participation and paired seeds are shared; each mechanism determines when inventory is available. Mechanisms may naturally produce different reports and later following. The active manual run is not consumed.','同じ例の開始状態から独立に再実行し、報告後5・15・30・60・90分に参加して各60枚を使います。総枠・基礎参加設定・対のシードを共通にし、利用可能になる時刻は各仕組みが決めます。報告とその後の追随は自然に異なり得ます。現在の手動実験の枠は消費しません。')}</p><p class="wave-subtle">${tr('比较示例将“固定概率”“分时放奖”和“成员概率倍率”分开；示例放奖比例与倍率属于可检验假设，不是对真实平台的推断。跟投改变応募量，不会自动改变固定概率。','The benchmark separates fixed probability, scheduled releases and member probability multipliers. Its release proportions and multiplier are test assumptions, not inferences about the real platform. Following changes entry volume, not fixed probability.','比較例では固定確率・時刻別解放・メンバー確率倍率を分離します。解放比率と倍率は検証用の仮定で、実サービスの推定ではありません。追随は応募量を変え、固定確率は自動で変えません。')}</p><div class="wave-grid">${input('wt-trials',tr('每种机制／入场时点的重复次数','Trials for each mechanism / entry time','各仕組み・参加時刻の反復数'),view.trials,'number','min="1" max="10000" step="1"')}${input('wt-seed',tr('实验随机种子','Experiment seed','実験の乱数シード'),view.seed,'text','maxlength="100"')}</div><div class="wave-actions"><button id="wt-run" class="wave-primary" ${r.timeJob?'disabled':''}>${tr('运行入场时间对照','Run entry-time comparison','参加時刻の比較を実行')}</button><button id="wt-new-seed" class="secondary">${tr('更换种子','New seed','別のシード')}</button>${r.timeJob?`<button id="wt-cancel" class="secondary">${tr('停止计算','Stop calculation','計算を停止')}</button>`:''}<button id="wt-export" class="secondary" ${!r.timeResult?'disabled':''}>${tr('导出时间实验','Export time experiment','時間実験を出力')}</button></div>${r.timeProgress?`<progress value="${r.timeProgress.completed}" max="${r.timeProgress.total||1}"></progress><p role="status">${number(r.timeProgress.completed)} / ${number(r.timeProgress.total)}</p>`:''}${results()}<p class="wave-note">${tr('比较的是这些假设下的模拟结果，不是哪个后台机制更可能真实。中奖报告很多，不等于你这一张的中奖概率提高。','These are simulation outcomes conditional on the assumptions, not probabilities that a backend mechanism is real. Many winning reports do not mean your next ticket has a higher probability.','比較は仮定の下でのシミュレーション結果であり、実際の仕組みの確率ではありません。当選報告が多くても、次の1枚の確率が高いとは限りません。')}</p></section>`;
  }
  function invalidate() {invalidateTimeExperiment(r);}
  function draw() {
    host.innerHTML=`<details id="wt-panel" class="panel content-panel wave-time-panel" ${view.open?'open':''}><summary>${tr('跟投响应曲线与入场时间对照','Follower response and entry-time experiments','追随応答と参加時刻の比較実験')}</summary>${view.open?`${responseEditor()}${joinExample()}${comparisons()}${r.timeError?`<p id="wt-error" class="wave-error" role="alert">${esc(r.timeError)}</p>`:''}`:''}</details>`;
    const panel=host.querySelector('#wt-panel');panel.ontoggle=()=>{if(view.open===panel.open)return;view.open=panel.open;save();draw();};
    if(!view.open)return;
    const on=(id,fn,type='change')=>host.querySelector('#'+id)?.addEventListener(type,fn);
    const update=(key,value)=>{if(view[key]!==value)invalidate();view[key]=value;save();draw();};
    for(const [id,key]of [['wt-curve-type','curveType'],['wt-mechanism','mechanism'],['wt-start','startDateTime']])on(id,e=>update(key,e.target.value));
    for(const [id,key]of [['wt-duration','durationMinutes'],['wt-delay','delayMinutes'],['wt-step','stepSeconds'],['wt-half-life','halfLifeMinutes'],['wt-peak','peakMinutes'],['wt-entry-minute','entryMinute'],['wt-interval','intervalSeconds'],['wt-trials','trials']])on(id,e=>update(key,Number(e.target.value)));
    on('wt-custom-points',e=>update('customPoints',e.target.value));on('wt-seed',e=>update('seed',e.target.value));
    on('wt-new-seed',()=>update('seed',randomSeed()),'click');
    on('wt-write-draft',()=>{
      try {captureFields();const responseCurve=curve();r.timeError='';editDraft(draft=>{draft.follow={...draft.follow,enabled:true,delayMinutes:view.delayMinutes,durationMinutes:view.durationMinutes,responseCurve};});}
      catch(error){r.timeError=error.message;draw();}
    },'click');
    on('wt-enter-example',async()=>{
      captureFields();
      const token=randomSeed();
      try {
        invalidate();r.timePreparing=true;r.timePrepareToken=token;
        const preparedScenario=scenario(),seed=view.seed;
        draw();await new Promise(resolve=>setTimeout(resolve,0));
        if(r.timePrepareToken!==token)return;
        const prepared=prepareEntryScenario(preparedScenario,seed);
        if(r.timePrepareToken!==token)return;
        r.timePreparing=false;r.timePrepareToken=null;onApplyScenario(prepared);
      }catch(error){if(r.timePrepareToken!==token)return;r.timePreparing=false;r.timePrepareToken=null;r.timeError=error.message;draw();}
    },'click');
    on('wt-run',run,'click');on('wt-cancel',()=>{stopTimeExperiment(r);draw();},'click');
    on('wt-export',()=>download('wave-entry-times-'+event.id+'.json',{eventId:event.id,config:r.timeResultConfig,result:r.timeResult}),'click');
  }
  function run() {
    try {
      captureFields();
      if(!Number.isInteger(view.trials)||view.trials<1||view.trials>10000||!view.seed)throw Error(tr('请输入1–10000次重复和非空种子。','Enter 1–10000 trials and a nonempty seed.','1〜10000回と空でないシードを指定してください。'));
      const prepared=scenario(),source=clone(prepared.config);
      const options={poolId:prepared.poolId,entryMinutes,intervalSeconds:view.intervalSeconds,tickets:60,trials:view.trials,seed:view.seed,mechanisms};
      invalidate();
      const worker=new Worker(new URL('./wave-entry-worker.js',import.meta.url),{type:'module'}),token=randomSeed();
      r.timeJob=worker;r.timeJobToken=token;r.timeProgress={completed:0,total:view.trials*entryMinutes.length*mechanisms.length};
      worker.onmessage=({data})=>{
        if(r.timeJob!==worker||r.timeJobToken!==token)return;
        if(data.type==='progress')r.timeProgress={completed:data.completed,total:data.total};
        else if(data.type==='result'){r.timeResult=data.result;r.timeResultConfig=source;stopTimeExperiment(r);}
        else if(data.type==='error'||data.type==='cancelled'){r.timeError=data.type==='error'?data.error:'';stopTimeExperiment(r);}
        r.timeRefresh?.();
      };
      worker.onerror=error=>{if(r.timeJob!==worker)return;r.timeError=error.message||tr('时间实验计算失败。','Time experiment failed.','時間実験の計算に失敗しました。');stopTimeExperiment(r);r.timeRefresh?.();};
      worker.postMessage({id:token,type:'comparison',config:source,options});save();draw();
    }catch(error){r.timeError=error.message;draw();}
  }
  r.timeRefresh=draw;
  draw();
}
