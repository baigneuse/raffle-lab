# Wave Lab

[日本語](WAVE_LAB.ja.md) · [Raffle Lab](../README.md)

Wave Lab compares explanations for clusters of wins and chat reports. It extends the existing probability calculation and seeded random generator; it does not replace the basic one-entry simulator. Its state is a **simulated population**, so background participants and your manual entries draw from the same pool inventory.

The output describes what configured assumptions can produce. A high or low simulated frequency does not establish the operator's actual implementation. Parameters fitted to the same observation cannot independently validate that observation.

## Start an experiment

1. Open **Wave Lab**, select an activity and the pools to include, and review the inherited probabilities and capacities.
2. Set the local start date/time, UTC offset, duration, random seed, participation rate, reporting assumptions and mechanism. All timing is simulated. Playing converts elapsed foreground time into simulated advances; a paused or hidden page does not advance merely because real time passes.
3. Apply the configuration to start a new population experiment. Changing its assumptions is a new experiment, not a rewrite of already observed outcomes.
4. Submit one manual entry, advance the clock, or play it independently. Background participants continue applying and consuming available slots during processed time. Manual entries compete with that population rather than receiving a separate inventory.
5. Compare entry counts, actual wins, actual wins divided by entries, visible reports and remaining inventory. Each has a different meaning.
6. Use repeated comparisons to estimate conditional scenario frequencies, or import observations to compare report timelines.

The original raffle histories and Wave Lab population histories remain separate. Neither mode adds a pity threshold.

The initial example includes three pools. The manual entry selector shows the active pool count; **Enable all and restart** immediately applies every pool in the event (53 for SUIATSU). This explicitly starts a new experiment at entry zero. Individual checkbox edits remain pending until **Apply selected pools and restart**; a notice beside the entry selector identifies unapplied changes. Existing JSON parameters are retained when adding pools.

## Saving and recovery

Small Wave records use localStorage. Large records, or writes rejected by localStorage, use IndexedDB when available. The full active world, unapplied draft, manual history and saved timing snapshot remain intact; selecting one pool does not delete an earlier large timing snapshot. The storage layer writes a snapshot of the data and serializes pending database writes so rapid clicks cannot let an older write replace a newer one. It removes only the same activity's old localStorage copy, and only after the IndexedDB transaction commits. Other activities, the basic simulator and observation evidence are not cleared.

The independent save-status panel distinguishes loading, saving, saved and failed. “Configuration applied” means the configuration is running, not that the latest state was persisted. Stored progress is loaded and validated before entry controls become available. A failed restore pauses autosave to protect existing data; retry recovery or explicitly choose temporary use for this page. If both browser stores are unavailable or blocked, progress can remain in memory and be exported as JSON, but does not survive closing or refreshing. Permission, quota and serialization failures are reported separately. A saved status confirms the latest completed write; records still do not sync across devices.

## Four mechanisms

| Model                    | Winning decision                                                                                                           | Inventory                                                                                                        |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| A: fixed probability     | A configured probability for every pool; random outcomes for each eligible entry.                                          | A shared pool cap. After depletion, further entries lose.                                                        |
| B: scheduled release     | A pool's configured random probability, conditional on currently available inventory.                                      | Release times and amounts are configured before the run. Pools may share a schedule or have different schedules. |
| C: winning entry indices | The cumulative pool entry index is matched against a configured set of winning positions. The clock does not decide a win. | The pool cap still applies. Changing traffic changes when an index is reached.                                   |
| D: probability timetable | A preconfigured probability applies within each time interval, falling back to the pool's base probability elsewhere.      | A shared pool cap. The timetable changes probability, not the release of slots.                                  |

For B, **rollover** retains unused released slots when a new release arrives. Without rollover, unused slots expire when replaced by the next release and are recorded as discarded. Available inventory, total remaining capacity and capacity not yet released are distinct quantities. A temporary absence of available slots is not necessarily final depletion. Schedule changes must be applied before a fresh run.

Model C is a deterministic research hypothesis conditional on the winning index set. It is not a claim that these are the real platform's winning positions. D is a scheduled probability hypothesis; it should not be interpreted as B under a different name.

## Clock, ordering and reproducibility

The V2 clock stores integer seconds relative to the configured local start and explicit UTC offset. `nowSeconds` is the exact clock; `now` remains minutes for compatibility. Release, probability, traffic and demand schedules are still configured in minutes, and population charts aggregate into minute bins. Interval schedules use half-open ranges `[start, end)`.

Manual entries are decided at the displayed current second. A zero-second interval leaves the clock unchanged and adds no background entries. A positive interval advances the world **after** that manual decision. Background entries in `[oldSecond, targetSecond)` are processed once, and releases and pending reports at the destination boundary are applied before the next manual entry. Advancing 59 seconds and then 1 second produces the same world as advancing 60 seconds once, apart from the requested action log. The controls offer 0, 1, 3, 5, 10, 30 and 60 seconds, an optional longer or custom interval, separate 5-, 15-, 30- and 60-minute advances, and a forward jump to a specified simulated time. Changing the click interval does not restart the experiment.

At each processed second, scheduled releases, existing reports and feedback precede the background population phase. New reports with zero delay are visible in the winning second. For configurations without a response curve, follow-on traffic retains the legacy start rule `publicationSecond + max(60, followDelayMinutes × 60)`. With an explicit response curve it starts at `publicationSecond + max(1, followDelayMinutes × 60)`. The minimum next-second response prevents instantaneous recursive following; old records keep their original rule. Reports beyond the horizon remain pending. Random arrival processing can skip empty seconds without changing the event order or seeded result.

Pool invariants make accounting inspectable:

- A/C/D without member-level release lots: `capacity = wins + available`, and `remaining = available`.
- B or a pool with member-level release lots: `capacity = wins + available + discarded + unreleased`; `remaining = capacity − wins − discarded` includes unreleased reserve.
- Release amounts cannot sum to more than capacity. Reserve not covered by a later release is not promised to become available.
- Each pool's cumulative entry index includes background and manual entries. Each pool has independent ledgers and named random streams.

The engine reuses the existing seeded generator with separate pool-specific traffic, draw, report, report-delay and manual streams. Background entries use a Poisson arrival process; random wins are sampled using geometric failure gaps within a processed second, giving the Bernoulli-process result without storing each failure. An action log plus the initial configuration and seed permits a full replay audit. Artist names, observed dates and the reference screenshot count are confined to data/presets, not engine logic.

## Three time controls and independent playback

**Simulation Clock** controls the shared world: releases, virtual entries, wins, delayed reports, follower response and inventory. Play advances that world even without clicking an entry. The player commits bounded, ordered advances and yields between chunks; under load the displayed processed time may run slower than the requested speed. It never displays unprocessed time as completed. Pause stops at the completed simulated time. Hiding or leaving the Wave view pauses it, and returning does not automatically resume or catch up time spent away. Playback timers are not persisted; the logged engine actions are.

**User Draw Interval** controls simulated time consumed after each individual manual decision. A paused 0-second burst can submit 60 tickets at the same second while retaining all competition already processed before that second. During playback, an entry first processes the bounded playback work due in the current turn, then uses the actual current world. A positive personal interval subsequently advances the same world; it is additional explicit simulated time, not a change to background entries per minute. Processing work itself is excluded from future playback time debt. Same-time order is deterministic in the action log; reproduction uses those actions, not guesses about physical clicking speed.

**Follower Response Window** is independent of both controls. An optional `follow.responseCurve` specifies a uniform response, immediate burst with decay, delayed peak or ordered custom points. Member follow rules may use the same envelope. Each visible report schedules changes to expected demand over its own delay and duration. Several reports can create overlapping peaks, subject to the existing growth/transfer caps. Curves are deterministic piecewise intensities; actual entries are stochastic arrivals. Their peak weights are normalized to 0–1, not their total area, so changing a curve can change both timing and total expected follow-on volume. No curve changes the per-entry lottery probability.

The editable entry-time example uses 18:00 as the world origin and a **hypothetical external report signal**, separately labelled as a scenario assumption. It does not add a simulated win, consume a prize, or become an observed/generated winning report. The normal response example lasts 120 minutes. Preparing an 18:30 entry processes the preceding 30 minutes, then captures the actual entry inventory; it never resets the prize pool at entry. You submit the tickets yourself and can continue the world afterwards.

Repeated entry comparisons share activity origin, total capacities, baseline participation and a trial seed across the fixed-probability + following, scheduled-release + following, and member-multiplier + following hypotheses. Entry times default to 5, 15, 30, 60 and 90 minutes after origin. Each branch processes all earlier competition and then the same 60 manual clicks as the live control, including the interval after the final decision. With a 3-second interval, decisions occur from second 0 through second 177 and the final clock is second 180. The result separates the last decision time from the final processed time. Counts before entry and during all 60 intervals are reported separately. Different seeds support repetitions, and differences use paired conservative intervals rather than treating one favorable run as a timing rule.

New per-entry `recentActivity` snapshots preserve exact 5-, 15- and 30-minute windows `[max(0, now − window), now)`. Current-second events and the current manual decision are excluded. Background entries, wins and reports are separate from wins/reports including earlier manual origins; external report stimuli remain separate. New tracking retains only the rolling 30-minute second-level counters, while each manual snapshot preserves its historical window values. Activating tracking in an old world logs that activation and does not invent prior counters or report origins. Incomplete windows and unknown legacy origins remain unknown until sufficient recorded coverage exists.

## Virtual participants and visible reports

Base traffic is an expected number of **entries**, not a headcount of unique people. Pool participation weights divide that traffic, and time intervals can multiply participation. Background arrival counts are stochastic. A change in entry volume can therefore change win counts even when the probability per eligible entry is unchanged.

A win may produce one visible report with the configured report probability, followed by a configured publication delay. A report can arrive after the entry that generated it, and reports still pending at the simulation's end are not counted as already visible. The simulation's one-report-per-win assumption excludes screenshot duplication and forwarding; raw observed image counts do not automatically satisfy this assumption.

Optional follow-on participation is driven by reports that have actually become visible in the same pool, or by explicitly configured external scenario signals. Those assumed signals remain separate from generated and observed report counts. Following has its own delay, duration and growth cap. A report in one pool does not automatically multiply demand for every other pool. Changing mechanisms can change reports and hence future participation. This is an endogenous response, not a comparable fixed entry denominator.

The supplied scenarios distinguish a traffic increase, a release schedule, random clustering under fixed probability, report-triggered participation and releases combined with that participation. They are parameter presets, not prewritten winning sequences or explanations certified by the product.

## Demand Shock: the participant layer

### Permanent baseline demand

The independent **Baseline Demand Weight** panel configures long-term preferences before temporary shocks. Enable it, set member factors, choose a group-inheritance rule, and optionally override groups, venues or individual pools. There are no start/end times. Fixed-total redistribution preserves the activity’s baseline expected traffic; raw growth mode multiplies the rates without renormalizing and therefore changes total traffic once. A factor below one reduces raw demand. Factors and the effective identity × venue product of each enabled pool must be within 0–100. Redistribution must leave some demand when baseline traffic is positive. Preferences for unselected members or pools remain saved; they are applied and validated when those pools are enabled.

For an individual pool, the member factor applies. For a group, an explicit group factor overrides member inheritance; otherwise use the configured mean, maximum or no member inheritance. The resulting identity factor is multiplied by the venue factor. An explicit individual-pool factor replaces that entire product, so a venue-specific exception is not counted twice. The pool’s original participation weight remains the underlying allocation. Defaults are one, and the algorithm reads relationships from event data rather than artist names.

Apply the draft to start a new experiment. The demand table reports expected entries per minute at the baseline, shock and final-following stages alongside the pool’s probability, so demand and chance are inspectable separately. These rates are Poisson expectations, not guaranteed counts. Baseline preferences remain after a shock expires, work without Member Wave and are retained when demand shocks or following are disabled for comparisons. Capacity exhaustion can still remove the chance of winning without removing the demand to enter.

The optional `baselineDemand` configuration contains `enabled`, `mode`, `memberWeights`, `groupWeights`, `venueWeights`, `poolWeights` and `groupCombination`. If it is present, including when disabled, it replaces the older `memberWave.behavior.baseMemberWeights` step rather than applying both. Old records without it retain their original calculation and replay behavior; editing a draft does not rewrite the running world or historical draws.

### Temporary events and following

Demand Shock changes **who applies, where and when**, independently of the winning mechanism. A configured event, announcement or other external influence is an **exogenous demand shock**. A winning report already generated by the experiment may cause **endogenous herd behavior** in its own pool. These are separate parameters and must not be interpreted as a new lottery mechanism or an automatic increase in winning probability.

Each `demandShocks` entry specifies a unique ID, label, start/end minute, multiplier, mode, enabled flag, targeting and source metadata. Target selectors may use pool IDs, member IDs, group IDs, prize IDs or venues. Values within one selector are alternatives; populated selector dimensions are combined. Member-to-group associations come from configured metadata. Applying a member shock to groups containing that member is an explicit `spreadToGroups` choice; it is not inferred from popularity or the group name.

Use **Add event** to configure separate events for several members, including all eight members of a configured group at once. Each event keeps its own enable switch, interval, mode, selectors and evidence; editing one does not replace the others. Up to 100 events are supported. Overlapping events are combined, and an excessive combined multiplier is rejected instead of silently clipped. Changing draft events takes effect only when explicitly applied to a new run.

The rate pipeline is:

1. Original pool weights and the activity-wide traffic timetable determine unweighted arrival rates. The independent permanent baseline layer then redistributes or scales them in its selected mode.
2. **Growth mode** multiplies the targeted pools' raw rates; untargeted pools retain their baseline rates. Active overlapping multipliers compound. A multiplier below one represents a reduction.
3. **Redistribution mode** changes targeted demand weights and renormalizes to the total expected raw rate after the growth stage. With no growth shock, it reallocates the existing total rather than adding demand.
4. Optional Member Wave transfer plans apply after shocks. Their exogenous transfers remain separate from report-driven behavior.
5. The same-pool report-triggered herd multiplier then applies, followed by report-triggered transfers between members.

Redistribution preserves an **expected rate**, not an exact realized count in each Poisson sample. Enabling endogenous herd behavior can subsequently change the total. Displayed entries and their denominators must come from the actual simulation, not the configured expectation. Neither stage changes `p`, a probability timetable, winning indices, quota releases or capacity.

Source metadata is part of the assumption record: titles, URLs, dates, notes and evidence status describe the proposed cause and its provenance. The simulator does not verify a source merely because a shock has been configured. Preserve uncertainty when an announcement is known but its magnitude, duration or affected pools are estimates.

Three isolation scenarios help separate explanations:

| Scenario         | Demand shock               | Probability timetable               | Report-triggered herd        |
| ---------------- | -------------------------- | ----------------------------------- | ---------------------------- |
| Demand only      | Configured shocks retained | Disabled; Model A fixed probability | Disabled for isolation       |
| Probability only | Removed                    | Model D timetable retained          | Disabled for isolation       |
| Combined         | Configured shocks retained | Model D timetable retained          | Preserves the user's setting |

All retain the common baseline traffic, capacities and reporting assumptions. Results name their scenario and underlying model. Sensitivity analysis may vary the targeted shock multiplier without silently raising the pool probability. If herd behavior is enabled in the combined case, its additional feedback is stated explicitly rather than attributed entirely to the exogenous shock.

## Member-level windows and rotation hypotheses

Member Wave is an optional layer on the existing second-based world. It does not replace the original A–D draw mechanisms. Release, probability, exogenous-demand and report-following switches can be enabled independently. Detailed configuration is applied explicitly to a new Wave run.

Rules target the campaign, a member, a prize category or an individual pool. Member and group membership comes from each event's `memberIds`, `isGroup` and `groupId`; the engine contains no artist-specific names. Member rules affect individual pools only, all related pools, or group pools with a stated weight. Venue and prize filters let a member's venues share a timetable or override it independently.

The default scope priority is pool, prize, member, campaign, and the scope order is configurable. Within the same scope, explicit venue/prize filters are more specific. Active probability rules left at the winning priority use the selected maximum, mean or explicit priority rule; they are not silently multiplied or summed. A weighted group rule uses `1 + (multiplier − 1) × groupWeight`; the resulting probability is capped at one. A group belonging to several targeted members still has one draw and one independent capacity ledger.

Member release rules select a complete timetable for each matched pool, replacing its lower-priority release timetable rather than adding another copy of its capacity. Amounts are a count **per matched pool** or a fraction of that pool's capacity; weighted group amounts are rounded down. Same-priority windows become distinct lots. Allocation beyond the pool's capacity is rejected, including overlapping member rules on a group. A lot without rollover expires at its half-open window's end; a rollover lot stays available until awarded. Expired slots are discarded and cannot be awarded again. Untargeted pools keep their existing inventory rules. Related pools do not acquire invented shared capacity.

Member behavior reuses the demand-rate calculation after the independent baseline and shock stages. Transfer plans model exogenous changes of target; report-following rules activate only after an actual report is published and their configured delay elapses. A report can target another member, not only its source pool. Redistribution moves existing expected entries; growth adds expected entries separately. Simultaneous redistributions share a source budget so destination rules cannot spend the same source demand twice. They never modify a draw probability. Group report attribution either splits a report among its members or retains a separate group channel; one report is never counted as a full report for every member. Legacy records retain their original member-weight step only when the new baseline configuration is absent.

The member timeline separates realized entries, wins, realized win ratios and published reports from expected demand and policy parameters. Member, venue and prize filters are available. Same-window comparisons also expose reporting assumptions, releases and depletion. More reports can accompany more entries, a different draw threshold, reporting rate or available inventory. These are recorded differences, not a causal verdict from one trajectory.

Rotation comparison tests a predeclared ordered set of windows, including target member, minimum visible reports and minimum report share. A strict lead requires the target to exceed competing members in that window. The four scenarios are scheduled release, fan transfer/following with fixed probability, a fixed-demand/fixed-probability random baseline, and release plus following. Capacities, baseline participation and seeds are shared; available inventory and later endogenous participation may differ because those are the mechanisms being compared. No scenario guarantees three peaks. Frequency estimates describe `P(specified pattern | configured assumptions)` with sampling intervals, not a posterior probability that a model is the real platform. Ablations disable individual configured components; sensitivity grids vary declared unknown inputs while keeping the pattern definition fixed.

Existing V2 states without the extension continue to replay under their recorded inputs. New decision snapshots retain the applicable member policy; member-enabled minute aggregates retain releases, expiration and parameter summaries. Older records missing these fields are not filled from current rules.

## The observation reference

The initial reference is the user's observation of approximately **125 winning screenshots** in a Stray Kids SUIATSU chat on **2026-11-28**, concentrated from **15:00 to sometime after 16:00**. This is not independently verified. It is not an official total and is not converted into 125 synthetic winning records.

The user confirmed Japan time (JST, UTC+9). The exact end time remains unknown. A concrete comparison window such as 15:00–16:30 is an editable modeling assumption; other experiments can select another UTC offset. Duplicate images, forwards, multiple pools and reporting delays have not been ruled out. Conclusions should be checked across plausible window and reporting settings.

The later member-level report identifies Lee Know as the main subject around 15:00–16:00-plus, HAN around 18:00, and Bang Chan around 20:30–21:00-plus. The approximately 125 images belong to the first reported cluster, not every later window. These are unverified user observations with mixed members, group pools, venues and many losses. Concrete end times, attribution and minimum counts used in experiments remain editable assumptions until evidence is reviewed. The existing ledger retains unknown fields and deduplication status; incomplete reports never supply a complete application denominator.

## Observation records and attachments

A row may contain the actual entry time, publication time, prize, member, venue, invested entries, known wins, outcome classification, source and image hash. Unknown counts and times remain `null`; they do not become zero or one. A screenshot upload stores evidence and does not perform OCR or infer missing facts.

JSON and CSV imports retain the original selected-report nature of the data. Duplicate IDs, explicit duplicate annotations, identical image hashes and forward flags are handled separately, with excluded records retained for auditing. Sharing a timestamp does not itself make two reports duplicates.

Aggregation can use publication time or actual entry time. Local timestamps require the explicitly selected UTC offset; a timestamp containing `Z` or an offset retains that offset. Missing timestamps stay unplaced rather than being assigned to the reference window.

Known entries reported by some chat members are still a **selected sample**, not a complete population denominator. The observation API intentionally returns no population win-rate estimate. Timeline comparison concerns counts and timing, not proof of changes in the true probability of winning.

Images are stored locally in IndexedDB by SHA-256 hash. Supported screenshots are PNG, JPEG and WebP, up to 5 MB each. Metadata exports contain hashes and file names, **not image bytes**; the original browser retains the attachments. Preserve the originals separately when moving evidence between devices.

## Comparing mechanisms

Repeated experiments use the same configured activities, pool capacities and exogenous participation assumptions across the selected models. Separate named random streams prevent a different draw mechanism from silently changing the baseline arrival process. With report-triggered participation enabled, later realized traffic may diverge because the reports differ; that divergence is part of the hypothesis being tested.

The comparison event must be specified before interpreting its frequency. In the fixed half-open publication window `[start, end)`, visible reports must reach the configured minimum. If contrast is enabled, inside-window reports per minute must also be at least `contrastRatio × outside-window reports per minute`, where outside combines the time before and after the window. A zero contrast disables that condition; a positive contrast requires some outside time. This is a fixed-window test, not a search over every possible window. A reference count of 125 is an editable input. A successful match means the simulation met that definition, not that it reproduced the real chat's unique winners.

A peak is the longest consecutive run of minutes with at least the configured positive `peakReportsPerMinute` report count. No qualifying minute gives duration zero; this explicit threshold is a descriptive definition, not a universal detection rule. The result retains duration and start-time histograms.

Frequencies are accompanied by a 95% Wilson interval. Zero observed matches in a finite number of repeats does not prove impossibility. Pool depletion is reported separately from temporary lack of released slots. Actual before/inside/after win ratios use simulated entries as their denominator, whereas visible-report densities use elapsed time.

First-win experiments insert the same ticket budget at different start times into independent copies of a population run. The 64- and 100-ticket cases are comparisons, not guarantees. Manual plans whose last ticket falls outside the simulation horizon are rejected; zero spacing means a same-second burst with no additional elapsed-time population phase. No-win trajectories are retained as censored outcomes; the mean first-win position among winners is conditional and does not describe every participant.

Sensitivity experiments vary explicit unknown parameters. A simple planning calculation,

`expected entries ≈ target reports / (win probability × report probability)`,

only describes constant-probability, uncapped, fully observed reporting in expectation. It does not include delay spillover, demand changes, depletion, duplicates or selection bias, and it does not guarantee that the target count will occur.

Batch execution runs in a worker, with progress and cancellation between complete trials; terminating the worker also stops computation. Up to 10,000 requested trials are supported. A comparison or complete sensitivity grid is rejected above a conservative **100 million planned-entry** budget, including repeated independent manual worlds. A second budget caps the complete job at **50 million pool-minutes**, so a very large zero-traffic job is also rejected. Sensitivity grids sum both budgets across all values. A single trajectory is limited to 86,400 minutes (60 days), 200 pools, 200,000 pool-minutes, 10 million expected entries, 20 million realized entries and 100,000 manual entries. These guards reject excessive work without silently reducing trials or entry counts. Cancellation does not modify the interactive population history.

## Per-entry traces and timing strategies

Every new manual record is a snapshot taken at the decision, including the global manual index, local timestamp with UTC offset, event and pool IDs/labels, mechanism, engine and parameter versions, prior personal totals, and pool balances before and after the entry. The record also retains background entries and wins accumulated in that pool, the random draw and RNG state transition, or the cumulative entry position used by Model C. Inventory fields distinguish available, unreleased, won and expired slots.

The configured probability and the effective probability are separate: a positive configured probability can have an effective chance of zero when no slots are available. Model C has no per-entry probability; both probability fields are `null` and the position match plus inventory eligibility is shown instead. Later edits never supply missing historical values. V1 saves are validated with their original engine and migrated with their existing history preserved. Older records that lack the new trace remain incomplete rather than being backfilled with current settings. If V1 already processed the current minute's population, migration skips its remaining seconds before resuming V2 arrivals so those competitors are not counted twice.

The expandable process view plots personal entry index against the recorded effective probability and inventory, marks wins and losses, and exposes timestamps and other participants' consumption. A probability plateau therefore describes the actual recorded thresholds, not the current settings projected backward. The immediate post-entry trace is distinct from the current pool balance after an automatic interval has advanced background participants.

A saved scenario captures the **current world**, including inventory, clock, earlier entries, pending reports and active following. The four timing strategies use independent forks of that same snapshot: 60 entries at the same time, 60 with 10-second intervals, 60 with 60-second intervals, and a 30-minute wait followed by 60 at the same time. Results retain actual tickets used, first win within that strategy, total wins, effective probability range and inventory consumed by the user and other participants. Trials with a shortened ticket budget at the horizon are identified; they do not establish a same-budget comparison.

Within each repeated trial the strategies share a future random seed; a different trial uses a different seed while retaining the saved initial conditions. Win-frequency intervals use Wilson bounds. Strategy differences use paired outcomes with bounded-difference Hoeffding intervals and Bonferroni adjustment across the three comparisons against the same-time strategy; this conservative method avoids zero-width certainty when all sampled differences are equal. A truncated ticket budget is excluded from the same-budget difference conclusion. Existing queued reports are retained because their wins already occurred. New random streams change future events only. These experiments estimate outcomes conditional on that saved state and the chosen model, not the real platform's behavior.

An explanation of a late first win separates observed changes from possible distributional influences. It reports the actual probability range before the first win, quota releases, periods with no available inventory and background wins from the trace. For a strictly independent, constant-probability run with no external participation and enough initial inventory for the whole ticket budget, the probability of the first `k − 1` losses is `(1 − p)^(k − 1)`; the probability of a first win **exactly at** `k` is that value multiplied by `p`. These are different events. Other mechanisms use repetitions of the actual action schedule; they do not substitute a constant-probability formula or treat a product of observed path probabilities as an unconditional probability. A single trajectory does not identify a cause.

## Implementation and verification

- `dist/engine.js`: the existing probability and seeded-random primitives.
- `dist/wave-engine.js`: second clock, pool ledgers, per-entry snapshots, arrivals, scheduled decisions, reporting and replay.
- `dist/wave-storage.js`: per-activity browser persistence, committed migration and recovery status.
- `dist/wave-engine-v1.js`: original-engine verification of legacy saves.
- `dist/wave-trace-analysis.js`, `dist/wave-timing-worker.js`: saved-state timing strategies, trace explanations and repeated timing experiments.
- `dist/wave-trace-ui.js`: expandable per-entry analysis and timing controls.
- `dist/wave-demand.js`: permanent baseline allocation, targeted exogenous demand shocks, source metadata and rate redistribution; the winning mechanism remains separate.
- `dist/wave-baseline-ui.js`, `dist/wave-shock-ui.js`: independent permanent-weight and multi-event editors.
- `dist/wave-experiments.js`, `dist/wave-worker.js`: repeated comparisons, sensitivity analysis and worker execution.
- `dist/wave-ui.js`, `dist/wave-presets.js`, `dist/wave.css`: advanced-mode interface and editable scenario defaults.
- `dist/wave-observations.js`, `dist/wave-observation-ui.js`: evidence normalization, duplicate audit, time aggregation, local attachments and imports.
- `tests/wave-*.test.mjs`: engine invariants, experiment statistics, observations and interaction checks.

Run the existing project commands: `npm ci`, then `npm test`. The static application still needs no server-side database, draw endpoint or build step. Automated interaction tests exercise event handlers and state transitions; they are not a claim of pixel-level mobile browser verification.
