/** Exact marginal Monte Carlo for independent pools with no report feedback.
 * Uses the live engine's normalized rules, demand allocation, release compiler
 * and Poisson sampler. It compresses arrivals between state-change boundaries;
 * it does not jump over pre-entry competition or simulate report feedback.
 */
import {hashSeed, nextRandom} from './engine.js';
import {normalizeWaveConfig, sampleWavePoisson} from './wave-engine.js';
import {demandRates} from './wave-demand.js';
import {compileMemberReleases, memberPoolPolicy, memberWaveEnabled} from './wave-member-rules.js';
import {wilsonInterval} from './wave-experiments.js';
const clone = value => JSON.parse(JSON.stringify(value));
const has = (value,key) => Object.hasOwn(value,key);
const uniformFor = seed => { let state=hashSeed(seed); return ()=>{const next=nextRandom(state);state=next.state;return next.random;}; };
const range = values => values.reduce((out,value)=>({min:Math.min(out.min,value),max:Math.max(out.max,value)}),{min:Infinity,max:-Infinity});
const finiteInteger = (value,min,max,label) => {if(!Number.isSafeInteger(value)||value<min||value>max)throw Error(`Invalid ${label}`);return value;};

export function researchBoundaries(config) {
  return [...new Set([0,config.durationMinutes,...config.traffic.flatMap(row=>[row.start,row.end]),
    ...config.demandShocks.flatMap(row=>[row.start,row.end]),
    ...config.pools.flatMap(pool=>[...pool.releases.map(row=>row.minute),...compileMemberReleases(config.memberWave,pool).flatMap(row=>[row.start,row.end])])])].sort((a,b)=>a-b);
}
function assertIndependent(config) {
  if(!['A','B'].includes(config.model))throw Error('Research aggregation supports only fixed probability and quota release models A/B.');
  const member=config.memberWave;
  if(config.follow.enabled && (!memberWaveEnabled(config)||member.herdingEnabled))throw Error('Research aggregation cannot ignore enabled report following.');
  if(memberWaveEnabled(config)) {
    if(member.probabilityEnabled)throw Error('Research aggregation requires unchanged configured probabilities.');
    const behavior=member.behavior;
    if(behavior?.enabled) {
      if(member.demandEnabled && behavior.plans.some(row=>row.enabled))throw Error('Research aggregation does not support planned transfers.');
      if(member.herdingEnabled && behavior.followRules.some(row=>row.enabled))throw Error('Research aggregation cannot ignore member report following.');
      if(!has(config,'baselineDemand')&&Object.keys(behavior.baseMemberWeights).length)throw Error('Migrate legacy member weights to independent baseline demand first.');
    }
  }
}
/** Compile all event/pool demand once. Only the independent target ledger is
 * sampled; other pools are marginalized, never removed from rate normalization. */
export function compileResearchCase(rawConfig,poolId,entryMinute,{boundaries=[]}={}) {
  const config=normalizeWaveConfig(rawConfig);assertIndependent(config);
  finiteInteger(entryMinute,0,config.durationMinutes-1,'entry minute');
  const pool=config.pools.find(pool=>pool.id===poolId);if(!pool)throw Error('Research target pool is missing.');
  const memberLots=compileMemberReleases(config.memberWave,pool);
  const scheduled=memberLots.length>0||config.model==='B';
  const releases=memberLots.length?memberLots.map(row=>({...row,kind:'member'})):
    config.model==='B'?pool.releases.map((row,index)=>({id:`pool-release-${index}`,start:row.minute,end:config.durationMinutes,amount:row.amount,rollover:pool.rollover,kind:'pool'})):[];
  const points=[...new Set([...researchBoundaries(config),...boundaries,entryMinute])].filter(value=>Number.isInteger(value)&&value>=0&&value<=entryMinute).sort((a,b)=>a-b);
  const demandConfig=memberWaveEnabled(config)&&!config.memberWave.demandEnabled?{...config,demandShocks:[]}:config;
  const segments=points.slice(0,-1).map((start,index)=>({start,end:points[index+1],rate:demandRates(demandConfig,start).rates[poolId],p:memberPoolPolicy(config,pool,start).configuredP}));
  return {config,poolId,pool,entryMinute,scheduled,releases,segments,configuredP:memberPoolPolicy(config,pool,entryMinute).configuredP,
    expectedBackgroundEntries:segments.reduce((sum,row)=>sum+row.rate*(row.end-row.start),0)};
}
function newLedger(plan) {return {entries:0,wins:0,available:plan.scheduled?0:plan.pool.capacity,remaining:plan.pool.capacity,
  unreleased:plan.scheduled?plan.pool.capacity:0,released:plan.scheduled?0:plan.pool.capacity,discarded:0};}
function releaseAt(plan,ledger,lots,minute) {
  for(const lot of lots)if(lot.started&&!lot.expired&&!lot.rollover&&lot.end===minute&&lot.kind==='member'){
    ledger.available-=lot.remaining;ledger.remaining-=lot.remaining;ledger.discarded+=lot.remaining;lot.remaining=0;lot.expired=true;
  }
  for(const lot of lots)if(!lot.started&&lot.start===minute){
    if(lot.kind==='pool'&&!lot.rollover){ledger.discarded+=ledger.available;ledger.remaining-=ledger.available;ledger.available=0;for(const old of lots)if(old.started)old.remaining=0;}
    lot.started=true;lot.remaining=lot.amount;ledger.available+=lot.amount;ledger.released+=lot.amount;ledger.unreleased-=lot.amount;
  }
}
function takeWins(ledger,lots,count) {
  let remaining=count;
  if(lots.length)for(const lot of lots.filter(lot=>lot.started&&!lot.expired&&lot.remaining>0).sort((a,b)=>(a.rollover?Infinity:a.end)-(b.rollover?Infinity:b.end))){
    const take=Math.min(lot.remaining,remaining);lot.remaining-=take;remaining-=take;if(!remaining)break;
  }
  if(lots.length&&remaining)throw Error('Research quota accounting mismatch.');
  ledger.available-=count;ledger.remaining-=count;ledger.wins+=count;
  if(ledger.available<0||ledger.remaining<0)throw Error('Research quota exceeded.');
}
/** Bernoulli geometric gaps have exactly the same distribution as deciding each
 * of count entries independently. The winning positions are ordered within the
 * interval, and quota exhaustion limits actual wins. */
function successfulEntries(count,p,uniform,quota) {
  if(p<=0||!count)return {wins:0,exhaustionPosition:null};
  if(p>=1)return {wins:count,exhaustionPosition:quota>0&&quota<=count?quota:null};
  const failureLog=Math.log1p(-p);let position=0,wins=0,exhaustionPosition=null;
  for(;;){position+=Math.floor(Math.log1p(-uniform())/failureLog)+1;if(position>count)return {wins,exhaustionPosition};wins++;if(wins===quota)exhaustionPosition=position;}
}
export function simulateResearchCase(plan,{seed,trialIndex=0,tickets=60,keepHistory=false}={}) {
  if(typeof seed!=='string'||!seed||seed.length>180)throw Error('A reproducible research seed is required.');
  finiteInteger(trialIndex,0,100000000,'trial index');finiteInteger(tickets,1,1000,'tickets');
  const ledger=newLedger(plan),lots=plan.releases.map(row=>({...row,remaining:0,started:false,expired:false})),history=[];
  const canonical=`${seed}:trial:${trialIndex}:${plan.poolId}`;
  for(const segment of plan.segments){
    releaseAt(plan,ledger,lots,segment.start);
    const before=keepHistory?clone(ledger):null;
    const key=`${canonical}:segment:${segment.start}:${segment.end}`;
    const count=sampleWavePoisson(segment.rate*(segment.end-segment.start),uniformFor(`${key}:arrivals`));
    const potential=successfulEntries(count,segment.p,uniformFor(`${key}:draw`),ledger.available);
    const won=Math.min(ledger.available,potential.wins);
    ledger.entries+=count;takeWins(ledger,lots,won);
    if(keepHistory)history.push({...segment,entries:count,wins:won,before,after:clone(ledger),
      effectivePRange:count?{min:before.available===0||(potential.exhaustionPosition!==null&&potential.exhaustionPosition<count)?0:segment.p,max:before.available>0?segment.p:0}:null,
      timestampSemantics:'All arrivals in [start,end) are sampled and quota is consumed in entry order; individual arrival timestamps are marginalized.'});
  }
  releaseAt(plan,ledger,lots,plan.entryMinute);
  const entrySnapshot={minute:plan.entryMinute,poolId:plan.poolId,...clone(ledger),configuredP:plan.configuredP,effectiveP:ledger.available>0?plan.configuredP:0};
  const manual=uniformFor(`${canonical}:manual`),manualHistory=[];
  for(let index=1;index<=tickets;index++){
    const before=clone(ledger),effectiveP=ledger.available>0?plan.configuredP:0,random=manual();
    const outcome=random<effectiveP;ledger.entries++;if(outcome)takeWins(ledger,lots,1);
    manualHistory.push({index,minute:plan.entryMinute,second:plan.entryMinute*60,poolId:plan.poolId,configuredP:plan.configuredP,effectiveP,random,outcome,
      availableBefore:before.available,availableAfter:ledger.available,unreleasedBefore:before.unreleased,unreleasedAfter:ledger.unreleased,
      winsBefore:before.wins,winsAfter:ledger.wins});
  }
  return {seed,trialIndex,poolId:plan.poolId,entrySnapshot,finalSnapshot:clone(ledger),manualHistory,...(keepHistory?{segments:history}:{})};
}
const median = values => {if(!values.length)return null;const sorted=[...values].sort((a,b)=>a-b),middle=Math.floor(sorted.length/2);return sorted.length%2?sorted[middle]:(sorted[middle-1]+sorted[middle])/2;};
function accumulator(plan,caseId,modelId,tickets){return {caseId,modelId,tickets,trials:0,successes:0,wins:0,available:0,unreleased:0,backgroundEntries:0,backgroundWins:0,entryP:[],drawP:[],availableValues:[],firstWins:[],firstHistogram:new Map(),depletedAtEntry:0,exhaustedDuringDraw:0,configuredP:plan.configuredP,expectedBackgroundEntries:plan.expectedBackgroundEntries};}
function add(acc,result){
  const rows=result.manualHistory.slice(0,acc.tickets),first=rows.find(row=>row.outcome),wins=rows.reduce((sum,row)=>sum+Number(row.outcome),0);
  acc.trials++;acc.successes+=Number(wins>0);acc.wins+=wins;acc.available+=result.entrySnapshot.available;acc.unreleased+=result.entrySnapshot.unreleased;
  acc.backgroundEntries+=result.entrySnapshot.entries;acc.backgroundWins+=result.entrySnapshot.wins;acc.availableValues.push(result.entrySnapshot.available);
  acc.entryP.push(result.entrySnapshot.effectiveP);acc.drawP.push(...new Set(rows.map(row=>row.effectiveP)));
  acc.depletedAtEntry+=Number(result.entrySnapshot.available===0);acc.exhaustedDuringDraw+=Number(result.entrySnapshot.available>0&&rows.at(-1).availableAfter===0);
  if(first){acc.firstWins.push(first.index);acc.firstHistogram.set(first.index,(acc.firstHistogram.get(first.index)||0)+1);}
}
function finish(acc){
  const {trials}=acc,threshold=Math.ceil(trials/2);let cumulative=0,censoredMedianFirstWin=null;
  const firstWinDistribution=[...acc.firstHistogram].sort(([a],[b])=>a-b).map(([ticket,count])=>({ticket,count,probability:count/trials}));
  for(const row of firstWinDistribution){cumulative+=row.count;if(cumulative>=threshold){censoredMedianFirstWin=row.ticket;break;}}
  return {caseId:acc.caseId,modelId:acc.modelId,tickets:acc.tickets,trials,atLeastOneProbability:acc.successes/trials,noWinProbability:1-acc.successes/trials,
    successes:acc.successes,noWinCount:trials-acc.successes,interval:wilsonInterval(acc.successes,trials),medianFirstWinAmongWinners:median(acc.firstWins),censoredMedianFirstWin,
    medianCensoring:censoredMedianFirstWin===null?`>${acc.tickets}`:null,meanWins:acc.wins/trials,meanTickets:acc.tickets,
    meanEntryAvailable:acc.available/trials,entryAvailableRange:range(acc.availableValues),meanEntryUnreleased:acc.unreleased/trials,
    configuredP:acc.configuredP,entryEffectiveProbabilityRange:range(acc.entryP),drawEffectiveProbabilityRange:range(acc.drawP),
    meanBackgroundEntries:acc.backgroundEntries/trials,expectedBackgroundEntries:acc.expectedBackgroundEntries,meanBackgroundWins:acc.backgroundWins/trials,
    depletedAtEntryProbability:acc.depletedAtEntry/trials,exhaustedDuringDrawProbability:acc.exhaustedDuringDraw/trials,firstWinDistribution};
}
export function runResearchStudy(study,{trials=study.trials,onProgress}={}) {
  finiteInteger(trials,1,100000,'trials');if(study.intervalSeconds!==0)throw Error('This batch path requires zero-second manual intervals.');
  if(!Array.isArray(study.ticketCounts)||!study.ticketCounts.length)throw Error('Missing ticket counts.');
  const tickets=study.ticketCounts.map(value=>finiteInteger(value,1,1000,'ticket count')),maxTickets=Math.max(...tickets);
  const boundaries=[...new Set([...study.models.flatMap(model=>researchBoundaries(normalizeWaveConfig(model.config))),...study.cases.map(row=>row.entryMinute)])];
  const rows=[],samples=[];let completed=0;
  for(const target of study.cases)for(const model of study.models){
    const plan=compileResearchCase(model.config,target.poolId,target.entryMinute,{boundaries});
    const acc=tickets.map(count=>accumulator(plan,target.id,model.id,count));
    for(let index=0;index<trials;index++){
      const result=simulateResearchCase(plan,{seed:study.seed,trialIndex:index,tickets:maxTickets,keepHistory:index===0});
      for(const item of acc)add(item,result);
      if(index===0)samples.push({caseId:target.id,modelId:model.id,...result});
    }
    rows.push(...acc.map(finish));completed++;onProgress?.({completed,total:study.cases.length*study.models.length,caseId:target.id,modelId:model.id});
  }
  return {version:1,studyId:study.id,seed:study.seed,trials,parameterVersion:study.parameterVersion,configFingerprint:study.parameterVersion??`research-${hashSeed(JSON.stringify(study.models)).toString(16)}`,
    ticketCounts:tickets,intervalSeconds:0,models:study.models.map(({id,label,releaseAssumption})=>({id,label,releaseAssumption})),cases:clone(study.cases),rows,samples,
    methodology:{algorithm:'Exact no-feedback independent-pool marginal Monte Carlo; live engine Poisson sampler, ordered Bernoulli gaps, and compiled release lots. No normal approximation.',
      seedRule:'seed:trial:index:poolID with independent arrivals/draw streams per common interval and one manual stream. Models share random inputs. The 30-ticket trial is the prefix of the same 60-ticket trial.',
      limitations:'Valid only for independent caps, fixed probabilities and disabled report following/transfers. All 53 pools remain in demand normalization. Other independent pool ledgers and report delays are analytically marginalized, not simulated or included in background counts. Counts in results refer to the selected pool.',
      historySemantics:'Every pre-entry interval samples all target-pool arrivals and consumes available quota. Release/expiry boundaries precede arrivals; arrivals at the entry boundary wait until after same-time manual draws. Segment aggregation has the same outcome distribution as the live second-clock engine, but uses a separate deterministic RNG schedule and is not a byte-exact live replay.',
      median:'medianFirstWinAmongWinners excludes no-win trials; censoredMedianFirstWin is the all-trial empirical median, null when not reached within the ticket budget.',
      interpretation:'Simulation frequencies conditional on research assumptions; neither official WithLIVE probabilities nor evidence of its internal mechanism.'}};
}
