import { runTimingComparisonAsync, estimateRunRarityAsync } from "./wave-trace-analysis.js";
import { ExperimentCancelledError } from "./wave-experiments.js";
let active = null;
self.onmessage = async ({ data }) => {
  if (data.type === "cancel") {
    if (active && (!data.id || data.id === active.id)) active.cancelled = true;
    return;
  }
  if (!["timing", "rarity"].includes(data.type)) return;
  if (active) {
    self.postMessage({ id: data.id, type: "error", error: "A timing experiment is already running." });
    return;
  }
  const job = { id: data.id ?? null, cancelled: false };
  active = job;
  try {
    const run = data.type === "timing" ? runTimingComparisonAsync : estimateRunRarityAsync;
    const result = await run(data.type === "timing" ? data.snapshot : data.state, data.options ?? {}, {
      isCancelled: () => job.cancelled,
      onProgress: (progress) => self.postMessage({ id: job.id, type: "progress", ...progress }),
    });
    if (!job.cancelled) self.postMessage({ id: job.id, type: "result", result });
    else self.postMessage({ id: job.id, type: "cancelled" });
  } catch (error) {
    self.postMessage({ id: job.id, type: error instanceof ExperimentCancelledError ? "cancelled" : "error", error: error.message });
  } finally {
    if (active === job) active = null;
  }
};
