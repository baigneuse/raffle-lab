/** Raffle Lab: deterministic, replayable research models. No model is a claim
 * about an event operator's actual lottery implementation. */
export const ENGINE_VERSION = 1;
export const MODELS = [
  "fixed",
  "sequence",
  "codes",
  "finite",
  "time",
  "dynamic",
];
const clamp = (n, low = 0, high = 1) => Math.min(high, Math.max(low, n));
const number = (n, fallback) =>
  Number.isFinite(Number(n)) && n !== null && n !== "" ? Number(n) : fallback;
const rate = (n, fallback = 0) => clamp(number(n, fallback));
const integer = (n, fallback = 0) =>
  Math.max(0, Math.floor(number(n, fallback)));

/** Shares are normalized by prize; demand weights by member/venue pool within
 * that prize. Sales are a proxy, not the operator's actual application count. */
export function probability(event, pool, assumptions = {}) {
  const pools = event.pools || [];
  const prizes = [...new Set(pools.map((item) => item.prizeId))];
  const shares = Object.fromEntries(
    prizes.map((id) => {
      const first = pools.find((item) => item.prizeId === id);
      return [
        id,
        Math.max(
          0,
          number(assumptions.prizeShares?.[id], number(first?.prizeShare, 1)),
        ),
      ];
    }),
  );
  const shareTotal = Object.values(shares).reduce((a, b) => a + b, 0);
  const prizeShare =
    shareTotal > 0 ? (shares[pool.prizeId] || 0) / shareTotal : 0;
  const siblings = pools.filter((item) => item.prizeId === pool.prizeId);
  const weightFor = (item) =>
    Math.max(
      0,
      number(assumptions.weights?.[item.id], number(item.demandWeight, 1)),
    );
  const weightTotal = siblings.reduce((sum, item) => sum + weightFor(item), 0);
  const demandShare = weightTotal > 0 ? weightFor(pool) / weightTotal : 0;
  const totalEntries =
    Math.max(0, number(assumptions.sales, number(event.sales, 0))) *
    rate(assumptions.validRate, 1) *
    rate(assumptions.useRate, 1);
  const expectedEntries = totalEntries * prizeShare * demandShare;
  const estimatedSeats =
    Math.max(0, number(pool.seats, 0)) * rate(assumptions.fulfillment, 1);
  // Zero forecast demand cannot support an inferred per-entry probability.
  const estimatedP =
    expectedEntries > 0 ? clamp(estimatedSeats / expectedEntries) : 0;
  const mode = assumptions.mode || "estimated";
  let p;
  switch (mode) {
    case "estimated":
      p = estimatedP;
      break;
    case "uniform":
      p = rate(assumptions.uniformP, 0.01);
      break;
    case "prize":
      p = rate(assumptions.prizeRates?.[pool.prizeId], estimatedP);
      break;
    case "pool":
      p = rate(assumptions.poolRates?.[pool.id], estimatedP);
      break;
    default:
      throw new Error(`Unknown probability mode: ${mode}`);
  }
  return {
    p,
    expectedEntries,
    totalEntries,
    prizeShare,
    demandShare,
    estimatedSeats,
    estimatedP,
    warning:
      expectedEntries === 0
        ? "预计応募量为 0，无法反推概率；估算概率记为 0。"
        : null,
  };
}

export function hashSeed(seed) {
  let hash = 2166136261;
  for (const char of String(seed)) {
    hash ^= char.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
export function nextRandom(state) {
  const next = (state + 0x6d2b79f5) >>> 0;
  let t = next;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return { state: next, random: ((t ^ (t >>> 14)) >>> 0) / 4294967296 };
}
export function randomSeed() {
  if (globalThis.crypto?.getRandomValues)
    return [...crypto.getRandomValues(new Uint32Array(2))]
      .map((n) => n.toString(16).padStart(8, "0"))
      .join("");
  return `${Date.now()}-${Math.random()}`;
}
export function newSession(seed = randomSeed()) {
  const canonicalSeed = String(seed);
  return {
    version: ENGINE_VERSION,
    seed: canonicalSeed,
    state: hashSeed(canonicalSeed),
    count: 0,
    wins: 0,
    losses: 0,
    firstWin: null,
    history: [],
    usedCodes: [],
    slotWins: {},
  };
}

export function normalizeConfig(config = {}) {
  const model = config.model || "fixed";
  if (!MODELS.includes(model))
    throw new Error(`Unknown lottery model: ${model}`);
  return {
    model,
    p: rate(config.p),
    seats: integer(config.seats, Number.MAX_SAFE_INTEGER),
    winningNumbers: [
      ...new Set(
        (config.winningNumbers || [])
          .map(Number)
          .filter((n) => Number.isInteger(n) && n > 0),
      ),
    ],
    winningCodes: [
      ...new Set((config.winningCodes || []).map(String).filter(Boolean)),
    ],
    windowSize: Math.max(1, integer(config.windowSize, 100)),
    windowQuota: integer(config.windowQuota, 1),
    drift: number(config.drift, 0),
  };
}

/** Internal transition omits history to make large experiments linear in draws. */
function transition(session, config, rawInput = {}, experimentState = null) {
  const input = {
    code: String(rawInput.code ?? ""),
    ...(rawInput.slot !== undefined ? { slot: String(rawInput.slot) } : {}),
  };
  const index = session.count + 1;
  const rng = nextRandom(session.state);
  let effectiveP = config.p;
  let reason = "随机数小于当前概率时中奖";
  let outcome;
  const slot =
    input.slot ?? String(Math.floor((index - 1) / config.windowSize));
  let usedCodes = session.usedCodes;
  let slotWins = session.slotWins;
  switch (config.model) {
    case "fixed":
      outcome = rng.random < effectiveP;
      break;
    case "sequence":
      outcome = config.winningNumbers.includes(index);
      effectiveP = outcome ? 1 : 0;
      reason = "由预设応募序号决定；并非固定概率独立试验";
      break;
    case "codes": {
      const duplicate =
        input.code !== "" &&
        (experimentState
          ? experimentState.codes.has(input.code)
          : session.usedCodes.includes(input.code));
      outcome =
        input.code !== "" &&
        !duplicate &&
        config.winningCodes.includes(input.code);
      effectiveP = outcome ? 1 : 0;
      reason = duplicate
        ? "该代码已使用"
        : "由预设代码集合决定；并非固定概率独立试验";
      if (input.code && !duplicate) {
        if (experimentState) experimentState.codes.add(input.code);
        else usedCodes = [...session.usedCodes, input.code];
      }
      break;
    }
    case "finite":
      effectiveP = session.wins >= config.seats ? 0 : config.p;
      outcome = rng.random < effectiveP;
      reason =
        session.wins >= config.seats
          ? "模拟中奖名额已耗尽"
          : "独立随机抽选，累计中奖受名额限制";
      break;
    case "time": {
      const slotCount = experimentState
        ? experimentState.slots.get(slot) || 0
        : Object.hasOwn(session.slotWins, slot)
          ? session.slotWins[slot]
          : 0;
      const exhausted =
        session.wins >= config.seats || slotCount >= config.windowQuota;
      effectiveP = exhausted ? 0 : config.p;
      outcome = rng.random < effectiveP;
      reason = exhausted
        ? "本时段或总中奖名额已耗尽"
        : "当前模拟时段内随机抽选";
      if (outcome) {
        if (experimentState) experimentState.slots.set(slot, slotCount + 1);
        else slotWins = { ...session.slotWins, [slot]: slotCount + 1 };
      }
      break;
    }
    case "dynamic": {
      if (config.p > 0 && config.p < 1) {
        const logOdds =
          Math.log(config.p / (1 - config.p)) +
          (config.drift * (index - 1)) / config.windowSize;
        effectiveP = clamp(
          1 / (1 + Math.exp(-clamp(logOdds, -40, 40))),
          Number.EPSILON,
          1 - 1 / 4294967296,
        );
      }
      outcome = rng.random < effectiveP;
      reason = "概率随応募序号的对数几率变化，与此前落选次数无关";
      break;
    }
  }
  const next = {
    ...session,
    state: rng.state,
    count: index,
    wins: session.wins + (outcome ? 1 : 0),
    losses: session.losses + (outcome ? 0 : 1),
    firstWin: session.firstWin ?? (outcome ? index : null),
    usedCodes,
    slotWins,
  };
  const record = {
    index,
    outcome,
    effectiveP,
    random: rng.random,
    config,
    input,
    slot,
    reason,
  };
  return { next, record };
}

/** One call is precisely one application. All prior input and settings are
 * snapshotted, so changing assumptions never rewrites historical outcomes. */
export function draw(session, config, input = {}) {
  const normalized = normalizeConfig(config);
  const { next, record } = transition(session, normalized, input);
  return { ...next, history: [...session.history, record] };
}

/** Verify outcomes as well as state, counters, and effective probabilities. */
export function replay(session) {
  if (
    !session ||
    session.version !== ENGINE_VERSION ||
    !Array.isArray(session.history)
  ) {
    return {
      valid: false,
      session: null,
      mismatches: ["Unsupported or invalid session format"],
    };
  }
  let replayed = newSession(session.seed);
  const mismatches = [];
  for (let i = 0; i < session.history.length; i++) {
    const saved = session.history[i];
    try {
      replayed = draw(replayed, saved.config, saved.input);
      const actual = replayed.history.at(-1);
      for (const field of [
        "index",
        "outcome",
        "effectiveP",
        "random",
        "slot",
      ]) {
        if (actual[field] !== saved[field])
          mismatches.push(`第 ${i + 1} 抽 ${field} 不一致`);
      }
    } catch (error) {
      mismatches.push(`第 ${i + 1} 抽无法回放: ${error.message}`);
      break;
    }
  }
  for (const field of ["state", "count", "wins", "losses", "firstWin"]) {
    if (replayed[field] !== session[field]) mismatches.push(`${field} 不一致`);
  }
  if (JSON.stringify(replayed.usedCodes) !== JSON.stringify(session.usedCodes))
    mismatches.push("usedCodes 不一致");
  if (JSON.stringify(replayed.slotWins) !== JSON.stringify(session.slotWins))
    mismatches.push("slotWins 不一致");
  return { valid: mismatches.length === 0, session: replayed, mismatches };
}

/** Independent repeated sessions. Limits protect a browser from accidental huge
 * jobs; first-win mean is conditional on at least one win within the horizon. */
export function monteCarlo(rawConfig, options = {}) {
  const trials = Math.min(100000, Math.max(1, integer(options.trials, 1000)));
  const draws = Math.min(100000, Math.max(1, integer(options.draws, 100)));
  if (trials * draws > 10000000)
    throw new Error("单次实验最多支持 1,000 万次応募。");
  const config = normalizeConfig(rawConfig);
  const seed = String(options.seed ?? "raffle-lab-experiment");
  let wins = 0,
    zero = 0,
    firstSum = 0;
  const firstHistogram = {};
  for (let trial = 0; trial < trials; trial++) {
    let session = newSession(`${seed}:${trial}`);
    const experimentState = { codes: new Set(), slots: new Map() };
    for (let i = 0; i < draws; i++) {
      // For code experiments, sample a synthetic code universe or use a supplied
      // stream. Merely listing winners does not imply their real prevalence.
      const code = options.codes?.length
        ? options.codes[i % options.codes.length]
        : `SIM-${trial}-${i}`;
      session = transition(session, config, { code }, experimentState).next;
    }
    wins += session.wins;
    if (session.firstWin === null) zero++;
    else {
      firstSum += session.firstWin;
      firstHistogram[session.firstWin] =
        (firstHistogram[session.firstWin] || 0) + 1;
    }
  }
  const total = trials * draws;
  return {
    seed,
    trials,
    draws,
    wins,
    total,
    rate: wins / total,
    zeroRate: zero / trials,
    meanFirst: trials > zero ? firstSum / (trials - zero) : null,
    firstHistogram,
    warning:
      config.model === "codes"
        ? "代码模型取决于输入代码流；默认 SIM 代码不代表现实代码分布。"
        : null,
  };
}
