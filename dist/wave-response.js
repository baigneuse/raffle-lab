/** Response envelopes change expected participant demand, never the draw threshold.
 * Actual arrivals remain stochastic in the Wave engine. Envelopes are piecewise
 * constant over simulated seconds, with explicit boundaries and no wall-clock use.
 * Amplitude is peak-normalized (0..1), not area-normalized: changing the shape can
 * change the total expected follow-on volume as well as its timing. */
const MAX_SECONDS = 86400 * 60;
const MAX_SEGMENTS = 240;
const numeric = (value, fallback, min, max, name, integer = false) => {
  const n = value === undefined ? fallback : value;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max || (integer && !Number.isSafeInteger(n)))
    throw Error(`Invalid follower response ${name}`);
  return n;
};
const durationValue = duration => numeric(duration,undefined,1,MAX_SECONDS,'duration',true);

/** Absence deliberately stays absent so old configurations replay unchanged. */
export function normalizeResponseCurve(raw, durationSeconds) {
  if (raw === undefined || raw === null) return undefined;
  const duration = durationValue(durationSeconds);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Invalid follower response curve');
  const type = raw.type ?? 'uniform';
  if (!['uniform','burst-decay','delayed-peak','custom'].includes(type)) throw Error('Unknown follower response curve');
  if (type === 'uniform') return {type};
  if (type === 'custom') {
    if (!Array.isArray(raw.points) || !raw.points.length || raw.points.length > 120) throw Error('Use 1–120 follower response points');
    let previous = -1;
    const points = raw.points.map(point => {
      if (!point || typeof point !== 'object' || Array.isArray(point)) throw Error('Invalid follower response point');
      const offsetSeconds = numeric(point.offsetSeconds,undefined,0,duration-1,'point offset',true);
      if (offsetSeconds <= previous) throw Error('Follower response points must be strictly ordered');
      previous = offsetSeconds;
      return {offsetSeconds,intensity:numeric(point.intensity,undefined,0,1,'point intensity')};
    });
    if (points[0].offsetSeconds !== 0) throw Error('The first follower response point must start at zero');
    return {type,points};
  }
  const minStep = Math.max(1,Math.ceil(duration/MAX_SEGMENTS));
  const stepSeconds = numeric(raw.stepSeconds,Math.max(60,minStep),minStep,Math.max(duration,60),'step seconds',true);
  if (type === 'burst-decay') return {type,stepSeconds,
    decayHalfLifeSeconds:numeric(raw.decayHalfLifeSeconds,Math.max(1,Math.floor(duration/4)),1,duration,'half-life seconds')};
  return {type,stepSeconds,
    peakSeconds:numeric(raw.peakSeconds,duration===1?0:Math.max(1,Math.floor(duration/3)),duration===1?0:1,duration-1,'peak seconds',true)};
}

/** Relative [offsetSeconds, delta] changes, ending at zero at the exclusive end.
 * Sum deltas into the existing per-pool or per-member event queue at publication
 * time + response delay. This is deterministic and independent of draw clicks. */
export function responseChanges(rawCurve, durationSeconds, count = 1) {
  const duration = durationValue(durationSeconds);
  const amplitude = numeric(count,1,0,20000000,'report weight');
  const curve = normalizeResponseCurve(rawCurve ?? {type:'uniform'},duration);
  let points;
  if (curve.type === 'uniform') points=[{offsetSeconds:0,intensity:1}];
  else if (curve.type === 'custom') points=curve.points;
  else {
    const offsets = new Set([0]);
    for (let at=curve.stepSeconds;at<duration;at+=curve.stepSeconds) offsets.add(at);
    if (curve.type==='delayed-peak') offsets.add(curve.peakSeconds);
    points=[...offsets].sort((a,b)=>a-b).map(offsetSeconds=>({offsetSeconds,
      intensity:curve.type==='burst-decay' ? 2**(-offsetSeconds/curve.decayHalfLifeSeconds)
        : curve.peakSeconds===0 ? 1 : offsetSeconds<=curve.peakSeconds ? offsetSeconds/curve.peakSeconds
        : (duration-offsetSeconds)/(duration-curve.peakSeconds),
    }));
  }
  const changes=[];
  let previous=0;
  for(const point of points){
    const next=point.intensity*amplitude;
    if(next!==previous)changes.push({offsetSeconds:point.offsetSeconds,delta:next-previous});
    previous=next;
  }
  if(previous!==0)changes.push({offsetSeconds:duration,delta:-previous});
  return changes;
}

/** Pure chart/inspection helper; outside the half-open response window is zero. */
export function responseIntensity(curve, durationSeconds, elapsedSeconds) {
  const duration=durationValue(durationSeconds);
  if (!Number.isFinite(elapsedSeconds) || elapsedSeconds<0 || elapsedSeconds>=duration) return 0;
  let active=0;
  for(const change of responseChanges(curve,duration)){
    if(change.offsetSeconds>elapsedSeconds)break;
    active+=change.delta;
  }
  return Math.max(0,Math.min(1,active));
}
