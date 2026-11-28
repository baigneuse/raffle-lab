# Raffle Lab

English · [日本語](README.ja.md) · [简体中文](README.zh-CN.md)

An interactive lottery research simulator: choose a pool and submit one simulated entry at a time. **Stray Kids SUIATSU** is the default blueprint; NiziU **AWAKE** and JO1 **WHERE DO WE GO** are also included, with **195 independent pools** in total.

[Open the hosted app](https://raffle-lab-studio.misrandariko.chatgpt.site) · Publicly accessible to anyone with the link.

## Features

- Chinese, Japanese and English interfaces with a saved language preference. Switching languages changes presentation; canonical pool IDs, settings, seeds and draw histories remain intact.
- One click per entry, immediate simulated results, win/loss counts, first-win position and independent histories for each event × prize × member/group × venue.
- Four probability configurations: uniform, per prize, per pool, or estimated from expected entry volume.
- Six actual draw models, reproducible seeds, snapshot-based replay and Monte Carlo experiments in a worker.
- Browser-local persistence, validated JSON backup/restore and manual activity imports. No server-side database or application backend is required; records do not sync across browsers or devices.

There is no built-in pity threshold or guaranteed eventual win. The seeded generator supports reproducible research and is not intended for awarding real prizes.

## Wave Lab

**Wave Lab** is a separate advanced mode for studying when wins and visible reports cluster. It keeps the original one-entry simulator and adds a shared pool ledger for virtual participants and manual entries, an explicit simulated clock, four population mechanisms, delayed reporting, report-triggered participation, observation imports and repeated comparisons.

The reference of approximately **125 chat screenshots on November 28, 2026** is a user observation, not a verified winner count. Its end time and time zone are editable assumptions; duplicates, forwards, mixed pools and reporting delays remain possible. Simulated report counts must not be read as actual win probabilities without a population entry denominator.

Demand Shock separately models targeted exogenous participation changes and report-driven same-pool herd behavior. Growth changes raw demand; redistribution reallocates the expected total. Neither automatically raises winning probabilities. Demand-only, probability-only and combined comparisons keep these hypotheses visible.

Wave Lab has a separate **Baseline Demand Weight** panel for permanent member, group, venue and individual-pool demand factors. Choose fixed-total redistribution or raw scaling, where factors below one reduce demand. Then add any number of Demand Shock events within the supported limit, each with its own targets, window and evidence. Apply the draft to a new run and inspect each pool’s expected entries per minute before and after shocks and following. Baseline weights run throughout the simulation, do not require Member Wave, and never change a pool’s draw probability.

Each new manual entry preserves its exact decision-time parameters and before/after inventory. Choose a same-second burst or second-based intervals without clearing history, then expand the process analysis to inspect probability changes and compare four 60-ticket timing strategies from the same saved world. Legacy records retain their original data rather than receiving invented trace fields.

Member Wave adds scoped release windows and probability multipliers, explicit group inheritance and venue overrides, and report-driven transfers between members. Compare release, fan-following, random-clustering and mixed rotation hypotheses with repeated trials, component ablations and sensitivity checks. Member timelines separate entries, wins and reports; a higher report count is not automatically a higher win probability or proof of a real backend mechanism.

The global simulation clock can play or pause independently of entry clicks, with adjustable speed, manual advances and a timestamp jump. Your ticket interval (including 0 or 3 seconds) is separate from the followers’ response window. Configurable uniform, decaying, delayed-peak and custom response curves generate real background entries over time. The entry-time example advances the full world before you join, then compares 60-ticket entries at 18:05, 18:15, 18:30, 19:00 and 19:30 under three mechanisms. New traces distinguish exact recent background entries, wins and reports from the current ticket and from hypothetical initial report signals.

Wave saves small records in localStorage and moves large records or rejected localStorage writes to IndexedDB when available. Only after the database transaction commits is that activity’s old localStorage copy removed; large timing snapshots and histories are retained. “Configuration applied” describes the running simulation; the separate save-status message confirms persistence. If browser storage is blocked, the page offers recovery or explicitly temporary use with JSON export; export before closing when the latest progress is not saved.

Read [Wave Lab methodology and architecture](docs/WAVE_LAB.md) or the [Japanese guide](docs/WAVE_LAB.ja.md). Settings and simulation records are local to the browser; screenshots are stored locally and are not sent for OCR.

## Run and test

Use **Node.js 22+** for tests and **Python 3** for the example static server. Production assets have no runtime package dependencies or build step.

```sh
npm ci
npm test
python3 -m http.server 8080 --directory dist
```

Open <http://localhost:8080>. ES modules and the worker require HTTP(S); opening `index.html` as `file://` is insufficient. The GitHub Actions workflow runs `npm ci` and `npm test` on Node.js 22; it does not deploy the app.

## Probability and model assumptions

Estimated entries = sales × eligible-serial ratio × use rate × normalized prize share × normalized pool demand weight within that prize. Estimated base probability is `min(1, seats × fulfillment / estimated entries)`. Zero forecast demand is flagged and yields an estimated probability of zero. Demand shares, usage and eligibility ratios are assumptions, not official measurements.

| Model               | Decision logic                                                                                     |
| ------------------- | -------------------------------------------------------------------------------------------------- |
| Fixed probability   | Each seeded random number is compared with the configured probability.                             |
| Winning sequence    | Only specified application indices win; base probability does not determine outcomes.              |
| Winning codes       | Only unused codes in a synthetic winning set win. Never enter real serial codes.                   |
| Finite inventory    | Random draws stop winning when the trajectory's cap is reached; filling the cap is not guaranteed. |
| Time quotas         | Random draws use per-slot and total caps. Slots are simulated, not the operator's server clock.    |
| Dynamic probability | Log-odds change by application index, independently of previous losses.                            |

In the basic simulator, caps apply to one simulated trajectory, not a population of competing users. Wave Lab adds the population-wide simulated ledger described separately. Sequence/code models and capped/time-varying models do not have the fixed model's long-run convergence guarantee. Batch code experiments use a synthetic SIM code stream by default, not an estimate of actual winning-code prevalence.

Changing settings preserves previous snapshots. A restart resets only the selected pool. The same seed reproduces results only when settings and inputs also match; replay uses the settings and inputs stored with every entry.

## Sources and extension

Official counts and rules are separated from probability estimates. Event files retain source URLs, publication/update dates, verification dates and evidence status. No runtime scraping is required. The default data reconciles **SUIATSU 53 pools / 14,768 seats**, **AWAKE 52 / 3,670**, and **WHERE DO WE GO 90 / 12,640**.

SUIATSU's sales reference is Billboard Japan's **833,268-copy interim tally for November 23–25, 2026**, not final first-week sales or total eligible serial supply. Its real result mechanisms include instant results, later notification and delivery; JO1's original event used two later announcement rounds. Immediate simulated reveal is an educational adaptation and does not claim to reproduce or uncover any operator's backend.

Key sources: [SUIATSU official rules](https://www.sonymusic.co.jp/artist/StrayKids/info/587926), [SUIATSU sales report](https://www.billboard-japan.com/d_news/detail/167820/2), [AWAKE official rules](https://niziu.com/s/n123/news/detail/11605), [JO1 official rules](https://jo1.jp/news/detail/4444).

To add an event, download an activity JSON template in the app, assign unique activity/pool IDs, update facts, source evidence and model assumptions, then import it. Imported evidence is marked unverified. Unpublished mail dates may be `null`. Unknown user-supplied text is preserved rather than automatically translated.

## Source map and verification

- `dist/engine.js`: probability calculation, state transitions, replay and Monte Carlo.
- `dist/suiatsu.js`, `dist/data.js`: canonical facts and illustrative demand assumptions.
- `dist/i18n.js`, `dist/data-i18n.js`: interface and event-data translations.
- `dist/app.js`, `dist/style.css`: interface and interactions; `dist/worker.js`: batch jobs.
- `dist/backup.js`: import validation and atomic restoration; `tests/`: engine, data and DOM integration tests.

Checks cover long-run frequency, first-click success, 100 consecutive failures, independent pool histories, reproducibility, quota limits and invalid imports. DOM tests supplement engine checks; they do not establish pixel-level mobile rendering. Browser visual verification was previously blocked by the environment's preview connection.
