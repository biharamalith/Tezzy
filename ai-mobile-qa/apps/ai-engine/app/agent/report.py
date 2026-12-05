"""Markdown report for one agent run. Screenshots are linked as NN.png, next to report.md."""
from typing import List

from app.agent.session import AgentSession
from app.schemas.agent import AgentFinding

SEVERITY_ICON = {"blocker": "🟥", "major": "🟧", "minor": "🟨", "cosmetic": "⬜"}


def _cell(text: str) -> str:
	return " ".join((text or "").split()).replace("|", "\\|")


def _shots(f: AgentFinding) -> str:
	return ", ".join(f"[{n:02d}]({n:02d}.png)" for n in f.screenshots) or "-"


REQ_LABEL = {
	"pass": "✅ Pass",
	"fail": "❌ Fail",
	"missing": "🔍 Missing",
	"blocked": "⛔ Blocked",
	"not_testable": "➖ Not testable",
	"not_tested": "⏳ Not tested",
}
# Problems first, so they are read first.
REQ_ORDER = ["fail", "missing", "blocked", "not_tested", "pass", "not_testable"]


def _requirements_section(s: AgentSession) -> List[str]:
	results = s.requirement_list()
	counts = {k: sum(1 for r in results if r.status == k) for k in REQ_LABEL}
	checked = sum(counts[k] for k in ("pass", "fail", "missing", "blocked"))
	out = [
		f"## Requirements ({len(results)})",
		"",
		f"**{counts['pass']} of {checked} checked requirements pass.** "
		+ " · ".join(f"{REQ_LABEL[k]}: {counts[k]}" for k in REQ_LABEL if counts[k]),
		"",
		"| Requirement | Result | What the agent saw | Screenshots |",
		"|---|---|---|---|",
	]
	ordered = sorted(results, key=lambda r: REQ_ORDER.index(r.status))
	for r in ordered:
		shots = ", ".join(f"[{n:02d}]({n:02d}.png)" for n in r.screenshots) or "-"
		out.append(f"| **{_cell(r.id)}** {_cell(r.title)} | {REQ_LABEL[r.status]} | {_cell(r.summary)} | {shots} |")
	out.append("")
	return out


# What a result means depends on the question: "does this bug happen?" or "is it fixed?"
BUG_LABEL = {
	"reproduce": {
		"reproduced": "🐞 Reproduced: the bug happens",
		"not_reproduced": "✅ Not reproduced: the app behaved correctly",
		"unclear": "❓ Unclear: the steps could not be followed",
	},
	"verify_fix": {
		"reproduced": "❌ Not fixed: the bug still happens",
		"not_reproduced": "✅ Fixed: the bug no longer happens",
		"unclear": "❓ Unclear: the steps could not be followed",
	},
}


def bug_label(mode: str, result: str) -> str:
	return BUG_LABEL.get(mode, BUG_LABEL["reproduce"]).get(result, result)


def _bug_section(s: AgentSession) -> List[str]:
	bug = s.cfg.bug_report
	verdict = s.bug_result()
	assert bug is not None and verdict is not None
	question = "Is this bug fixed?" if s.cfg.bug_mode == "verify_fix" else "Does this bug happen?"
	shots = ", ".join(f"[{n:02d}]({n:02d}.png)" for n in verdict.screenshots) or "-"
	source = f"[{bug.source}]({bug.url})" if bug.url else bug.source
	out = [
		f"## Bug check: {question}",
		"",
		f"### {bug_label(s.cfg.bug_mode, verdict.result)}",
		"",
		verdict.summary or "_No explanation._",
		"",
		f"**Screenshots:** {shots}",
		"",
	]
	if verdict.steps_followed:
		out += ["**Steps followed**", "", verdict.steps_followed, ""]
	text = bug.text.strip()
	if len(text) > 3000:
		text = text[:3000] + " [...]"
	out += [
		f"**The bug report** ({source}){': ' + _cell(bug.title) if bug.title else ''}",
		"",
		*[f"> {line}" for line in (text.splitlines() or ["(empty)"])],
		"",
	]
	return out


def render_markdown(s: AgentSession) -> str:
	final = s.final
	findings = s.sorted_findings()
	counts = {sev: sum(1 for f in findings if f.severity == sev) for sev in SEVERITY_ICON}
	out: List[str] = [
		f"# Tezzy agent run `{s.run_id}`",
		"",
		f"- **App:** {_cell(s.cfg.app_name)}",
		f"- **Goal:** {_cell(s.cfg.goal)}",
	]
	if s.cfg.persona:
		out.append(f"- **Persona:** {_cell(s.cfg.persona)}")
	out += [
		f"- **Model:** {s.model}",
		f"- **Ended:** {final.end_reason if final else 'unknown'}",
		f"- **Actions:** {s.actions_taken} of {s.cfg.max_actions} · **Screens reached:** {len(s.screens.screens)}"
		f" · **Model calls:** {s.usage['model_calls']}"
		f" ({s.usage['prompt_tokens']:,} input / {s.usage['completion_tokens']:,} output tokens)",
		"",
	]
	if s.cfg.bug_report:
		out += _bug_section(s)
	out += ["## Verdict", ""]
	if final:
		score = f"{final.score}/10" if final.score is not None else "no score"
		out += [
			f"**Goal reached:** {final.goal_reached} · **Score:** {score}",
			"",
			final.summary or "_No summary._",
			"",
		]
		if final.opinion:
			out += [f"> {_cell(final.opinion)}", ""]

	if s.cfg.requirements:
		out += _requirements_section(s)

	out += [
		f"## Issues ({len(findings)})",
		"",
		" · ".join(f"{SEVERITY_ICON[k]} {k}: {v}" for k, v in counts.items()),
		"",
	]
	if findings:
		out += ["| # | Severity | Issue | Screen | Screenshots |", "|---|---|---|---|---|"]
		for f in findings:
			src = " _(logcat)_" if f.source == "logcat" else ""
			out.append(
				f"| {f.id} | {SEVERITY_ICON.get(f.severity, '')} {f.severity} | {_cell(f.title)}{src} "
				f"| {_cell(f.screen)} | {_shots(f)} |"
			)
		out.append("")
		for f in findings:
			out += [
				f"### {f.id}. {f.title}",
				"",
				f"**Severity:** {f.severity} · **Category:** {f.category} · **Screen:** {f.screen} · **Screenshots:** {_shots(f)}",
				"",
			]
			if f.steps_to_reproduce:
				out += ["**Steps to reproduce**", "", f.steps_to_reproduce, ""]
			if f.source == "logcat":
				out += ["**Log**", "", "```", f.actual, "```", ""]
			else:
				if f.actual:
					out.append(f"**Actual:** {f.actual}  ")
				if f.expected:
					out.append(f"**Expected:** {f.expected}")
				out.append("")
	else:
		out += ["_No issues reported._", ""]

	out += ["## Screens reached", "", "| Screen | First seen | Visits | Shows |", "|---|---|---|---|"]
	for sid, step, title, visits in s.screens.titles():
		out.append(f"| {sid} | [step {step:02d}]({step:02d}.png) | {visits} | {_cell(title)} |")
	out += ["", "## Steps", "", "| Step | Screen | Action | Why | Result |", "|---|---|---|---|---|"]
	for st in s.steps:
		out.append(
			f"| [{st['step']:02d}]({st['step']:02d}.png) | {st['screen']} | {_cell(st['action'])} "
			f"| {_cell(st['why'])} | {_cell(st.get('result') or '')} |"
		)
	out += [
		"",
		"---",
		"_Findings come from an AI agent reading screenshots. Open the screenshots of each issue before you file it._",
		"",
	]
	return "\n".join(out)
