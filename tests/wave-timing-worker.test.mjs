import test from "node:test";
import assert from "node:assert/strict";
import { Worker } from "node:worker_threads";
import { createWave } from "../dist/wave-engine.js";
import { captureTimingSnapshot } from "../dist/wave-trace-analysis.js";

// Run the shipped browser worker in an actual worker thread, not a synchronous mock.
function timingWorker() {
  const url = new URL("../dist/wave-timing-worker.js", import.meta.url).href;
  const worker = new Worker(
    `const {parentPort}=require('node:worker_threads');globalThis.self={postMessage:data=>parentPort.postMessage(data)};import(${JSON.stringify(url)}).then(()=>{parentPort.on('message',data=>self.onmessage({data}));parentPort.postMessage({type:'ready'});});`,
    { eval: true },
  );
  const messages = [];
  worker.on("message", (message) => messages.push(message));
  const waitFor = (predicate) => new Promise((resolve, reject) => {
    const previous = messages.find(predicate);
    if (previous) return resolve(previous);
    const cleanup = () => {
      clearTimeout(timer);
      worker.off("message", receive);
      worker.off("error", failed);
    };
    const receive = (message) => {
      if (predicate(message)) { cleanup(); resolve(message); }
    };
    const failed = (error) => { cleanup(); reject(error); };
    const timer = setTimeout(() => failed(Error("Timing worker response timed out")), 20000);
    worker.on("message", receive);
    worker.on("error", failed);
  });
  return { worker, messages, waitFor };
}

test("real timing worker compares four strategies from one snapshot and reproduces exact scheduled-probability thresholds", async () => {
  const { worker, messages, waitFor } = timingWorker();
  try {
    await waitFor((m) => m.type === "ready");
    const state = createWave({
      eventId: "timing-fixture",
      startDateTime: "2030-01-01T12:00",
      utcOffsetMinutes: 540,
      durationMinutes: 120,
      model: "D",
      baseEntriesPerMinute: 0,
      reportProbability: 0,
      pools: [{
        id: "only", p: 0, capacity: 1000, weight: 1,
        probabilitySchedule: [{ start: 1, end: 120, p: 1 }],
      }],
    }, "timing-source");
    const snapshot = captureTimingSnapshot(state, { eventId: "timing-fixture", poolId: "only" });
    const untouched = structuredClone(snapshot);
    const options = { poolId: "only", tickets: 60, trials: 2, seed: "paired-timing" };
    worker.postMessage({ id: "first", type: "timing", snapshot, options });
    const first = await waitFor((m) => m.id === "first" && ["result", "error"].includes(m.type));
    assert.equal(first.type, "result", first.error);
    const firstPositions = Object.fromEntries(first.result.strategies.map((s) => [s.id, s.runs[0].firstWin]));
    assert.deepEqual(firstPositions, {
      instant: null,
      "ten-seconds": 7,
      minute: 2,
      "wait-thirty": 1,
    });
    assert.ok(messages.some((m) => m.id === "first" && m.type === "progress"));
    assert.deepEqual(snapshot, untouched, "worker must not mutate the captured scene");
    worker.postMessage({ id: "repeat", type: "timing", snapshot, options });
    const repeat = await waitFor((m) => m.id === "repeat" && ["result", "error"].includes(m.type));
    assert.equal(repeat.type, "result", repeat.error);
    assert.deepEqual(repeat.result.strategies, first.result.strategies);

    worker.postMessage({ id: "cancel", type: "timing", snapshot, options: { ...options, trials: 1000 } });
    await waitFor((m) => m.id === "cancel" && ["progress", "error"].includes(m.type));
    worker.postMessage({ id: "cancel", type: "cancel" });
    const cancelled = await waitFor((m) => m.id === "cancel" && ["cancelled", "error", "result"].includes(m.type));
    assert.equal(cancelled.type, "cancelled", cancelled.error);
    worker.postMessage({ id: "after-cancel", type: "timing", snapshot, options: { ...options, trials: 1 } });
    const after = await waitFor((m) => m.id === "after-cancel" && ["result", "error"].includes(m.type));
    assert.equal(after.type, "result", after.error);
  } finally {
    await worker.terminate();
  }
});
