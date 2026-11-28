import { probability, randomSeed } from "./engine.js";
import { createWaveStorage } from "./wave-storage.js";
import { createWaveClock } from "./wave-clock.js";
import { recentActivityTable } from "./wave-recent-ui.js";
import { renderWaveTimeLab, normalizeTimeView, stopTimeExperiment } from "./wave-time-ui.js";
import { translateData } from "./data-i18n.js";
import {
  normalizeWaveConfig,
  createWaveRunner,
  inspectWaveRecent,
  inspectWavePool,
  inspectWaveDemand,
  createWave,
  advanceWaveSeconds,
  migrateWaveState,
  manualWaveDraw,
  replayWave,
} from "./wave-engine.js";
import {
  makeWavePreset,
  poolWaveConfig,
  applyWaveScenario,
  WAVE_SCENARIOS,
} from "./wave-presets.js";
import { estimateRequiredEntries } from "./wave-experiments.js";
import { mountObservationPanel } from "./wave-observation-ui.js";
import { aggregateObservations } from "./wave-observations.js";
import { renderWaveTrace, normalizeTraceSettings } from "./wave-trace-ui.js";
import { renderMemberConfig, renderMemberLab, renderMemberPolicy, normalizeMemberView, stopMemberExperiment } from "./wave-member-ui.js";

const runtimes = new Map(),
  colors = ["#8a60d4", "#4d9c99", "#d6906a", "#6a8fca", "#c46eaa", "#a5a24e"];
const clone = (v) => JSON.parse(JSON.stringify(v));
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const isoAt = (config, minute) => {
  const date = new Date(
    Date.parse(config.startDateTime + "Z") + minute * 60000,
  );
  return Number.isFinite(date.valueOf()) ? date.toISOString().slice(0, 16) : "";
};
const clockAt = (config, minute) => {
  const date = new Date(Date.parse(config.startDateTime + "Z") + minute * 60000);
  return Number.isFinite(date.valueOf()) ? date.toISOString().slice(0, 19).replace("T", " ") : "";
};
// Persist an explicit data schema, never DOM nodes, workers or UI callbacks.
const durableKeys = ['version','draft','session','selectedPool','metric','scenario','clickMinutes','clickSeconds','timeMode','binMinutes','experimentOptions','dirty','advancedText','draftSeed','trace','memberView','memberRuleSerial','shockEdited','timeView','entryScenario','playSpeed'];
const normalizeEntryGoal = (value, config, count) => value && typeof value === 'object' &&
  Number.isInteger(value.manualStartCount) && value.manualStartCount >= 0 && value.manualStartCount <= count &&
  Number.isInteger(value.tickets) && value.tickets > 0 && value.tickets <= 1000 &&
  Number.isFinite(value.entryMinute) && value.entryMinute >= 0 && value.entryMinute <= config.durationMinutes &&
  config.pools.some(p => p.id === value.entrySnapshot?.poolId) ? clone(value) : null;
const durableData = runtime => Object.fromEntries(durableKeys.filter(key => runtime[key] !== undefined).map(key => [key,runtime[key]]));
function restoreSavedWave(runtime, saved, event) {
  if (!saved) return;
  if (saved.version !== 1 || !saved.session || !saved.draft) throw Error('Invalid saved Wave record.');
  const known = new Set(event.pools.map(p => p.id));
  const config = normalizeWaveConfig(saved.session.config);
  if (!config.pools.every(p => known.has(p.id)) || !saved.session.actions || saved.session.actions.length > 100000 || !replayWave(saved.session).valid)
    throw Error('Saved Wave replay validation failed.');
  const session = migrateWaveState(saved.session, {eventId:event.id,eventLabel:event.album || event.id});
  let draft, trace, memberView, advancedText = saved.advancedText, dirty = saved.dirty;
  try { draft = normalizeWaveConfig(saved.draft); }
  catch { draft = clone(session.config); advancedText = saved.advancedText ?? JSON.stringify(saved.draft,null,2); dirty = true; }
  try { trace = normalizeTraceSettings(saved.trace,event); } catch { trace = undefined; }
  try { memberView = normalizeMemberView(saved.memberView,event,config.durationMinutes); }
  catch { memberView = normalizeMemberView(null,event,config.durationMinutes); }
  const seconds = Number.isInteger(saved.clickSeconds) && saved.clickSeconds >= 0 && saved.clickSeconds <= 5184000
    ? saved.clickSeconds : Number.isInteger(saved.clickMinutes) && saved.clickMinutes >= 0 && saved.clickMinutes <= 60 ? saved.clickMinutes * 60 : 60;
  Object.assign(runtime,durableData(saved),{session,draft,trace,memberView,advancedText,dirty,timeView:normalizeTimeView(saved.timeView,config),entryScenario:normalizeEntryGoal(saved.entryScenario,config,session.manual.count),
    clickSeconds:seconds,clickMinutes:seconds/60,
    timeMode:saved.timeMode === 'custom' || ![0,1,3,5,10,30,60,300].includes(seconds) ? 'custom' : String(seconds),
    selectedPool:config.pools.some(p => p.id === saved.selectedPool) ? saved.selectedPool : config.pools[0].id,
    job:null,error:'',results:null,sensitivity:null,playSpeed:[1,10,30,60,120].includes(saved.playSpeed)?saved.playSpeed:1});
}
const defaultsOptions = () => ({
  trials: 1000,
  seed: "wave-comparison",
  models: ["A", "B", "C", "D"],
  target: {
    start: 180,
    end: 270,
    minReports: 125,
    contrastRatio: 2,
    peakReportsPerMinute: 2,
  },
  manualEnabled: false,
  manualTimes: "150, 180, 270",
  manualSpacing: 0,
  sensitivityParameter: "reportProbability",
  sensitivityValues: "0.2, 0.6, 1",
});

/** A mount changes presentation only. Active workers and seeded worlds belong to the event runtime. */
export function mountWaveLab(container, context) {
  const {
    event,
    assumptions = {},
    locale = "zh",
    onNotify = () => {},
  } = context;
  let r = runtimes.get(event.id);
  if (!r) {
    const draft = { ...makeWavePreset(event, assumptions), temporal: { enabled: true } };
    r = {
      version: 1,
      draft,
      session: createWave(draft, randomSeed()),
      selectedPool: draft.pools[0].id,
      metric: "reports",
      scenario: "random",
      clickMinutes: 3 / 60,
      clickSeconds: 3,
      timeMode: "3",
      playSpeed: 1,
      binMinutes: 15,
      experimentOptions: defaultsOptions(),
      dirty: false,
      error: "",
      job: null,
      results: null,
      sensitivity: null,
      observationResult: null,
    };
    r.persistence = createWaveStorage(event.id, {onStatus: () => r.storageRefresh?.()});
    r.storageLoading = !r.persistence.ready;
    if (!r.storageLoading) {
      try { restoreSavedWave(r,r.persistence.readLocal(),event); }
      catch (e) { r.storageLoadFailed = true; r.storageRestoreError = e; }
    }
    runtimes.set(event.id, r);
  }
  r.context = context;
  r.mounted = container;
  const tr = (zh, en, ja) => (locale === "ja" ? ja : locale === "en" ? en : zh);
  const tx = (value) => translateData(value, locale);
  const num = (n) =>
    new Intl.NumberFormat(
      locale === "ja" ? "ja-JP" : locale === "en" ? "en-US" : "zh-CN",
      { maximumFractionDigits: 2 },
    ).format(n ?? 0);
  const pct = (n) =>
    n === null || n === undefined
      ? "—"
      : new Intl.NumberFormat(
          locale === "ja" ? "ja-JP" : locale === "en" ? "en-US" : "zh-CN",
          { style: "percent", maximumFractionDigits: 2 },
        ).format(n);
  const q = (s) => container.querySelector(s);
  const label = (p) => {
    const original = event.pools.find((x) => x.id === p.id);
    return original
      ? [tx(original.prizeName), tx(original.member), tx(original.venue)].join(
          " · ",
        )
      : p.label;
  };
  const notify = (s) => onNotify(s);
  const comparisonName = (m) =>
    m.scenario
      ? {
          "demand-only": tr("仅需求变化", "Demand only", "需要のみ"),
          "probability-only": tr("仅概率变化", "Probability only", "確率のみ"),
          combined: tr(
            "需求与概率叠加",
            "Demand + probability",
            "需要と確率の組合せ",
          ),
        }[m.scenario] || m.name
      : modelName(m.model);
  const modelName = (m) =>
    ({
      A: tr(
        "A · 固定概率与总名额",
        "A · Fixed probability + total cap",
        "A · 固定確率・総枠",
      ),
      B: tr("B · 定时释放名额", "B · Scheduled releases", "B · 時刻別の枠解放"),
      C: tr(
        "C · 累计応募序号",
        "C · Cumulative entry positions",
        "C · 累計応募番号",
      ),
      D: tr("D · 概率时间表", "D · Probability timetable", "D · 確率の時間表"),
    })[m] || m;
  const scenarioName = (s) =>
    ({
      traffic: tr("仅参与人数增加", "Traffic increase only", "応募数のみ増加"),
      release: tr("定时释放名额", "Scheduled quota releases", "時刻別の枠解放"),
      random: tr(
        "固定概率下的随机聚集",
        "Clustering under fixed probability",
        "固定確率でのランダムな集中",
      ),
      follow: tr(
        "跟投造成报告高峰",
        "Report-driven follow-on entries",
        "当選報告による追随応募",
      ),
      combined: tr(
        "分时放奖与跟投",
        "Quota releases + follow-on entries",
        "枠解放と追随応募",
      ),
    })[s];
  const metricName = (m) =>
    ({
      entries: tr("応募总次数", "Total entries", "応募総数"),
      wins: tr("实际中奖次数", "Actual wins", "実際の当選数"),
      rate: tr(
        "实际中奖比例（有完整分母）",
        "Actual win rate (complete denominator)",
        "実際の当選率（応募総数あり）",
      ),
      reports: tr(
        "已发布中奖报告数",
        "Published win reports",
        "投稿済み当選報告数",
      ),
      remaining: tr("剩余总名额", "Total remaining inventory", "残りの総枠"),
      expectedEntries: tr(
        "预期応募量（需求强度）",
        "Expected entries (demand intensity)",
        "期待応募数（需要強度）",
      ),
      share: tr(
        "归一化需求份额",
        "Normalized demand share",
        "正規化された需要シェア",
      ),
    })[m];
  function save() {
    clearTimeout(r.worldSaveTimer); r.worldSaveTimer = null; r.worldSavePending = false;
    if (r.storageLoading || r.storageLoadFailed || r.storageMemoryOnly) return Promise.resolve(false);
    return r.persistence.save(durableData(r));
  }
  function exportBackup() {
    save();
    download('wave-' + event.id + '.json', {type:'raffle-wave',eventId:event.id,...durableData(r)});
  }
  function updateStorageStatus() {
    const host = q('.wave-storage-host');
    if (!host || r.mounted !== container) return;
    const status = r.persistence.status;
    const state = r.storageMemoryOnly || r.storageLoadFailed ? 'error' : r.storageLoading ? 'loading' : r.worldSavePending ? 'saving' : status.state;
    const reasons = {
      quota: tr('浏览器的可用保存额度不足。','The browser has insufficient storage quota.','ブラウザーの保存可能容量が不足しています。'),
      blocked: tr('浏览器限制了本地保存权限。','The browser has restricted local storage access.','ブラウザーがローカル保存へのアクセスを制限しています。'),
      unavailable: tr('当前浏览器无法使用本地保存。','Local persistence is unavailable in this browser.','このブラウザーではローカル保存を利用できません。'),
      serialization: tr('记录转换失败，尚未写入。','The record could not be serialized and was not written.','記録の変換に失敗したため書き込まれていません。'),
    };
    const text = r.storageMemoryOnly
      ? tr('仅本次页面使用：未覆盖旧记录。关闭前请导出备份。','This page only: existing records were not overwritten. Export before closing.','このページ内のみ利用しています。旧記録は上書きしていません。閉じる前に出力してください。')
      : r.storageLoadFailed
      ? `${reasons[status.reason] || ''} ${tr('无法恢复已保存的进度，已暂停自动保存，避免覆盖旧记录。可重试读取，或选择仅本次使用。','Saved progress could not be restored. Autosave is paused to protect existing records. Retry loading, or continue for this visit only.','保存済みの進行を復元できません。旧記録を保護するため自動保存を停止しています。再読込するか、今回のみ利用できます。')}`
      : state === 'loading'
      ? tr('正在读取已保存的 Wave 进度…','Loading saved Wave progress…','保存済みの Wave 進行を読み込んでいます…')
      : state === 'saving'
      ? tr('正在保存最新进度…','Saving the latest progress…','最新の進行を保存しています…')
      : state === 'error'
      ? `${reasons[status.reason] || tr('进度保存失败。','Progress could not be saved.','進行を保存できませんでした。')} ${tr('当前抽选仍在本页，尚未可靠保存；关闭或刷新前请重试或导出备份。','Your current draws remain on this page but are not safely saved. Retry or export before closing or refreshing.','現在の応募はこのページに残っていますが、確実に保存されていません。閉じる・更新する前に再試行または出力してください。')}`
      : tr('Wave 进度已保存到此浏览器。','Wave progress is saved in this browser.','Wave の進行をこのブラウザーに保存しました。');
    host.innerHTML = `<div id="wave-storage-status" class="wave-storage-status ${state === 'error' ? 'wave-storage-error' : ''}" data-state="${state}" data-backend="${esc(status.backend || '')}" role="status" aria-live="polite"><span>${esc(text)}</span>${state === 'error' ? `<div class="wave-actions">${!r.storageMemoryOnly ? `<button id="wave-storage-retry" class="secondary">${r.storageLoadFailed ? tr('重试读取','Retry loading','読込を再試行') : tr('重试保存','Retry saving','保存を再試行')}</button>` : ''}${r.storageLoadFailed ? `<button id="wave-storage-memory" class="secondary">${tr('暂不恢复，仅本次使用','Skip recovery for this visit','復元せず今回のみ利用')}</button>` : `<button id="wave-storage-export" class="secondary">${tr('导出当前备份','Export current backup','現在の記録を出力')}</button>`}</div>` : ''}</div>`;
    q('#wave-storage-retry')?.addEventListener('click', () => {
      if (r.storageLoadFailed) loadSavedProgress();
      else { r.persistence.retry(); }
    });
    q('#wave-storage-export')?.addEventListener('click',exportBackup);
    q('#wave-storage-memory')?.addEventListener('click',() => {
      r.storageMemoryOnly = true; r.storageLoadFailed = false; r.storageLoading = false;
      updateStorageStatus(); render(); refreshObservationContext();
    });
  }
  function loadSavedProgress() {
    if (r.storageLoadPromise) return r.storageLoadPromise;
    r.storageLoading = true; r.storageLoadFailed = false; r.storageRestoreError = null;
    updateStorageStatus(); render();
    r.storageLoadPromise = Promise.resolve().then(() => r.persistence.load()).then(saved => {
      restoreSavedWave(r,saved,event);
      r.clock?.setSpeed(r.playSpeed || 1);
      r.storageLoading = false;
      save();
    }).catch(e => {
      r.storageLoading = false; r.storageLoadFailed = true; r.storageRestoreError = e;
    }).finally(() => {
      r.storageLoadPromise = null;
      r.storageRefresh?.(); r.storageLoaded?.();
    });
    return r.storageLoadPromise;
  }
  function error(e) {
    r.error = String(e?.message || e);
    render();
  }
  function clearRoundEstimate() {
    if (r.traceJobType === "rarity") {
      r.traceJob?.terminate();
      r.traceJob = null;
      r.traceJobType = null;
      r.traceProgress = null;
    }
    r.traceRarity = null;
    r.traceRarityCount = null;
  }
  function scheduleWorldSave(playback = false) {
    if (!playback && r.persistence.status.backend !== 'indexeddb') return save();
    r.worldSavePending = true;
    updateStorageStatus();
    if (!r.worldSaveTimer) r.worldSaveTimer = setTimeout(() => save(), playback ? 1000 : 150);
  }
  function runner() {
    if (!r.worldRunner || r.worldRunner.state !== r.session) {
      r.worldRunner = createWaveRunner(r.session);
      r.session = r.worldRunner.state;
    }
    r.worldRunner.enableTemporal();
    return r.worldRunner;
  }
  function pauseWorld(reason = 'paused') {
    r.clock?.pause(reason);
    if (r.worldSavePending) save();
  }
  function clockControls() {
    const status = r.clock?.status || {playing:false,speed:r.playSpeed || 1};
    return `<div class="wave-clock-controls"><button id="wave-play-toggle" class="secondary" ${r.session.nowSeconds >= r.session.config.durationMinutes*60 ? 'disabled' : ''}>${status.playing?tr('暂停模拟时间','Pause simulated time','模擬時間を一時停止'):tr('播放模拟时间','Play simulated time','模擬時間を再生')}</button>${select('wave-clock-speed',tr('播放速度（模拟秒／实际秒）','Playback speed (simulated seconds / real second)','再生速度（模擬秒／実秒）'),[1,10,30,60,120].map(n=>[n,`${n}×`]),status.speed)}<span id="wave-play-status" data-playing="${status.playing}">${status.playing?tr('播放中：不点击也会有其他人応募','Playing: others enter even without your clicks','再生中：クリックしなくても他の参加者が応募'):tr('已暂停','Paused','一時停止中')}</span></div><p class="wave-subtle">${tr('播放和本人抽选间隔分别推进同一个世界。切到后台会暂停，返回后需重新播放；不会补算离开期间的时间。','Playback and your entry interval advance the same world independently. Leaving this page pauses playback; returning does not fast-forward or restart it.','再生と本人の応募間隔は、それぞれ同じ世界の時間を進めます。ページを離れると一時停止し、戻っても不在中の時間を追加したり自動再開したりしません。')}</p>`;
  }
  function updateClockStatus() {
    const status = r.clock?.status;
    if (!status) return;
    const button=q('#wave-play-toggle'), text=q('#wave-play-status');
    if(button){button.textContent=status.playing?tr('暂停模拟时间','Pause simulated time','模擬時間を一時停止'):tr('播放模拟时间','Play simulated time','模擬時間を再生');button.disabled=status.nowSeconds>=status.horizonSeconds;}
    if(text){text.dataset.playing=String(status.playing);text.textContent=status.playing?tr('播放中：不点击也会有其他人応募','Playing: others enter even without your clicks','再生中：クリックしなくても他の参加者が応募'):tr('已暂停','Paused','一時停止中');}
    if(status.reason==='ended' && r.lastRenderedSecond!==r.session.nowSeconds)refreshRunningViews(true);
  }
  function refreshRunningViews(force = false) {
    if(r.mounted!==container || r.storageLoading || r.storageLoadFailed || !q('#wave-manual-panel')) return;
    const clock=q('#wave-clock'), opportunity=q('#wave-current-opportunity'), balance=q('.wave-remaining');
    if(clock)clock.textContent=clockAt(r.session.config,r.session.now);
    if(opportunity)opportunity.textContent=tr('下一张当前有效机会','Current opportunity for the next entry','次の応募の現在の当選機会')+'：'+currentOpportunity(r.session.config,r.session.pools[r.selectedPool]);
    const ledger=r.session.pools[r.selectedPool];
    if(balance && ledger)balance.textContent=`${num(ledger.available)} / ${num(ledger.unreleased)} / ${num(ledger.discarded)}`;
    if(q('#wave-draw'))q('#wave-draw').disabled=r.session.nowSeconds>=r.session.config.durationMinutes*60;
    const now=context.clockOptions?.now?.() ?? performance.now();
    if(!force && now-(r.lastWorldRender || 0)<500) return;
    r.lastWorldRender=now;
    // Keep the draw button and configuration inputs in place during playback.
    // This preserves focus and touch targets while background events continue.
    if(!force && ((document.activeElement?.matches('input,select,textarea') && document.activeElement?.closest('#wave-manual-panel')) || r.pointerInManual)) return;
    const old=q('#wave-manual-panel');
    if(old){r.lastRenderedSecond=r.session.nowSeconds;const recentOpen=q('#wave-recent-current')?.open;old.outerHTML=manualView();bindManualControls();if(recentOpen)q('#wave-recent-current').open=true;}
    renderMemberPolicy(q('.wave-member-policy-host'),{runtime:r,event,locale});
    const focused=document.activeElement;
    if(!focused?.closest('.wave-trace-host'))renderWaveTrace(q('.wave-trace-host'),{runtime:r,event,locale,label,save,notify,download});
    if(!focused?.closest('.wave-timeline'))updateTimeline();
    if(!focused?.closest('.wave-member-host'))r.memberRefresh?.();
    if(!focused?.closest('.wave-time-host'))r.timeRefresh?.();
  }
  function advanceWorld(seconds, playback = false) {
    if(!seconds)return;
    r.session=runner().advance(seconds);
    clearRoundEstimate();
    if(playback){scheduleWorldSave(true);refreshRunningViews(false);}
  }
  function worldAction(fn) {
    try {
      r.error='';
      r.clock.runAction(fn);
      clearRoundEstimate();
      scheduleWorldSave();
      refreshRunningViews(true);
    }catch(e){error(e);}
  }
  function applyEntryScenario(prepared) {
    pauseWorld('scenario');stopJob();stopMemberExperiment(r);stopTimeExperiment(r);clearRoundEstimate();
    r.session=prepared.state;r.worldRunner=null;r.draft=clone(prepared.config);r.selectedPool=prepared.poolId;
    r.clickSeconds=prepared.intervalSeconds;r.clickMinutes=prepared.intervalSeconds/60;r.timeMode=String(prepared.intervalSeconds);
    r.entryScenario={entrySnapshot:prepared.entrySnapshot,entryMinute:prepared.entryMinute,tickets:prepared.tickets,manualStartCount:prepared.state.manual.count};
    r.dirty=false;r.advancedText=null;r.draftSeed=null;r.results=null;r.sensitivity=null;r.memberResult=null;r.memberSensitivity=null;r.timeResult=null;
    save();render();refreshObservationContext();
  }
  function act(fn) {
    try {
      r.error = "";
      const previousSession = r.session;
      fn();
      if (r.session !== previousSession) clearRoundEstimate();
      save();
      render();
    } catch (e) {
      error(e);
    }
  }
  function input(name, title, value, type = "number", extra = "") {
    return `<div class="wave-field"><label for="${name}">${title}</label><input id="${name}" type="${type}" value="${esc(value)}" ${extra}></div>`;
  }
  function select(name, title, items, value) {
    return `<div class="wave-field"><label for="${name}">${title}</label><select id="${name}">${items.map(([id, text]) => `<option value="${esc(id)}" ${String(id) === String(value) ? "selected" : ""}>${esc(text)}</option>`).join("")}</select></div>`;
  }
  function area(name, title, value) {
    return `<div class="wave-field wave-wide"><label for="${name}">${title}</label><textarea id="${name}" spellcheck="false">${esc(value)}</textarea></div>`;
  }
  function snapshotDraft() {
    const get = (id) => q("#" + id),
      n = (id) => Number(get(id)?.value);
    if (r.advancedText !== null && r.advancedText !== undefined) {
      r.draft = JSON.parse(r.advancedText);
    } else {
      Object.assign(r.draft, {
        model: get("wave-model").value,
        startDateTime: get("wave-start").value,
        utcOffsetMinutes: n("wave-offset"),
        durationMinutes: n("wave-duration"),
        baseEntriesPerMinute:
          n("wave-rate") / (get("wave-rate-unit").value === "hour" ? 60 : 1),
        reportProbability: n("wave-report") / 100,
        reportDelayMin: n("wave-delay-min"),
        reportDelayMax: n("wave-delay-max"),
        rollover: get("wave-rollover").checked,
      });
      r.draft.traffic = JSON.parse(get("wave-traffic").value);
      captureShock();
      r.draft.follow = {
        enabled: get("wave-follow").checked,
        growthPerReport: n("wave-growth"),
        delayMinutes: n("wave-follow-delay"),
        durationMinutes: n("wave-follow-duration"),
        maxMultiplier: n("wave-follow-cap"),
      };
      const ids = [
        ...container.querySelectorAll("[data-wave-enabled]:checked"),
      ].map((el) => el.dataset.waveEnabled);
      const existing = new Map(r.draft.pools.map((p) => [p.id, p]));
      r.draft.pools = ids.map((id) => {
        const p =
          existing.get(id) ||
          poolWaveConfig(
            event,
            event.pools.find((p) => p.id === id),
            assumptions,
            r.draft.durationMinutes,
          );
        const row = [...container.querySelectorAll("[data-wave-edit]")].find(
          (el) => el.dataset.waveEdit === id,
        );
        return row
          ? {
              ...p,
              p: Number(row.querySelector('[data-field="p"]').value) / 100,
              capacity: Number(
                row.querySelector('[data-field="capacity"]').value,
              ),
              weight: Number(row.querySelector('[data-field="weight"]').value),
            }
          : p;
      });
    }
    r.dirty = true;
    save();
  }
  function selectDraftPools(ids) {
    // Read advanced JSON first, then let the explicit pool selection take effect.
    snapshotDraft();
    const existing = new Map(r.draft.pools.map((p) => [p.id, p]));
    r.draft.pools = ids.map((id) =>
      existing.get(id) || poolWaveConfig(
        event, event.pools.find((p) => p.id === id), assumptions,
        r.draft.durationMinutes,
      ),
    );
    r.advancedText = null;
    r.dirty = true;
  }
  function applyDraft(allPools = false) {
    pauseWorld('configuration');
    const previous = clone(r.draft);
    const previousAdvancedText = r.advancedText;
    let raw;
    try {
      if (allPools) selectDraftPools(event.pools.map((p) => p.id));
      else snapshotDraft();
      raw = { ...r.draft, temporal: { ...r.draft.temporal, enabled: true }, eventId: event.id, eventLabel: event.album || event.id };
      const known = new Set(event.pools.map((p) => p.id));
      if (!raw.pools.every((p) => known.has(p.id)))
        throw Error(
          tr(
            "配置包含不属于当前活动的奖池。",
            "Configuration contains a pool outside this event.",
            "現在のイベントに属さない枠が含まれています。",
          ),
        );
      const normalized = normalizeWaveConfig(raw),
        seed = q("#wave-seed").value.trim();
      if (!seed)
        throw Error(
          tr(
            "请输入随机种子。",
            "Enter a random seed.",
            "乱数シードを入力してください。",
          ),
        );
      const next = createWave(normalized, seed);
      stopJob();
      stopMemberExperiment(r);
      r.memberResult = null;
      r.memberSensitivity = null;
      stopTimeExperiment(r); r.timeResult=null; r.entryScenario=null; r.worldRunner=null;
      r.session = next;
      r.draft = clone(normalized);
      r.selectedPool = normalized.pools.some((p) => p.id === r.selectedPool)
        ? r.selectedPool
        : normalized.pools[0].id;
      r.dirty = false;
      r.advancedText = null;
      r.draftSeed = null;
      r.results = null;
      r.sensitivity = null;
      const target = r.experimentOptions.target;
      target.start = Math.min(
        target.start,
        Math.max(0, normalized.durationMinutes - 1),
      );
      target.end = Math.min(
        Math.max(target.start + 1, target.end),
        normalized.durationMinutes,
      );
      refreshObservationContext();
    } catch (e) {
      r.draft = previous;
      r.advancedText = previousAdvancedText;
      save();
      throw e;
    }
  }
  function poolSelectionStatus() {
    const count = r.session.config.pools.length;
    return `<div class="wave-pool-status"><strong id="wave-active-pool-count">${tr(
      `当前可选：${count} / ${event.pools.length} 个奖池`,
      `Available now: ${count} / ${event.pools.length} pools`,
      `現在選択可能：${count} / ${event.pools.length} 枠`,
    )}</strong>${count < event.pools.length ? `<p class="wave-subtle">${tr(
      "当前实验只包含部分奖池。启用全部会应用配置并从第 0 张重新开始。",
      "This experiment includes a subset of pools. Enabling all applies the configuration and restarts at entry 0.",
      "現在の実験は一部の枠のみです。すべて有効にすると設定を適用し、応募0回から再開します。",
    )}</p><button class="secondary" id="wave-pools-all-near">${tr(
      `启用全部 ${event.pools.length} 个奖池并重新开始`,
      `Enable all ${event.pools.length} pools and restart`,
      `全${event.pools.length}枠を有効にして最初から開始`,
    )}</button>` : ""}<div id="wave-pool-pending" ${r.dirty ? "" : "hidden"}><p role="status">${tr(
      "有尚未应用的修改；下拉框仍显示当前实验的奖池。应用后会从第 0 张重新开始。",
      "Changes are pending. The selector still shows the current experiment’s pools. Applying restarts at entry 0.",
      "未適用の変更があります。一覧は現在の実験の枠です。適用すると応募0回から再開します。",
    )}</p><button class="secondary" id="wave-apply-near-pool">${tr(
      "应用修改并重新开始", "Apply changes and restart", "変更を適用して最初から開始",
    )}</button></div></div>`;
  }
  function configView() {
    const d = r.draft;
    return `<section class="panel content-panel"><div class="wave-header"><div><h2>${tr("Wave Lab · 共享时间与奖池", "Wave Lab · Shared time and inventory", "Wave Lab · 時間と当選枠を共有")}</h2><p>${tr("虚拟参与者与手动応募竞争同一奖池。修改下方配置后，点击“应用并重新开始”。", "Virtual participants and your manual entries compete for the same inventory. Apply configuration to start a new world.", "仮想参加者と手動応募が同じ枠を消費します。設定変更は「適用して開始」で新しい世界に反映されます。")}</p></div><button class="secondary" id="wave-export">${tr("导出 Wave 实验", "Export Wave experiment", "Wave 実験を出力")}</button></div><div class="wave-reference"><strong>${tr("观察背景 · 尚未核验的群聊图片计数", "Observation context · Unverified chat-image count", "観察の背景 · 未検証のチャット画像数")}</strong><p>${tr("用户观察：2026-11-28，15:00 至 16 点多约 125 张中奖截图。它不是官方中奖人数，尚未排除重复、转发、混合奖池或延迟。已确认使用日本标准时间 JST；15:00–16:30 仅是可修改的实验窗口，不是已确认的结束时刻。", "User observation: about 125 winning screenshots appeared on 2026-11-28 from 15:00 to sometime after 16:00. This is not an official winner count; duplicates, forwards, mixed pools and delays are unresolved. The observation uses confirmed Japan Standard Time (JST). The simulation offset remains editable. 15:00–16:30 is only an example analysis window, not a confirmed end time.", "ユーザーの観察では、2026-11-28 の15時から16時台に約125枚の当選画像が投稿されました。公式当選人数ではなく、重複・転送・複数枠・遅延は未確認です。観察時刻は日本標準時（JST）と確認済みです。シミュレーションの時差は変更できます。15:00〜16:30は変更可能な分析窓であり、確定した終了時刻ではありません。")}</p></div><div class="wave-grid">${select(
      "wave-scenario",
      tr("示例场景", "Example scenario", "シナリオ"),
      WAVE_SCENARIOS.map((s) => [s, scenarioName(s)]),
      r.scenario,
    )}${select(
      "wave-model",
      tr("研究机制", "Research model", "研究モデル"),
      ["A", "B", "C", "D"].map((m) => [m, modelName(m)]),
      d.model,
    )}${input("wave-seed", tr("随机种子", "Random seed", "乱数シード"), r.draftSeed ?? r.session.seed, "text", 'maxlength="100"')}${input("wave-start", tr("模拟开始日期与当地时间", "Local simulation start", "シミュレーション開始日時"), d.startDateTime, "datetime-local")}${input("wave-offset", tr("UTC 偏移（分钟；日本为 540）", "UTC offset in minutes (Japan: 540)", "UTC との差（分、日本は540）"), d.utcOffsetMinutes, "number", 'min="-720" max="840" step="15"')}${input("wave-duration", tr("模拟时长（分钟）", "Duration (minutes)", "期間（分）"), d.durationMinutes, "number", 'min="1" max="86400" step="1"')}${input("wave-rate", tr("全部启用奖池的基础応募量", "Baseline entries across enabled pools", "有効な全枠への基準応募数"), d.baseEntriesPerMinute, "number", 'min="0" step="0.1"')}${select(
      "wave-rate-unit",
      tr("応募量单位", "Entry-rate unit", "応募数の単位"),
      [
        ["minute", tr("每分钟", "Per minute", "1分あたり")],
        ["hour", tr("每小时", "Per hour", "1時間あたり")],
      ],
      "minute",
    )}${input("wave-report", tr("中奖后报告概率（%）", "Winner reporting probability (%)", "当選後の報告確率（%）"), d.reportProbability * 100, "number", 'min="0" max="100" step="1"')}${input("wave-delay-min", tr("最短报告延迟（分钟）", "Minimum report delay (minutes)", "最短報告遅延（分）"), d.reportDelayMin, "number", 'min="0" max="1440" step="1"')}${input("wave-delay-max", tr("最长报告延迟（分钟）", "Maximum report delay (minutes)", "最長報告遅延（分）"), d.reportDelayMax, "number", 'min="0" max="1440" step="1"')}<label class="wave-check"><input id="wave-rollover" type="checkbox" ${d.rollover ? "checked" : ""}>${tr("B 模型：未用名额滚动到下次释放", "Model B: carry unused quota forward", "モデルB：未使用枠を繰り越す")}</label></div><details><summary>${tr("参与变化、报告跟投与释放计划", "Traffic, report-driven demand and release schedules", "応募数の変化・報告による追随・枠解放計画")}</summary><div class="wave-grid">${area("wave-traffic", tr("応募量时间段 JSON：start/end 为距开始的分钟，区间左闭右开", "Traffic JSON: start/end are minutes from start; end is excluded", "応募数JSON：start/endは開始からの分数、endを含まない"), JSON.stringify(d.traffic, null, 2))}<label class="wave-check"><input id="wave-follow" type="checkbox" ${d.follow.enabled ? "checked" : ""}>${tr("已发布中奖消息触发跟投", "Published winning reports trigger follow-on entries", "投稿済み当選報告で追随応募が発生")}</label>${input("wave-growth", tr("每条消息带来的倍率增量", "Multiplier increase per report", "報告1件あたりの倍率増加"), d.follow.growthPerReport, "number", 'min="0" max="100" step="0.01"')}${input("wave-follow-delay", tr("跟投延迟（分钟）", "Follow-on delay (minutes)", "追随開始までの遅延（分）"), d.follow.delayMinutes, "number", 'min="0" max="1440" step="1"')}${input("wave-follow-duration", tr("跟投持续时间（分钟）", "Follow-on duration (minutes)", "追随の継続時間（分）"), d.follow.durationMinutes, "number", 'min="1" max="1440" step="1"')}${input("wave-follow-cap", tr("最高总参与倍率", "Maximum participation multiplier", "参加倍率の上限"), d.follow.maxMultiplier, "number", 'min="1" max="100" step="0.1"')}</div><p class="wave-subtle">${tr("只在消息真正发布后触发跟投；所有事件使用同一秒级时钟，同时刻事件按固定顺序处理。中奖数、报告数与応募量分别记录。", "Follow-on demand begins only after reports are published. All events use one second-based clock and a deterministic order. Wins, reports and entries are recorded separately.", "追随は報告が実際に投稿された後に発生します。すべてのイベントで同じ秒単位の時計と処理順を使い、当選・報告・応募を別々に記録します。")}</p><div class="wave-actions"><button class="secondary" id="wave-sync-release">${tr("让各池在第 180 分钟同步释放", "Synchronize releases at minute 180", "開始180分後に各枠を同時解放")}</button><button class="secondary" id="wave-stagger-release">${tr("各池释放错开 15 分钟", "Stagger pool releases by 15 minutes", "各枠の解放を15分ずつずらす")}</button></div><p class="wave-subtle">${tr("上方按钮只修改草稿。每池完整时间表、中奖序号及独立释放量，可在下方高级 JSON 中编辑。", "These buttons edit the draft only. Edit per-pool probability schedules, winning positions and release amounts in the advanced JSON below.", "上のボタンは下書きのみ変更します。枠別の確率時間表、当選番号、解放数は下の詳細JSONで編集できます。")}</p></details><details><summary>${tr("选择奖池与独立参数（勾选后需应用）", "Select pools and parameters (apply after selecting)", "枠と個別パラメータを選択（選択後に適用）")} · ${d.pools.length}/${event.pools.length}</summary><div class="wave-field wave-filter"><input id="wave-pool-search" type="search" aria-label="${tr("筛选奖池", "Filter pools", "枠を絞り込み")}" placeholder="${tr("搜索成员、奖项或会场", "Search member, prize or venue", "メンバー・賞・会場で検索")}"></div><div class="wave-pool-picker">${event.pools.map((p) => `<label class="wave-check" data-wave-choice="${esc(p.id)}"><input type="checkbox" data-wave-enabled="${esc(p.id)}" ${d.pools.some((x) => x.id === p.id) ? "checked" : ""}><span>${esc(label(p))}</span></label>`).join("")}</div><div class="wave-actions"><button class="secondary" id="wave-pools-all">${tr("启用全部并重新开始", "Enable all and restart", "すべて有効にして最初から開始")}</button><button class="secondary" id="wave-pools-apply">${tr("应用所选并重新开始", "Apply selected pools and restart", "選択した枠を適用して最初から開始")}</button><button class="secondary" id="wave-pools-none">${tr("清空选择（待应用）", "Clear selection (pending)", "選択を解除（未適用）")}</button></div><p class="wave-subtle">${tr("参与份额按权重归一化。初始概率复用基础实验室的估计；这里的编辑仅影响 Wave 实验。", "Participation weights are normalized. Initial probabilities reuse the basic lab estimates; edits here affect only Wave experiments.", "参加比率は重みを正規化します。初期確率には基本ラボの推定を使用し、ここでの変更はWave実験のみに反映します。")}</p><div class="table-wrap"><table><thead><tr><th>${tr("奖池", "Pool", "枠")}</th><th>${tr("基础概率 %", "Base p %", "基本確率 %")}</th><th>${tr("总名额", "Capacity", "総枠数")}</th><th>${tr("参与权重", "Demand weight", "参加の重み")}</th></tr></thead><tbody>${d.pools.map((p) => `<tr data-wave-edit="${esc(p.id)}"><td class="wave-pool-heading">${esc(label(p))}</td><td><input data-field="p" type="number" min="0" max="100" step=".001" value="${(p.p * 100).toFixed(4)}" aria-label="${esc(label(p))} ${tr("概率", "probability", "確率")}"></td><td><input data-field="capacity" type="number" min="0" step="1" value="${p.capacity}" aria-label="${tr("总名额", "Capacity", "総枠数")}"></td><td><input data-field="weight" type="number" min="0" step=".1" value="${p.weight}" aria-label="${tr("参与权重", "Demand weight", "参加の重み")}"></td></tr>`).join("")}</tbody></table></div></details>${demandView()}<details><summary>${tr("高级配置 JSON · 独立奖池时间表", "Advanced JSON · per-pool schedules", "詳細JSON · 枠ごとの時間表")}</summary><p class="wave-subtle">${tr("p 为 0–1；releases 为 {minute,amount}；probabilitySchedule 为 {start,end,p}；winningPositions 为正整数応募序号。时间均是距模拟开始的分钟。修改 JSON 后应用时，将以 JSON 为完整配置。", "p is 0–1; releases use {minute,amount}; probabilitySchedule uses {start,end,p}; winningPositions is an array of positive entry indices. Times are minutes from simulation start. An edited JSON replaces the whole draft on apply.", "pは0〜1、releasesは{minute,amount}、probabilityScheduleは{start,end,p}、winningPositionsは正整数の応募番号です。時刻は開始からの分数です。JSONの編集を適用すると設定全体が置き換わります。")}</p>${area("wave-config", tr("完整配置（可导入其他事件结构）", "Complete configuration", "設定全体"), r.advancedText ?? JSON.stringify(d, null, 2))}</details><div class="wave-actions"><button class="wave-primary" id="wave-apply">${tr("应用配置并重新开始", "Apply configuration and restart", "設定を適用して開始")}</button><button class="secondary" id="wave-repeat">${tr("同种子重跑当前配置", "Restart current config with same seed", "現在の設定・同じシードで再実行")}</button><button class="secondary" id="wave-import">${tr("导入 Wave 备份", "Import Wave backup", "Wave バックアップを読み込む")}</button><input id="wave-import-file" class="hidden" type="file" accept="application/json"></div><div class="wave-status" id="wave-draft-status">${r.dirty ? tr("草稿已修改；当前运行仍使用原始配置。", "Draft changed; the current world still uses its original configuration.", "下書きが変更されました。現在の世界は元の設定で動作しています。") : tr("当前配置已应用。所有结果由模拟算法实际生成。", "Configuration applied. Every outcome is generated by the simulation algorithm.", "設定が適用されています。結果はすべてシミュレーション処理によって生成されます。")}</div></section>`;
  }
  function defaultShock() {
    const d = r.draft,
      p = d.pools[0];
    return {
      id: "demand-1",
      label: "Demand shock",
      occurredAt: null,
      enabled: false,
      start: Math.min(180, Math.max(0, d.durationMinutes - 1)),
      end: Math.min(270, d.durationMinutes),
      multiplier: 3,
      mode: "growth",
      spreadToGroups: true,
      targets: { memberIds: p?.memberIds?.length ? [p.memberIds[0]] : [] },
      source: {
        url: "",
        title: "",
        evidenceStatus: "assumption",
        published: null,
        notes: "",
      },
    };
  }
  function dimensionValues(dim) {
    return [
      ...new Set(
        event.pools.flatMap((p) =>
          dim === "poolIds"
            ? [p.id]
            : dim === "memberIds"
              ? p.memberIds || [p.member]
              : dim === "groupIds"
                ? p.isGroup
                  ? [p.groupId]
                  : []
                : dim === "prizeIds"
                  ? [p.prizeId]
                  : [p.venue],
        ),
      ),
    ].filter(Boolean);
  }
  function captureShock() {
    if (!r.shockEdited) return;
    const enabled = q("#wave-shock-enabled");
    if (!enabled) return;
    const old = r.draft.demandShocks || [];
    if (!enabled.checked && !old.length) return;
    const dimension = q("#wave-shock-dimension").value;
    const startBase = Date.parse(r.draft.startDateTime + "Z"),
      start =
        (Date.parse(q("#wave-shock-start").value + "Z") - startBase) / 60000,
      end = (Date.parse(q("#wave-shock-end").value + "Z") - startBase) / 60000;
    const shock = {
      ...(old[0] || defaultShock()),
      enabled: enabled.checked,
      occurredAt: q("#wave-shock-occurred").value || null,
      mode: q("#wave-shock-mode").value,
      multiplier: Number(q("#wave-shock-multiplier").value),
      start,
      end,
      spreadToGroups: q("#wave-shock-spread").checked,
      targets: {
        ...(old[0]?.targets || {}),
        [dimension]: [q("#wave-shock-target").value],
      },
      source: {
        ...(old[0]?.source || {}),
        url: q("#wave-shock-source").value.trim(),
        title: q("#wave-shock-title").value,
        evidenceStatus: q("#wave-shock-status").value,
        published: q("#wave-shock-published").value || null,
        notes: q("#wave-shock-notes").value,
      },
    };
    r.draft.demandShocks = [shock, ...old.slice(1)];
    r.shockEdited = false;
  }
  function demandView() {
    const d = r.draft,
      s = d.demandShocks?.[0] || defaultShock(),
      dim =
        Object.keys(s.targets).find((k) => s.targets[k]?.length) || "memberIds";
    const dimensions = [
      ["memberIds", tr("成员", "Member", "メンバー")],
      ["groupIds", tr("组合", "Group / unit", "グループ / ユニット")],
      ["prizeIds", tr("奖项", "Prize", "賞")],
      ["venues", tr("会场", "Venue", "会場")],
      ["poolIds", tr("具体奖池", "Specific pool", "特定の枠")],
    ];
    return `<details><summary>${tr("Demand Shock · 外部事件驱动需求", "Demand Shock · Event-driven participation", "Demand Shock · 外部イベントによる需要変化")}</summary><p>${tr("需求冲击是参与行为，不是第五种抽奖算法。新闻、争议或曝光只能改变応募量与奖池份额，不会自动修改预设中奖概率。", "A demand shock is participant behavior, not a fifth lottery algorithm. News, controversy or exposure changes entry volumes and pool shares, never automatically changes configured win probability.", "需要ショックは参加行動であり、5つ目の抽選方式ではありません。ニュース・議論・露出は応募量と枠別シェアを変えますが、設定された当選確率を自動変更しません。")}</p><div class="wave-grid"><label class="wave-check"><input id="wave-shock-enabled" type="checkbox" ${s.enabled ? "checked" : ""}>${tr("启用首个需求冲击", "Enable first demand shock", "最初の需要ショックを有効化")}</label>${select(
      "wave-shock-mode",
      tr("需求变化方式", "Demand effect", "需要変化の方式"),
      [
        [
          "growth",
          tr("增加总応募量", "Grow total entries", "応募総量を増やす"),
        ],
        [
          "redistribute",
          tr(
            "总量固定，只转移份额",
            "Fixed total, redistribute shares",
            "総量を保ち、シェアのみ移す",
          ),
        ],
      ],
      s.mode,
    )}${input("wave-shock-multiplier", tr("目标需求倍率", "Target demand multiplier", "対象の需要倍率"), s.multiplier, "number", 'min="0" max="100" step=".1"')}${select("wave-shock-dimension", tr("目标类型", "Target type", "対象の種類"), dimensions, dim)}${select(
      "wave-shock-target",
      tr(
        "目标（需启用对应奖池）",
        "Target (matching pools must be enabled)",
        "対象（対応する枠の有効化が必要）",
      ),
      dimensionValues(dim).map((v) => [
        v,
        dim === "poolIds" ? label(event.pools.find((p) => p.id === v)) : tx(v),
      ]),
      s.targets[dim]?.[0],
    )}${input("wave-shock-occurred", tr("外部事件发生日期时间（如已知）", "External event occurrence, if known", "外部イベントの発生日時（判明時）"), s.occurredAt || "", "datetime-local")}${input("wave-shock-start", tr("冲击开始 · 当地日期时间", "Shock start · local date and time", "ショック開始・現地日時"), isoAt(d, s.start), "datetime-local")}${input("wave-shock-end", tr("冲击结束 · 不包含此时刻", "Shock end · exclusive", "ショック終了・この時刻を含まない"), isoAt(d, s.end), "datetime-local")}<label class="wave-check"><input id="wave-shock-spread" type="checkbox" ${s.spreadToGroups ? "checked" : ""}>${tr("成员冲击传播至包含他的组合", "Propagate a member shock to associated groups", "メンバーのショックを所属ユニットにも適用")}</label>${select(
      "wave-shock-status",
      tr("证据状态", "Evidence status", "証拠の状態"),
      [
        ["assumption", tr("纯假设", "Assumption only", "仮定のみ")],
        [
          "reported",
          tr(
            "用户提供，待核验",
            "User-reported, unverified",
            "ユーザー報告・未検証",
          ),
        ],
        [
          "verified",
          tr("人工核验来源", "Manually verified source", "出典を手動検証済み"),
        ],
      ],
      s.source?.evidenceStatus || "assumption",
    )}${input("wave-shock-title", tr("事件或来源标题", "Event or source title", "出来事・出典のタイトル"), s.source?.title || "", "text", 'maxlength="1000"')}${input("wave-shock-source", tr("来源网址（可留空）", "Source URL (optional)", "出典URL（任意）"), s.source?.url || "", "url", 'maxlength="2000"')}${input("wave-shock-published", tr("来源发布时间（如已知）", "Source publication time, if known", "出典の公開日時（判明時）"), s.source?.published || "", "text", 'maxlength="100"')}${area("wave-shock-notes", tr("证据备注与未知信息", "Evidence notes and unknowns", "証拠の注記と不明点"), s.source?.notes || "")}</div><div class="wave-actions"><button class="secondary" id="wave-shock-add-pools">${tr("启用匹配的成员／关联组合奖池", "Enable matching member / associated-group pools", "該当メンバー・関連ユニットの枠を有効化")}</button></div><p class="wave-subtle">${tr("简单编辑器修改第一个冲击；多个时间段、多个目标及联合筛选可用高级 JSON 的 demandShocks 数组。增长模式增加目标奖池応募量；重分配模式保持总量。两者均不改 p。", "The simple editor changes the first shock. Use the demandShocks array in advanced JSON for multiple periods, targets and combined filters. Growth raises target entry volume; redistribution preserves total volume. Neither changes p.", "簡易編集では最初のショックを変更します。複数期間・対象・複合条件は詳細JSONのdemandShocks配列を使用します。増加方式は対象の応募量を増やし、再配分方式は総量を保ちます。どちらもpは変えません。")}</p></details>`;
  }
  function timeControl() {
    const seconds = r.clickSeconds ?? r.clickMinutes * 60;
    const mode = r.timeMode || ([0, 1, 3, 5, 10, 30, 60, 300].includes(seconds) ? String(seconds) : "custom");
    return `<div id="wave-time-control" class="wave-time-control">${select(
      "wave-time-mode", tr("本人抽选间隔", "Your entry interval", "本人の応募間隔"),
      [["0", tr("同一时刻连抽 · 0 秒", "Same-time burst · 0 seconds", "同時刻に連続応募 · 0秒")],
       ...[1, 3, 5, 10, 30].map(n => [String(n), `${n} ${tr("秒", "seconds", "秒")}`]),
       ["60", tr("1 分钟", "1 minute", "1分")], ["300", tr("5 分钟", "5 minutes", "5分")],
       ["custom", tr("自定义秒数", "Custom seconds", "秒数を指定")]], mode,
    )}${mode === "custom" ? input("wave-click-seconds", tr("自定义间隔（秒）", "Custom interval (seconds)", "間隔（秒）"), seconds, "number", 'min="0" max="5184000" step="1"') : ""}<p class="wave-subtle" id="wave-time-description">${seconds === 0 ? tr("每次点击只抽 1 张，不额外推进时间。全局时钟播放或手动推进时，其他人仍按自己的响应窗口応募。", "Each click draws one ticket without adding elapsed time. Global playback or manual advancement still drives other participants on their own response schedules.", "クリックごとに時間を追加せず1枚応募します。全体時計の再生・手動進行では、他の参加者が独自の応答期間に従って応募します。") : tr(`先抽这张，再推进 ${seconds} 秒。时钟和当前名额显示推进后的状态。`, `Draw this ticket first, then advance ${seconds} seconds. The clock and current inventory show the state after advancing.`, `この1枚を抽選してから${seconds}秒進めます。時計と現在の枠数は時間経過後の状態です。`)}</p></div>`;
  }
  function currentOpportunity(config, ledger) {
    if (r.session.now >= config.durationMinutes) return tr("模拟已结束", "Simulation ended", "シミュレーション終了");
    if (config.model === "C") return tr("按累计応募序号判定，无单抽概率", "Entry-position decision; no per-entry probability", "累計応募番号で判定・1回ごとの確率なし");
    return pct(inspectWavePool(r.session, r.selectedPool).effectiveP);
  }
  function manualView() {
    const s = r.session,
      c = s.config,
      m = s.manual,
      last = m.history.at(-1),
      pool = s.pools[r.selectedPool] || s.pools[c.pools[0].id];
    return `<section id="wave-manual-panel" class="panel content-panel"><div class="wave-manual"><div><h2>${tr("全局模拟时间", "Global simulation clock", "全体の模擬時計")}</h2><div class="wave-clock" id="wave-clock">${esc(clockAt(c, s.now))}</div><p class="wave-subtle">UTC ${c.utcOffsetMinutes >= 0 ? "+" : ""}${num(c.utcOffsetMinutes / 60)} · ${num(s.now)} / ${num(c.durationMinutes)} ${tr("分钟", "minutes", "分")} · ${modelName(c.model)}</p>${clockControls()}<div class="wave-actions">${[5, 15, 30, 60].map((n) => `<button class="secondary" data-wave-advance="${n}" ${s.now >= c.durationMinutes ? "disabled" : ""}>+${n} ${tr("分钟", "min", "分")}</button>`).join("")}<button class="secondary" id="wave-end" ${s.now >= c.durationMinutes ? "disabled" : ""}>${tr("推进至结束", "Advance to end", "終了まで進める")}</button></div><div class="wave-inline">${input("wave-jump", tr("推进到距开始第几分钟", "Advance to minute from start", "開始から指定分まで進める"), Math.ceil(s.now), "number", `min="${Math.ceil(s.now)}" max="${c.durationMinutes}" step="1"`)}<button class="secondary" id="wave-jump-button">${tr("推进", "Advance", "進める")}</button></div><div class="wave-inline">${input("wave-jump-time",tr("跳转至模拟当地时间","Advance to simulated local time","模擬現地時刻を指定"),clockAt(c,s.now).replace(" ","T"),"datetime-local",'step="1"')}<button class="secondary" id="wave-jump-time-button">${tr("推进至此时刻","Advance to this time","この時刻まで進める")}</button></div><p class="wave-subtle">${tr("推进会实际执行其他参与者的応募、发布延迟消息并消耗奖池。回到过去请同种子重新开始；不会跳过竞争者。", "Advancing runs other participants, publishes delayed reports and consumes inventory. Restart with the same seed to revisit the past; competing entries are never skipped.", "時間を進めると他の参加者が応募し、遅延した報告を投稿し、枠を消費します。過去へ戻るには同じシードで再実行します。競合応募を飛ばすことはありません。")}</p><div class="wave-metrics"><div class="wave-metric"><label>${tr("实际応募（含本人）", "Actual entries (all)", "実際の応募（全体）")}</label><strong>${num(Object.values(s.pools).reduce((n, p) => n + p.entries, 0))}</strong></div><div class="wave-metric"><label>${tr("实际中奖", "Actual wins", "実際の当選")}</label><strong>${num(Object.values(s.pools).reduce((n, p) => n + p.wins, 0))}</strong></div><div class="wave-metric"><label>${tr("已发布报告", "Published reports", "投稿済み報告")}</label><strong>${num(Object.values(s.pools).reduce((n, p) => n + p.reports, 0))}</strong></div><div class="wave-metric"><label>${tr("总剩余名额", "Remaining inventory", "総残枠")}</label><strong>${num(Object.values(s.pools).reduce((n, p) => n + p.remaining, 0))}</strong></div></div></div><div class="wave-ticketbox">${poolSelectionStatus()}<div class="wave-member-policy-host"></div>${select(
      "wave-pool",
      tr("你的応募奖池", "Your entry pool", "あなたの応募枠"),
      c.pools.map((p) => [p.id, label(p)]),
      r.selectedPool,
    )}${timeControl()}<p id="wave-current-opportunity" class="wave-subtle">${tr("下一张当前有效机会", "Current opportunity for the next entry", "次の応募の現在の当選機会")}：${currentOpportunity(c, pool)}</p><div id="wave-result" class="wave-result ${last?.outcome ? "won" : ""}" role="status" aria-live="polite">${last ? `${tr("第", "Entry", "第")} ${num(last.index)} ${tr("张", "", "回")} · <strong>${last.outcome ? tr("当选", "Won", "当選") : tr("落选", "Not selected", "落選")}</strong><br><span class="wave-subtle">${esc(clockAt(c, last.minute))} · ${tr("奖池累计序号", "Pool entry position", "枠の累計応募番号")} ${num(last.poolEntryIndex)} · ${tr("本张判定概率", "This entry’s effective probability", "この応募の判定確率")}：${(last.model || c.model) === "C" ? tr("不适用（按序号判定）", "Not applicable (entry-position rule)", "対象外（番号で判定）") : pct(last.effectiveP)}</span>` : tr("这一张的结果，由你点击后才产生。", "This entry is decided only when you click.", "この1回の結果は、クリックしたときに決まります。")}</div><button class="draw-btn" id="wave-draw" ${s.now >= c.durationMinutes ? "disabled" : ""}>${tr("応募 · 1 张", "Enter · 1 ticket", "応募 · 1枚")}</button><p class="wave-subtle">${tr("当前池可用 / 待释放 / 已过期", "Pool available / unreleased / expired", "この枠の利用可能 / 未解放 / 失効")}：<span class="wave-remaining">${num(pool?.available)} / ${num(pool?.unreleased)} / ${num(pool?.discarded)}</span></p><div class="wave-metrics"><div class="wave-metric"><label>${tr("本人応募", "Your entries", "自分の応募")}</label><strong>${num(m.count)}</strong></div><div class="wave-metric"><label>${tr("本人当选", "Your wins", "自分の当選")}</label><strong>${num(m.wins)}</strong></div><div class="wave-metric"><label>${tr("本人落选", "Your losses", "自分の落選")}</label><strong>${num(m.losses)}</strong></div><div class="wave-metric"><label>${tr("首次当选张数", "First winning entry", "初当選の応募番号")}</label><strong>${m.firstWin ?? "—"}</strong></div></div><button class="text-button" id="wave-replay">${tr("验证种子与历史回放", "Verify seeded history replay", "シードと履歴の再現を検証")}</button></div></div>${currentDemandTable()}<details id="wave-recent-current"><summary>${tr("当前时刻之前的 5／15／30 分钟","The 5 / 15 / 30 minutes before now","現在までの5・15・30分")}</summary>${recentActivityTable(inspectWaveRecent(s,r.selectedPool),locale)}</details><details><summary>${tr("逐池余额与手动応募历史", "Pool balances and manual history", "枠別残高と手動応募履歴")}</summary><div class="table-wrap"><table><thead><tr><th>${tr("奖池", "Pool", "枠")}</th><th>${tr("応募", "Entries", "応募")}</th><th>${tr("当选", "Wins", "当選")}</th><th>${tr("可用", "Available", "利用可能")}</th><th>${tr("待释放", "Unreleased", "未解放")}</th><th>${tr("已过期", "Expired", "失効")}</th><th>${tr("永久耗尽于", "Permanently depleted at", "完全に枯渇した時点")}</th></tr></thead><tbody>${c.pools
      .map((p) => {
        const v = s.pools[p.id];
        return `<tr><td class="wave-pool-heading">${esc(label(p))}</td><td>${num(v.entries)}</td><td>${num(v.wins)}</td><td>${num(v.available)}</td><td>${num(v.unreleased)}</td><td>${num(v.discarded)}</td><td>${v.exhaustedAt === null ? "—" : esc(clockAt(c, v.exhaustedAt))}</td></tr>`;
      })
      .join(
        "",
      )}</tbody></table></div><div class="wave-log"><table><thead><tr><th>#</th><th>${tr("时间", "Time", "時刻")}</th><th>${tr("奖池", "Pool", "枠")}</th><th>${tr("结果", "Result", "結果")}</th><th>p</th></tr></thead><tbody>${m.history
      .slice(-200)
      .reverse()
      .map(
        (h) =>
          `<tr><td>${h.index}</td><td>${esc(clockAt(c, h.minute))}</td><td class="wave-pool-heading">${esc(label(c.pools.find((p) => p.id === h.poolId)))}</td><td>${h.outcome ? tr("当选", "Won", "当選") : tr("落选", "Not selected", "落選")}</td><td>${(h.model || c.model) === "C" ? "—" : pct(h.effectiveP)}</td></tr>`,
      )
      .join(
        "",
      )}</tbody></table></div><p class="wave-subtle">${tr("显示最近 200 条手动记录；导出包含完整动作与记录。", "Showing the latest 200 manual entries. Export includes all actions and records.", "最新200件の手動応募を表示しています。エクスポートにはすべての操作と履歴を含みます。")}</p></details></section>`;
  }
  function currentDemandTable() {
    const s = r.session,
      c = s.config;
    if (!c.pools.length) return "";
    let demand;
    try {
      demand = inspectWaveDemand(s);
    } catch {
      return "";
    }
    return `<details><summary>${tr("当前需求、份额与中奖率分开查看", "Inspect demand, shares and win rates separately", "現在の需要・シェア・当選率を区別して見る")}</summary><p class="wave-subtle">${tr("当前需求是每分钟预期応募次数；实际応募为随机到达数。成员冲击或跟投改变需求，基础 p 不随热度自动变化。实际累计中奖率包含此前时段与名额耗尽影响。", "Current demand is expected entries per minute; realized entries are random arrivals. Member shocks and follow-on behavior affect demand, not base p. Cumulative realized win rate includes earlier intervals and inventory exhaustion.", "現在の需要は毎分の期待応募数であり、実際の到着数はランダムです。メンバーのショックや追随は需要を変えますが基本pを変えません。累計の実測当選率には以前の期間や枠枯渇も影響します。")}</p><div class="table-wrap"><table><thead><tr><th>${tr("奖池", "Pool", "枠")}</th><th>${tr("预期応募 / 分", "Expected entries / min", "期待応募 / 分")}</th><th>${tr("归一化份额", "Normalized share", "正規化シェア")}</th><th>${tr("基础 p", "Base p", "基本 p")}</th><th>${tr("实际累计中奖率", "Realized cumulative win rate", "実測累計当選率")}</th><th>${tr("已发布报告", "Published reports", "投稿済み報告")}</th></tr></thead><tbody>${c.pools
      .map((p) => {
        const stats = s.pools[p.id];
        return `<tr data-current-demand-pool="${esc(p.id)}"><td class="wave-pool-heading">${esc(label(p))}</td><td data-current-demand-rate="${esc(p.id)}">${num(demand.rates[p.id])}</td><td>${pct(demand.shares[p.id])}</td><td>${pct(p.p)}</td><td>${stats.entries ? pct(stats.wins / stats.entries) : "—"}</td><td>${num(stats.reports)}</td></tr>`;
      })
      .join("")}</tbody></table></div></details>`;
  }
  function poolComparisonTable(m) {
    const phases = [
      ["before", tr("之前", "Before", "前")],
      ["inside", tr("窗口内", "Inside", "窓内")],
      ["after", tr("之后", "After", "後")],
    ];
    return `<details><summary>${tr("逐池参与份额、応募量、实际中奖率与报告", "Per-pool shares, entries, realized win rates and reports", "枠別の参加シェア・応募数・実測当選率・報告")}</summary><div class="table-wrap"><table><thead><tr><th>${tr("奖池", "Pool", "枠")}</th><th>${tr("时段", "Period", "期間")}</th><th>${tr("参与份额", "Entry share", "応募シェア")}</th><th>${tr("平均応募次数", "Mean entries", "平均応募数")}</th><th>${tr("实际中奖率", "Realized win rate", "実測当選率")}</th><th>${tr("平均报告数", "Mean reports", "平均報告数")}</th></tr></thead><tbody>${Object.entries(
      m.pools,
    )
      .flatMap(([id, p]) =>
        phases.map(([phase, name]) => {
          const v = p.windows?.[phase];
          if (!v) return "";
          return `<tr><td class="wave-pool-heading">${esc(label(r.session.config.pools.find((p) => p.id === id) || { id, label: id }))}</td><td>${name}</td><td>${pct(v.share)}</td><td>${num(v.meanEntries)}</td><td>${pct(v.rate)}</td><td>${num(v.meanReports)}</td></tr>`;
        }),
      )
      .join("")}</tbody></table></div></details>`;
  }
  function binned() {
    const c = r.session.config,
      size = Number(r.binMinutes),
      bins = [];
    for (const row of r.session.series) {
      const index = Math.floor(row.minute / size);
      if (!bins[index])
        bins[index] = {
          minute: index * size,
          endMinute: Math.min((index + 1) * size, c.durationMinutes),
          entries: 0,
          wins: 0,
          reports: 0,
          expectedEntries: 0,
          pools: Object.fromEntries(
            c.pools.map((p) => [
              p.id,
              {
                entries: 0,
                wins: 0,
                reports: 0,
                expectedEntries: 0,
                remaining: p.capacity,
              },
            ]),
          ),
        };
      const b = bins[index];
      for (const k of ["entries", "wins", "reports", "expectedEntries"])
        b[k] += row[k] || 0;
      for (const p of c.pools) {
        const v = row.pools[p.id];
        if (v) {
          for (const k of ["entries", "wins", "reports", "expectedEntries"])
            b.pools[p.id][k] += v[k] || 0;
          b.pools[p.id].remaining = v.remaining;
        }
      }
    }
    return bins.filter(Boolean);
  }
  function timelineContent() {
    const s = r.session,
      c = s.config,
      bins = binned(),
      metric = r.metric;
    let observed = [];
    if (r.observationResult?.rows?.length) {
      try {
        observed = aggregateObservations(r.observationResult.rows, {
          startDateTime: c.startDateTime,
          utcOffsetMinutes: c.utcOffsetMinutes,
          binMinutes: Number(r.binMinutes),
          timeBasis: "reportedAt",
        }).bins;
      } catch {}
    }
    const value = (row, poolId) => {
      const p = row.pools[poolId];
      return metric === "rate"
        ? p.entries
          ? p.wins / p.entries
          : null
        : metric === "share"
          ? row.expectedEntries
            ? p.expectedEntries / row.expectedEntries
            : null
          : p[metric];
    };
    const max = Math.max(
      ["rate", "share"].includes(metric) ? 0.01 : 1,
      ...bins.flatMap((b) => c.pools.map((p) => value(b, p.id) ?? 0)),
      ...(metric === "reports"
        ? observed.map((o) => o.winningReportRows || 0)
        : []),
    );
    const duration = Math.max(1, c.durationMinutes),
      x = (minute) => 55 + (minute / duration) * 770,
      y = (v) => 225 - (v / max) * 180;
    const pathFor = (p) => {
      let path = "",
        active = false;
      for (const b of bins) {
        const v = value(b, p.id);
        if (v === null) {
          active = false;
          continue;
        }
        path += `${active ? "L" : "M"}${x(b.minute).toFixed(1)},${y(v).toFixed(1)} `;
        active = true;
      }
      return path;
    };
    const peak = s.series.reduce(
      (best, b) => (b.reports > best.reports ? b : best),
      { reports: 0, minute: 0 },
    );
    const threshold = Number(r.experimentOptions.target.peakReportsPerMinute),
      durations = [];
    let length = 0;
    for (const row of s.series) {
      if (row.reports >= threshold) length++;
      else if (length) {
        durations.push(length);
        length = 0;
      }
    }
    if (length) durations.push(length);
    return `<section class="panel content-panel"><div class="wave-heading-row"><div><h2>${tr("中奖波段时间轴", "Winning-wave timeline", "当選の集中タイムライン")}</h2><p>${tr("每种指标使用独立纵轴。中奖密度不等于中奖率；报告延迟可能移动高峰。", "Each metric uses its own axis. Win density is not win probability; reporting delays can shift a peak.", "指標ごとに独立した縦軸を使用します。当選密度は当選確率ではなく、報告遅延でピークが移動する場合があります。")}</p></div>${select(
      "wave-metric",
      tr("显示指标", "Metric", "表示指標"),
      [
        "entries",
        "expectedEntries",
        "share",
        "wins",
        "rate",
        "reports",
        "remaining",
      ].map((m) => [m, metricName(m)]),
      metric,
    )}${select(
      "wave-bin",
      tr("聚合区间（分钟）", "Bin width (minutes)", "集計幅（分）"),
      [1, 5, 15, 30, 60, 180, 720, 1440].map((n) => [n, String(n)]),
      r.binMinutes,
    )}</div><div class="wave-chart-wrap"><svg class="wave-chart" viewBox="0 0 860 270" role="img" aria-label="${esc(metricName(metric))}">${[0, 0.25, 0.5, 0.75, 1].map((v) => `<path class="wave-chart-grid" d="M55 ${y(max * v)}H825"/><text x="2" y="${y(max * v) + 4}">${["rate", "share"].includes(metric) ? pct(max * v) : num(max * v)}</text>`).join("")}${[0, 0.25, 0.5, 0.75, 1].map((v) => `<text x="${x(duration * v) - 18}" y="253">${isoAt(c, Math.round(duration * v)).slice(11)}</text>`).join("")}${c.pools.map((p, i) => `<path d="${pathFor(p)}" fill="none" stroke="${colors[i % colors.length]}" stroke-width="2"><title>${esc(label(p))}</title></path>`).join("")}${
      metric === "reports"
        ? observed
            .filter((o) => o.minute >= 0 && o.minute < duration)
            .map(
              (o) =>
                `<circle cx="${x(o.minute)}" cy="${y(o.winningReportRows || 0)}" r="4" fill="#4c4653"><title>${tr("观察到的中奖报告行", "Observed winning report rows", "観察された当選報告行")} ${o.winningReportRows || 0}</title></circle>`,
            )
            .join("")
        : ""
    }</svg></div><div class="wave-legend">${c.pools.map((p, i) => `<span><i style="background:${colors[i % colors.length]}"></i>${esc(label(p))}</span>`).join("")}${metric === "reports" && observed.length ? `<span><i style="background:#4c4653"></i>${tr("观察数据：去重后的中奖报告行", "Observed: deduplicated winning-report rows", "観察：重複除外後の当選報告行")}</span>` : ""}</div>${!bins.length ? `<div class="wave-empty">${tr("推进时间或応募一张后开始绘图。", "Advance time or enter once to start the timeline.", "時間を進めるか1回応募すると描画します。")}</div>` : ""}<p class="wave-subtle">${tr("当前单分钟报告高峰", "Current one-minute report peak", "現在の1分間の報告ピーク")}：${peak.reports ? `${esc(clockAt(c, peak.minute))} · ${num(peak.reports)}` : "—"} · ${tr("最长连续高峰", "Longest consecutive peak", "最長の連続ピーク")}：${num(Math.max(0, ...durations))} ${tr("分钟", "minutes", "分")} (${tr("每分钟至少", "at least", "1分あたり")} ${threshold} ${tr("条报告", "reports/min", "件以上")})</p><p class="wave-note">${tr("观察点仅表示去重后的已知中奖报告行，未知中奖数和缺失时间不会被补齐。125 张原始截图是独立参考，不会自动画成 125 个真实中奖。", "Observed dots count deduplicated rows known to report wins. Unknown outcomes and times are never filled in. The 125 raw screenshots are a separate reference, never 125 invented actual winners.", "観察点は重複を除いた、当選が判明している報告行数です。不明な結果や時刻は補完しません。125枚の画像は独立した参考情報であり、125人の当選者として作りません。")}</p><details><summary>${tr("查看完整分母与逐池时间表", "View full denominators and per-pool timeline", "応募総数と枠別タイムラインを見る")}</summary><p class="wave-subtle">${tr("表格显示最近 240 个时间区间；导出包含完整序列。", "The table shows the latest 240 bins; export contains the full series.", "表は最新240区間を表示します。出力には全系列を含みます。")}</p><div class="table-wrap wave-chart-table"><table><thead><tr><th>${tr("当地时间段", "Local time bin", "現地時刻の区間")}</th><th>${tr("奖池", "Pool", "枠")}</th><th>${tr("応募", "Entries", "応募")}</th><th>${tr("实际当选", "Actual wins", "実際の当選")}</th><th>${tr("实际中奖率", "Actual win rate", "実際の当選率")}</th><th>${tr("已发布报告", "Published reports", "投稿済み報告")}</th><th>${tr("剩余名额", "Remaining", "残枠")}</th></tr></thead><tbody>${bins
      .slice(-240)
      .map((b) =>
        c.pools
          .map((p) => {
            const v = b.pools[p.id];
            return `<tr><td>${isoAt(c, b.minute).slice(11)}–${isoAt(c, b.endMinute).slice(11)}</td><td class="wave-pool-heading">${esc(label(p))}</td><td>${num(v.entries)}</td><td>${num(v.wins)}</td><td>${v.entries ? pct(v.wins / v.entries) : "—"}</td><td>${num(v.reports)}</td><td>${num(v.remaining)}</td></tr>`;
          })
          .join(""),
      )
      .join("")}</tbody></table></div></details></section>`;
  }
  function histogram(values, title) {
    const entries = Object.entries(values || {}).sort((a, b) => +a[0] - b[0]);
    if (!entries.length)
      return `<p class="wave-subtle">${tr("没有已中奖样本；未中奖结果保留在未中奖比例中。", "No winning samples; non-wins remain in the no-win fraction.", "当選した標本はありません。未当選は未当選率に残します。")}</p>`;
    const bins = Array(20).fill(0),
      maxIndex = Math.max(...entries.map(([k]) => +k), 1);
    for (const [k, v] of entries)
      bins[Math.min(19, Math.floor((+k / Math.max(1, maxIndex + 1)) * 20))] +=
        v;
    const max = Math.max(...bins, 1);
    return `<div class="wave-hist" role="img" aria-label="${esc(title)}">${bins.map((v, i) => `<span style="height:${(v / max) * 100}%" title="${Math.floor((i * (maxIndex + 1)) / 20)}–${Math.floor(((i + 1) * (maxIndex + 1)) / 20)}: ${v}"></span>`).join("")}</div><div class="wave-hist-labels"><span>0</span><span>${maxIndex}</span></div>`;
  }
  function comparisonResult(result) {
    if (!result) return "";
    return `<div class="wave-status">${tr("重复实验已完成", "Repeated experiments completed", "反復実験が完了")} · ${num(result.trials)} × ${result.models.length} · ${tr("种子", "Seed", "シード")} ${esc(result.seed)}<br>[${result.target.start}, ${result.target.end}) ${tr("分钟", "minutes", "分")} · ${tr("报告阈值", "report threshold", "報告数の閾値")} ≥ ${result.target.minReports} · ${tr("内外密度比", "inside/outside density ratio", "窓内外の密度比")} ≥ ${result.target.contrastRatio}<br>${tr("匹配事件：目标窗口内报告数达到阈值，且窗口内外每分钟报告密度比达到设定值。它不是模型为真的概率。", "A match means the report-count threshold and inside/outside per-minute report-density contrast are both met. Its frequency is not the probability that a model is true.", "一致とは、対象窓の報告数と、窓内外の毎分報告密度比が設定値を満たすことです。この頻度はモデルが真である確率ではありません。")}</div><div class="table-wrap"><table><thead><tr><th>${tr("机制", "Model", "モデル")}</th><th>${tr("相似事件频率", "Matching-event frequency", "類似事象の頻度")}</th><th>95% CI</th><th>${tr("窗口前中奖率", "Win rate before", "窓前の当選率")}</th><th>${tr("窗口内中奖率", "Win rate inside", "窓内の当選率")}</th><th>${tr("窗口后中奖率", "Win rate after", "窓後の当選率")}</th><th>${tr("平均高峰分钟", "Mean peak duration", "平均ピーク長")}</th></tr></thead><tbody>${result.models.map((m) => `<tr><td>${comparisonName(m)}</td><td>${pct(m.frequency)} (${num(m.matched)}/${num(m.trials)})</td><td>${pct(m.interval.low)}–${pct(m.interval.high)}</td><td>${pct(m.windows.before.rate)}</td><td>${pct(m.windows.inside.rate)}</td><td>${pct(m.windows.after.rate)}</td><td>${num(m.peak.meanDuration)}</td></tr>`).join("")}</tbody></table></div>${result.models
      .map(
        (m) =>
          `<details><summary>${comparisonName(m)} · ${tr("高峰持续、名额耗尽与首次当选分布", "Peak duration, depletion and first-win distributions", "ピーク長・枠枯渇・初当選の分布")}</summary><p>${tr("实际応募 / 中奖 / 已发布报告", "Actual entries / wins / published reports", "実際の応募 / 当選 / 投稿済み報告")}：${num(m.totals.entries)} / ${num(m.totals.wins)} / ${num(m.totals.reports)}</p>${poolComparisonTable(m)}<h3>${tr("每次实验最长高峰持续时间（分钟）", "Longest peak duration per trial (minutes)", "各試行の最長ピーク長（分）")}</h3>${histogram(m.peak.durationHistogram, tr("高峰时长分布", "Peak-duration distribution", "ピーク長分布"))}<div class="table-wrap"><table><thead><tr><th>${tr("奖池", "Pool", "枠")}</th><th>${tr("截止结束永久耗尽概率", "Permanent depletion by horizon", "終了までの完全枯渇確率")}</th><th>${tr("耗尽时间分布", "Depletion times", "枯渇時刻分布")}</th></tr></thead><tbody>${Object.entries(
            m.pools,
          )
            .map(
              ([id, v]) =>
                `<tr><td class="wave-pool-heading">${esc(label(r.session.config.pools.find((p) => p.id === id) || { id, label: id }))}</td><td>${pct(v.probability)}</td><td>${
                  Object.entries(v.exhaustionHistogram || {})
                    .slice(0, 15)
                    .map(
                      ([time, count]) =>
                        `${esc(isoAt(r.session.config, +time).slice(11))}: ${num(count)}`,
                    )
                    .join(" · ") || "—"
                }</td></tr>`,
            )
            .join(
              "",
            )}</tbody></table></div><details><summary>${tr("按时间的累计耗尽概率", "Cumulative depletion probability over time", "時間別の累積枯渇確率")}</summary><div class="table-wrap wave-chart-table"><table><thead><tr><th>${tr("奖池", "Pool", "枠")}</th><th>${tr("时间", "Time", "時刻")}</th><th>${tr("耗尽概率", "Depletion probability", "枯渇確率")}</th></tr></thead><tbody>${Object.entries(
            m.pools,
          )
            .map(([id, v]) =>
              (v.byMinute || [])
                .filter((x, i) => i % 15 === 0 || i === v.byMinute.length - 1)
                .map(
                  (row) =>
                    `<tr><td class="wave-pool-heading">${esc(label(r.session.config.pools.find((p) => p.id === id) || { id, label: id }))}</td><td>${esc(isoAt(r.session.config, row.minute).slice(11))}</td><td>${pct(row.probability)}</td></tr>`,
                )
                .join(""),
            )
            .join(
              "",
            )}</tbody></table></div></details>${m.manual?.length ? `<h3>${tr("相同券数，不同投入时点", "Equal tickets, different entry times", "同じ枚数、異なる応募時点")}</h3><p class="wave-subtle">${tr("每个时间与券数组合从相同背景种子独立分叉；未中奖按右删失保留，不被移除。", "Each timing/ticket combination forks independently from the same background seed. No-win trials remain right-censored, not removed.", "各時刻・枚数の組合せは同じ背景シードから独立して分岐します。未当選試行は右打ち切りとして残し、除外しません。")}</p><div class="table-wrap"><table><thead><tr><th>${tr("投入时点", "Entry time", "応募開始")}</th><th>${tr("券数", "Tickets", "枚数")}</th><th>${tr("未中奖比例", "No-win fraction", "未当選率")}</th><th>${tr("已中奖者首次均值", "Mean first win among winners", "当選者の初当選平均")}</th></tr></thead><tbody>${m.manual.map((v) => `<tr><td>${esc(isoAt(r.session.config, v.startMinute).slice(11))}</td><td>${v.tickets}</td><td>${pct(v.noWinRate)}</td><td>${v.meanFirstGivenWin === null ? "—" : num(v.meanFirstGivenWin)}</td></tr>`).join("")}</tbody></table></div>${m.manual.map((v) => `<details><summary>${esc(isoAt(r.session.config, v.startMinute).slice(11))} · ${v.tickets} ${tr("张：首次中奖分布", "tickets: first-win distribution", "枚：初当選分布")}</summary>${histogram(v.firstWinHistogram, tr("首次中奖分布", "First-win distribution", "初当選分布"))}</details>`).join("")}` : ""}</details>`,
      )
      .join("")}`;
  }
  function experimentView() {
    const o = r.experimentOptions,
      selected =
        r.session.config.pools.find((p) => p.id === r.selectedPool) ||
        r.session.config.pools[0];
    const estimate = estimateRequiredEntries({
      reports: Number(o.target.minReports),
      p: selected.p,
      reportProbability: r.session.config.reportProbability,
    });
    return `<section class="panel content-panel"><h2>${tr("机制对照与敏感性实验", "Controlled comparisons and sensitivity", "モデル比較と感度分析")}</h2><p>${tr("使用当前已应用配置；基础参与过程使用可配对的相同种子。开启跟投后，机制产生的不同消息会自然导致参与量分歧。", "Uses the applied configuration and paired seeds for baseline participation. With follow-on behavior enabled, different reports naturally produce different participation volumes.", "適用済みの設定と、基準応募過程に共通のシードを使用します。追随を有効にすると、モデルごとの報告の違いによって応募量も変化します。")}</p><div class="wave-grid">${input("wave-trials", tr("每种机制重复次数", "Trials per model", "モデルごとの反復回数"), o.trials, "number", 'min="1" max="10000" step="1"')}${input("wave-experiment-seed", tr("对照实验种子", "Comparison seed", "比較実験シード"), o.seed, "text", 'maxlength="100"')}${input("wave-target-count", tr("窗口内最少中奖报告数", "Minimum win reports in target window", "対象窓の当選報告数の下限"), o.target.minReports, "number", 'min="0" step="1"')}${input("wave-target-start", tr("窗口开始：距起点分钟", "Window start: minutes from start", "窓の開始：開始からの分数"), o.target.start, "number", `min="0" max="${r.session.config.durationMinutes - 1}" step="1"`)}${input("wave-target-end", tr("窗口结束（不包含）", "Window end (exclusive)", "窓の終了（含まない）"), o.target.end, "number", `min="1" max="${r.session.config.durationMinutes}" step="1"`)}${input("wave-contrast", tr("窗口内外报告密度比至少", "Minimum inside/outside report-density ratio", "窓内外の報告密度比の下限"), o.target.contrastRatio, "number", 'min="0" step="0.1"')}${input("wave-peak-threshold", tr("高峰阈值：每分钟至少报告数", "Peak threshold: reports per minute", "ピーク判定：毎分の報告数下限"), o.target.peakReportsPerMinute, "number", 'min="1" step="1"')}<div class="wave-field"><label>${tr("比较机制", "Compare models", "比較モデル")}</label><div class="wave-inline">${["A", "B", "C", "D"].map((m) => `<label class="wave-check"><input type="checkbox" data-wave-compare="${m}" ${o.models.includes(m) ? "checked" : ""}>${m}</label>`).join("")}</div></div></div><div class="wave-note"><p>${tr("125 张截图与 125 条独立中奖报告不是同一个观测。此阈值只有在你假设已去重且一图对应一条中奖报告时才可作近似对照。没有完整応募分母，无法从群聊报告估算真实中奖率。", "125 screenshots are not 125 independent winning reports. Using that threshold assumes deduplication and one image per unique report. Without complete entry counts, chat reports cannot estimate the real win probability.", "125枚の画像は125件の独立した当選報告ではありません。この閾値で比較するには、重複除外と1画像=1報告を仮定する必要があります。応募総数がなければチャット報告から実際の当選率は推定できません。")}</p><p>${tr("简化期望量级：目标报告数 ÷ (基础概率 × 报告概率)", "Simplified expected scale: target reports ÷ (base p × reporting probability)", "単純な期待規模：目標報告数 ÷（基本確率 × 報告確率）")} = <strong>${estimate.possible ? num(estimate.expectedEntries) : "∞"}</strong> ${tr("次応募", "entries", "応募")}。 ${tr("仅适用于单池固定概率、名额充足及忽略报告延迟的均值近似，不是达到目标的保证。", "A mean approximation for one fixed-p pool with sufficient inventory and no report delay, not a guarantee of reaching the target.", "単一枠・固定確率・十分な残枠・報告遅延なしの場合の平均的な近似であり、目標到達を保証しません。")}</p></div><details><summary>${tr("64 / 100 张：比较高峰前、中、后的投入时点", "64 / 100 tickets: compare before, during and after the peak", "64 / 100枚：ピーク前・中・後の応募時点を比較")}</summary><label class="wave-check"><input id="wave-manual-experiment" type="checkbox" ${o.manualEnabled ? "checked" : ""}>${tr("包括首次中奖位置实验（计算量显著增加）", "Include first-win experiments (substantially more computation)", "初当選実験を含める（計算量が大きく増加）")}</label><div class="wave-grid" style="margin-top:15px">${input("wave-manual-times", tr("投入起点分钟（逗号分隔）", "Entry start minutes (comma-separated)", "応募開始の分数（カンマ区切り）"), o.manualTimes, "text")}${input("wave-manual-spacing", tr("每张券间隔分钟（0=同时段连续応募）", "Minutes between tickets (0 = same-minute burst)", "応募間隔の分数（0=同じ分に連続応募）"), o.manualSpacing, "number", 'min="0" max="60" step="1"')}</div><p class="wave-subtle">${tr("使用上方“你的応募奖池”。64 与 100 张分别独立运行，跟随同一组背景种子；建议先选一个机制或减小重复次数。", "Uses Your entry pool above. 64 and 100 tickets run independently with paired background seeds. Start with one model or fewer trials.", "上の「あなたの応募枠」を使います。64枚と100枚を共通の背景シードで独立実行します。まず1モデルまたは少ない反復回数で試してください。")}</p></details><div class="wave-actions"><button id="wave-demand-comparison" class="secondary" ${r.job ? "disabled" : ""}>${tr("对照：仅需求 / 仅概率 / 叠加", "Compare demand only / probability only / combined", "需要のみ / 確率のみ / 組合せを比較")}</button><button id="wave-experiment-run" class="wave-primary" ${r.job ? "disabled" : ""}>${tr("运行机制对照", "Run model comparison", "モデル比較を実行")}</button><button id="wave-experiment-cancel" class="secondary" ${r.job ? "" : "disabled"}>${tr("停止实验", "Cancel experiment", "実験を中止")}</button><button id="wave-results-export" class="secondary" ${r.results || r.sensitivity ? "" : "disabled"}>${tr("导出统计结果", "Export statistics", "統計結果を出力")}</button></div><div id="wave-progress" aria-live="polite">${r.job ? `<progress max="${r.progress?.total || 1}" value="${r.progress?.completed || 0}"></progress><p class="wave-subtle">${num(r.progress?.completed || 0)} / ${num(r.progress?.total || o.trials)} · ${tr("可随时停止；不改变手动记录。", "You can cancel; manual records stay unchanged.", "いつでも中止できます。手動履歴は変更されません。")}</p>` : ""}</div><p class="wave-subtle">${tr("单批工作预算为预计 1 亿次応募；超限会明确拒绝，不会悄悄降低重复次数。Worker 在后台执行；单次手动结果仍保留随机性。", "A batch has an expected workload budget of 100 million entries. Larger requests are explicitly rejected, never silently downsampled. A worker runs experiments without replacing manual randomness.", "1バッチの推定処理上限は1億応募です。超過時は明示的に拒否し、反復回数を黙って減らしません。Workerで実験を実行し、手動結果のランダム性は保ちます。")}</p><div id="wave-comparison-results">${comparisonResult(r.results)}</div><details><summary>${tr("敏感性分析：改变未知参数", "Sensitivity: vary unknown parameters", "感度分析：未知のパラメータを変える")}</summary><div class="wave-grid">${select(
      "wave-sensitivity-parameter",
      tr("未知参数", "Unknown parameter", "未知のパラメータ"),
      [
        [
          "demandMultiplier",
          tr(
            "首个需求冲击倍率",
            "First demand-shock multiplier",
            "最初の需要ショック倍率",
          ),
        ],
        [
          "reportProbability",
          tr(
            "中奖者报告概率",
            "Winner reporting probability",
            "当選者の報告確率",
          ),
        ],
        [
          "baseEntriesPerMinute",
          tr("每分钟応募量", "Entries per minute", "毎分の応募数"),
        ],
        [
          "probabilityScale",
          tr(
            "所有池基础概率倍率",
            "Base-probability scale across pools",
            "全枠の基本確率倍率",
          ),
        ],
        [
          "follow.growthPerReport",
          tr(
            "跟投增长系数",
            "Follow-on growth per report",
            "報告ごとの追随増加係数",
          ),
        ],
      ],
      o.sensitivityParameter,
    )}${input("wave-sensitivity-values", tr("取值（逗号分隔，概率用 0–1）", "Values (comma-separated; probabilities 0–1)", "値（カンマ区切り、確率は0〜1）"), o.sensitivityValues, "text")}</div><div class="wave-actions"><button id="wave-sensitivity-run" class="secondary" ${r.job ? "disabled" : ""}>${tr("运行参数网格", "Run parameter grid", "パラメータグリッドを実行")}</button></div>${r.sensitivity ? `<div class="table-wrap"><table><thead><tr><th>${esc(r.sensitivity.parameter)}</th><th>${tr("模型", "Model", "モデル")}</th><th>${tr("相似事件频率", "Matching-event frequency", "類似事象の頻度")}</th><th>95% CI</th></tr></thead><tbody>${r.sensitivity.rows.flatMap((row) => row.result.models.map((m) => `<tr><td>${num(row.value)}</td><td>${comparisonName(m)}</td><td>${pct(m.frequency)}</td><td>${pct(m.interval.low)}–${pct(m.interval.high)}</td></tr>`)).join("")}</tbody></table></div>` : ""}</details></section>`;
  }
  function render() {
    if (r.mounted !== container || !container.isConnected) return;
    const main = q(".wave-main");
    if (r.storageLoading || r.storageLoadFailed) { main.innerHTML = ''; return; }
    main.innerHTML = `${r.error ? `<div class="wave-error" role="alert">${esc(r.error)}</div>` : ""}${configView()}<div class="wave-member-config-host"></div>${manualView()}<div class="wave-trace-host"></div><div class="wave-time-host"></div><div class="wave-timeline">${timelineContent()}</div><div class="wave-member-host"></div>${r.session.config.memberWave?.enabled ? `<p class="wave-note">${tr("下方基础对照会排除成员规则与成员行为，仅比较基础 A–D／需求假设。成员轮替及消融请使用上方成员实验区。", "The basic comparisons below exclude member rules and member behavior and isolate the base A–D/demand hypotheses. Use the member section above for rotation and ablations.", "下の基本比較はメンバー規則とメンバー行動を除外し、基本 A〜D・需要仮説のみを比較します。交代・除去実験は上のメンバー実験を使用してください。")}</p>` : ""}${experimentView()}`;
    bind();
    renderWaveTrace(q(".wave-trace-host"), { runtime: r, event, locale, label, save, notify, download });
    renderMemberConfig(q(".wave-member-config-host"), { runtime: r, event, locale, label, assumptions, save,
      editDraft: (mutate) => act(() => { snapshotDraft(); mutate(r.draft); r.advancedText = null; r.dirty = true; }),
      onApply: () => act(() => applyDraft()),
    });
    renderMemberPolicy(q(".wave-member-policy-host"), { runtime: r, event, locale });
    renderMemberLab(q(".wave-member-host"), { runtime: r, event, locale, label, save, download });
    renderWaveTimeLab(q('.wave-time-host'),{runtime:r,event,locale,label,assumptions,save,download,
      editDraft:mutate=>act(()=>{snapshotDraft();mutate(r.draft);r.advancedText=null;r.dirty=true;}),onApplyScenario:applyEntryScenario});
  }
  function updateTimeline() {
    const host = q(".wave-timeline");
    if (host) {
      host.innerHTML = timelineContent();
      bindTimeline();
    }
  }
  function bindTimeline() {
    const metric = q("#wave-metric"),
      bin = q("#wave-bin");
    if (metric)
      metric.onchange = () => {
        r.metric = metric.value;
        save();
        updateTimeline();
      };
    if (bin)
      bin.onchange = () => {
        r.binMinutes = Number(bin.value);
        save();
        updateTimeline();
      };
  }
  function changed() {
    r.dirty = true;
    save();
    const pending = q("#wave-pool-pending");
    if (pending) pending.hidden = false;
    const status = q("#wave-draft-status");
    if (status)
      status.textContent = tr(
        "草稿已修改；当前运行仍使用原始配置。",
        "Draft changed; the current world still uses its original configuration.",
        "下書きが変更されました。現在の世界は元の設定で動作しています。",
      );
  }
  function download(name, data) {
    const url = URL.createObjectURL(
        new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }),
      ),
      link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function validateExperimentOptions(raw, duration) {
    const o = {
      ...defaultsOptions(),
      ...clone(raw),
      target: { ...defaultsOptions().target, ...raw?.target },
    };
    const finite = (n, min, max) =>
      typeof n === "number" && Number.isFinite(n) && n >= min && n <= max;
    const integer = (n, min, max) => finite(n, min, max) && Number.isInteger(n);
    if (
      !integer(o.trials, 1, 10000) ||
      typeof o.seed !== "string" ||
      !o.seed ||
      o.seed.length > 100 ||
      !Array.isArray(o.models) ||
      !o.models.length ||
      o.models.some((m) => !["A", "B", "C", "D"].includes(m)) ||
      !integer(o.target.start, 0, duration - 1) ||
      !integer(o.target.end, 1, duration) ||
      o.target.end <= o.target.start ||
      !integer(o.target.minReports, 0, 100000000) ||
      !finite(o.target.contrastRatio, 0, 1000000) ||
      !integer(o.target.peakReportsPerMinute, 1, 100000000) ||
      typeof o.manualTimes !== "string" ||
      !integer(o.manualSpacing, 0, 60) ||
      typeof o.sensitivityValues !== "string" ||
      typeof o.sensitivityParameter !== "string"
    )
      throw Error("Invalid experiment settings in backup.");
    return o;
  }
  function experimentOptions() {
    const o = r.experimentOptions;
    o.trials = Number(q("#wave-trials").value);
    o.seed = q("#wave-experiment-seed").value;
    o.models = [
      ...container.querySelectorAll("[data-wave-compare]:checked"),
    ].map((x) => x.dataset.waveCompare);
    o.target = {
      start: Number(q("#wave-target-start").value),
      end: Number(q("#wave-target-end").value),
      minReports: Number(q("#wave-target-count").value),
      contrastRatio: Number(q("#wave-contrast").value),
      peakReportsPerMinute: Number(q("#wave-peak-threshold").value),
    };
    o.manualEnabled = q("#wave-manual-experiment").checked;
    o.manualTimes = q("#wave-manual-times").value;
    o.manualSpacing = Number(q("#wave-manual-spacing").value);
    o.sensitivityParameter = q("#wave-sensitivity-parameter").value;
    o.sensitivityValues = q("#wave-sensitivity-values").value;
    save();
    const options = clone(o);
    if (o.manualEnabled)
      options.manual = {
        poolId: r.selectedPool,
        ticketCounts: [64, 100],
        times: o.manualTimes.split(/[,，]+/).map((s) => Number(s.trim())),
        spacingMinutes: o.manualSpacing,
      };
    options.sensitivity = {
      parameter: o.sensitivityParameter,
      values: o.sensitivityValues.split(/[,，]+/).map((s) => Number(s.trim())),
    };
    return options;
  }
  function stopJob() {
    if (r.job) {
      r.job.terminate();
      r.job = null;
      r.progress = null;
    }
  }
  function runExperiment(type, scenarios) {
    if (r.job) return;
    try {
      const options = experimentOptions();
      if (scenarios) options.scenarios = scenarios;
      const config = clone(r.session.config);
      r.error = "";
      r.job = new Worker("./wave-worker.js", { type: "module" });
      r.progress = { completed: 0, total: options.trials };
      const job = r.job;
      r.job.onmessage = ({ data }) => {
        if (r.job !== job) return;
        if (data.type === "progress") {
          r.progress = { completed: data.completed, total: data.total };
          const host = r.mounted?.querySelector("#wave-progress");
          if (host)
            host.innerHTML = `<progress max="${data.total || 1}" value="${data.completed || 0}"></progress><p class="wave-subtle">${data.completed || 0} / ${data.total || 0}</p>`;
          return;
        }
        if (data.type === "result") {
          if (type === "sensitivity") r.sensitivity = data.result;
          else r.results = data.result;
          r.resultsConfig = config;
          r.error = "";
        } else if (data.type === "error") r.error = data.error;
        else if (data.type === "cancelled") r.error = "";
        job.terminate();
        r.job = null;
        r.refresh?.();
      };
      r.job.onerror = (e) => {
        if (r.job !== job) return;
        job.terminate();
        r.job = null;
        r.error = e.message || "Experiment worker failed.";
        r.refresh?.();
      };
      r.job.postMessage({ id: randomSeed(), type, config, options });
      render();
    } catch (e) {
      error(e);
    }
  }
  function bindManualControls() {
    const on=(id,fn,type='click')=>q('#'+id)?.addEventListener(type,fn);
    on('wave-apply-near-pool',()=>act(()=>applyDraft()));
    on('wave-pools-all-near',()=>act(()=>applyDraft(true)));
    on('wave-pool',()=>{r.selectedPool=q('#wave-pool').value;save();refreshRunningViews(true);},'change');
    on('wave-time-mode',()=>{r.timeMode=q('#wave-time-mode').value;if(r.timeMode!=='custom')r.clickSeconds=Number(r.timeMode);r.clickMinutes=r.clickSeconds/60;save();refreshRunningViews(true);},'change');
    on('wave-click-seconds',()=>{const seconds=Number(q('#wave-click-seconds').value);if(Number.isInteger(seconds)&&seconds>=0&&seconds<=5184000){r.clickSeconds=seconds;r.clickMinutes=seconds/60;save();refreshRunningViews(true);}},'change');
    on('wave-play-toggle',()=>{if(r.clock.status.playing){pauseWorld();refreshRunningViews(true);}else r.clock.start();});
    on('wave-clock-speed',()=>{try{r.playSpeed=Number(q('#wave-clock-speed').value);r.clock.setSpeed(r.playSpeed);save();}catch(e){error(e);}},'change');
    on('wave-draw',()=>{
      const seconds=r.timeMode==='custom'?Number(q('#wave-click-seconds').value):r.clickSeconds;
      worldAction(()=>{if(r.session.nowSeconds>=r.session.config.durationMinutes*60)return;r.session=runner().draw(r.selectedPool,{advanceSeconds:seconds});r.clickSeconds=seconds;r.clickMinutes=seconds/60;});
    });
    for(const el of container.querySelectorAll('[data-wave-advance]'))el.onclick=()=>worldAction(()=>advanceWorld(Math.min(Number(el.dataset.waveAdvance)*60,r.session.config.durationMinutes*60-r.session.nowSeconds)));
    on('wave-end',()=>worldAction(()=>advanceWorld(r.session.config.durationMinutes*60-r.session.nowSeconds)));
    const jump=second=>worldAction(()=>{
      if(!Number.isInteger(second)||second<r.session.nowSeconds||second>r.session.config.durationMinutes*60)throw Error(tr('目标时刻必须在当前时刻与结束之间。','Target time must be between now and the horizon.','移動先は現在と終了の間で指定してください。'));
      advanceWorld(second-r.session.nowSeconds);
    });
    on('wave-jump-button',()=>jump(Number(q('#wave-jump').value)*60));
    on('wave-jump-time-button',()=>jump((Date.parse(q('#wave-jump-time').value+'Z')-Date.parse(r.session.config.startDateTime+'Z'))/1000));
    q('#wave-manual-panel')?.addEventListener('pointerdown',()=>{r.pointerInManual=true;});
    on("wave-replay", () => {
      try {
        const result = replayWave(r.session);
        notify(
          result.valid
            ? tr(
                "回放一致：时间、余额、随机数与手动历史均可复现。",
                "Replay verified: time, inventory, randomness and manual history are reproducible.",
                "再現を確認：時間、残枠、乱数、手動履歴が一致しました。",
              )
            : tr(
                "回放不一致，请检查导入记录。",
                "Replay mismatch; inspect the imported record.",
                "再現に不一致があります。読み込んだ記録を確認してください。",
              ),
        );
      } catch (e) {
        error(e);
      }
    });
  }
  function bind() {
    const on = (id, fn, eventName = "click") => {
      const el = q("#" + id);
      if (el) el.addEventListener(eventName, fn);
    };
    on(
      "wave-config",
      () => {
        q("#wave-config").dataset.edited = "true";
        r.shockEdited = false;
        r.advancedText = q("#wave-config").value;
        changed();
      },
      "input",
    );
    const basicIds = [
      "wave-model",
      "wave-start",
      "wave-offset",
      "wave-duration",
      "wave-rate",
      "wave-rate-unit",
      "wave-report",
      "wave-delay-min",
      "wave-delay-max",
      "wave-rollover",
      "wave-traffic",
      "wave-follow",
      "wave-growth",
      "wave-follow-delay",
      "wave-follow-duration",
      "wave-follow-cap",
      "wave-shock-enabled",
      "wave-shock-mode",
      "wave-shock-multiplier",
      "wave-shock-start",
      "wave-shock-end",
      "wave-shock-spread",
      "wave-shock-occurred",
      "wave-shock-source",
      "wave-shock-title",
      "wave-shock-status",
      "wave-shock-published",
      "wave-shock-notes",
      "wave-shock-target",
    ];
    for (const id of basicIds)
      on(
        id,
        () => {
          try {
            if (id.startsWith("wave-shock-")) r.shockEdited = true;
            snapshotDraft();
            r.advancedText = null;
            q("#wave-config").value = JSON.stringify(r.draft, null, 2);
            delete q("#wave-config").dataset.edited;
            changed();
          } catch (e) {
            r.error = e.message;
            changed();
          }
        },
        "change",
      );
    on(
      "wave-seed",
      () => {
        r.draftSeed = q("#wave-seed").value;
        changed();
      },
      "input",
    );
    for (const el of container.querySelectorAll("[data-wave-edit] input"))
      el.onchange = () => {
        try {
          snapshotDraft();
          r.advancedText = null;
          q("#wave-config").value = JSON.stringify(r.draft, null, 2);
          changed();
        } catch (e) {
          error(e);
        }
      };
    for (const el of container.querySelectorAll("[data-wave-enabled]"))
      el.onchange = () =>
        act(() => selectDraftPools(
          [...container.querySelectorAll("[data-wave-enabled]:checked")]
            .map((choice) => choice.dataset.waveEnabled),
        ));
    on("wave-pools-all", () => act(() => applyDraft(true)));
    on("wave-pools-none", () => act(() => selectDraftPools([])));
    on(
      "wave-pool-search",
      () => {
        const text = q("#wave-pool-search").value.toLowerCase();
        for (const el of container.querySelectorAll("[data-wave-choice]"))
          el.style.display = el.textContent.toLowerCase().includes(text)
            ? ""
            : "none";
      },
      "input",
    );
    on(
      "wave-shock-dimension",
      () => {
        try {
          snapshotDraft();
          const dimension = q("#wave-shock-dimension").value;
          const allValues = dimensionValues(dimension);
          const shock = r.draft.demandShocks?.[0] || defaultShock();
          shock.targets = {
            [dimension]: [allValues[0] || r.draft.pools[0]?.id || ""],
          };
          r.draft.demandShocks = [
            shock,
            ...(r.draft.demandShocks || []).slice(1),
          ];
          r.advancedText = null;
          r.dirty = true;
          save();
          render();
        } catch (e) {
          error(e);
        }
      },
      "change",
    );
    on("wave-shock-add-pools", () =>
      act(() => {
        snapshotDraft();
        const shock = r.draft.demandShocks?.[0];
        if (!shock) return;
        const dim = Object.keys(shock.targets).find(
            (k) => shock.targets[k]?.length,
          ),
          vals = shock.targets[dim] || [];
        for (const p of event.pools) {
          const match =
            dim === "poolIds"
              ? vals.includes(p.id)
              : dim === "memberIds"
                ? (p.memberIds || [p.member]).some((v) => vals.includes(v)) &&
                  (!p.isGroup || shock.spreadToGroups)
                : dim === "groupIds"
                  ? p.isGroup && vals.includes(p.groupId)
                  : dim === "prizeIds"
                    ? vals.includes(p.prizeId)
                    : vals.includes(p.venue);
          if (match && !r.draft.pools.some((x) => x.id === p.id))
            r.draft.pools.push(poolWaveConfig(event, p, assumptions));
        }
        r.advancedText = null;
        r.dirty = true;
      }),
    );
    on(
      "wave-scenario",
      () =>
        act(() => {
          snapshotDraft();
          r.scenario = q("#wave-scenario").value;
          r.draft = applyWaveScenario(r.draft, r.scenario);
          r.advancedText = null;
          r.dirty = true;
        }),
      "change",
    );
    for (const [id, stagger] of [
      ["wave-sync-release", 0],
      ["wave-stagger-release", 15],
    ])
      on(id, () =>
        act(() => {
          snapshotDraft();
          r.draft.pools = r.draft.pools.map((p, i) => ({
            ...p,
            releases: [
              { minute: 0, amount: Math.floor(p.capacity * 0.2) },
              {
                minute: Math.min(
                  r.draft.durationMinutes - 1,
                  180 + i * stagger,
                ),
                amount: p.capacity - Math.floor(p.capacity * 0.2),
              },
            ],
          }));
          r.advancedText = null;
          r.dirty = true;
        }),
      );
    on("wave-apply", () => act(() => applyDraft()));
    on("wave-pools-apply", () => act(() => applyDraft()));
    on("wave-repeat", () =>
      act(() => {
        pauseWorld('restart'); stopTimeExperiment(r); r.timeResult=null; r.entryScenario=null; r.worldRunner=null;
        r.session = createWave(r.session.config, r.session.seed);
        r.results = null;
        r.sensitivity = null;
      }),
    );
    bindManualControls();
    on("wave-export", exportBackup);
    on("wave-results-export", () =>
      download("wave-statistics-" + event.id + ".json", {
        type: "raffle-wave-statistics",
        version: 1,
        eventId: event.id,
        config: r.resultsConfig,
        comparison: r.results,
        sensitivity: r.sensitivity,
      }),
    );
    on("wave-import", () => q("#wave-import-file").click());
    on(
      "wave-import-file",
      async () => {
        try {
          const file = q("#wave-import-file").files[0];
          if (!file) return;
          if (file.size > 20000000)
            throw Error("Maximum backup size is 20 MB.");
          const data = JSON.parse(await file.text());
          if (
            data.type !== "raffle-wave" ||
            data.version !== 1 ||
            data.eventId !== event.id
          )
            throw Error(
              tr(
                "备份格式或活动不匹配。",
                "Backup format or event does not match.",
                "バックアップ形式またはイベントが一致しません。",
              ),
            );
          const known = new Set(event.pools.map((p) => p.id)),
            config = normalizeWaveConfig(data.session?.config);
          if (
            !config.pools.every((p) => known.has(p.id)) ||
            data.session.actions?.length > 100000 ||
            !replayWave(data.session).valid
          )
            throw Error(
              tr(
                "时间与余额回放校验失败。",
                "Time and inventory replay validation failed.",
                "時間と残枠の再現検証に失敗しました。",
              ),
            );
          const nextDraft = normalizeWaveConfig(data.draft || config);
          if (!nextDraft.pools.every((p) => known.has(p.id)))
            throw Error("Draft contains an unknown event pool.");
          const nextOptions = validateExperimentOptions(
            data.experimentOptions || defaultsOptions(),
            config.durationMinutes,
          );
          const nextTrace = normalizeTraceSettings(data.trace, event);
          const nextMemberView = normalizeMemberView(data.memberView, event, config.durationMinutes);
          const nextSelected = config.pools.some(
            (p) => p.id === data.selectedPool,
          )
            ? data.selectedPool
            : config.pools[0].id;
          const nextScenario = WAVE_SCENARIOS.includes(data.scenario)
            ? data.scenario
            : "random";
          pauseWorld('import');stopTimeExperiment(r);r.timeResult=null;r.entryScenario=normalizeEntryGoal(data.entryScenario,config,data.session.manual.count);r.timeView=normalizeTimeView(data.timeView,config);r.worldRunner=null;
          stopJob();
          stopMemberExperiment(r);
          clearRoundEstimate();
          r.session = migrateWaveState(data.session, {eventId:event.id, eventLabel:event.album || event.id});
          r.draft = nextDraft;
          r.selectedPool = nextSelected;
          r.experimentOptions = nextOptions;
          r.scenario = nextScenario;
          r.dirty = false;
          r.advancedText = null;
          r.draftSeed = null;
          r.results = null;
          r.sensitivity = null;
          r.clickSeconds = Number.isInteger(data.clickSeconds) && data.clickSeconds >= 0 && data.clickSeconds <= 5184000
            ? data.clickSeconds : Number.isInteger(data.clickMinutes) && data.clickMinutes >= 0 && data.clickMinutes <= 60 ? data.clickMinutes * 60 : 60;
          r.clickMinutes = r.clickSeconds / 60;
          r.timeMode = [0,1,3,5,10,30,60,300].includes(r.clickSeconds) ? String(r.clickSeconds) : "custom";
          r.trace = nextTrace;
          r.memberView = nextMemberView;
          r.memberResult = null;
          r.memberSensitivity = null;
          r.traceResult = null;
          r.traceRarity = null;
          save();
          render();
          refreshObservationContext();
          notify(
            tr(
              "Wave 记录已通过重算验证并恢复。",
              "Wave records restored after replay verification.",
              "Wave 記録を再計算検証して復元しました。",
            ),
          );
        } catch (e) {
          error(e);
        }
      },
      "change",
    );
    for (const id of [
      "wave-trials",
      "wave-experiment-seed",
      "wave-target-count",
      "wave-target-start",
      "wave-target-end",
      "wave-contrast",
      "wave-peak-threshold",
      "wave-manual-experiment",
      "wave-manual-times",
      "wave-manual-spacing",
      "wave-sensitivity-parameter",
      "wave-sensitivity-values",
    ])
      on(
        id,
        () => {
          try {
            experimentOptions();
          } catch {}
        },
        "change",
      );
    for (const box of container.querySelectorAll("[data-wave-compare]"))
      box.onchange = () => {
        try {
          experimentOptions();
        } catch {}
      };
    on("wave-experiment-run", () => runExperiment("comparison"));
    on("wave-sensitivity-run", () => runExperiment("sensitivity"));
    on("wave-demand-comparison", () =>
      runExperiment("comparison", [
        "demand-only",
        "probability-only",
        "combined",
      ]),
    );
    on("wave-experiment-cancel", () => {
      if (r.job) {
        r.job.terminate();
        r.job = null;
        r.progress = null;
        render();
        notify(
          tr(
            "已停止批量实验，手动记录未改变。",
            "Batch cancelled; manual records are unchanged.",
            "一括実験を中止しました。手動記録は変更していません。",
          ),
        );
      }
    });
    bindTimeline();
  }
  container.innerHTML =
    '<div class="wave-lab"><div class="wave-storage-host"></div><div class="wave-main"></div><div class="wave-observe"></div></div>';
  let observationCleanup = null;
  function refreshObservationContext() {
    if (r.storageLoading || r.storageLoadFailed || r.mounted !== container) return;
    observationCleanup?.();
    const c = r.session.config;
    observationCleanup = mountObservationPanel(q(".wave-observe"), {
      locale,
      context: {
        eventId: event.id,
        startDateTime: c.startDateTime,
        utcOffsetMinutes: c.utcOffsetMinutes,
        binMinutes: Number(r.binMinutes),
      },
      onChange: (result) => {
        r.observationResult = result;
        updateTimeline();
        r.memberRefresh?.();
      },
    });
  }
  r.clock?.dispose();
  r.clock=createWaveClock({...context.clockOptions,getState:()=>r.session,advance:seconds=>advanceWorld(seconds,true),speed:r.playSpeed || 1,
    onStatus:updateClockStatus,onError:error});
  const onVisibility=()=>{r.clock.setHidden(document.hidden);if(document.hidden && r.worldSavePending)save();if(!document.hidden)refreshRunningViews(true);};
  const onPointerUp=()=>{r.pointerInManual=false;};
  const onPageHide=()=>{pauseWorld('hidden');save();};
  document.addEventListener('visibilitychange',onVisibility);document.addEventListener('pointerup',onPointerUp);document.addEventListener('pointercancel',onPointerUp);window.addEventListener('pagehide',onPageHide);
  onVisibility();
  r.refresh = render;
  r.storageRefresh = updateStorageStatus;
  r.storageLoaded = () => { render(); refreshObservationContext(); };
  updateStorageStatus();
  render();
  if (r.storageLoading) loadSavedProgress();
  else { save(); refreshObservationContext(); }
  return () => {
    pauseWorld('unmounted');r.clock.dispose();stopTimeExperiment(r);
    document.removeEventListener('visibilitychange',onVisibility);document.removeEventListener('pointerup',onPointerUp);document.removeEventListener('pointercancel',onPointerUp);window.removeEventListener('pagehide',onPageHide);
    observationCleanup?.();
    save();
    if (r.mounted === container) {
      r.mounted = null;
      r.refresh = null;
      r.traceRefresh = null;
      r.memberRefresh = null;
      r.storageRefresh = null;
      r.storageLoaded = null;
      r.timeRefresh = null;
    }
  };
}
