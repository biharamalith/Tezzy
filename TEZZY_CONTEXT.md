# TEZZY_CONTEXT.md

> Current design, rewritten 6 December 2026. The earlier version of this file (March 2026) analysed the
> LangGraph multi-agent pipeline, the Smoke Check tab and the prompt files, all since removed; it is in git
> history. The full technical briefing, with diagrams and a code map, is `docs/supervisor-briefing.html`.

## What Tezzy is

A desktop app that tests Android apps on a real phone with an AI agent. The agent looks at each screen,
decides one action, Tezzy performs it on the phone, and the agent reports every bug it sees with
screenshots. Three test modes: **explore** (a goal and a persona), **SRS** (check each requirement of the
app's SRS on the phone) and **bug check** (reproduce a reported bug, or check that its fix works).

## Three programs

| Part | Stack | Job |
|---|---|---|
| Desktop UI | React 18 + TypeScript, Vite | Tabs, agent form, live steps, results, settings. Calls Rust with Tauri `invoke`, receives events. |
| Rust core | Tauri 1.5, tokio, reqwest | Owns the phone and the files: ADB, Appium (REST, no client library), scrcpy, the agent run loop, reports. 40 commands. |
| AI engine | Python, FastAPI, Pydantic, `openai` SDK | Owns the agent: brief, tools, conversation memory, screen identity, checks, SRS reading, duplicate grouping. Never touches the phone. |

Rust starts the engine itself (`uvicorn app.main:app` on `127.0.0.1:8010`) and Appium (`127.0.0.1:4723`).
There is no agent framework: no LangChain, no LangGraph.

## The agent loop

One conversation with the model per run. Each step:

1. **Observe** (Rust, `explorer/ai_agent.rs`): screenshot, UI tree, crash log, app in front, keyboard.
2. **Build the observation** (engine, `agent/session.py`, `agent/observation.py`): numbered element list,
   screen id (S1, S2…; by element overlap, or a screenshot fingerprint for unlabelled apps), "nothing
   changed", accessibility check, layout check, failure text, keyboard, app in front.
3. **Ask the model** with `tool_choice: required`. `report_issue`, `requirement_result` and `bug_verdict`
   are recorded and the model is asked again; the first device tool ends the step; `finish` ends the run.
4. **Act** (Rust): tap, swipe, type, back, hide keyboard, relaunch; wait 1.2 s.

Only the last 2 screenshots stay as images; older steps shrink to one line. Code, not the model, detects
crashes (automatic blocker issues), small or unnamed controls, buttons a few dp off centre, the same button
at different sizes, the keyboard covering buttons, leaving the app and dead controls; the model confirms
the visual ones on the screenshot before reporting.

## AI providers

All through one OpenAI-compatible client (`llm/client.py`), tried in order: Gemini Flash-Lite, then Groq
(qwen), then OpenAI/OpenRouter. SRS reading uses Groq `gpt-oss-120b` first. Order and keys come from
`apps/ai-engine/.env` (`TEZZY_AGENT_PROVIDERS`, `GEMINI_API_KEY`…). Settings can test a key; storing keys
in the app is roadmap 10.6.

## Where things are

- Engine: `ai-mobile-qa/apps/ai-engine/app/` — `api/`, `agent/`, `llm/`, `requirements/`, `findings/`, `schemas/`; tests in `tests/` (run offline with a scripted model).
- Rust: `ai-mobile-qa/apps/desktop/src-tauri/src/` — `commands/` (thin wrappers), `drivers/` (adb, Appium, scrcpy, recording, device setup), `explorer/` (run loop, end reasons, drops), `core/` (safe process runner, events, storage).
- UI: `ai-mobile-qa/apps/desktop/src/features/` — `agent/`, `preview/`, `sessions/` (Automation tab), `explorer/` (Inspector), `settings/`, `logs/`.
- Each run writes `agent-runs/agent-<date>/` in the app data folder: numbered screenshots, `report.md`, `findings.json`, recording, connection-drop evidence.

## Plans and status

`TEZZY_ROADMAP.md` is the plan; `TEZZY_PROJECT_STATUS.md` says what works and what does not.
