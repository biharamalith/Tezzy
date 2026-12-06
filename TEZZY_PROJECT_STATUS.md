# Tezzy — Project Status and Technical Handover

**Reviewed:** 6 December 2026
**Repository:** `ai-mobile-qa/`
**Status:** Working prototype, confirmed on a real phone. One AI agent explores an app, checks it against
its SRS, or reproduces a reported bug, and reports issues with screenshot evidence. Not yet measured on the
benchmark (roadmap 0.2), so bug recall and the false-positive rate are not known.

The earlier version of this file (17 October 2026) described the Smoke Check tab, the Scenarios tab and the
LangGraph chain. All three were replaced by the single agent on 30 November 2026; the old code is in git
at commit `4d9acb7`.

## 1. What Tezzy is

A desktop app that tests Android apps on a real phone with an AI agent. See `TEZZY_CONTEXT.md` for the
design and `docs/supervisor-briefing.html` for the full briefing.

## 2. Architecture

```text
React + TypeScript UI ── Tauri invoke / events ──▶ Rust core (Tauri)
                                                    ├─ ADB: devices, APKs, crash log, settings, keyboard, recording
                                                    ├─ Appium + UiAutomator2: screenshots, UI tree, actions
                                                    ├─ scrcpy: live mirror embedded in the window
                                                    └─ agent run loop, reports, reconnect after drops
                                                          │ HTTP 127.0.0.1:8010
                                                          ▼
                                                    Python AI engine (FastAPI)
                                                    ├─ the agent: brief, tools, memory, checks, screen identity
                                                    ├─ SRS reading, duplicate grouping, key test
                                                    └─ providers: Gemini → Groq → OpenAI/OpenRouter
```

## 3. What works (confirmed on a vivo V2027, Android 12, with the DROPP Flutter app)

- Explore, SRS and bug-check modes, with live steps, `report.md` and `findings.json`.
- Crash detection, accessibility check, failure text, keyboard awareness, leaving the app and coming back, screen fingerprints.
- 9 personas with real phone settings (font size, dark mode, language), always restored.
- Reconnect after USB or Appium drops, with evidence saved.
- Screen recording, embedded mirror, phone profiles, comparing runs and grouping duplicate bugs.
- Clear end reasons and provider errors; testing an API key in Settings.

Added on 6 December 2026, covered by tests but **not yet tried on the phone**: the layout check (buttons a
few dp off centre, the same button at different sizes on different screens), and Connect Device starting
the Appium server itself in the Automation tab.

## 4. Verified

| Check | Result |
|---|---|
| Python (`pytest`) | 87 passed |
| Rust (`cargo test`) | 23 passed |
| Rust (`cargo check`) | no warnings |
| UI (`tsc`) | type-checks; there are no UI unit tests at present |
| Real phone | each feature confirmed by hand on 6 December 2026 |

## 5. Not done yet, and known limits

- The benchmark (0.2) and SRS mode on a real SRS (3.4) are not run: no measured recall or false-positive rate.
- No run history, report viewer, or confirm/reject for findings (2.1–2.3).
- API keys still live in `apps/ai-engine/.env` (10.6); setup needs Python, Node and Appium installed by hand (10.1).
- Screenshots go to the chosen AI provider; no local model or "UI tree only" option yet (8.1, 8.2).
- Android only, one phone at a time; the mirror embedding is Windows only.
- Two runs never follow the same path; the model can misread a screen.

The full list, in order, is `TEZZY_ROADMAP.md`.
