/** Paired Wave Lab experiments. Report counts never substitute for entry denominators. */
import { normalizeWaveConfig, runWave, runWavePlan } from "./wave-engine.js";
import { shockGrowthBound, baselineGrowthBound } from "./wave-demand.js";

export const MAX_EXPECTED_EXPERIMENT_ENTRIES = 100_000_000;
export const MAX_EXPERIMENT_POOL_MINUTES = 50_000_000;
const MODELS = ["A", "B", "C", "D"];
const DEMAND_SCENARIOS = ["demand-only", "probability-only", "combined"];
const finite = (value, min, max, label) => {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  )
    throw new Error(`${label} must be between ${min} and ${max}.`);
  return value;
};
const integer = (value, min, max, label) => {
  finite(value, min, max, label);
  if (!Number.isInteger(value)) throw new Error(`${label} must be an integer.`);
  return value;
};
const clone = (value) => JSON.parse(JSON.stringify(value));

export function wilsonInterval(successes, trials) {
  integer(trials, 1, Number.MAX_SAFE_INTEGER, "Trials");
  integer(successes, 0, trials, "Successes");
  const z = 1.959963984540054,
    p = successes / trials,
    d = 1 + (z * z) / trials;
  const center = (p + (z * z) / (2 * trials)) / d;
  const radius =
    (z * Math.sqrt((p * (1 - p)) / trials + (z * z) / (4 * trials * trials))) /
    d;
  return {
    low: Math.max(0, center - radius),
    high: Math.min(1, center + radius),
    confidence: 0.95,
  };
}

/** An expectation inversion only: homogeneous uncapped p, one report per win,
 * complete report window, independent reporting, and no forwarded/duplicate reports. */
export function estimateRequiredEntries({ reports, p, reportProbability }) {
  finite(reports, 0, 1e12, "Reports");
  finite(p, 0, 1, "Probability");
  finite(reportProbability, 0, 1, "Report probability");
  const possible = reports === 0 || p * reportProbability > 0;
  return {
    expectedEntries:
      reports === 0 ? 0 : possible ? reports / (p * reportProbability) : null,
    possible,
    assumptions: [
      "Homogeneous independent probability; no capacity exhaustion.",
      "One report per winning entry, independent reporting, no duplicates or forwarding.",
      "All corresponding reports fall inside the selected window.",
      "This is an expected count, not a guarantee or a fitted explanation of real screenshots.",
    ],
  };
}

export function normalizeComparisonOptions(config, raw = {}) {
  const duration = config.durationMinutes;
  const trials = integer(raw.trials ?? 1000, 1, 10000, "Trials");
  const models = raw.models ?? MODELS;
  if (
    !Array.isArray(models) ||
    !models.length ||
    models.length > 4 ||
    new Set(models).size !== models.length ||
    models.some((m) => !MODELS.includes(m))
  )
    throw new Error("Select distinct models A, B, C or D.");
  const scenarios = raw.scenarios ?? null;
  if (
    scenarios !== null &&
    (!Array.isArray(scenarios) ||
      !scenarios.length ||
      scenarios.length > 3 ||
      new Set(scenarios).size !== scenarios.length ||
      scenarios.some((id) => !DEMAND_SCENARIOS.includes(id)))
  )
    throw new Error(
      "Select distinct demand-only, probability-only or combined scenarios.",
    );
  const seed = String(raw.seed ?? "wave-comparison");
  if (seed.length > 200) throw new Error("Seed is too long.");
  const target = {
    ...{
      start: 0,
      end: duration,
      minReports: 1,
      contrastRatio: 0,
      peakReportsPerMinute: 1,
    },
    ...raw.target,
  };
  integer(target.start, 0, duration - 1, "Target start");
  integer(target.end, target.start + 1, duration, "Target end");
  integer(target.minReports, 1, 1e9, "Target reports");
  finite(target.contrastRatio, 0, 1000, "Report-density contrast");
  integer(target.peakReportsPerMinute, 1, 1e9, "Peak reports per minute");
  if (target.contrastRatio > 0 && target.end - target.start === duration)
    throw new Error(
      "Report-density contrast requires time outside the target window.",
    );
  let manual = null;
  if (raw.manual) {
    const m = raw.manual;
    if (!config.pools.some((p) => p.id === m.poolId))
      throw new Error("Manual pool does not belong to this experiment.");
    const ticketCounts = m.ticketCounts ?? [64, 100],
      times = m.times ?? [0],
      spacingMinutes = m.spacingMinutes ?? 0;
    if (
      !Array.isArray(ticketCounts) ||
      !ticketCounts.length ||
      ticketCounts.length > 4 ||
      new Set(ticketCounts).size !== ticketCounts.length
    )
      throw new Error("Select one to four distinct ticket budgets.");
    if (
      !Array.isArray(times) ||
      !times.length ||
      times.length > 6 ||
      new Set(times).size !== times.length
    )
      throw new Error("Select one to six distinct manual start minutes.");
    integer(spacingMinutes, 0, 60, "Manual spacing");
    ticketCounts.forEach((n) => integer(n, 1, 1000, "Ticket budget"));
    times.forEach((t) => integer(t, 0, duration - 1, "Manual start"));
    for (const start of times)
      for (const tickets of ticketCounts)
        if (start + (tickets - 1) * spacingMinutes >= duration)
          throw new Error(
            "All requested manual entries must fit in the simulation horizon; extend the horizon or reduce spacing.",
          );
    manual = {
      poolId: m.poolId,
      ticketCounts: [...ticketCounts],
      times: [...times],
      spacingMinutes,
    };
  }
  return {
    seed,
    trials,
    models: [...models],
    scenarios: scenarios ? [...scenarios] : null,
    target,
    manual,
  };
}

/** Scenario overrides isolate external demand and scheduled probability changes.
 * Pure scenarios suppress report-driven following; combined keeps its configured toggle. */
export function comparisonCandidates(config, options) {
  // This existing comparison isolates the original A–D mechanisms. Member
  // hierarchy/rotation experiments have their own explicit candidates and ablations.
  // Top-level baselineDemand remains shared, independent of the member-layer switch.
  if (config.memberWave) config = { ...config, memberWave: { ...config.memberWave, enabled: false } };
  if (!options.scenarios)
    return options.models.map((model) => ({
      id: model,
      model,
      scenario: null,
      name: model,
      config: { ...config, model },
    }));
  return options.scenarios.map((scenario) => {
    let candidate = clone(config);
    if (scenario === "demand-only")
      candidate = {
        ...candidate,
        model: "A",
        follow: { ...candidate.follow, enabled: false },
        pools: candidate.pools.map((pool) => ({
          ...pool,
          probabilitySchedule: [],
        })),
      };
    if (scenario === "probability-only")
      candidate = {
        ...candidate,
        model: "D",
        demandShocks: [],
        follow: { ...candidate.follow, enabled: false },
      };
    if (scenario === "combined") candidate = { ...candidate, model: "D" };
    const names = {
      "demand-only": "Demand only",
      "probability-only": "Probability only",
      combined: "Demand and probability",
    };
    return {
      id: scenario,
      scenario,
      model: candidate.model,
      name: names[scenario],
      config: candidate,
    };
  });
}

/** Conservative planned work; requests are rejected, never silently sampled. */
export function planComparison(rawConfig, rawOptions = {}) {
  const config = normalizeWaveConfig(rawConfig),
    options = normalizeComparisonOptions(config, rawOptions);
  const candidates = comparisonCandidates(config, options);
  // Engine validates nonoverlapping traffic windows; integral is exact before shocks/follow.
  const weightedMinutes =
    config.durationMinutes +
    (config.traffic || []).reduce(
      (sum, s) => sum + (s.end - s.start) * (s.multiplier - 1),
      0,
    );
  const trafficBound = weightedMinutes / config.durationMinutes;
  const manualWorlds = options.manual
    ? options.manual.times.length * options.manual.ticketCounts.length
    : 0;
  const manualTickets = options.manual
    ? options.manual.times.length *
      options.manual.ticketCounts.reduce((sum, n) => sum + n, 0)
    : 0;
  const worlds = options.trials * candidates.length * (1 + manualWorlds);
  const poolMinutes = worlds * config.durationMinutes * config.pools.length;
  if (poolMinutes > MAX_EXPERIMENT_POOL_MINUTES)
    throw new Error(
      `Requested experiment exceeds the ${MAX_EXPERIMENT_POOL_MINUTES.toLocaleString("en-US")} pool-minute budget (${poolMinutes.toLocaleString("en-US")}). Reduce trials, pools, horizon, or manual variants; nothing was downsampled.`,
    );
  const candidateBounds = candidates.map((candidate) => {
    const followBound = candidate.config.follow?.enabled
      ? Math.max(1, candidate.config.follow.maxMultiplier)
      : 1;
    const demandBound = shockGrowthBound(
      candidate.config.demandShocks || [],
      candidate.config.pools,
    );
    const expectedPerWorld =
      candidate.config.baseEntriesPerMinute *
      weightedMinutes *
      baselineGrowthBound(candidate.config) *
      demandBound *
      followBound;
    return {
      id: candidate.id,
      followBound,
      demandBound,
      expectedEntries:
        options.trials *
        (expectedPerWorld * (1 + manualWorlds) + manualTickets),
    };
  });
  const expectedEntries = candidateBounds.reduce(
    (sum, candidate) => sum + candidate.expectedEntries,
    0,
  );
  if (expectedEntries > MAX_EXPECTED_EXPERIMENT_ENTRIES)
    throw new Error(
      `Requested experiment exceeds the ${MAX_EXPECTED_EXPERIMENT_ENTRIES.toLocaleString("en-US")} planned-entry budget (${Math.ceil(expectedEntries).toLocaleString("en-US")}). Reduce trials, traffic, horizon, or manual variants; nothing was downsampled.`,
    );
  return {
    config,
    options,
    candidates,
    worlds,
    expectedEntries,
    poolMinutes,
    budget: MAX_EXPECTED_EXPERIMENT_ENTRIES,
    poolMinuteBudget: MAX_EXPERIMENT_POOL_MINUTES,
    trafficBound,
    candidateBounds,
    followBound: Math.max(...candidateBounds.map((c) => c.followBound)),
    demandBound: Math.max(...candidateBounds.map((c) => c.demandBound)),
  };
}

const addHistogram = (hist, key, count = 1) => {
  hist[key] = (hist[key] || 0) + count;
};
const emptyWindow = (minutes) => ({ minutes, entries: 0, wins: 0, reports: 0 });
function accumulator(config, options, candidate) {
  const duration = config.durationMinutes,
    t = options.target;
  const manual = [];
  if (options.manual)
    for (const startMinute of options.manual.times)
      for (const tickets of options.manual.ticketCounts)
        manual.push({
          poolId: options.manual.poolId,
          startMinute,
          tickets,
          trials: 0,
          noWinCount: 0,
          firstWinHistogram: {},
          firstSum: 0,
        });
  return {
    id: candidate.id,
    model: candidate.model,
    scenario: candidate.scenario,
    name: candidate.name,
    configSnapshot: clone(candidate.config),
    trials: 0,
    matched: 0,
    totals: { entries: 0, wins: 0, reports: 0 },
    windows: {
      before: emptyWindow(t.start),
      inside: emptyWindow(t.end - t.start),
      after: emptyWindow(duration - t.end),
    },
    peak: {
      threshold: t.peakReportsPerMinute,
      meanDuration: 0,
      durationHistogram: {},
      startHistogram: {},
    },
    pools: Object.fromEntries(
      config.pools.map((p) => [
        p.id,
        {
          depletedTrials: 0,
          totals: { entries: 0, wins: 0, reports: 0 },
          windows: {
            before: emptyWindow(t.start),
            inside: emptyWindow(t.end - t.start),
            after: emptyWindow(duration - t.end),
          },
          exhaustionHistogram: {},
          byMinute: Array(duration).fill(0),
        },
      ]),
    ),
    manual,
  };
}

/** Counts are based on publication minutes; actual win ratios use entry minutes. */
export function analyzeWave(state, target) {
  const duration = state.config.durationMinutes;
  const windows = {
    before: emptyWindow(target.start),
    inside: emptyWindow(target.end - target.start),
    after: emptyWindow(duration - target.end),
  };
  let longest = 0,
    longestStart = null,
    run = 0,
    runStart = null,
    previousMinute = null;
  const totals = { entries: 0, wins: 0, reports: 0 };
  for (const row of state.series) {
    if (row.minute < 0 || row.minute >= duration) continue;
    const window =
      row.minute < target.start
        ? windows.before
        : row.minute < target.end
          ? windows.inside
          : windows.after;
    for (const k of ["entries", "wins", "reports"]) {
      const v = Number(row[k]) || 0;
      totals[k] += v;
      window[k] += v;
    }
    if (previousMinute !== null && row.minute !== previousMinute + 1) {
      run = 0;
      runStart = null;
    }
    previousMinute = row.minute;
    if (row.reports >= target.peakReportsPerMinute) {
      if (run === 0) runStart = row.minute;
      run++;
      if (run > longest) {
        longest = run;
        longestStart = runStart;
      }
    } else {
      run = 0;
      runStart = null;
    }
  }
  const outsideMinutes = duration - windows.inside.minutes;
  const insideDensity = windows.inside.reports / windows.inside.minutes;
  const outsideDensity = outsideMinutes
    ? (windows.before.reports + windows.after.reports) / outsideMinutes
    : 0;
  const matched =
    windows.inside.reports >= target.minReports &&
    (target.contrastRatio === 0 ||
      insideDensity >= target.contrastRatio * outsideDensity);
  for (const w of Object.values(windows))
    w.rate = w.entries ? w.wins / w.entries : null;
  return {
    totals: {
      ...totals,
      rate: totals.entries ? totals.wins / totals.entries : null,
    },
    windows,
    matched,
    peakDuration: longest,
    peakStart: longestStart,
    insideReportDensity: insideDensity,
    outsideReportDensity: outsideDensity,
  };
}

function consume(acc, state, target) {
  const stats = analyzeWave(state, target);
  acc.trials++;
  if (stats.matched) acc.matched++;
  for (const k of ["entries", "wins", "reports"])
    acc.totals[k] += stats.totals[k];
  for (const region of ["before", "inside", "after"])
    for (const k of ["entries", "wins", "reports"])
      acc.windows[region][k] += stats.windows[region][k];
  acc.peak.meanDuration += stats.peakDuration;
  addHistogram(acc.peak.durationHistogram, stats.peakDuration);
  if (stats.peakStart !== null)
    addHistogram(acc.peak.startHistogram, stats.peakStart);
  for (const [id, ledger] of Object.entries(state.pools)) {
    const out = acc.pools[id];
    for (const key of ["entries", "wins", "reports"])
      out.totals[key] += ledger[key] || 0;
    for (const row of state.series) {
      const poolRow = row.pools?.[id];
      if (!poolRow) continue;
      const region =
        row.minute < target.start
          ? "before"
          : row.minute < target.end
            ? "inside"
            : "after";
      for (const key of ["entries", "wins", "reports"])
        out.windows[region][key] += poolRow[key] || 0;
    }
    const at = ledger.exhaustedAt;
    if (at !== null && at !== undefined && at < state.config.durationMinutes) {
      out.depletedTrials++;
      addHistogram(out.exhaustionHistogram, at);
      // Exhaustion timestamps have second precision; this chart bins by minute.
      // Keep the exact timestamp in exhaustionHistogram above.
      for (let minute = Math.max(0, Math.floor(at)); minute < out.byMinute.length; minute++)
        out.byMinute[minute]++;
    }
  }
}
function finish(acc, options) {
  const n = acc.trials;
  acc.frequency = acc.matched / n;
  acc.interval = wilsonInterval(acc.matched, n);
  acc.totals.rate = acc.totals.entries
    ? acc.totals.wins / acc.totals.entries
    : null;
  for (const w of Object.values(acc.windows)) {
    w.rate = w.entries ? w.wins / w.entries : null;
    w.meanEntries = w.entries / n;
    w.meanWins = w.wins / n;
    w.meanReports = w.reports / n;
  }
  acc.peak.meanDuration /= n;
  for (const p of Object.values(acc.pools)) {
    p.totals.rate = p.totals.entries ? p.totals.wins / p.totals.entries : null;
    p.totals.share = acc.totals.entries
      ? p.totals.entries / acc.totals.entries
      : null;
    p.totals.meanEntries = p.totals.entries / n;
    p.totals.meanWins = p.totals.wins / n;
    p.totals.meanReports = p.totals.reports / n;
    for (const [region, window] of Object.entries(p.windows)) {
      window.share = acc.windows[region].entries
        ? window.entries / acc.windows[region].entries
        : null;
      window.rate = window.entries ? window.wins / window.entries : null;
      window.meanEntries = window.entries / n;
      window.meanWins = window.wins / n;
      window.meanReports = window.reports / n;
    }
    p.probability = p.depletedTrials / n;
    p.interval = wilsonInterval(p.depletedTrials, n);
    p.byMinute = p.byMinute.map((count, minute) => ({
      minute,
      probability: count / n,
    }));
  }
  for (const m of acc.manual) {
    const won = m.trials - m.noWinCount;
    m.noWinRate = m.noWinCount / m.trials;
    m.meanFirstGivenWin = won ? m.firstSum / won : null;
    m.noWinInterval = wilsonInterval(m.noWinCount, m.trials);
    delete m.firstSum;
  }
  return acc;
}
function runTrial(plan, accumulators, trial) {
  const { config, options } = plan,
    seed = `${options.seed}:${trial}`;
  for (const [index, acc] of accumulators.entries()) {
    const modelConfig = plan.candidates[index].config;
    const state = runWave(modelConfig, seed);
    consume(acc, state, options.target);
    if (options.manual)
      for (const manual of acc.manual) {
        // Independent world per timing/budget, paired to the same exogenous seed.
        const result = runWavePlan(modelConfig, seed, [
          {
            minute: manual.startMinute,
            poolId: manual.poolId,
            tickets: manual.tickets,
            spacingMinutes: options.manual.spacingMinutes,
          },
        ]);
        const first = result.manual.firstWin;
        manual.trials++;
        if (first === null || first === undefined) manual.noWinCount++;
        else {
          addHistogram(manual.firstWinHistogram, first);
          manual.firstSum += first;
        }
      }
  }
}
function resultFor(plan, accumulators) {
  const { config, options, candidates, ...planning } = plan;
  return {
    version: 1,
    seed: options.seed,
    trials: options.trials,
    target: clone(options.target),
    configSnapshot: clone(config),
    manualPlan: clone(options.manual),
    comparisonMode: options.scenarios ? "demand" : "models",
    memberLayersExcluded: Boolean(config.memberWave?.enabled),
    comparisonBasis: "Original A–D mechanisms; member-level rules and behavior are excluded. Use the member experiment for member rotation and ablation tests.",
    models: accumulators.map((a) => finish(a, options)),
    planning,
    notes: [
      ...(options.scenarios
        ? [
            "Demand-only uses fixed-probability Model A with scheduled demand shocks; probability-only uses Model D without demand shocks. Both disable report-driven following. Combined uses Model D with both schedules and preserves the configured following toggle. Baseline probabilities, capacities and report settings otherwise remain equal.",
          ]
        : []),
      "Models share trial seeds and baseline arrival streams. Endogenous following can cause actual traffic to diverge after different reports.",
      "Counts are simulated visible reports, not unique winners or screenshots validated from a chat.",
      "The target event uses the configured fixed window and report-density contrast. Peak duration is the longest consecutive run meeting the per-minute report threshold.",
      "Window win rates use actual simulated entries. Report densities use minutes, never an assumed entry denominator.",
      "First-win averages condition on winning within the ticket budget; no-win trajectories remain separately right-censored.",
      "Intervals are 95% Wilson binomial intervals over trials, conditional on this parameter configuration; zero observed matches do not establish impossibility.",
      "Reports scheduled after the horizon remain unobserved. Capacity exhaustion is distinct from temporary unavailability before a later quota release.",
    ],
  };
}

export function runComparison(config, options = {}) {
  const plan = planComparison(config, options),
    accumulators = plan.candidates.map((candidate) =>
      accumulator(plan.config, plan.options, candidate),
    );
  for (let i = 0; i < plan.options.trials; i++) runTrial(plan, accumulators, i);
  return resultFor(plan, accumulators);
}

export class ExperimentCancelledError extends Error {
  constructor() {
    super("Experiment cancelled.");
    this.name = "ExperimentCancelledError";
  }
}
export async function runComparisonAsync(config, options = {}, hooks = {}) {
  const plan = planComparison(config, options),
    accumulators = plan.candidates.map((candidate) =>
      accumulator(plan.config, plan.options, candidate),
    );
  const total = plan.options.trials;
  let lastYield = Date.now();
  hooks.onProgress?.({ completed: 0, total });
  for (let i = 0; i < total; i++) {
    if (hooks.isCancelled?.()) throw new ExperimentCancelledError();
    runTrial(plan, accumulators, i);
    if (i === total - 1 || Date.now() - lastYield > 40) {
      hooks.onProgress?.({ completed: i + 1, total });
      await new Promise((resolve) => setTimeout(resolve, 0));
      lastYield = Date.now();
    }
  }
  if (hooks.isCancelled?.()) throw new ExperimentCancelledError();
  return resultFor(plan, accumulators);
}

function sensitivityPlans(rawConfig, rawOptions) {
  const { sensitivity, ...options } = rawOptions;
  if (
    !sensitivity ||
    !Array.isArray(sensitivity.values) ||
    !sensitivity.values.length ||
    sensitivity.values.length > 12
  )
    throw new Error("Sensitivity requires one to twelve explicit values.");
  const { parameter, values } = sensitivity;
  if (
    ![
      "baseEntriesPerMinute",
      "reportProbability",
      "probabilityScale",
      "follow.growthPerReport",
      "demandMultiplier",
    ].includes(parameter)
  )
    throw new Error("Unsupported sensitivity parameter.");
  const plans = values.map((value) => {
    const config = clone(rawConfig);
    finite(
      value,
      0,
      parameter === "reportProbability" ? 1 : 100000,
      "Sensitivity value",
    );
    if (parameter === "probabilityScale") {
      config.pools = config.pools.map((p) => ({
        ...p,
        p: Math.min(1, p.p * value),
        probabilitySchedule: (p.probabilitySchedule || []).map((s) => ({
          ...s,
          p: Math.min(1, s.p * value),
        })),
      }));
    } else if (parameter === "demandMultiplier") {
      const shocks = config.demandShocks || [];
      const index = sensitivity.shockId
        ? shocks.findIndex((shock) => shock.id === sensitivity.shockId)
        : 0;
      if (!shocks.length || index < 0)
        throw new Error(
          "Demand multiplier sensitivity requires an existing selected demand shock.",
        );
      config.demandShocks = shocks.map((shock, i) =>
        i === index ? { ...shock, multiplier: value } : shock,
      );
    } else if (parameter === "follow.growthPerReport")
      config.follow = { ...config.follow, growthPerReport: value };
    else config[parameter] = value;
    return { value, plan: planComparison(config, options) };
  });
  const expectedEntries = plans.reduce((s, p) => s + p.plan.expectedEntries, 0);
  const poolMinutes = plans.reduce((s, p) => s + p.plan.poolMinutes, 0);
  if (poolMinutes > MAX_EXPERIMENT_POOL_MINUTES)
    throw new Error(
      "Combined sensitivity grid exceeds the pool-minute budget; reduce its size.",
    );
  if (expectedEntries > MAX_EXPECTED_EXPERIMENT_ENTRIES)
    throw new Error(
      "Combined sensitivity grid exceeds the planned-entry budget; reduce its size.",
    );
  const targetShockId =
    parameter === "demandMultiplier"
      ? rawOptions.sensitivity.shockId ||
        plans[0].plan.config.demandShocks[0].id
      : null;
  return { parameter, plans, expectedEntries, targetShockId };
}
export function runSensitivity(config, options = {}) {
  const { parameter, plans, expectedEntries, targetShockId } = sensitivityPlans(
    config,
    options,
  );
  return {
    version: 1,
    parameter,
    targetShockId,
    expectedEntries,
    rows: plans.map(({ value, plan }) => ({
      value,
      result: runComparison(plan.config, plan.options),
    })),
  };
}
export async function runSensitivityAsync(config, options = {}, hooks = {}) {
  const { parameter, plans, expectedEntries, targetShockId } = sensitivityPlans(
      config,
      options,
    ),
    rows = [];
  const total = plans.reduce((s, r) => s + r.plan.options.trials, 0);
  let completed = 0;
  for (const { value, plan } of plans) {
    if (hooks.isCancelled?.()) throw new ExperimentCancelledError();
    const result = await runComparisonAsync(plan.config, plan.options, {
      isCancelled: hooks.isCancelled,
      onProgress: (p) =>
        hooks.onProgress?.({ completed: completed + p.completed, total }),
    });
    rows.push({ value, result });
    completed += plan.options.trials;
  }
  return { version: 1, parameter, targetShockId, expectedEntries, rows };
}

/** For imported reports with incomplete application counts, no rate is returned. */
export function observationComparison(observation, simulated) {
  const hasCompleteDenominator =
    observation.denominatorStatus !== "selected-reports-not-population" &&
    observation.denominatorComplete === true &&
    Number.isFinite(observation.entries) &&
    observation.entries > 0 &&
    Number.isFinite(observation.wins) &&
    observation.wins >= 0 &&
    observation.wins <= observation.entries;
  return {
    observedReports: observation.reports ?? null,
    simulatedReports: simulated.reports ?? null,
    observedWinRate: hasCompleteDenominator
      ? observation.wins / observation.entries
      : null,
    simulatedWinRate:
      Number.isFinite(simulated.entries) &&
      simulated.entries > 0 &&
      Number.isFinite(simulated.wins) &&
      simulated.wins >= 0 &&
      simulated.wins <= simulated.entries
        ? simulated.wins / simulated.entries
        : null,
    denominatorComplete: hasCompleteDenominator,
    warning: hasCompleteDenominator
      ? null
      : "Incomplete observation denominator: report frequency cannot estimate the true win probability.",
  };
}
