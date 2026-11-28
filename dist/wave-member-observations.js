/** Bridge existing, auditable observation rows to configured member identities.
 * Reports are a selected sample. No population denominator or posterior model
 * probability is inferred, and unknown member/group identities remain unknown. */
import { deduplicateObservations, parseObservationTime, observationSummary } from './wave-observations.js';
import { translateData } from './data-i18n.js';

const fold = value => String(value ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
const translated = value => [...new Set([value, translateData(value, 'en'), translateData(value, 'ja')].filter(Boolean))];
const addAlias = (map, name, value) => {
  if (!name) return;
  const key = fold(name), values = map.get(key) || new Map();
  values.set(JSON.stringify(value), value);
  map.set(key, values);
};
const resolve = (map, name) => {
  const values = map.get(fold(name));
  return values?.size === 1 ? [...values.values()][0] : null;
};
const blank = () => ({ reportRows: 0, winningReportRows: 0, losingReportRows: 0,
  knownWins: 0, knownEntries: 0, unknownWinRows: 0, unknownEntryRows: 0, populationWinRate: null });
function add(target, row, weight) {
  target.reportRows += weight;
  if (row.outcome === 'win' || (row.wins ?? 0) > 0) target.winningReportRows += weight;
  if (row.outcome === 'loss' || row.wins === 0) target.losingReportRows += weight;
  target.knownWins += (row.wins ?? 0) * weight;
  target.knownEntries += (row.entries ?? 0) * weight;
  if (row.wins === null) target.unknownWinRows += weight;
  if (row.entries === null) target.unknownEntryRows += weight;
}
function identityMaps(event) {
  const member = new Map(), prize = new Map(), venue = new Map();
  for (const pool of event.pools) {
    const ids = [...new Set(pool.memberIds || (pool.isGroup ? [] : [pool.member]))].filter(Boolean).sort();
    for (const id of ids) addAlias(member, id, { memberIds: [id], groupId: null });
    if (ids.length) {
      const identity = { memberIds: ids, groupId: pool.isGroup ? (pool.groupId || pool.member) : null };
      for (const name of translated(pool.member)) addAlias(member, name, identity);
      if (pool.isGroup) addAlias(member, pool.groupId, identity);
      addAlias(member, pool.id, identity);
    }
    for (const name of [pool.prizeId, ...translated(pool.prizeName)]) addAlias(prize, name, pool.prizeId);
    for (const name of [...translated(pool.venue), pool.venueFullName]) addAlias(venue, name, pool.venue);
  }
  return { member, prize, venue };
}

export function aggregateMemberObservations(rows, {
  event, startDateTime, utcOffsetMinutes, binMinutes = 15, timeBasis = 'reportedAt',
  groupAttribution = 'fractional', memberIds = [], venues = [], prizeIds = [], excludeForwarded = true,
} = {}) {
  if (!event?.id || !Array.isArray(event.pools)) throw Error('An event with configured member associations is required.');
  if (!Array.isArray(rows) || rows.length > 20000) throw Error('At most 20,000 observation records are supported.');
  if (!Number.isInteger(binMinutes) || binMinutes < 1 || binMinutes > 1440) throw Error('Invalid observation bin size.');
  if (!['reportedAt', 'appliedAt'].includes(timeBasis)) throw Error('Invalid observation time basis.');
  if (!['fractional', 'separate'].includes(groupAttribution)) throw Error('Invalid group attribution.');
  const start = parseObservationTime(startDateTime, utcOffsetMinutes);
  const maps = identityMaps(event);
  const scoped = rows.filter(row => !row.eventId || row.eventId === event.id);
  const deduped = deduplicateObservations(scoped, { excludeForwarded });
  const excluded = [...deduped.excluded, ...rows.filter(row => row.eventId && row.eventId !== event.id)
    .map(row => ({ ...row, exclusionReason: 'different-event' }))];
  const bins = new Map(), totals = Object.create(null), unresolved = [], placed = [];
  for (const row of deduped.included) {
    const at = row[timeBasis];
    const minute = at ? (parseObservationTime(at, utcOffsetMinutes) - start) / 60000 : null;
    const identity = resolve(maps.member, row.member);
    const prizeId = resolve(maps.prize, row.prize), venue = resolve(maps.venue, row.venue);
    const missing = [];
    if (minute === null) missing.push('missing-time');
    if (!identity) missing.push(row.member ? 'unknown-or-ambiguous-member' : 'missing-member');
    if (prizeIds.length && !prizeId) missing.push('unresolved-prize-filter');
    if (venues.length && !venue) missing.push('unresolved-venue-filter');
    if (identity && (prizeId || venue) && !event.pools.some(pool =>
      (!prizeId || pool.prizeId === prizeId) && (!venue || pool.venue === venue) &&
      (identity.groupId ? pool.isGroup && (pool.groupId || pool.member) === identity.groupId
        : !pool.isGroup && (pool.memberIds || [pool.member]).includes(identity.memberIds[0]))))
      missing.push('inconsistent-member-prize-or-venue');
    if (prizeIds.length && prizeId && !prizeIds.includes(prizeId)) continue;
    if (venues.length && venue && !venues.includes(venue)) continue;
    if (missing.length) { unresolved.push({ id: row.id, minute, reasons: missing, row }); continue; }
    const contributions = identity.groupId && groupAttribution === 'separate'
      ? [{ id: `group:${identity.groupId}`, weight: 1 }]
      : identity.memberIds.map(id => ({ id, weight: 1 / identity.memberIds.length }));
    // Filter after attribution: restricting to one member never reassigns the
    // other members' fractional contribution to that member.
    const selected = contributions.filter(item => !memberIds.length || memberIds.includes(item.id));
    if (!selected.length) continue;
    const key = Math.floor(minute / binMinutes) * binMinutes;
    if (!bins.has(key)) bins.set(key, { start: key, end: key + binMinutes, members: Object.create(null) });
    const bin = bins.get(key);
    for (const { id, weight } of selected) {
      bin.members[id] ||= blank(); totals[id] ||= blank();
      add(bin.members[id], row, weight); add(totals[id], row, weight);
    }
    placed.push({ id: row.id, minute, attributions: selected, prizeId, venue, row });
  }
  return { eventId: event.id, members: Object.keys(totals), bins: [...bins.values()].sort((a,b) => a.start-b.start),
    totals, placed, unresolved, excluded, records: deduped.records,
    summary: { ...observationSummary(scoped, { excludeForwarded }), placedRows: placed.length, unresolvedRows: unresolved.length },
    populationWinRate: null, denominatorStatus: 'selected-reports-not-population', groupAttribution, timeBasis, binMinutes,
    notice: 'Attributed report rows are not winner counts, complete entry totals, or population win probabilities.' };
}

/** A descriptive check against an explicitly supplied pattern, never P(model|data).
 * Exact row times are used, so arbitrary window endpoints do not depend on bins. */
export function summarizeObservedMemberPattern(aggregation, pattern) {
  if (!Array.isArray(pattern?.windows) || !pattern.windows.length) throw Error('Declare comparison windows first.');
  let earlierEnd = -Infinity;
  const windows = pattern.windows.map(window => {
    if (!window.memberId || !Number.isFinite(window.start) || !Number.isFinite(window.end) || window.end <= window.start || window.start < earlierEnd ||
      !Number.isFinite(window.minReports ?? 1) || (window.minReports ?? 1) < 0 ||
      !Number.isFinite(window.minShare ?? 0) || (window.minShare ?? 0) < 0 || (window.minShare ?? 0) > 1)
      throw Error('Observation windows must be chronological and non-overlapping.');
    earlierEnd = window.end;
    const counts = Object.create(null);
    for (const entry of aggregation.placed) {
      if (entry.minute < window.start || entry.minute >= window.end) continue;
      if (!(entry.row.outcome === 'win' || (entry.row.wins ?? 0) > 0)) continue;
      for (const { id, weight } of entry.attributions) counts[id] = (counts[id] || 0) + weight;
    }
    const total = Object.values(counts).reduce((a,b) => a+b,0), target = counts[window.memberId] || 0;
    const competitors = Object.entries(counts).filter(([id]) => id !== window.memberId).map(([,n]) => n);
    const lead = pattern.strictLead === false ? competitors.every(n => target >= n) : competitors.every(n => target > n);
    const unidentified = aggregation.unresolved.filter(entry => entry.minute === null || (entry.minute >= window.start && entry.minute < window.end));
    const share = total > 0 ? target / total : null;
    const matchesKnownRows = total > 0 && target > 0 && target >= (window.minReports ?? 1) && share >= (window.minShare ?? 0) && lead;
    return { ...window, counts, winningReportRows: total, targetReportRows: target, shareOfAttributedReports: share,
      unresolvedRows: unidentified.length, matchesKnownRows, completeAttribution: unidentified.length === 0,
      populationWinRate: null };
  });
  return { windows, sampleMatches: windows.every(w => w.winningReportRows > 0 && w.completeAttribution)
      ? windows.every(w => w.matchesKnownRows) : null,
    frequency: null, modelProbability: null, populationWinRate: null,
    interpretation: 'Descriptive report-sample pattern only; missing identities/times may prevent a conclusion. No model posterior is inferred.' };
}

export function getMemberObservationComparison(rows, { event, config, filters = {}, pattern } = {}) {
  const aggregation = aggregateMemberObservations(rows, {
    event, startDateTime: config.startDateTime, utcOffsetMinutes: config.utcOffsetMinutes,
    ...filters, groupAttribution: filters.groupAttribution ?? pattern?.groupAttribution ?? 'fractional',
    memberIds: filters.memberIds ?? pattern?.memberIds ?? [],
    venues: filters.venues ?? pattern?.venues ?? [], prizeIds: filters.prizeIds ?? pattern?.prizeIds ?? [],
  });
  return { ...aggregation, pattern: pattern ? summarizeObservedMemberPattern(aggregation, pattern) : null };
}
