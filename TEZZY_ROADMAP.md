# Tezzy Roadmap — Task List

**Written:** 26 November 2026 · **Updated:** 30 November 2026
**Based on:** the comparison with `mobile-agent-testers` (open source, MIT), `TEZZY_PROJECT_STATUS.md`, and the single AI Agent now on `main` (`28face2`).

## Where Tezzy should win

`mobile-agent-testers` is a CI fleet of AI testers on cloud emulators for open-source apps. Tezzy should be the **QA tester's desktop cockpit for private apps on real phones**:

- watch live, and step in when needed;
- test the app against its own SRS: every requirement checked on the phone, with evidence (Phase 3);
- truly local-first;
- bugs turned into repeatable tests.

Each phase below moves toward that. Do the phases in order; tasks inside a phase can mostly run in parallel.

**Size:** S = under a day · M = 1–3 days · L = a week or more
**Status:** `[x]` done · `[ ]` to do · `[~]` in progress

## What changed on 30 November 2026

- **The AI Agent is the only test mode.** The old multi-agent chain (session manager, screen and vision analysts, planner, critic, issue triage, improvement advisor, final report), the Smoke Check tab (AI and rule-based modes) and the Scenarios tab were removed in `fed8fbf`. The code is still in git history: the last commit that has it is `4d9acb7`.
- **Models:** Gemini Flash-Lite drives the agent, with Groq (`qwen3.8-27b`) as fallback, set by `TEZZY_AGENT_PROVIDERS`. On a Flutter app with no accessibility labels, Gemini aimed taps within 1–16 px of the target; qwen missed by 150–350 px.
- **First successful real-phone run:** DROPP (Flutter, vivo V2027, Android 12). 29 actions across Ride, Wallet and Account; it survived two Appium drops; it found two real bugs (a garbled validation message, and "My Complaints" failing to load).

---

## Phase 0 — Prove the agent loop (do first)

Nothing else matters until the new loop works on a real phone.

- [x] **0.0 Single-agent loop** — one tool-calling agent with memory; sees the screenshot and element list; logcat crashes; accessibility check; report.md + findings.json. *(Done: `b05fa55`.)*
- [~] **0.1 First real-device runs** (S) — run the AI Agent tab on a phone with 2–3 apps. Fix whatever breaks.
  - *Done so far (`4d9acb7`):*
    - `adb uiautomator dump` no longer runs while Appium is connected (it killed the UiAutomator2 server);
    - Gemini taps on a 0–1000 grid, converted to device pixels;
    - Gemini's thought signatures are kept, so every turn stays on Gemini;
    - the agent reconnects after a USB or session drop (3 times per run) and starts Appium itself.
  - *Result:* one full run on DROPP (Flutter) finished on its own with a report.
  - *Still to do:* runs on 2 more apps, ideally one native and one with many text fields.
  - *Done when:* 3 runs finish on their own with a report, and the agent reaches ≥ 5 screens on an app that has them. Screen counting is wrong on apps with no labels (see 1.8), so count screens from the screenshots until then.
- [ ] **0.2 Benchmark app with known bugs** (M) — build an APK of `mobile-agent-testers/demo-app` (Expo, MIT, 11 planted bugs listed in `demo-app/BUGS.md`).
  - Run Tezzy 3 times and record which bugs it finds.
  - This is the fixed yardstick for every later change.
  - *Done when:* `docs/benchmarks/demo-app.md` holds a table of bug × run, found or not, plus cost and time.
- [x] **0.3 Fix or retire the 41 failing Python tests** — they tested the old scenario pipeline, and were removed with it. `pytest`: 10 passed. *(Done: `fed8fbf`.)*
- [ ] **0.4 Repo hygiene** (S) — delete the empty root `package-lock.json` and the merged branch `feat/single-agent-loop` (local and on GitHub). Add `pytest` to a `requirements-dev.txt`.
- [ ] **0.5 Align the documents with reality** (S) —
  - `SUPERVISOR_REPORT.md` and `PROJECT_PROPOSAL.md` claim "production-ready" and ">80% success"; `PROJECT_PIVOT_EXPLANATION.md` is empty.
  - `TEZZY_CONTEXT.md`, `TEZZY_PROJECT_STATUS.md` and `ai-mobile-qa/docs/` still describe the Smoke Check tab, the Scenarios tab and the LangGraph chain, which no longer exist.
  - Rewrite them around the single-agent design and the benchmark numbers from 0.2.
- [ ] **0.6 Check the SRS feature list against this roadmap** (S) — *waiting for the SRS document.*
  1. Build a table of every SRS requirement next to its roadmap task. Mark each one *done* (verified in the code, not the docs), *covered* (a task plans it), *partial* or *missing*.
  2. Add tasks for anything partial or missing.
  3. Flag requirements written for the old 8-phase AI design, or for the removed Smoke Check and Scenarios tabs, so each one can be reworded or built as specified.
  *Done when:* every SRS feature maps to a task or to finished code, and the table is saved as `docs/srs-traceability.md`.

## Phase 1 — Make the agent smarter and cheaper

- [ ] **1.1 Know when the app is left** (S) — read the foreground package (`dumpsys window`) each step. Tell the agent when it is outside the app, and add a `relaunch_app` tool (Appium `activateApp`).
- [ ] **1.2 Keyboard awareness** (S) — read whether the keyboard is shown (`dumpsys input_method`). Tell the agent, and add a `hide_keyboard` tool. This catches "button hidden by keyboard" bugs.
- [ ] **1.3 More gestures** (S) — `long_press(index)`, and `scroll` inside a specific list element, not only the whole screen.
- [ ] **1.4 Cheaper screenshots** (S) — send screenshots at half resolution (Pillow in the engine) with `detail` configurable. Check tap accuracy stays within ~20 px after the change.
  *Done when:* cost per run drops ≥ 40% on the benchmark with no loss of bugs found.
- [ ] **1.5 Cost and model settings in the UI** (S) — choose the provider order and model in the AI Agent tab (today only in `.env`), and show tokens and estimated cost live and in the report.
- [ ] **1.6 Smarter stopping** (S) — end early when no new screen has been seen for N actions, and say so in the report. Needs 1.8 on apps with no labels.
- [x] **1.7 Retire the old AI chain** — removed together with the Smoke Check tab, including its free rule-based mode, and the Scenarios tab. *(Done: `fed8fbf`.)*
- [ ] **1.8 Tell screens apart on apps with no labels** (S) — screens are identified by their element text, so a Flutter app with no accessibility labels reports "Screens reached: 1" after visiting ~10 screens. When the element list is empty, fingerprint the screenshot instead (perceptual hash).
- [ ] **1.9 File every failure as an issue** (S) — on DROPP the agent saw "Unable to load complaints" and only mentioned it in the summary. Tell it to report error screens and failed loads with `report_issue`, and add a check that flags error-looking summaries with no matching issue.
- [ ] **1.10 Find the cause of mid-run Appium drops** (S) — on DROPP the UiAutomator2 server restarted twice, right after tapping *Account* and *Submit Complaint*, with USB stable both times. Auto-reconnect covers it, but each drop costs a step. Capture the Appium server log during a run to find the cause.

## Phase 2 — Review findings inside the app (human-in-the-loop)

This is the main advantage over a CI tool: nobody can step in there.

- [ ] **2.1 Run history** (M) — list past runs from `agent-runs/` with date, app, score, issue counts.
- [ ] **2.2 Report viewer** (M) — show each issue with its screenshots side by side, and the step timeline. Clicking a step shows that screenshot.
- [ ] **2.3 Confirm / reject findings** (S) — mark each issue *confirmed*, *false positive* or *won't fix*; saved in `findings.json`. The false-positive rate becomes a measured number.
- [ ] **2.4 Pause and take over** (M) — Pause button. You act on the phone (scrcpy), then Resume. The agent is told what changed.
- [ ] **2.5 Approve risky actions** (M) — optional mode: before any tap on a control named delete, pay, sign out and similar, the run pauses and asks you.
- [ ] **2.6 Export issues** (S) — copy as Markdown, or create GitHub issues with `gh` (screenshots attached).

## Phase 3 — Test the app against its SRS

Scenario-based testing (the proposal's headline feature) is replaced by something stronger: load the app's own SRS, and the agent checks every requirement on the phone. The hand-written scenarios, and the *Scenario-based (V2)* placeholder, are gone.

- [x] **3.1 Read the SRS** — PDF, Word, Markdown or text → testable requirements with how-to-test steps, pass criteria and preconditions. Combined requirements are split (FR-1a, FR-1b); server-side ones are marked not testable. Uses Groq's `gpt-oss-120b` (text models, `TEZZY_TEXT_PROVIDERS`), which does both; Flash-Lite did neither.
- [x] **3.2 Review before running** — the *SRS requirements* mode of the AI Agent tab: tick, edit, remove or add requirements; unticked ones are reported as not testable.
- [x] **3.3 The agent checks each requirement** — new `requirement_result` tool: pass, fail, missing, blocked, not testable, with screenshots; anything left is "not tested". Report and app show coverage, problems first.
- [ ] **3.4 Prove it on a real SRS** (S) — run it on DROPP's SRS; open every fail and missing with its screenshots and count how many verdicts were right. *Done when:* the false-verdict rate is measured (feeds 11.2).
- [ ] **3.5 Long documents** (M) — the SRS is read up to ~120,000 characters in one call. Read longer ones in sections and merge the lists.
- [ ] **3.6 One run per requirement group** (M) — a long SRS in one run fills the agent's memory. Split into runs by screen or feature, with one combined report.
- [ ] **3.7 Checkable pass criteria** (M) — deterministic checks where possible ("text X visible", "screen Y reached"), and the agent's judgement only for the rest. Needs 1.8 on apps with no labels.
- [ ] **3.8 Export the results** (S) — the requirement table as CSV or a shareable page for the supervisor or client.

## Phase 4 — Personas and device setups

One phone can still test many users.

- [ ] **4.1 Persona format** (S) — JSON with profile, goal, language, font scale, dark mode, display size. Ship 8–10 built-in personas. (Today the AI Agent tab has 4 personas as plain text.)
- [ ] **4.2 Apply the device setup before a run, restore it after** (M) —
  - `settings put system font_scale`, `cmd uimode night`, app language (`cmd locale` on Android 13+), `wm density`.
  - Always restore, even if the run fails.
- [ ] **4.3 Persona matrix on one device** (M) — the same goal run once per chosen persona, one after another, with one combined summary of which personas hit which issue.
- [ ] **4.4 Group duplicate issues across runs** (S) — one model call groups issues that describe the same bug.

## Phase 5 — Coverage engine (free exploration)

- [ ] **5.1 Rule-based crawler** (L) — a free, no-AI explorer. The old rule-based Smoke Check was removed in `fed8fbf`; this replaces it with a better design:
  - depth-first exploration that fills forms with test values and taps each control once;
  - comes back with Back, or restarts the app when Back doesn't return;
  - never taps controls named delete, pay, buy, sign out;
  - screens told apart by 60% element overlap, or by screenshot fingerprint when there are no elements (1.8).
  - Costs nothing to run.
- [ ] **5.2 Hybrid exploration** (M) — crawler first; call the agent only for screens it cannot pass, such as forms that need real data. (Based on LLMDroid, FSE 2025.)
- [ ] **5.3 Screen map** (L) — a graph of every screen reached and the transitions between them, with screens no run reached marked.

## Phase 6 — Every bug becomes a repeatable test

- [ ] **6.1 Record a trace** (M) — store each agent action by element identity (resource-id, text, description, position among elements with the same name), not by coordinates. Typed text goes in a separate params file. On apps with no labels, store the tap position plus a screenshot crop of the target.
- [ ] **6.2 Replay with no AI** (M) — replay a trace through Appium. Report pass, or the step it stopped at and what the screen showed.
- [ ] **6.3 Finding → check** (M) — turn a confirmed issue into a check ("element visible / not visible"). The replay stays red until the bug is fixed, then guards against it coming back.
- [ ] **6.4 Regression suite** (M) — save traces per app and replay them all after each new APK.
- [ ] **6.5 Export to Maestro YAML** (S, optional).

## Phase 7 — More test modes (mostly new instructions for the agent)

- [ ] **7.1 Reproduce a bug** (S) — paste a bug report; the agent answers yes / no / unclear, with screenshots.
- [ ] **7.2 Improvement report** (S) — where the persona hesitated, what it expected, what to change first.
- [ ] **7.3 Compare two APKs** (M) — the same personas and goal on both versions, then one table: goal reached, actions taken, score, issues only in one version.

## Phase 8 — Truly local-first and secure

- [ ] **8.1 Local model option** (M) — point the agent at a local OpenAI-compatible server (e.g. Ollama with a vision model) as one more provider in `TEZZY_AGENT_PROVIDERS`. Measure it on the benchmark, including tap accuracy, and document the quality trade-off honestly.
- [ ] **8.2 Privacy controls** (S) — per run, choose "send screenshots" or "UI tree only", and show what leaves the machine.
- [ ] **8.3 Engine hardening** (S) —
  - a shared secret between Rust and the Python engine;
  - make sure `/v1/agent/*` errors do not return raw exception text or API keys.
- [ ] **8.4 Artifact retention** (S) — keep the last N runs, or N days; setting in the UI.

## Phase 9 — Scale and CI

- [ ] **9.1 Several devices at once** (L) — replace the single global device and session with one per run. Run personas in parallel on 2+ phones or emulators.
- [ ] **9.2 Headless command line** (M) — `tezzy run --apk app.apk --goal "..." --persona ...` with no UI, for CI and scripts.
- [ ] **9.3 CI for the repo** (S) — GitHub Actions running `cargo check`/`cargo test`, `pytest` and `vitest` on every push.

## Phase 10 — Setup and reliability debt

- [ ] **10.1 One-command setup** (S) — script that creates `apps/ai-engine/.venv` and installs pinned dependencies.
- [ ] **10.2 Preflight screen** (S) — checks adb, Appium/Node, Python, packages and at least one API key (Gemini, Groq or OpenAI) before a run.
- [ ] **10.3 Reliable package detection** (S) — use `aapt2 dump badging` instead of the package-list diff.
- [ ] **10.4 Clear the 9 `cargo check` warnings** (S) — down from 29 after the removal.
- [ ] **10.5 Flaky USB connection warning** (S) — the phone dropped off adb many times in one session. Show a warning in the UI when the device reconnects often, and document wireless debugging (`adb pair`) as the fix.

## Phase 11 — Evaluation (dissertation evidence)

- [ ] **11.1 Benchmark set** (M) — the demo app (0.2), your own app (DROPP), and one or two open-source Android apps.
- [ ] **11.2 Metrics** (M) — for each app and configuration:
  - planted bugs found (recall);
  - confirmed vs false-positive issues (from 2.3);
  - screens reached, cost, time;
  - tap accuracy on apps with no labels.
- [ ] **11.3 Comparisons** (M) —
  - Gemini vs qwen tap accuracy (first numbers already measured: 1–16 px vs 150–350 px);
  - agent alone vs hybrid (5.2);
  - cloud model vs local model (8.1);
  - Tezzy's demo-app recall vs the published `mobile-agent-testers` result (9 of 11);
  - optionally, the old LangGraph chain vs the single agent, run from commit `4d9acb7`.
- [ ] **11.4 Write-up** (M) — results chapter with tables and screenshots. Be honest about limits: the agent can misread screens (on DROPP qwen reported a "clipped layout" that was not there), and two runs never follow the same path.

---

## Suggested order

1. **Phase 0** — finish 0.1 and set the benchmark (0.2). Do 0.6 (SRS check) as soon as the SRS arrives, before starting Phase 1.
2. **Phase 1.8–1.10, then 1.1–1.4, and Phase 2.1–2.3** — fix what the DROPP run exposed, a better agent, and reviewing findings in the app.
3. **Phase 3** — prove SRS testing on a real SRS (3.4), then long documents (3.5, 3.6).
4. **Phase 4** — personas.
5. **Phase 6** — record and replay (turns findings into lasting value).
6. **Phase 11** — evaluation, running alongside from Phase 2 onwards.
7. Phases 5, 7, 8, 9 and 10 as time allows. Do 8.3 and 10.1 early if anyone else will run Tezzy.
