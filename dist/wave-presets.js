import { probability } from "./engine.js";

export const WAVE_SCENARIOS = [
  "traffic",
  "release",
  "random",
  "follow",
  "combined",
];
/** UI examples only; the engine has no knowledge of artists, dates or screenshot counts. */
export function poolWaveConfig(event, pool, assumptions = {}, durationMinutes = 420) {
  const { p, expectedEntries } = probability(event, pool, assumptions);
  const capacity = Math.max(
    0,
    Math.floor(pool.seats * (assumptions.fulfillment ?? 1)),
  );
  const step = Math.max(1, Math.round(1 / Math.max(p, 1e-6)));
  const releaseMinute = Math.min(180, durationMinutes - 1);
  const probabilityEnd = Math.min(240, durationMinutes);
  return {
    id: pool.id,
    memberIds: pool.memberIds || [pool.member],
    isGroup: pool.isGroup || false,
    groupId: pool.groupId || "",
    prizeId: pool.prizeId,
    venue: pool.venue,
    label: `${pool.prizeName} · ${pool.member} · ${pool.venue}`,
    p,
    capacity,
    weight: Math.max(1, expectedEntries),
    releases: [
      { minute: 0, amount: Math.floor(capacity * 0.2) },
      { minute: releaseMinute, amount: capacity - Math.floor(capacity * 0.2) },
    ],
    probabilitySchedule: [{ start: releaseMinute, end: probabilityEnd, p: Math.min(1, p * 3) }],
    winningPositions: Array.from(
      { length: Math.min(capacity, 2000) },
      (_, i) => (i + 1) * step,
    ),
  };
}
export function applyWaveScenario(config, scenario) {
  const next = structuredClone(config);
  next.model = ["release", "combined"].includes(scenario) ? "B" : "A";
  next.traffic =
    scenario === "traffic"
      ? [
          {
            start: Math.floor(next.durationMinutes * 0.43),
            end: Math.floor(next.durationMinutes * 0.64),
            multiplier: 3,
          },
        ]
      : [];
  next.follow = {
    ...next.follow,
    enabled: ["follow", "combined"].includes(scenario),
  };
  return next;
}
export function makeWavePreset(event, assumptions = {}, scenario = "random") {
  const config = {
    eventId: event.id,
    eventLabel: event.album || event.id,
    startDateTime: "2026-11-28T12:00",
    utcOffsetMinutes: 540,
    durationMinutes: 420,
    model: "A",
    pools: event.pools
      .slice(0, 3)
      .map((p) => poolWaveConfig(event, p, assumptions)),
    baseEntriesPerMinute: 30,
    traffic: [],
    demandShocks: [],
    reportProbability: 0.6,
    reportDelayMin: 0,
    reportDelayMax: 8,
    follow: {
      enabled: false,
      growthPerReport: 0.05,
      delayMinutes: 2,
      durationMinutes: 20,
      maxMultiplier: 5,
    },
    rollover: true,
  };
  return applyWaveScenario(config, scenario);
}
