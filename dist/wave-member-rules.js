/** Data-driven hierarchy for probability windows and independent quota lots.
 * Rules describe research assumptions. No artist, member or observation is built in. */
const SCOPES = ['campaign', 'member', 'prize', 'pool'];
const DEFAULT_ORDER = ['pool', 'prize', 'member', 'campaign'];
// Decision ordering uses JavaScript's deterministic string order, never locale collation.
const compareIds = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const own = (o, k) => Object.hasOwn(o, k);
const fail = message => { throw new Error(message); };
function number(value, fallback, min, max, name, integer = false) {
  const n = value === undefined ? fallback : value;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) fail(`Invalid member ${name}`);
  return n;
}
function strings(value, name) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 200 || value.some(v => typeof v !== 'string' || !v || v.length > 160 || ['__proto__','prototype','constructor'].includes(v))) fail(`Invalid member ${name}`);
  return [...new Set(value)];
}
export function memberWaveEnabled(config) { return config.memberWave?.enabled === true; }
function enabledRules(memberWave, kind) {
  if (!memberWave?.enabled || (kind === 'release' ? !memberWave.releaseEnabled : !memberWave.probabilityEnabled)) return [];
  return memberWave.rules.filter(r => r.enabled && r.kind === kind);
}
export function memberRuleWeight(rule, pool) {
  if (rule.venues.length && !rule.venues.includes(pool.venue)) return null;
  if (rule.prizeIds.length && !rule.prizeIds.includes(pool.prizeId)) return null;
  if (rule.scope === 'pool' && !rule.targetIds.includes(pool.id)) return null;
  if (rule.scope === 'prize' && !rule.targetIds.includes(pool.prizeId)) return null;
  if (rule.scope === 'member') {
    if (!pool.memberIds.some(id => rule.targetIds.includes(id))) return null;
    if (pool.isGroup) {
      if (rule.groupMode === 'individual') return null;
      if (rule.groupMode === 'weighted') return rule.groupWeight > 0 ? rule.groupWeight : null;
    }
  }
  return 1;
}
function highestTier(memberWave, candidates) {
  if (!candidates.length) return [];
  const scopeRank = Math.min(...candidates.map(x => memberWave.scopeOrder.indexOf(x.rule.scope)));
  const scoped = candidates.filter(x => memberWave.scopeOrder.indexOf(x.rule.scope) === scopeRank);
  const specificity = r => Number(r.venues.length > 0) + Number(r.prizeIds.length > 0);
  const specific = Math.max(...scoped.map(x => specificity(x.rule)));
  return scoped.filter(x => specificity(x.rule) === specific);
}
export function compileMemberReleases(memberWave, pool) {
  const matches = enabledRules(memberWave, 'release').flatMap(rule => {
    const weight = memberRuleWeight(rule, pool);
    return weight === null ? [] : [{ rule, weight }];
  });
  // A more specific release rule replaces the whole inherited release schedule.
  // Within the chosen tier, every release is a separately accounted quota lot.
  return highestTier(memberWave, matches).map(({ rule, weight }) => ({
    id: rule.id, start: rule.start, end: rule.end,
    amount: Math.floor((rule.amountMode === 'fraction' ? pool.capacity * rule.amount : rule.amount) * weight),
    rollover: rule.rollover,
  })).sort((a,b) => a.start - b.start || a.end - b.end || compareIds(a.id,b.id));
}
export function normalizeMemberWave(raw, pools, duration) {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object' || Array.isArray(raw)) fail('Invalid member-wave configuration');
  const order = raw.scopeOrder ?? DEFAULT_ORDER;
  if (!Array.isArray(order) || order.length !== 4 || new Set(order).size !== 4 || order.some(x => !SCOPES.includes(x))) fail('Member scopeOrder must list pool, prize, member and campaign once');
  const combination = raw.combination ?? 'max';
  if (!['max','mean','priority'].includes(combination)) fail('Invalid member multiplier combination');
  if (!Array.isArray(raw.rules ?? []) || (raw.rules ?? []).length > 400) fail('At most 400 member rules are supported');
  const seen = new Set();
  const all = {
    member: new Set(pools.flatMap(p => p.memberIds)),
    prize: new Set(pools.map(p => p.prizeId)),
    pool: new Set(pools.map(p => p.id)),
  };
  const rules = (raw.rules ?? []).map((r,i) => {
    if (!r || typeof r !== 'object' || Array.isArray(r)) fail('Invalid member rule');
    const id = String(r.id ?? `member-rule-${i+1}`);
    if (!id || id.length > 160 || seen.has(id) || ['__proto__','prototype','constructor'].includes(id)) fail('Invalid or duplicate member rule ID');
    seen.add(id);
    const kind = r.kind ?? 'probability', scope = r.scope ?? 'member';
    if (!['release','probability'].includes(kind) || !SCOPES.includes(scope)) fail('Invalid member rule kind or scope');
    const targetIds = strings(r.targetIds, 'targets');
    if (scope === 'campaign' ? targetIds.length > 0 : !targetIds.length || targetIds.some(id => !all[scope].has(id))) fail(`Unknown or empty member ${scope} target`);
    const venues = strings(r.venues, 'venues'), prizeIds = strings(r.prizeIds, 'prizes');
    if (venues.some(v => !pools.some(p => p.venue === v)) || prizeIds.some(id => !all.prize.has(id))) fail('Unknown member rule venue or prize');
    const start = number(r.start, 0, 0, duration - 1, 'window start', true);
    const end = number(r.end, duration, 1, duration, 'window end', true);
    if (end <= start) fail('Reversed member rule window');
    const groupMode = r.groupMode ?? 'individual';
    if (!['individual','all','weighted'].includes(groupMode)) fail('Invalid member group inheritance');
    const rule = { id, label: String(r.label ?? id).slice(0,400), enabled: r.enabled !== false,
      kind, scope, targetIds, venues, prizeIds, start, end, groupMode,
      groupWeight: number(r.groupWeight, .5, 0, 1, 'group weight'),
      priority: number(r.priority, 0, -1000000, 1000000, 'priority', true),
    };
    if (kind === 'release') {
      const amountMode = r.amountMode ?? 'count';
      if (!['count','fraction'].includes(amountMode)) fail('Invalid member release amount mode');
      Object.assign(rule, {amountMode, amount:number(r.amount, amountMode === 'fraction' ? .5 : 1, 0, amountMode === 'fraction' ? 1 : 1000000, 'release amount', amountMode === 'count'), rollover:r.rollover !== false});
    } else rule.multiplier = number(r.multiplier, 1, 0, 100, 'probability multiplier');
    if (own(r, 'source')) {
      if (!r.source || typeof r.source !== 'object' || Array.isArray(r.source)) fail('Invalid member rule evidence');
      rule.source = JSON.parse(JSON.stringify(r.source));
    }
    return rule;
  });
  const normalized = { enabled: raw.enabled === true, releaseEnabled:raw.releaseEnabled === true,
    probabilityEnabled:raw.probabilityEnabled === true, demandEnabled:raw.demandEnabled !== false,
    herdingEnabled:raw.herdingEnabled !== false, combination, scopeOrder:[...order], rules };
  for (const pool of pools) {
    const amount = compileMemberReleases(normalized,pool).reduce((n,r) => n+r.amount,0);
    if (amount > pool.capacity) fail(`Member releases exceed capacity for pool ${pool.id}: ${amount} > ${pool.capacity}`);
  }
  return normalized;
}
export function memberPoolPolicy(config, pool, minute) {
  const memberWave = config.memberWave;
  const baseProbability = config.model === 'C' ? null : config.model === 'D'
    ? (pool.probabilitySchedule.find(r => minute >= r.start && minute < r.end)?.p ?? pool.p) : pool.p;
  const matches = enabledRules(memberWave, 'probability').flatMap(rule => {
    if (minute < rule.start || minute >= rule.end) return [];
    const weight = memberRuleWeight(rule,pool);
    return weight === null ? [] : [{rule,weight,multiplier:1+(rule.multiplier-1)*weight}];
  });
  let selected = highestTier(memberWave,matches);
  let multiplier = 1;
  if (selected.length) {
    if (memberWave.combination === 'priority') selected = [selected.sort((a,b) => b.rule.priority - a.rule.priority || compareIds(a.rule.id,b.rule.id))[0]];
    multiplier = memberWave.combination === 'mean' ? selected.reduce((n,x) => n+x.multiplier,0)/selected.length : Math.max(...selected.map(x=>x.multiplier));
  }
  return { baseProbability, multiplier, configuredP:baseProbability === null ? null : Math.min(1,baseProbability*multiplier),
    ruleIds:selected.map(x=>x.rule.id), reportProbability:pool.reportProbability ?? config.reportProbability,
    releaseRules:compileMemberReleases(memberWave,pool),
  };
}
