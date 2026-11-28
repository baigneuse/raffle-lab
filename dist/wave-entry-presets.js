/** Editable, artist-independent entry-time example. Reports below are scenario inputs,
 * not invented winners or imported observational records. */
import { poolWaveConfig } from './wave-presets.js';
import { memberRuleWeight } from './wave-member-rules.js';
import { createWave, advanceWaveSeconds, normalizeWaveConfig, inspectWavePool, inspectWaveRecent } from './wave-engine.js';

const clone = value => JSON.parse(JSON.stringify(value));
const integer = (value,min,max,name) => {
  if (!Number.isInteger(value) || value<min || value>max) throw Error(`${name} must be an integer from ${min} to ${max}.`);
  return value;
};
export const ENTRY_MECHANISMS = Object.freeze(['fixed-follow','release-follow','multiplier-follow']);

/** Make only the draw-mechanism changes needed for an isolated comparison. */
export function entryMechanismConfig(rawConfig, poolId, mechanism, options={}) {
  if (!ENTRY_MECHANISMS.includes(mechanism)) throw Error('Unknown entry-time comparison mechanism.');
  const config=clone(rawConfig), pool=config.pools.find(p=>p.id===poolId);
  if(!pool)throw Error('The entry pool is outside the scenario.');
  config.model=mechanism==='release-follow'?'B':'A';
  config.follow={...config.follow,enabled:true};
  const old=config.memberWave;
  if(old || mechanism==='multiplier-follow') {
    config.memberWave={...(old||{}),enabled:mechanism==='multiplier-follow' || old?.enabled===true,
      releaseEnabled:false,probabilityEnabled:mechanism==='multiplier-follow',
      herdingEnabled:true,rules:clone(old?.rules||[])};
    const checked=normalizeWaveConfig(config);
    const selectedPool=checked.pools.find(p=>p.id===poolId);
    const hasApplicableRule=checked.memberWave.rules.some(r=>r.kind==='probability'&&r.enabled&&memberRuleWeight(r,selectedPool)!==null);
    if(mechanism==='multiplier-follow'&&!hasApplicableRule) {
      const memberIds=[...new Set(pool.memberIds||[])];
      const start=integer(options.probabilityStartMinute??0,0,config.durationMinutes-1,'Probability start');
      const end=integer(options.probabilityEndMinute??Math.min(config.durationMinutes,120),start+1,config.durationMinutes,'Probability end');
      const multiplier=options.probabilityMultiplier??3;
      if(!Number.isFinite(multiplier)||multiplier<0||multiplier>100)throw Error('Invalid comparison probability multiplier.');
      const used=new Set(config.memberWave.rules.map(r=>r.id));
      let id='entry-example-probability';while(used.has(id))id+='-x';
      config.memberWave.rules.push({id,kind:'probability',scope:memberIds.length?'member':'pool',
        targetIds:memberIds.length?memberIds:[poolId],start,end,multiplier,groupMode:'all',priority:0,
        source:{evidenceStatus:'assumption',title:'Editable entry-time comparison probability window'}});
    }
  }
  return normalizeWaveConfig(config);
}

export function makeEntryWaveScenario(event,pool,assumptions={},options={}) {
  if(!event?.pools?.some(p=>p.id===pool?.id))throw Error('Choose an event pool for the entry scenario.');
  const entryMinute=integer(options.entryMinute??30,0,86400,'Entry minute');
  const intervalSeconds=integer(options.intervalSeconds??3,0,5184000,'User interval seconds');
  const tickets=integer(options.tickets??60,1,1000,'Ticket count');
  const followDurationMinutes=integer(options.followDurationMinutes??120,1,1440,'Follow duration');
  const followDelayMinutes=integer(options.followDelayMinutes??0,0,1440,'Follow delay');
  const minimumDuration=Math.max(180,followDelayMinutes+followDurationMinutes+30,entryMinute+Math.ceil(tickets*intervalSeconds/60)+1);
  let config=options.baseConfig?clone(options.baseConfig):{
    eventId:event.id,eventLabel:event.album||event.id,model:'A',utcOffsetMinutes:540,durationMinutes:minimumDuration,
    pools:[poolWaveConfig(event,pool,assumptions,minimumDuration)],baseEntriesPerMinute:30,traffic:[],demandShocks:[],
    reportProbability:.6,reportDelayMin:0,reportDelayMax:8,rollover:true,
  };
  config.durationMinutes=integer(options.durationMinutes??Math.max(config.durationMinutes||0,minimumDuration),minimumDuration,86400,'Scenario duration');
  if(!config.pools.some(p=>p.id===pool.id))config.pools.push(poolWaveConfig(event,pool,assumptions,config.durationMinutes));
  config.eventId=event.id;config.eventLabel=event.album||event.id;
  const date=options.date||config.startDateTime?.slice(0,10)||new Date().toISOString().slice(0,10);
  config.startDateTime=options.startDateTime||`${date}T18:00`;
  config.follow={...config.follow,enabled:true,
    growthPerReport:options.growthPerReport??config.follow?.growthPerReport??.25,
    delayMinutes:followDelayMinutes,durationMinutes:followDurationMinutes,
    maxMultiplier:options.maxMultiplier??config.follow?.maxMultiplier??8,
    responseCurve:clone(options.responseCurve||{type:'delayed-peak',stepSeconds:60,peakSeconds:Math.min(1800,followDurationMinutes*30)}),
  };
  const releaseMinute=integer(options.releaseMinute??30,1,config.durationMinutes-1,'Example release minute');
  const selected=config.pools.find(p=>p.id===pool.id);
  const first=Math.floor(selected.capacity*.2);
  selected.releases=[{minute:0,amount:first},{minute:releaseMinute,amount:selected.capacity-first}];
  const stimulusReports=integer(options.stimulusReports??1,0,100000,'Scenario report stimulus');
  config.temporal={enabled:true,reportSignals:stimulusReports?[{second:0,poolId:pool.id,count:stimulusReports,
    source:'scenario-assumption',label:'Assumed initial report stimulus; not a simulated winner'}]:[]};
  const mechanism=options.mechanism??'fixed-follow';
  config=entryMechanismConfig(config,pool.id,mechanism,options);
  return {version:1,config,poolId:pool.id,entryMinute,intervalSeconds,tickets,mechanism,
    assumptions:{reportSignalCount:stimulusReports,reportSignalSecond:0,followDurationMinutes,followDelayMinutes,
      releaseMinute,initialReleaseFraction:.2,
      interpretation:'The initial report stimulus is an external scenario assumption. It does not create winners, consume inventory or become an observed/generated winning report.'}};
}

export function prepareEntryScenario(scenario,seed) {
  if(!scenario?.config)throw Error('Create an entry-time scenario first.');
  const entryMinute=integer(scenario.entryMinute,0,scenario.config.durationMinutes-1,'Entry minute');
  const state=advanceWaveSeconds(createWave(scenario.config,seed),entryMinute*60);
  if(!state.pools[scenario.poolId])throw Error('The entry pool is outside the scenario.');
  return {...scenario,state,entrySnapshot:{second:state.nowSeconds,poolId:scenario.poolId,
    ledger:clone(state.pools[scenario.poolId]),currentPolicy:inspectWavePool(state,scenario.poolId),
    recentActivity:inspectWaveRecent(state,scenario.poolId)}};
}
