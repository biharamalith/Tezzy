---
name: srs-check
description: Check Tezzy against its SRS (Software Requirements Specification). Extracts every requirement from the SRS in docs/srs/, verifies each one against the actual code, builds and tests (not the project docs), and writes a traceability table to docs/srs-traceability.md, with roadmap tasks for anything partial or missing. Use when the user runs /srs-check, adds or updates an SRS, or asks whether the app meets its requirements.
---

# SRS check

Answer one question with evidence: **does the current Tezzy implement each requirement in the SRS, correctly?**

The output is `docs/srs-traceability.md` (repo root), plus new tasks in `TEZZY_ROADMAP.md` for gaps. If an earlier `docs/srs-traceability.md` exists, also report what changed since then.

## Ground rules

- **Verify against code, builds and runs. Never against the project documents.** `PROJECT_PROPOSAL.md`, `SUPERVISOR_REPORT.md`, `.kiro/specs/` and `ai-mobile-qa/docs/` describe older designs and claim things that are not true; `TEZZY_CONTEXT.md` and `TEZZY_PROJECT_STATUS.md` were rewritten on 6 December 2026 but can still fall behind the code (e.g. "production-ready", ">80% success", the Smoke Check and Scenarios tabs). Use them only to understand what a requirement meant.
- **Every "Done" needs evidence**: a `path:line` that implements it, a passing test or build, or a run result. No evidence → not Done.
- **Do not change app code during the check.** Report; the user decides what to build.
- Quote the SRS's own requirement IDs (FR-1, NFR-3, 3.2.1...). If it has none, number them `R-01`, `R-02`... in document order and say so.

## Known history (affects many requirements)

- On 30 Nov 2026 (commit `fed8fbf`) the old multi-agent LangGraph chain (planner, critic, screen/vision analysts, issue triage, improvement advisor, final report), the **Smoke Check** tab (AI and rule-based) and the **Scenarios** tab were **removed on purpose**. The last commit with that code is `4d9acb7`. The single **AI Agent** (`apps/ai-engine/app/agent/`, `apps/desktop/src-tauri/src/explorer/ai_agent.rs`) replaced them.
- **Scenario-based testing was replaced by SRS requirement testing** (AI Agent tab → *SRS requirements* mode; `apps/ai-engine/app/requirements/`, `requirement_result` in `app/agent/`; roadmap Phase 3). A requirement for scenarios or goal-based test runs maps to that feature: check whether it covers what the SRS asks (goals in order, success criteria, a per-goal report) and mark the gaps Partial, not Missing.
- Smoke-check requirements map to the free rule-based crawler (roadmap Phase 5) or to the AI Agent, whichever matches the requirement's intent. Mark them **Conflicts** if the SRS specifically requires the removed design.

## Steps

### 1. Find and read the SRS

Look in `docs/srs/` first, then ask the user for the path. Read the whole document:
- PDF: read it with the Read tool's `pages` parameter, 20 pages at a time, until the end.
- Word (.docx): load the `anthropic-skills:docx` skill to extract the text.
- Markdown or text: read it directly.

If there are several versions, use the newest and say which one.

### 2. Extract the requirements

List every requirement with: ID, the requirement in one sentence (keep the SRS's wording where it matters), type (functional / non-functional: performance, security, usability, reliability, compatibility...), and priority if the SRS gives one. Include requirements hidden in use cases, acceptance criteria and constraints, not only the numbered lists. Count them, and state the count in the report.

### 3. Map the app

Know where things live before checking (adjust if the code has moved):

| Area | Where |
|---|---|
| Desktop UI (React) | `ai-mobile-qa/apps/desktop/src/` — `app/layout.tsx`, `features/*` |
| Desktop backend (Rust, Tauri 1) | `ai-mobile-qa/apps/desktop/src-tauri/src/` — `commands/`, `drivers/`, `explorer/ai_agent.rs` |
| AI engine (Python, FastAPI) | `ai-mobile-qa/apps/ai-engine/app/` — `agent/`, `api/agent.py`, `llm/client.py` |
| Run output | `%LOCALAPPDATA%\com.tezzy.app\agent-runs\<run-id>\` (report.md, findings.json, NN.png) |
| Plans | `TEZZY_ROADMAP.md` |

For a large SRS (more than ~30 requirements) you may fan the code search out to `Explore` subagents, one per area, but do the judging yourself.

### 4. Check each requirement

For each one, find the implementing code and decide whether it does what the SRS says — the whole requirement, not just something with a similar name. Then run the checks that apply:

```bash
# AI engine tests
cd ai-mobile-qa/apps/ai-engine && .venv/Scripts/python.exe -m pytest -q
# Desktop backend builds
cd ai-mobile-qa/apps/desktop/src-tauri && cargo check
# Desktop UI type-checks
cd ai-mobile-qa/apps/desktop && npx tsc --noEmit -p .
```

Run each command once per check and reuse the result for every requirement it covers.

**Behaviour that needs a phone or the app's UI** (mirroring, installing an APK, an agent run, phone profiles, themes): you cannot click inside Tezzy. Mark these **Needs run**, and write one short numbered test for the user per requirement: what to do, what result proves it. Group them in the report's "Checks for you to run" section. If the user later reports the results, update the statuses.

### 5. Give each requirement a status

| Status | Meaning |
|---|---|
| ✅ Done | Implemented as specified, with evidence |
| 🟡 Partial | Exists but incomplete, or behaves differently from the SRS (say exactly what differs) |
| 🧪 Needs run | Code exists; proof needs a run on the phone/app (test written for the user) |
| 📋 Planned | Not built; a `TEZZY_ROADMAP.md` task covers it (name the task) |
| ❌ Missing | Not built and not planned |
| ⚠️ Conflicts | Written for a removed or different design; the user must decide: reword the SRS or build it |

### 6. Write `docs/srs-traceability.md`

Use this structure:

```markdown
# SRS traceability — Tezzy

**SRS:** <file name, version/date> · **Checked:** <date> · **Code:** <commit hash from `git rev-parse --short HEAD`>

## Summary
<counts per status, functional and non-functional separately; the 3–5 most important gaps>

## Changes since the last check      (only if an earlier version existed)
<requirements whose status changed, old → new>

## Requirements
| ID | Requirement | Type | Status | Evidence | Gap / note | Roadmap |
|---|---|---|---|---|---|---|
| FR-1 | ... | Functional | ✅ Done | `path:line`, pytest | | |

## Checks for you to run
<numbered tests for every 🧪 requirement>

## Conflicts to decide
<each ⚠️ requirement: what the SRS says, what the app does now, the two options>
```

Evidence links use paths relative to the repo root.

### 7. Update the roadmap

For every ❌ Missing and 🟡 Partial requirement not already covered, add a task to the fitting phase of `TEZZY_ROADMAP.md`, in its existing style (`- [ ] **N.M Title** (S/M/L) — what to build. *SRS: FR-x.*`). Add the SRS ID to existing tasks that cover a requirement. Mark task 0.6 done when the first full check is complete.

### 8. Report to the user

In the reply: the summary counts, the most important gaps, the conflicts that need their decision, and how many checks they need to run on the phone. Link `docs/srs-traceability.md`. Do not commit; offer to.
