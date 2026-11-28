/** Independent presentation clock for the existing deterministic Wave engine.
 * The engine owns simulated time and event ordering. This adapter only requests
 * bounded integer-second advances; every request remains in the engine action log.
 */
const finite = (value, min, max, label) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
    throw new Error(`${label} must be between ${min} and ${max}.`);
  return value;
};
const monotonicNow = () => globalThis.performance?.now?.() ?? Date.now();

/**
 * getState() supplies the current Wave state; advance(seconds) must synchronously
 * replace it with the engine's result. Keep this controller out of saved worlds.
 *
 * runAction(fn) commits one bounded due playback chunk before a synchronous user
 * action. A user interval (e.g. 3 s) advances the shared world in addition to elapsed
 * playback time. A zero interval leaves playback independent, not permanently paused.
 * CPU time spent processing either advance is excluded from future playback debt.
 * Under load the displayed, actually processed simulation time may run slower than
 * the requested speed; no unprocessed time is represented as already simulated.
 */
export function createWaveClock({
  getState, advance, onStatus = () => {}, onError = () => {},
  now = monotonicNow,
  scheduler = {setTimeout:(fn,ms) => globalThis.setTimeout(fn,ms),clearTimeout:id => globalThis.clearTimeout(id)},
  tickMilliseconds = 250, maxChunkSeconds = 5, speed = 1,
} = {}) {
  if (typeof getState !== 'function' || typeof advance !== 'function') throw new Error('Wave clock needs getState and advance functions.');
  if (typeof now !== 'function' || typeof scheduler?.setTimeout !== 'function' || typeof scheduler?.clearTimeout !== 'function') throw new Error('Invalid Wave clock scheduler.');
  finite(tickMilliseconds,1,60000,'Clock tick');
  finite(maxChunkSeconds,1,3600,'Clock chunk');
  if (!Number.isInteger(maxChunkSeconds)) throw new Error('Clock chunk must use whole seconds.');
  speed = finite(speed,.01,3600,'Clock speed');
  let playing = false, hidden = false, disposed = false, busy = false;
  let reason = 'paused', timer = null, generation = 0, anchor = null, pending = 0, lastError = null;
  const wall = () => finite(now(),0,Number.MAX_SAFE_INTEGER,'Clock timestamp');
  function bounds() {
    const state = getState();
    const second = state?.nowSeconds ?? (state?.now * 60);
    const horizon = state?.config?.durationMinutes * 60;
    if (!Number.isInteger(second) || second < 0 || !Number.isInteger(horizon) || horizon < second)
      throw new Error('Invalid simulated clock bounds.');
    return {second,horizon,remaining:horizon-second};
  }
  const status = () => ({playing,speed,reason,hidden,disposed,pendingSeconds:pending,
    nowSeconds:bounds().second,horizonSeconds:bounds().horizon,error:lastError?.message || null});
  function emit() { try { onStatus(status()); } catch {} }
  function cancel() {
    generation++;
    if (timer !== null) scheduler.clearTimeout(timer);
    timer = null;
  }
  function stop(nextReason) {
    playing = false; reason = nextReason; pending = 0; anchor = null;
    cancel(); emit();
  }
  function fail(error) {
    lastError = error;
    stop('error');
    try { onError(error); } catch {}
  }
  function collect() {
    if (!playing || anchor === null) return;
    const time = wall();
    pending += Math.max(0,time-anchor) / 1000 * speed;
    anchor = Math.max(anchor,time);
  }
  function schedule() {
    if (!playing || hidden || disposed || timer !== null) return;
    const token = generation;
    // Yield between chunks, even when a delayed timer leaves several chunks due.
    const delay = pending + 1e-9 >= 1 ? 0 : tickMilliseconds;
    timer = scheduler.setTimeout(() => {
      if (token !== generation || !playing || hidden || disposed) return;
      timer = null;
      try { flush(); } catch { /* flush already paused and reported the failure. */ }
      schedule();
    },delay);
  }
  function flush() {
    if (!playing || hidden || disposed || busy) return 0;
    let seconds = 0;
    try {
      collect();
      const before = bounds();
      if (!before.remaining) { stop('ended'); return 0; }
      seconds = Math.min(before.remaining,maxChunkSeconds,Math.floor(pending+1e-9));
      if (!seconds) return 0;
      busy = true;
      const result = advance(seconds);
      if (result?.then) throw new Error('Wave clock advance must be synchronous.');
      const after = bounds();
      if (after.second !== before.second + seconds) throw new Error('Wave clock advance did not commit the requested seconds.');
      pending = Math.max(0,pending-seconds);
      // Do not accumulate CPU work as more demand to process.
      anchor = wall();
      if (!after.remaining) stop('ended');
      else emit();
      return seconds;
    } catch(error) { fail(error); throw error; }
    finally { busy = false; }
  }
  function start() {
    if (disposed || playing) return false;
    if (hidden) { reason='hidden'; emit(); return false; }
    try {
      if (!bounds().remaining) { stop('ended'); return false; }
      anchor=wall();pending=0;lastError=null;playing=true;reason='playing';
      emit();schedule();return playing;
    } catch(error) { fail(error); return false; }
  }
  function pause(nextReason='paused') {
    if (disposed) return;
    // Pause at the displayed completed time; discard unprocessed wall-clock debt.
    stop(nextReason);
  }
  function setSpeed(value) {
    const next = finite(value,.01,3600,'Clock speed');
    if (disposed) return;
    try { collect();speed=next;cancel();emit();schedule(); }
    catch(error) { fail(error); throw error; }
  }
  function runAction(action) {
    if (typeof action !== 'function') throw new Error('Wave clock action must be a function.');
    if (disposed) return undefined;
    if (busy) throw new Error('Wave clock action cannot overlap an advance.');
    flush();
    cancel();
    busy=true;
    try {
      const result=action();
      if (result?.then) throw new Error('Wave clock action must be synchronous.');
      if (playing) {
        anchor=wall();
        if (!bounds().remaining) stop('ended');
      }
      return result;
    } catch(error) { fail(error); throw error; }
    finally { busy=false;schedule(); }
  }
  function setHidden(value) {
    hidden=!!value;
    if (hidden) pause('hidden');
    else emit(); // Returning to the page never starts or catches up the clock.
  }
  function dispose() {
    if (disposed) return;
    disposed=true;stop('disposed');
  }
  return {start,pause,setSpeed,flush,runAction,setHidden,dispose,get status(){return status();}};
}
