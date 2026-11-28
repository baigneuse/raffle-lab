/** Paired entry-time experiments replay the entire shared world before the user enters. */
import { hashSeed } from './engine.js';
import { createWave, advanceWaveSeconds, createWaveRunner, normalizeWaveConfig, inspectWavePool, inspectWaveRecent } from './wave-engine.js';
import { ENTRY_MECHANISMS, entryMechanismConfig } from './wave-entry-presets.js';
import { wilsonInterval, ExperimentCancelledError } from './wave-experiments.js';
import { shockGrowthBound, baselineGrowthBound } from './wave-demand.js';
import { memberBehaviorGrowthBound } from './wave-member-behavior.js';
export { ENTRY_MECHANISMS } from './wave-entry-presets.js';
export const ENTRY_COMPARISON_LIMITS=Object.freeze({trials:10000,tickets:1000,entryTimes:12,poolMinutes:50000000,expectedEntries:100000000,manualEntries:3000000});
const clone=value=>JSON.parse(JSON.stringify(value));
const integer=(value,min,max,name)=>{if(!Number.isSafeInteger(value)||value<min||value>max)throw Error(`${name} must be an integer from ${min} to ${max}.`);return value;};
const rangeAdd=(a,p)=>typeof p!=='number'||!Number.isFinite(p)?a:a?{min:Math.min(a.min,p),max:Math.max(a.max,p)}:{min:p,max:p};
const mergeRange=(a,b)=>!b?a:rangeAdd(rangeAdd(a,b.min),b.max);
function candidateSummary(config,poolId){
  const initial=createWave(config,'entry-summary');
  return {model:config.model,capacity:config.pools.reduce((n,p)=>n+p.capacity,0),
    baselineEntriesPerMinute:config.baseEntriesPerMinute,
    initialAvailable:Object.values(initial.pools).reduce((n,p)=>n+p.available,0),
    initialUnreleased:Object.values(initial.pools).reduce((n,p)=>n+p.unreleased,0),
    selectedInitialPolicy:inspectWavePool(initial,poolId),reportSignalCount:(config.temporal?.reportSignals||[]).reduce((n,r)=>n+r.count,0),
    follow:clone(config.follow),memberProbabilityEnabled:config.memberWave?.enabled&&config.memberWave.probabilityEnabled||false};
}
export function entryComparisonCandidates(rawConfig,options={}) {
  const config=normalizeWaveConfig(rawConfig),poolId=options.poolId??config.pools[0].id;
  if(!config.pools.some(p=>p.id===poolId))throw Error('The entry pool is outside the scenario.');
  const mechanisms=options.mechanisms??ENTRY_MECHANISMS;
  if(!Array.isArray(mechanisms)||!mechanisms.length||mechanisms.length>3||new Set(mechanisms).size!==mechanisms.length||mechanisms.some(id=>!ENTRY_MECHANISMS.includes(id)))
    throw Error('Select distinct entry comparison mechanisms.');
  return mechanisms.map(id=>({id,config:entryMechanismConfig(config,poolId,id,options)}));
}
function planComparison(rawConfig,options={}) {
  const config=normalizeWaveConfig(rawConfig),poolId=options.poolId??config.pools[0].id;
  const trials=integer(options.trials??100,1,ENTRY_COMPARISON_LIMITS.trials,'Repetitions');
  const tickets=integer(options.tickets??60,1,ENTRY_COMPARISON_LIMITS.tickets,'Tickets per entry time');
  const intervalSeconds=integer(options.intervalSeconds??3,0,5184000,'User interval seconds');
  const entryMinutes=options.entryMinutes??[5,15,30,60,90];
  if(!Array.isArray(entryMinutes)||!entryMinutes.length||entryMinutes.length>ENTRY_COMPARISON_LIMITS.entryTimes||new Set(entryMinutes).size!==entryMinutes.length)throw Error('Choose one to twelve distinct entry times.');
  entryMinutes.forEach(minute=>integer(minute,0,config.durationMinutes-1,'Entry minute'));
  if(entryMinutes.some(minute=>minute*60+(tickets-1)*intervalSeconds>=config.durationMinutes*60 || minute*60+tickets*intervalSeconds>config.durationMinutes*60))throw Error('A ticket sequence exceeds the simulation horizon; extend the duration or shorten the sequence.');
  const seed=String(options.seed??'entry-time-comparison');if(!seed||seed.length>140)throw Error('Use a seed with 1–140 characters.');
  const candidates=entryComparisonCandidates(config,{...options,poolId});
  const minutesPerTrial=entryMinutes.reduce((n,m)=>n+m+tickets*intervalSeconds/60,0);
  const poolMinutes=candidates.length*trials*config.pools.length*minutesPerTrial;
  const expectedEntries=candidates.reduce((n,c)=>{
    const v=c.config,b=v.memberWave?.behavior;
    const memberGrowth=v.memberWave?.enabled&&b?.enabled?memberBehaviorGrowthBound({...b,plans:v.memberWave.demandEnabled!==false?b.plans:[],followRules:v.memberWave.herdingEnabled!==false?b.followRules:[]},{},{sequential:Object.hasOwn(v,'baselineDemand')}):1;
    const shocks=v.memberWave?.enabled&&!v.memberWave.demandEnabled?[]:v.demandShocks;
    return n+v.baseEntriesPerMinute*minutesPerTrial*Math.max(1,...v.traffic.map(r=>r.multiplier))*baselineGrowthBound(v)*shockGrowthBound(shocks,v.pools)*v.follow.maxMultiplier*memberGrowth;
  },0)*trials;
  const manualEntries=candidates.length*trials*entryMinutes.length*tickets;
  if(poolMinutes>ENTRY_COMPARISON_LIMITS.poolMinutes||expectedEntries>ENTRY_COMPARISON_LIMITS.expectedEntries||manualEntries>ENTRY_COMPARISON_LIMITS.manualEntries)
    throw Error('Entry-time experiment exceeds the shared workload budget. Reduce repetitions, entry times, pools, traffic or tickets; no trials were silently removed.');
  return {config,poolId,trials,tickets,intervalSeconds,entryMinutes:[...entryMinutes],seed,candidates,poolMinutes,expectedEntries,worlds:candidates.length*trials*entryMinutes.length};
}
function runAtEntry(candidate,plan,entryMinute,seed,keepSample) {
  const initial=createWave(candidate.config,seed);
  const entry=advanceWaveSeconds(initial,entryMinute*60);
  const before=entry.pools[plan.poolId];
  const runner=createWaveRunner(entry);
  for(let ticket=0;ticket<plan.tickets;ticket++)runner.draw(plan.poolId,{advanceSeconds:plan.intervalSeconds});
  const end=runner.state;
  const records=end.manual.history;
  const after=end.pools[plan.poolId];
  const first=records.findIndex(r=>r.outcome),wins=records.reduce((n,r)=>n+Number(r.outcome),0);
  const probabilityRange=records.reduce((v,r)=>rangeAdd(v,r.effectiveP),null);
  let changes=0,previous;
  for(const record of records){if(previous!==undefined&&previous!==record.effectiveP)changes++;previous=record.effectiveP;}
  return {run:{firstWin:first<0?null:first+1,atLeastOne:wins>0,wins,tickets:records.length,
    entrySecond:entry.nowSeconds,lastDecisionSecond:records.at(-1)?.second??null,endSecond:end.nowSeconds,
    entryInventory:clone(before),endInventory:clone(after),
    otherEntriesBeforeEntry:entry.totalEntries,otherWinsBeforeEntry:entry.totalWins,
    otherEntries:end.totalEntries-entry.totalEntries-records.length,
    otherWins:end.totalWins-entry.totalWins-wins,
    selectedPoolOtherWins:after.wins-before.wins-wins,
    consumedDuringDraw:after.wins-before.wins,expiredDuringDraw:after.discarded-before.discarded,releasedDuringDraw:after.released-before.released,
    reportsBeforeEntry:entry.totalReports,reportsDuringDraw:end.totalReports-entry.totalReports,
    probabilityRange,probabilityChanges:changes,
  },sample:keepSample?{seed,entrySnapshot:{second:entry.nowSeconds,poolId:plan.poolId,ledger:clone(before),
    currentPolicy:inspectWavePool(entry,plan.poolId),recentActivity:inspectWaveRecent(entry,plan.poolId)},
    history:clone(records),lastDecisionSecond:records.at(-1)?.second??null,endSecond:end.nowSeconds,reportSignalsSeen:clone(end.reportSignalsSeen||[])}:null};
}
function aggregate(runs) {
  const trials=runs.length,successes=runs.filter(r=>r.atLeastOne).length;
  const mean=key=>runs.reduce((n,r)=>n+r[key],0)/trials;
  const first=new Map();for(const run of runs)if(run.firstWin!==null)first.set(run.firstWin,(first.get(run.firstWin)||0)+1);
  return {atLeastOneProbability:successes/trials,interval:wilsonInterval(successes,trials),meanWins:mean('wins'),meanTickets:mean('tickets'),
    meanOtherWins:mean('otherWins'),meanSelectedPoolOtherWins:mean('selectedPoolOtherWins'),
    meanOtherWinsBeforeEntry:mean('otherWinsBeforeEntry'),meanOtherEntriesBeforeEntry:mean('otherEntriesBeforeEntry'),meanOtherEntries:mean('otherEntries'),
    meanReportsBeforeEntry:mean('reportsBeforeEntry'),meanReportsDuringDraw:mean('reportsDuringDraw'),
    meanEntryAvailable:runs.reduce((n,r)=>n+r.entryInventory.available,0)/trials,
    meanEntryUnreleased:runs.reduce((n,r)=>n+r.entryInventory.unreleased,0)/trials,
    meanInventoryConsumed:mean('consumedDuringDraw'),meanExpiredSlots:mean('expiredDuringDraw'),meanReleasedSlots:mean('releasedDuringDraw'),
    noWinCount:trials-successes,firstWinDistribution:[...first].sort(([a],[b])=>a-b).map(([ticket,count])=>({ticket,count,probability:count/trials})),
    probabilityRange:runs.reduce((v,r)=>mergeRange(v,r.probabilityRange),null)};
}
function finish(plan,models) {
  for(const model of models)for(const entry of model.entries)entry.aggregate=aggregate(entry.runs);
  const pairs=models.reduce((n,m)=>n+Math.max(0,m.entries.length-1),0);
  const pairedDifferences=[];
  for(const model of models){const reference=model.entries[0];for(const entry of model.entries.slice(1)){
    const meanDifference=entry.runs.reduce((n,r,i)=>n+Number(r.atLeastOne)-Number(reference.runs[i].atLeastOne),0)/plan.trials;
    const radius=Math.sqrt(2*Math.log(2*Math.max(1,pairs)/.05)/plan.trials);
    const interval={low:Math.max(-1,meanDifference-radius),high:Math.min(1,meanDifference+radius)};
    pairedDifferences.push({modelId:model.id,referenceMinute:reference.entryMinute,entryMinute:entry.entryMinute,meanDifference,interval,
      confidence:.95,method:'paired-Hoeffding-Bonferroni',differenceDetected:plan.trials>1&&(interval.low>0||interval.high<0)});
  }}
  return {version:1,conditional:true,seed:plan.seed,trials:plan.trials,tickets:plan.tickets,poolId:plan.poolId,intervalSeconds:plan.intervalSeconds,
    entryMinutes:plan.entryMinutes,parameterVersion:`entry-analysis-${hashSeed(JSON.stringify(plan.config)).toString(16)}`,models,pairedDifferences,
    seedRule:'seed:entry:trial-index is paired across all entry times and mechanisms. Each world starts from the same configured activity origin; inventory is never reset at entry.',
    comparisonBasis:'Total pool capacities and baseline participant configuration are shared. Initial available versus unreleased inventory can differ because scheduled release is the tested hypothesis. Configured applicable member probability rules are retained; an editable target-member example rule is supplied only when none applies.',
    measurement:'Each branch advances after every manual ticket, including the final ticket, exactly like live entry clicks. Decision timestamps and the final clock are recorded separately. Before-entry and during-draw participant counts are separate. Later response demand is not treated as already submitted entries.',
    interpretation:'These are frequencies conditional on the configured mechanisms, participation and initial report assumptions, not probabilities that a real platform uses a mechanism.'};
}
const setupModels=plan=>plan.candidates.map(c=>({id:c.id,configSummary:candidateSummary(c.config,plan.poolId),entries:plan.entryMinutes.map(entryMinute=>({entryMinute,runs:[],sample:null}))}));
export function runEntryComparison(config,options={}) {
  const plan=planComparison(config,options),models=setupModels(plan);
  for(let i=0;i<plan.trials;i++)for(let j=0;j<plan.candidates.length;j++)for(let k=0;k<plan.entryMinutes.length;k++){
    const result=runAtEntry(plan.candidates[j],plan,plan.entryMinutes[k],`${plan.seed}:entry:${i}`,i===0);
    models[j].entries[k].runs.push(result.run);if(result.sample)models[j].entries[k].sample=result.sample;
  }
  return finish(plan,models);
}
export async function runEntryComparisonAsync(config,options={},hooks={}) {
  const plan=planComparison(config,options),models=setupModels(plan);
  let completed=0,lastYield=Date.now();hooks.onProgress?.({completed,total:plan.worlds});
  for(let i=0;i<plan.trials;i++)for(let j=0;j<plan.candidates.length;j++)for(let k=0;k<plan.entryMinutes.length;k++){
    if(hooks.isCancelled?.())throw new ExperimentCancelledError();
    const result=runAtEntry(plan.candidates[j],plan,plan.entryMinutes[k],`${plan.seed}:entry:${i}`,i===0);
    models[j].entries[k].runs.push(result.run);if(result.sample)models[j].entries[k].sample=result.sample;
    completed++;
    if(completed===plan.worlds||Date.now()-lastYield>=20){hooks.onProgress?.({completed,total:plan.worlds});await new Promise(resolve=>setTimeout(resolve,0));lastYield=Date.now();}
  }
  if(hooks.isCancelled?.())throw new ExperimentCancelledError();
  return finish(plan,models);
}
