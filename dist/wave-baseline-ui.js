/** Permanent demand allocation editor. The demand engine owns all rate calculations. */
import { normalizeBaselineDemand, baselineDemandRates } from './wave-demand.js';
import { translateData } from './data-i18n.js';

const clone = value => JSON.parse(JSON.stringify(value));
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const unique = values => [...new Set(values.filter(Boolean))];
const field = (id, title, value, extra = '') => `<label class="wave-field">${esc(title)}<input id="${id}" type="number" min="0" max="100" step="0.1" value="${esc(value)}" ${extra}></label>`;
const select = (id, title, options, value) => `<label class="wave-field">${esc(title)}<select id="${id}">${options.map(([key,text]) => `<option value="${esc(key)}" ${key===value?'selected':''}>${esc(text)}</option>`).join('')}</select></label>`;
const canonical = value => value && typeof value==='object' && !Array.isArray(value) ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])) : value;
const stable = value => JSON.stringify(canonical(value));

export function normalizeBaselineView(raw) {
  return {open:raw?.open===true,groupsOpen:raw?.groupsOpen===true,venuesOpen:raw?.venuesOpen===true,poolsOpen:raw?.poolsOpen===true,previewOpen:raw?.previewOpen!==false};
}

export function renderBaselineDemand(host, {runtime:r, event, locale='zh', label, save=()=>{}, editDraft, onApply}) {
  r.baselineView ||= normalizeBaselineView(null);
  const view=r.baselineView;
  const tr=(zh,en,ja)=>locale==='ja'?ja:locale==='en'?en:zh;
  const tx=value=>translateData(value,locale);
  const number=value=>new Intl.NumberFormat(locale==='zh'?'zh-CN':locale==='ja'?'ja-JP':'en-US',{maximumFractionDigits:3}).format(value);
  const percent=value=>Number.isFinite(value)?new Intl.NumberFormat(locale==='zh'?'zh-CN':locale==='ja'?'ja-JP':'en-US',{style:'percent',maximumFractionDigits:2}).format(value):'—';
  const allPools=event.pools || [], active=r.draft.pools || [];
  const members=unique(allPools.flatMap(p=>p.memberIds || []));
  const groups=unique(allPools.filter(p=>p.isGroup).map(p=>p.groupId));
  const venues=unique(allPools.map(p=>p.venue));
  const namePool=pool=>label?.(pool) || pool.label || [pool.prizeName,pool.member,pool.venue].filter(Boolean).map(tx).join(' · ') || pool.id;
  const nameGroup=id=>tx(allPools.find(p=>p.groupId===id)?.member || id);
  const oldWeights=r.draft.memberWave?.behavior?.baseMemberWeights || {};
  const hasBaseline=r.draft.baselineDemand!==undefined;
  const legacy=!hasBaseline && Object.keys(oldWeights).length>0;
  // An empty selection remains editable. The neutral validation target has no
  // usable key, so it checks shape/ranges without activating dormant settings.
  const validationPools=active.length?active:[{id:'',memberIds:[],venue:'',weight:1}];
  let initial,initialError;
  try {
    initial=normalizeBaselineDemand(hasBaseline?r.draft.baselineDemand:{enabled:true,mode:'redistribute',memberWeights:clone(oldWeights),groupCombination:r.draft.memberWave?.behavior?.groupAttribution==='separate'?'none':'mean'},validationPools);
  }catch(error){initialError=error;}
  let touched=false;
  const initialSignature=stable(initial);
  const hasActiveMember=id=>active.some(p=>(p.memberIds || []).includes(id));
  const inactiveNote=tr('当前未启用关联奖池；权重保留，预览応募量为0。','No related pools are enabled. The weight is saved; preview entries are zero.','関連枠は未選択です。倍率は保持され、現在の予測応募数は0です。');
  const title=tr('成员基础需求权重 · Baseline Demand Weight','Baseline Demand Weight','メンバーの基礎応募需要 · Baseline Demand Weight');
  host.innerHTML=`<details id="wb-panel" class="panel content-panel wave-baseline-panel" ${view.open?'open':''}><summary>${title}</summary><div id="wb-content"></div></details>`;
  const panel=host.querySelector('#wb-panel');
  panel.ontoggle=()=>{if(view.open!==panel.open){view.open=panel.open;save();}if(panel.open&&!host.querySelector('#wb-enabled'))drawContent();};
  function showError(error) {
    const target=host.querySelector('#wb-error');
    const message=error?.message?.includes('baseline composed weight')?tr('成员或组合倍率 × 会场倍率不得超过100；也可以设置具体奖池覆盖值。','Member/group weight × venue weight must not exceed 100. You can also set a pool override.','メンバー／組倍率×会場倍率は100以下にしてください。枠別の上書きも設定できます。'):error?.message;
    if(target){target.hidden=!error;target.textContent=error?tr('请检查基础权重：','Check baseline weights: ','基礎倍率を確認してください：')+message:'';}
  }
  function readFields() {
    const out={enabled:host.querySelector('#wb-enabled').checked,mode:host.querySelector('#wb-mode').value,groupCombination:host.querySelector('#wb-combination').value,memberWeights:{},groupWeights:{},venueWeights:{},poolWeights:{}};
    for(const [key,ids,prefix,optional] of [['memberWeights',members,'member',false],['groupWeights',groups,'group',true],['venueWeights',venues,'venue',false],['poolWeights',allPools.map(p=>p.id),'pool',true]]) {
      ids.forEach((id,index)=>{
        const input=host.querySelector(`#wb-${prefix}-${index}`),raw=input.value.trim();
        if(optional&&raw==='')return;
        const value=Number(raw);
        if(raw===''||!Number.isFinite(value)||value<0||value>100)throw Error(tr('倍率必须是0到100之间的数字。','Multipliers must be numbers from 0 to 100.','倍率は0〜100の数値にしてください。'));
        if(optional||value!==1||Object.hasOwn(initial[key] || {},id))out[key][id]=value;
      });
      // Existing configuration can contain currently unavailable entities. Keep
      // their settings intact; the engine ignores unmatched keys.
      for(const [id,value] of Object.entries(initial[key] || {}))if(!ids.includes(id))out[key][id]=value;
    }
    const normalized=normalizeBaselineDemand(out,validationPools);
    if(active.length)baselineDemandRates({...r.draft,baselineDemand:normalized},Number(r.draft.baseEntriesPerMinute || 0));
    return normalized;
  }
  function captureDraft() {
    if(!touched||!host.querySelector('#wb-enabled'))return false;
    const value=readFields();
    if(stable(value)!==stable(r.draft.baselineDemand || initial)) {
      r.draft.baselineDemand=value;r.dirty=true;
    }
    touched=false;
    return true;
  }
  r.captureBaselineDraft=captureDraft;
  function updatePreview(value) {
    const target=host.querySelector('#wb-preview');if(!target)return;
    try {
      const baseline=value || readFields();
      if(!active.length){
        target.innerHTML=`<p id="wb-empty-preview" class="wave-note">${tr('草稿尚未启用任何奖池。可以先保存成员与会场权重；启用奖池后才计算每分钟预计応募次数。','No pools are enabled in the draft. You can save member and venue weights now; expected entries per minute are calculated after pools are enabled.','下書きに選択済みの枠がありません。メンバー・会場の倍率は先に保存できます。枠を選択すると毎分の予測応募数を計算します。')}</p>`;
        showError(null);return;
      }
      const result=baselineDemandRates({...r.draft,baselineDemand:baseline},Number(r.draft.baseEntriesPerMinute || 0));
      target.innerHTML=`<p id="wb-total">${tr('原始基础总量','Original baseline total','元の基礎応募総数')}: <strong>${number(result.originalTotalRate)}</strong> → ${tr('应用基础权重后','After baseline weights','基礎倍率の適用後')}: <strong>${number(result.totalRate)}</strong> ${tr('次／分钟','entries/min','応募／分')}</p><div class="wave-baseline-scroll" tabindex="0" role="region" aria-label="${esc(tr('各奖池基础応募量预览','Baseline entries by pool','枠別の基礎応募数予測'))}"><table><thead><tr><th>${tr('已启用奖池','Enabled pool','選択済み枠')}</th><th>${tr('原始／分钟','Original/min','元の値／分')}</th><th>${tr('有效倍率','Effective factor','有効倍率')}</th><th>${tr('基础／分钟','Baseline/min','基礎応募／分')}</th><th>${tr('份额','Share','配分')}</th><th>${tr('配置基础中奖率（不变）','Configured base win probability (unchanged)','設定済み基礎当選確率（変更なし）')}</th></tr></thead><tbody>${active.map(pool=>`<tr data-baseline-pool="${esc(pool.id)}"><th scope="row">${esc(namePool(pool))}</th><td>${number(result.originRates[pool.id])}</td><td>${number(result.multipliers[pool.id])}×</td><td data-baseline-rate="${esc(pool.id)}">${number(result.rates[pool.id])}</td><td>${percent(result.shares[pool.id])}</td><td>${percent(pool.p)}</td></tr>`).join('')}</tbody></table></div>`;
      showError(null);
    }catch(error){target.innerHTML='';showError(error);}
  }
  function commit() {
    try {
      const value=readFields();
      const changed=stable(value)!==stable(r.draft.baselineDemand || initial);
      touched=false;
      if(changed){
        if(editDraft)editDraft(draft=>{draft.baselineDemand=value;});
        else{r.draft.baselineDemand=value;r.dirty=true;save();}
      }else updatePreview(value);
      showError(null);
    }catch(error){showError(error);}
  }
  function drawContent() {
    if(initialError){
      host.querySelector('#wb-content').innerHTML=`<p id="wb-config-invalid" class="wave-note">${tr('基础需求配置暂时无效。原始草稿已保留；请在高级配置 JSON 中修正，或调整启用的奖池，然后重新应用。当前运行与历史未改变。','The baseline configuration is currently invalid. The original draft is preserved. Correct it in Advanced configuration JSON or adjust enabled pools, then apply again. The active run and history are unchanged.','基礎需要設定に不正な値があります。元の下書きは保持しています。詳細設定JSONまたは選択済みの枠を修正して再適用してください。現在の実験と履歴は変更していません。')}</p><p id="wb-error" class="wave-error" role="alert"></p>`;
      showError(initialError);return;
    }
    const groupHint=tr('留空继承成员倍率。指定组合倍率会替代成员继承值，再乘会场倍率。','Leave blank to inherit member weights. A group override replaces member inheritance, then combines with the venue weight.','空欄はメンバー倍率を継承します。組倍率を指定すると継承値を置き換え、その後に会場倍率を掛けます。');
    const poolHint=tr('留空继承。具体奖池倍率为绝对覆盖值，会同时替代成员／组合和会场倍率。原始奖池分配权重仍保留。','Leave blank to inherit. A pool override replaces both member/group and venue multipliers. The original pool allocation weight remains.','空欄は継承します。枠倍率を指定するとメンバー／組と会場の倍率を両方置き換えます。元の枠配分重みは維持します。');
    host.querySelector('#wb-content').innerHTML=`<p>${tr('长期基础需求在整个模拟期间生效，没有开始或结束时间；只改变虚拟参与者的応募分配，不改中奖概率。','Long-term baseline demand applies throughout the simulation, with no start or end time. It changes virtual entries, never the win probability.','基礎需要は開始・終了時刻を設けず、実験全体に適用します。仮想参加者の応募配分のみを変え、当選確率は変えません。')}</p>
      <p class="wave-subtle" id="wb-pool-count">${tr('当前草稿启用奖池','Pools enabled in the draft','下書きで選択済みの枠')}: <strong>${active.length} / ${allPools.length}</strong>。${tr('下方只预览这些奖池。未启用成员的倍率可以提前保存；请在“选择奖池与独立参数”中勾选关联奖池。','Only these pools are previewed below. You can save weights for inactive members; enable their pools in the pool selector.','下の予測は選択済みの枠のみです。未選択メンバーの倍率も保存できます。適用対象の枠は枠選択欄で追加してください。')}</p>
      ${legacy?`<p class="wave-note" id="wb-legacy">${tr('已读取旧 Member Wave 的基础成员权重。首次修改后迁入独立基础需求配置，并停止叠加旧基础权重；现有运行与历史保持原样，直到应用并重新开始。','Legacy Member Wave baseline weights are shown here. Your first edit migrates them into this independent configuration without applying them twice. The current run and history stay unchanged until Apply and restart.','旧Member Waveの基礎倍率を表示しています。最初の編集で独立設定へ移し、旧倍率との二重適用を停止します。適用して再開するまでは現在の実験と履歴を維持します。')}</p>`:''}
      <label class="wave-check"><input id="wb-enabled" type="checkbox" ${initial.enabled?'checked':''}>${tr('启用独立基础需求权重','Enable independent baseline weights','独立した基礎需要倍率を有効にする')}</label>
      <div class="wave-grid">${select('wb-mode',tr('总量模式','Total-volume mode','総応募数の扱い'),[['redistribute',tr('重新分配固定总量','Redistribute a fixed total','固定総数を再配分')],['growth',tr('按倍率增加／减少总量','Scale total volume up or down','倍率で総数を増減')]],initial.mode)}${select('wb-combination',tr('组合默认继承规则','Default group inheritance','組の既定継承ルール'),[['mean',tr('相关成员倍率的平均值','Mean member weight','所属メンバー倍率の平均')],['max',tr('相关成员倍率的最大值','Maximum member weight','所属メンバー倍率の最大値')],['none',tr('不继承成员倍率（1×）','Do not inherit (1×)','メンバー倍率を継承しない（1倍）')]],initial.groupCombination)}</div>
      <p class="wave-subtle">${tr('固定总量：按“原始奖池分配 × 有效倍率”统一重新分配，整体不增加。增加／减少总量：直接乘倍率，不再归一化；大于1增加，小于1减少。','Fixed total: redistribute once using original allocation × effective multiplier. Scaling: multiply directly without normalization; values above 1 increase volume and below 1 reduce it.','固定総数：元の配分×有効倍率で一度だけ再配分します。総数の増減：正規化せず直接掛けます。1超は増加、1未満は減少です。')}</p>
      <section><h3>${tr('成员长期基础倍率','Long-term member weights','メンバーの長期基礎倍率')}</h3><div class="wave-baseline-members">${members.map((id,i)=>`<div>${field('wb-member-'+i,id,initial.memberWeights[id]??1,`data-baseline-member="${esc(id)}"`)}${hasActiveMember(id)?'':`<small>${inactiveNote}</small>`}</div>`).join('')}</div></section>
      <details id="wb-groups" ${view.groupsOpen?'open':''}><summary>${tr('组合权重','Group weights','組の倍率')} · ${groups.length}</summary><p class="wave-subtle">${groupHint}</p><div class="wave-grid">${groups.map((id,i)=>field('wb-group-'+i,nameGroup(id),initial.groupWeights[id]??'',`placeholder="${esc(tr('继承','Inherit','継承'))}" data-baseline-group="${esc(id)}"`)).join('')}</div></details>
      <details id="wb-venues" ${view.venuesOpen?'open':''}><summary>${tr('会场权重','Venue weights','会場の倍率')} · ${venues.length}</summary><p class="wave-subtle">${tr('会场倍率与成员或组合倍率相乘；总有效倍率上限为100。具体奖池覆盖值优先。','Venue weights multiply member/group weights; the combined factor cannot exceed 100. A pool override takes precedence.','会場倍率はメンバー／組倍率に掛けます。有効倍率の上限は100です。枠の個別指定が優先します。')}</p><div class="wave-grid">${venues.map((id,i)=>field('wb-venue-'+i,tx(id),initial.venueWeights[id]??1,`data-baseline-venue="${esc(id)}"`)).join('')}</div></details>
      <details id="wb-pools" ${view.poolsOpen?'open':''}><summary>${tr('个人／组合的具体奖池覆盖','Individual/group pool overrides','個人／組の枠別上書き')} · ${allPools.length}</summary><p class="wave-subtle">${poolHint}</p><div class="wave-grid">${allPools.map((pool,i)=>field('wb-pool-'+i,namePool(pool),initial.poolWeights[pool.id]??'',`placeholder="${esc(tr('继承','Inherit','継承'))}" data-baseline-override="${esc(pool.id)}"`)).join('')}</div></details>
      <details id="wb-preview-section" ${view.previewOpen?'open':''}><summary>${tr('草稿预览 · 基础応募次数／分钟','Draft preview · baseline entries/min','下書き予測 · 基礎応募数／分')}</summary><p class="wave-subtle">${tr('这里只展示基础层：原始分配 → 基础权重。Demand Shock、分时人流、报告跟投在后续独立计算；完整时点的最终预计応募量请看下方需求明细。以下是期望值，实际応募按随机过程生成。','This shows the baseline layer only: original allocation → baseline weights. Demand Shock, time-varying traffic and report following are separate later layers. See the demand breakdown below for the final rate at a chosen time. These are expected rates; actual entries remain random.','ここでは元の配分→基礎倍率のみを表示します。Demand Shock、時間別の参加量、報告追随は別に計算します。指定時刻の最終応募数は下の需要内訳を確認してください。表示は期待値で、実際の応募は確率的に発生します。')}</p><div id="wb-preview"></div></details>
      <p id="wb-error" class="wave-error" role="alert" hidden></p><p class="wave-note">${tr('编辑只改变草稿。应用并重新开始后，新权重才会参与模拟；不会修改已完成记录。','Edits affect the draft only. New weights enter the simulation after Apply and restart; completed records are not rewritten.','編集は下書きのみです。適用して再開した後に新しい倍率が反映され、完了済み記録は書き換えません。')}</p><button id="wb-apply" class="wave-primary">${tr('应用配置并重新开始','Apply configuration and restart','設定を適用して再開')}</button>`;
    for(const input of host.querySelectorAll('#wb-content input,#wb-content select')) {
      input.oninput=()=>{touched=true;updatePreview();};
      input.onchange=()=>{touched=true;commit();};
    }
    for(const [id,key] of [['wb-groups','groupsOpen'],['wb-venues','venuesOpen'],['wb-pools','poolsOpen'],['wb-preview-section','previewOpen']]){
      const detail=host.querySelector('#'+id);detail.ontoggle=()=>{if(view[key]!==detail.open){view[key]=detail.open;save();}};
    }
    host.querySelector('#wb-apply').onclick=()=>{
      // A whole-configuration JSON edit has precedence over this stale form.
      // The parent owns JSON validation and application.
      if(r.advancedText!=null){onApply?.();return;}
      try {
        const value=readFields();
        // Read the whole form, including a focused value whose change event has
        // not fired yet. A no-edit Apply does not rewrite a legacy configuration.
        if(stable(value)!==initialSignature){r.draft.baselineDemand=value;r.dirty=true;touched=false;save();}
        onApply?.();
      }catch(error){showError(error);}
    };
    updatePreview(initial);
  }
  if(view.open)drawContent();
  return {captureDraft};
}
