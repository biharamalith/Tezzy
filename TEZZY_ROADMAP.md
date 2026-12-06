# Tezzy Roadmap — Task List

**Written:** 26 November 2026 · **Updated:** 1 December 2026
**Based on:** the comparison with `mobile-agent-testers` (open source, MIT), `TEZZY_PROJECT_STATUS.md`, and the single AI Agent now on `main` (`28face2`).

## Where Tezzy should win

`mobile-agent-testers` is a CI fleet of AI testers on cloud emulators for open-source apps. Tezzy should be the **QA tester's desktop cockpit for private apps on real phones**:

- watch live, and step in when needed;
- test the app against its own SRS: every requirement checked on the phone, with evidence (Phase 3);
- checks an emulator in CI cannot do: network off, app lifecycle, real performance (Phase 12);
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
- [x] **0.1 First real-device runs** (S) — run the AI Agent tab on a phone with 2–3 apps. Fix whatever breaks. *(Confirmed on a phone, 6 Dec 2026: the agent, personas, recording, keyboard, leaving the app and bug check all work.)*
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
- [x] **0.4 Repo hygiene** (S) — delete the empty root `package-lock.json` and the merged branch `feat/single-agent-loop` (local and on GitHub). Add `pytest` to a `requirements-dev.txt`. *Done 6 Dec 2026.*
- [x] **0.5 Align the documents with reality** (S) — *done 6 Dec 2026:* `TEZZY_CONTEXT.md` and `TEZZY_PROJECT_STATUS.md` rewritten for the single agent; the proposal, `SUPERVISOR_REPORT.md` and `ai-mobile-qa/docs/` kept as dated records with a note at the top saying what is no longer true; empty files deleted. Add the benchmark numbers to the status file once 0.2 is run.
  - `SUPERVISOR_REPORT.md` and `PROJECT_PROPOSAL.md` claim "production-ready" and ">80% success"; `PROJECT_PIVOT_EXPLANATION.md` is empty.
  - `TEZZY_CONTEXT.md`, `TEZZY_PROJECT_STATUS.md` and `ai-mobile-qa/docs/` still describe the Smoke Check tab, the Scenarios tab and the LangGraph chain, which no longer exist.
  - Rewrite them around the single-agent design and the benchmark numbers from 0.2.
- [ ] **0.6 Check the SRS feature list against this roadmap** (S) — *waiting for the SRS document.*
  1. Build a table of every SRS requirement next to its roadmap task. Mark each one *done* (verified in the code, not the docs), *covered* (a task plans it), *partial* or *missing*.
  2. Add tasks for anything partial or missing.
  3. Flag requirements written for the old 8-phase AI design, or for the removed Smoke Check and Scenarios tabs, so each one can be reworded or built as specified.
  *Done when:* every SRS feature maps to a task or to finished code, and the table is saved as `docs/srs-traceability.md`.

## Phase 1 — Make the agent smarter and cheaper

- [x] **1.1 Know when the app is left** (S) — built and confirmed on a phone (6 Dec 2026):
  - each step Tezzy reads the app in front (`dumpsys window`) and tells the agent when it is not the app under test: the home screen (the app closed or went to the background: report it if the last action should not have left it), another app (Chrome, Google sign-in: finish that step if the flow needs it, else come back), or an Android system dialog (a permission request to answer, or "App isn't responding" to report), which does not count as leaving;
  - a `relaunch_app` tool brings the app back as tapping its icon does (`monkey -p <package>`, state kept), offered only when the app under test is known (the Appium session's package, else the app in front at the start);
  - a safety net: 4 steps in a row outside the app and Tezzy brings it back by itself, at most 3 times a run, and tells the agent.
- [x] **1.2 Keyboard awareness** (S) — built and confirmed on a phone (6 Dec 2026) (`drivers/keyboard.rs`):
  - each step Tezzy reads whether the on-screen keyboard is open and which rows it covers: `dumpsys input_method` (`mInputShown`, or `mImeWindowVis` on newer Android) and the keyboard window's frame and content insets from `dumpsys window InputMethod`; when the position is unknown, the bottom 40% is assumed and said so; when nothing can be read, the agent is told nothing, as before;
  - the agent is told what is hidden ("Hidden behind it: [7] button "Sign in""), covered elements are marked *(under keyboard)* in the list, and a `tap_element` on one is refused with the reason, instead of typing a letter;
  - a `hide_keyboard` tool (Appium's hideKeyboard; safer than Back, which can close the page);
  - the brief asks to report a form whose main button stays hidden by the keyboard with no way to scroll to it.
- [ ] **1.3 More gestures** (S) — `long_press(index)`, and `scroll` inside a specific list element, not only the whole screen.
- [ ] **1.4 Cheaper screenshots** (S) — send screenshots at half resolution (Pillow in the engine) with `detail` configurable. Check tap accuracy stays within ~20 px after the change.
  *Done when:* cost per run drops ≥ 40% on the benchmark with no loss of bugs found.
- [ ] **1.5 Cost and model settings in the UI** (S) — choose the provider order and model in the AI Agent tab (today only in `.env`), and show tokens and estimated cost live and in the report.
- [ ] **1.6 Smarter stopping** (S) — end early when no new screen has been seen for N actions, and say so in the report. Needs 1.8 on apps with no labels.
- [x] **1.7 Retire the old AI chain** — removed together with the Smoke Check tab, including its free rule-based mode, and the Scenarios tab. *(Done: `fed8fbf`.)*
- [x] **1.8 Tell screens apart on apps with no labels** (S) — screens with fewer than 3 controls to compare are identified by a fingerprint of their screenshot (a 256-bit difference hash; status bar, navigation bar and an open keyboard left out, so a clock does not make a new screen; same screen when at most 30 bits differ, tuned on real DROPP runs). The "nothing changed after your last action" check uses it too, so a no-label app is no longer told "nothing changed" on every step. On the two DROPP runs that reported 1 screen: 18 and 21 screens, matching the screenshots.
- [x] **1.9 File every failure as an issue** (S) — on DROPP the agent saw "Unable to load complaints" and only mentioned it in the summary. Now: (1) the brief says every error message or failed load is reported at once, even when it looks like a server problem (a validation message about typed input is not a failure); (2) failure text in the element list ("Unable to…", "Something went wrong", "Try again"…) is pointed out to the agent, once per message; (3) when the run ends, a summary sentence that reports a failure no issue covers makes Tezzy ask the agent to file it (only `report_issue` offered; the summary is kept).
- [~] **1.10 Find the cause of mid-run Appium drops** (S) — evidence is now kept, the cause is still to read: Appium writes its log to `<app data>/logs/appium.log` (with timestamps; the previous session's kept as `appium.prev.log`), and each mid-run drop saves `drops/drop-NN/` in the run folder (the end of Appium's log, the phone's log since the last step, `what-happened.txt`), with the likely cause read from known patterns (low memory, test server killed or crashed, adb lost the phone, connection reset, idle timeout) and listed under *Connection drops* in report.md. **Next drop on DROPP: open its `what-happened.txt` to see the cause.**
- [x] **1.11 Lessons from `mobile-agent-testers`' brief** (S) — built and confirmed on a phone (6 Dec 2026):
  - before reporting that a setting does nothing, leave the screen it changes and open it again *(already in the brief)*;
  - a blocked step is a finding, not the end: change one thing at a time (another e-mail, lower case, a longer password, scroll, another button), at most 4 attempts *(examples added)*;
  - the accessibility check skips the width or height of an element that is cut by the screen edge or by a scrolling list around it, which removes false "small target" alarms *(done, with tests)*.
- [x] **1.12 Screen recording** (S) — built and confirmed on a phone (6 Dec 2026). Free: Android's own `screenrecord`, at half resolution.
  - **Recording bar** under the phone mirror: Record, then Stop any time, with a timer. Recordings made by hand go to `recordings/rec-<date-time>/part-01.mp4`...
  - **Agent runs** with *Record screen* on start a recording by themselves; the same bar can pause or stop it. Parts go to the run folder as `run-01.mp4`..., linked from the report and the app. A run never stops a recording you started by hand. You can stop a run's recording early from the bar.
  - `screenrecord` stops at 3 minutes, so a new part starts every 170 s. Joining the parts into one file would need ffmpeg.
  - No Pause: `screenrecord` cannot pause, and stopping and restarting parts only looked like one, so it was left out.
  - A phone that cannot record never fails the run.
- [x] **1.13 Clear reasons when a run ends** (S) — every run ends with a title and, when there is something to do, advice, in the app and in `report.md`:
  - AI provider failures are classified per provider by the engine (`app/llm/errors.py`): rate limit, quota used up, no credit, key refused, overloaded, timeout, no internet, model not found, request too long. When providers fail differently, the advice for the most fixable one comes first (a bad key before a rate limit). The provider's raw message is only logged, never returned: it can carry keys.
  - Other endings are worded on the desktop side (`explorer/run_end.rs`): finished, budget used, stopped by you, phone disconnected, AI engine stopped or restarted, no API key set.
  - A step is no longer retried when retrying cannot help (bad key, no credit, quota, restarted engine).
  *(From `mobile-agent-testers`' agent status.)*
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

- [x] **4.1 Personas** (S) — built and confirmed on a phone (6 Dec 2026): 9 built-in personas (behaviour text plus phone settings) in `features/agent/personas.ts`: the 4 behaviour personas, plus large text, largest text with high contrast, dark mode, Spanish and Arabic (right to left). A JSON file of your own personas is still to do.
- [x] **4.2 Apply the phone settings before a run, restore them after** (M) — built and confirmed on a phone (6 Dec 2026) (`drivers/device_setup.rs`):
  - font size (`settings put system font_scale`), dark mode (`cmd uimode night`), app language of the app under test (`cmd locale set-app-locales`, Android 13+), high-contrast text, animations off;
  - *Phone settings for this run* in the AI Agent tab, filled from the persona and editable;
  - the phone's own values are saved first and put back at the end of the run, if the run ends early, and when Tezzy closes;
  - the agent is told the settings, so it judges cut text, untranslated strings and right-to-left layout;
  - screen size and density stay with the phone profiles (mirror header).
- [ ] **4.3 Persona matrix on one device** (M) — the same goal run once per chosen persona, one after another, with one combined summary of which personas hit which issue.
- [x] **4.4 Group duplicate issues across runs** (S) — *Compare runs* in the AI Agent tab: tick past runs, and one text-model call (Groq first; titles, screens and severities only, no screenshots) groups the issues that describe the same bug. Each bug shows its most severe rating and which runs / personas hit it; a click shows every original report and its screenshots. The summary is saved in `agent-runs/summaries/` as Markdown and JSON. Without a model, identical titles are merged and the app says so. Runs now save their app, goal and persona in `findings.json`; older runs are read from `report.md`. Tried on real runs: two "crash on tapping Ride tab" reports from two runs became one blocker.

## Phase 5 — Coverage engine (free exploration)

- [ ] **4.5 GPS location per persona** (S) — each persona can carry a location. On an emulator: `adb emu geo fix <lon> <lat>`. On a real phone this needs a mock-location app chosen in Developer options, so show how when none is set. For apps that depend on where the user is.
- [ ] **5.1 Rule-based crawler** (L) — a free, no-AI explorer. The old rule-based Smoke Check was removed in `fed8fbf`; this replaces it with a better design:
  - depth-first exploration that fills forms with test values and taps each control once;
  - comes back with Back, or restarts the app when Back doesn't return;
  - never taps controls named delete, pay, buy, sign out;
  - screens told apart by 60% element overlap, or by screenshot fingerprint when there are no elements (1.8).
  - Costs nothing to run.
- [ ] **5.2 Hybrid exploration** (M) — crawler first; call the agent only for screens it cannot pass, such as forms that need real data. (Based on LLMDroid, FSE 2025.)
- [ ] **5.3 Screen map** (L) — a graph of every screen reached and the transitions between them, with screens no run reached marked.
  - one card per screen with its screenshot, the findings seen there and the runs that came;
  - a heat map of the taps on each screen (as in `mobile-agent-testers`' dashboard).

## Phase 6 — Every bug becomes a repeatable test

- [ ] **5.4 "Map every screen" mode** (S) — an agent mode with its own instructions: open every screen once, breadth-first, report the list of screens, and chase no goal. Cheaper than a full test and it feeds the screen map (5.3). Until the crawler (5.1) exists, this is how the map gets its screens.
- [ ] **6.1 Record a trace** (M) — store each agent action by element identity (resource-id, text, description, position among elements with the same name), not by coordinates. Typed text goes in a separate params file. On apps with no labels, store the tap position plus a screenshot crop of the target.
- [ ] **6.2 Replay with no AI** (M) — replay a trace through Appium. Report pass, or the step it stopped at and what the screen showed.
- [ ] **6.3 Finding → check** (M) — turn a confirmed issue into a check ("element visible / not visible"). The replay stays red until the bug is fixed, then guards against it coming back.
- [ ] **6.4 Regression suite** (M) — save traces per app and replay them all after each new APK.
- [ ] **6.5 Export to Maestro YAML** (S, optional).

## Phase 7 — More test modes (mostly new instructions for the agent)

- [x] **7.1 Bug check: reproduce a bug, or check that it is fixed** (S) — built and confirmed on a phone (6 Dec 2026). *Bug check* mode in the AI Agent tab:
  - **Reproduce a bug** (does it happen?) or **Check a fix** (it was fixed: is it gone?). The agent follows the report's steps and calls `bug_verdict`: reproduced / not reproduced / unclear, worded for the question (*Not fixed* / *Fixed* when checking a fix), with screenshots and the steps it followed. The verdict opens the report; with no verdict the result is *unclear*.
  - The bug comes from pasted text (Jira, e-mail, chat, anything), a **GitHub issue** (`owner/repo#123` or its URL: the `gh` CLI when signed in, so private repos work, else GitHub's public API; comments included) or a **Trello card** URL (public boards; private ones need `TRELLO_KEY` and `TRELLO_TOKEN`, or paste the text).
  - Not yet: a Trello card was not tried for real (no public test card); Jira or Linear links are pasted as text.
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

- [ ] **8.5 Block analytics and ads during tests** (S, emulator only) — test runs should not count as real users in the app's stats. On an emulator started with `-writable-system`, add the hosts to `/etc/hosts` (as `mobile-agent-testers` does with `block_hosts`). A normal phone cannot be changed this way: say so in the UI, and suggest a test build with analytics off.
- [ ] **9.1 Several devices at once** (L) — replace the single global device and session with one per run. Run personas in parallel on 2+ phones or emulators.
- [ ] **9.2 Headless command line** (M) — `tezzy run --apk app.apk --goal "..." --persona ...` with no UI, for CI and scripts.
- [ ] **9.3 CI for the repo** (S) — GitHub Actions running `cargo check`/`cargo test`, `pytest` and `vitest` on every push.

## Phase 10 — Setup and reliability debt

- [ ] **10.1 One-command setup** (S) — script that creates `apps/ai-engine/.venv` and installs pinned dependencies.
- [ ] **10.2 Preflight screen** (S) — checks adb, Appium/Node, Python, packages and at least one API key (Gemini, Groq or OpenAI) before a run.
- [ ] **10.3 Reliable package detection** (S) — use `aapt2 dump badging` instead of the package-list diff.
- [x] **10.4 Clear the 9 `cargo check` warnings** (S) — down from 29 after the removal. *Done 6 Dec 2026:* the unused downloader, ZIP and process-streaming code removed (and the `zip` crate); `cargo check` is clean.
- [x] **10.7 One button to connect** (S) — Connect Device in the Automation tab starts the Appium server itself (`ensure_appium_running`); the separate Start Server button is gone, Stop Server stays. *Done 6 Dec 2026; not yet tried on the phone.*
- [ ] **10.5 Flaky USB connection warning** (S) — the phone dropped off adb many times in one session. Show a warning in the UI when the device reconnects often, and document wireless debugging (`adb pair`) as the fix.
- [ ] **10.6 Bring your own API key** (M) — Tezzy ships with no key; each user enters their own. Keeps AI cost at zero per user, keeps keys out of the app, and screenshots go straight to the user's chosen provider. Today keys live in `apps/ai-engine/.env` and need a restart.
  - **Done (6 Dec 2026): testing a key.** Settings → *AI provider keys*: one field per provider (Gemini, Groq, OpenAI/OpenRouter with an optional base URL), Show/Hide, and **Test key**. It calls `test_api_key` (Rust) → `POST /v1/keys/test` (engine), which makes one tiny call on the model the agent would use and returns works / refused / quota / no credit / wrong model, with advice. The key is not stored, logged or sent back. Checked live: real Groq and Gemini keys work, made-up keys are refused (`auth`); `tests/test_keys.py`. Runs still read `.env`: the screen says so.
  - still to do: the provider order (`TEZZY_AGENT_PROVIDERS`) in Settings;
  - store keys in the Windows Credential Manager (Rust `keyring` crate), not a plain-text file;
  - pass keys to the Python engine when Tezzy starts it, and restart the engine when a key changes;
  - the "no API key" error (`NO_API_KEY`) opens Settings instead of pointing at `.env`;
  - keys never appear in logs or error text (with 8.3); a local model (8.1) needs no key at all;
  - later, optional "Tezzy credits" for users who don't want to manage a key.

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
  - bugs found only by the Phase 12 checks (network, lifecycle, performance, layout), which an emulator in CI does not run;
  - optionally, the old LangGraph chain vs the single agent, run from commit `4d9acb7`.
- [ ] **11.4 Write-up** (M) — results chapter with tables and screenshots. Be honest about limits: the agent can misread screens (on DROPP qwen reported a "clipped layout" that was not there), and two runs never follow the same path.

## Phase 12 — Real-phone checks (what an emulator in CI cannot do)

`mobile-agent-testers` runs on emulators that nobody watches. Its brief asks agents to check "no network" states, but they cannot turn the network off, and "data lost after a relaunch" was found only by chance. Tezzy controls a real phone, so it can test these on purpose.

- [ ] **12.1 Network tools** (S) — agent tools `set_network(wifi|data|off)` (`svc wifi`, `svc data`; airplane mode where the phone allows it). The brief asks the agent to load a screen offline and check for an error message, not a crash or a blank screen. Always restore the network at the end of a run, even when it fails.
- [ ] **12.2 Lifecycle tools** (S–M) — `background_and_return` (Home, wait, reopen), `rotate` (`settings put system user_rotation`, restored after), and `relaunch_app` (shared with 1.1). The agent checks that typed data, the screen and a signed-in state survive each one.
- [ ] **12.3 Performance on a real device** (M) — per run: cold start time (`am start -W`); per screen: dropped frames (`dumpsys gfxinfo <pkg> reset` before each step) and memory (`dumpsys meminfo`). The report gets a "slow screens" section; thresholds flag the worst.
- [ ] **12.4 Deterministic layout and contrast checks** (M) — no model, no false positives from misreading:
  - **Done (6 Dec 2026):** buttons alone on their row and 4–24 dp off the centre of their container; the same button (label, or id) more than 8 dp and 15% bigger or smaller on another screen, once a run, list rows skipped. A "Layout check" block next to the accessibility check (`alignment_notes`, `ButtonSizes` in `observation.py`; `tests/test_layout_checks.py`). Not yet tried on the phone.
  - elements that overlap, run off the screen, or show text ending in "…";
  - text contrast measured from the screenshot pixels inside each text element (WCAG 4.5:1), which catches grey-on-white labels.
  Shown next to the accessibility check; the agent confirms on the screenshot before reporting, as today.

## Phase 13 — Play Store screenshots from a run (paid add-on)

The agent already walks the app and saves a screenshot per step, so framed store screenshots are a small step from there. Idea and layouts from goldie (MIT). Google Play phone screenshots only: no iOS, no preview video. Full plan: [docs/plans/store-screenshots.md](docs/plans/store-screenshots.md).

- [ ] **13.1 Save the screen list** (S) — write `steps.json` in the run folder (step, `screen_id`, `new_screen`, thought, screenshot file), keeping the cleanest shot per screen. Also helps bug reports.
- [ ] **13.2 Clean status bar** (S) — a `demoStatusBar` persona option: SystemUI demo mode on for the run (9:41, full battery, no notifications), off on restore. Say so when the phone ignores it.
- [ ] **13.3 Render in the AI engine** (M) — `POST /v1/store/render`: Pillow port of goldie's `classic` and `copy-below` layouts, the Pixel bezel (Apache 2.0, Android SDK) and a few OFL fonts; 1080 × 1920 PNG, no alpha. Fit the screenshot into the bezel, never stretch it.
- [ ] **13.4 Headlines by the LLM** (S) — a short headline per screen from the screen and the agent's notes, editable; translated or taken from the persona run's language.
- [ ] **13.5 Store Screenshots panel** (M) — in the run report: pick 2–8 screens, reorder, edit headlines, choose layout and colour, preview, export a zip with one folder per locale.
- [ ] **13.6 Credits and paywall** (S) — goldie's MIT, the bezel's Apache 2.0 and the fonts' OFL notices in third-party licenses; export is paid, free users get a watermarked preview.

---

## Suggested order

1. **Phase 0** — finish 0.1 and set the benchmark (0.2). Do 0.6 (SRS check) as soon as the SRS arrives, before starting Phase 1.
2. **Phase 1.8–1.10, then 1.1–1.4, and Phase 2.1–2.3** — fix what the DROPP run exposed, a better agent, and reviewing findings in the app.
3. **Phase 3** — prove SRS testing on a real SRS (3.4), then long documents (3.5, 3.6).
4. **Phase 4 and Phase 12** — personas with real device setups, and the real-phone checks; together they are where Tezzy beats an emulator fleet.
5. **Phase 6** — record and replay (turns findings into lasting value).
6. **Phase 11** — evaluation, running alongside from Phase 2 onwards.
7. Phases 5, 7, 8, 9 and 10 as time allows. **Phase 13** when a paid plan is close: 13.1 and 13.2 can come earlier, since they also help bug reports. Do 8.3, 10.1 and 10.6 early if anyone else will run Tezzy: 10.6 must be done before release.
