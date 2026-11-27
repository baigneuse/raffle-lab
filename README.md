# Raffle Lab

A usable, local-first interactive serial-entry lottery research simulator. Default blueprint: Stray Kids **SUIATSU**. Also includes NiziU **AWAKE** and JO1 **WHERE DO WE GO**; 195 independently addressable pools in total.

## Run and test

Requires Node.js 22+ for tests. The production app has no runtime dependencies or build step.

```sh
npm ci
npm test
python3 -m http.server 8080 --directory dist
```

Visit http://localhost:8080. Module scripts and the Monte Carlo worker require HTTP(S), not file://. The hosted production uses the static directory in `.openai/hosting.json`.

## Design choices

Native ES modules, HTML and CSS keep the per-click draw synchronous and offline-capable once loaded. No account, database, paid API, or remote draw endpoint is necessary for individual research sessions. Browser localStorage persists independent pool records; JSON export supports portability. This does not sync across browsers/devices. External font failure falls back to system fonts.

## Architecture

- `dist/engine.js`: pure deterministic probability calculation and six state transitions, snapshots, replay, efficient Monte Carlo. Default seeds use Web Crypto; explicit seeds are reproducible. This PRNG is for research, not production prize allocation.
- `dist/suiatsu.js`, `dist/data.js`: official facts and sourced sales snapshots, with explicitly illustrative demand weights and prize shares.
- `dist/app.js`, `dist/style.css`: accessible responsive Chinese UI, individual application, settings, source evidence, import/export.
- `dist/worker.js`: batch computation without blocking manual interaction.
- `tests/`: statistical, structural and integration checks.

## Probability assumptions

Estimated applications = sales × eligible serial ratio × use rate × normalized prize share × normalized pool demand weight within prize. Base probability = min(1, seats × fulfillment / estimated applications). Zero expected demand produces an explicit warning and an estimated rate of 0, not an inferred certainty. Alternative modes: global, prize-level, and pool-level fixed rates. All rates are estimates, never claimed official rates.

Demand weights combine member/unit and venue preferences; users can edit each pool independently. Sales are reporting-window reference numbers, not total eligible serial supply. SUIATSU uses the **Nov 23–25, 2026 interim** Billboard tally of 833,268, not a final first-week total.

## Models and limitations

- Fixed: independent seeded uniform random number compared with p.
- Sequence: exact predefined winning indices; base probability does not apply.
- Codes: exact winning synthetic code set; reused codes cannot win again. Do not use real serial codes.
- Finite: random draws until an upper cap is reached; no forced filling.
- Time: random draws with total and per-slot caps. Manual slot identifiers and batch slot sizes are simulated time, not a real server clock.
- Dynamic: logistic drift by application index, not by prior losses. No pity threshold.

Inventory caps are local to the simulated trajectory. They are not a shared population inventory model. Sequence and code simulations are deterministic conditional on supplied inputs. Fixed-rate long-run convergence does not apply to caps or time-varying models. In batch code models the default synthetic SIM code stream does not contain winning codes and is not an estimate of real code prevalence.

Settings changes preserve historical snapshots; new entries use current settings. Restart resets only the selected pool. Resetting with the same seed only reproduces results if settings and inputs are also identical. Replay reconstructs the exact historic settings/inputs independently.

## Evidence and extension

Official sources, publication dates, source update dates (null when unspecified), verification dates and evidence status are retained in event data and displayed under 数据与来源. Sources are not scraped at runtime. Imported activity JSON is marked unverified. Download an activity template, assign unique activity/pool IDs, supply source evidence and new parameters, then import. Mail prize dates may be null when unpublished.

SUIATSU's real results mix instant, later notice and delivery. JO1's real event announces results after two application rounds. The immediate simulated UI is explicitly an educational adaptation, not a claim about official backend timing or allocation.

## Verification

Engine tests include 200,000 fixed-probability draws, first-click success and 100 consecutive failures, deterministic replay, changed-parameter snapshots, quotas, code deduplication and no implicit pity. Source tests reconcile SUIATSU 53 pools/14,768 seats, NiziU 52/3,670 and JO1 90/12,640.

Browser visual verification was blocked by the environment's preview relay timeout. DOM integration tests supplement the pure engine checks; they do not establish pixel-level mobile rendering.
