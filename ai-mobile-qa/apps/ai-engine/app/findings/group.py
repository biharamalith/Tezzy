"""Groups the issues of several agent runs into distinct bugs (roadmap 4.4).

One text-model call sees every issue's title, screen, severity and category (no
screenshots) and says which reports describe the same bug. Its answer is checked:
every issue ends in exactly one group, unknown ids are dropped, forgotten issues
become groups of their own. Without a model, identical titles are merged.
"""
import json
import re
from typing import Any, Awaitable, Callable, Dict, List, Optional, Tuple

from pydantic import BaseModel, Field

# (messages, tools, tool_choice) -> {"content", "tool_calls": [{"id","name","arguments"}], ...}
Completion = Callable[[List[Dict[str, Any]], List[Dict[str, Any]], Any], Awaitable[Dict[str, Any]]]

SEVERITY_ORDER = {"blocker": 0, "major": 1, "minor": 2, "cosmetic": 3}
CATEGORIES = ["crash", "functional", "layout", "copy", "accessibility", "performance", "navigation", "translation", "other"]


class RunInfo(BaseModel):
	run_id: str = Field(max_length=80)
	app_name: str = Field(default="", max_length=200)
	persona_label: str = Field(default="", max_length=100)
	score: Optional[int] = None
	date: str = Field(default="", max_length=40)


class FindingIn(BaseModel):
	run_id: str = Field(max_length=80)
	finding_id: int
	title: str = Field(max_length=300)
	severity: str = Field(default="minor", max_length=20)
	category: str = Field(default="other", max_length=40)
	screen: str = Field(default="", max_length=200)
	screenshots: List[int] = Field(default_factory=list)


class GroupInput(BaseModel):
	runs: List[RunInfo] = Field(min_length=1, max_length=50)
	findings: List[FindingIn] = Field(default_factory=list, max_length=600)


class Member(BaseModel):
	run_id: str
	finding_id: int
	title: str
	severity: str
	screen: str = ""
	screenshots: List[int] = Field(default_factory=list)


class FindingGroup(BaseModel):
	title: str
	severity: str
	category: str
	runs: List[str]
	members: List[Member]


class GroupOutput(BaseModel):
	groups: List[FindingGroup]
	# "model": grouped by the text model; "title": identical titles only (no model available).
	grouped_by: str
	model: str
	note: str = ""
	markdown: str


TOOL = {
	"type": "function",
	"function": {
		"name": "report_groups",
		"description": "The distinct bugs: each group lists the ids of the reports that describe it.",
		"parameters": {
			"type": "object",
			"properties": {
				"groups": {
					"type": "array",
					"items": {
						"type": "object",
						"properties": {
							"title": {"type": "string", "description": "Short English title of the bug."},
							"category": {"type": "string", "enum": CATEGORIES},
							"ids": {"type": "array", "items": {"type": "integer"}},
						},
						"required": ["title", "category", "ids"],
						"additionalProperties": False,
					},
				}
			},
			"required": ["groups"],
			"additionalProperties": False,
		},
	},
}

PROMPT = """Below are issue reports from AI testers. Each tester used the same app in a
separate run, often with a different persona (font size, theme, language). Group the
reports that describe the same underlying bug: same screen or element and same cause,
even when the wording or the language differs. Different elements, strings or screens
are different bugs, even when they look alike (two mistranslated labels are two bugs).
Every report id must be in exactly one group; a report that matches no other is a group
of its own. Give each group a short English title and a category.
Call report_groups with the groups.

Reports (id. [run, severity, category, screen] title):
{reports}"""


def _severity(s: str) -> str:
	return s if s in SEVERITY_ORDER else "minor"


def _norm_title(t: str) -> str:
	return re.sub(r"[^a-z0-9]+", " ", t.lower()).strip()


def _build(findings: List[FindingIn], buckets: List[Tuple[str, str, List[int]]]) -> List[FindingGroup]:
	groups = []
	for title, category, ids in buckets:
		members = [findings[i] for i in ids]
		severity = min((_severity(m.severity) for m in members), key=SEVERITY_ORDER.__getitem__)
		runs = list(dict.fromkeys(m.run_id for m in members))
		groups.append(FindingGroup(
			title=title or members[0].title, severity=severity,
			category=category if category in CATEGORIES else (members[0].category or "other"),
			runs=runs,
			members=[Member(run_id=m.run_id, finding_id=m.finding_id, title=m.title, severity=_severity(m.severity),
							 screen=m.screen, screenshots=m.screenshots) for m in members],
		))
	# Most severe first, then the bugs most runs hit.
	groups.sort(key=lambda g: (SEVERITY_ORDER[g.severity], -len(g.runs), -len(g.members), g.title.lower()))
	return groups


def group_by_title(findings: List[FindingIn]) -> List[FindingGroup]:
	"""No model: merge only issues whose titles are the same, ignoring case and punctuation."""
	by_title: Dict[str, List[int]] = {}
	for i, f in enumerate(findings):
		by_title.setdefault(_norm_title(f.title), []).append(i)
	return _build(findings, [("", "", ids) for ids in by_title.values()])


def parse_groups(args: Dict[str, Any], n: int) -> List[Tuple[str, str, List[int]]]:
	"""The model's groups, made valid: each of the n ids in exactly one group."""
	seen: set = set()
	buckets = []
	for g in args.get("groups") or []:
		if not isinstance(g, dict):
			continue
		ids = []
		for raw in g.get("ids") or []:
			try:
				i = int(raw) - 1  # the prompt numbers reports from 1
			except (TypeError, ValueError):
				continue
			if 0 <= i < n and i not in seen:
				seen.add(i)
				ids.append(i)
		if ids:
			buckets.append((str(g.get("title") or "")[:200], str(g.get("category") or ""), ids))
	buckets += [("", "", [i]) for i in range(n) if i not in seen]  # forgotten by the model
	return buckets


async def group_with_model(findings: List[FindingIn], runs: List[RunInfo], complete: Completion) -> List[FindingGroup]:
	label = {r.run_id: (r.persona_label or r.run_id) for r in runs}
	lines = [
		f"{i}. [{label.get(f.run_id, f.run_id)}, {_severity(f.severity)}, {f.category}, {f.screen or '-'}] {f.title}"
		for i, f in enumerate(findings, start=1)
	]
	messages = [
		{"role": "system", "content": "You group duplicate bug reports. Answer only by calling the tool."},
		{"role": "user", "content": PROMPT.format(reports="\n".join(lines))},
	]
	msg = await complete(messages, [TOOL], {"type": "function", "function": {"name": "report_groups"}})
	call = next((c for c in msg.get("tool_calls") or [] if c.get("name") == "report_groups"), None)
	if call is None:
		raise ValueError("the model did not call report_groups")
	args = json.loads(call.get("arguments") or "{}")
	if not isinstance(args, dict):
		raise ValueError("report_groups arguments are not an object")
	return _build(findings, parse_groups(args, len(findings)))


def _cell(text: str) -> str:
	return " ".join((text or "").split()).replace("|", "\\|")


def render_markdown(groups: List[FindingGroup], runs: List[RunInfo], grouped_by: str, model: str) -> str:
	"""The combined report. It is saved in agent-runs/summaries/, so screenshots are ../<run>/NN.png."""
	label = {r.run_id: (r.persona_label or r.run_id) for r in runs}
	reports = sum(len(g.members) for g in groups)
	app = next((r.app_name for r in runs if r.app_name), "")
	how = {
		"model": f"grouped by {model}",
		"title": "identical titles merged (no AI model was available)",
	}.get(grouped_by, "nothing to group")
	out = [
		f"# Tezzy: issues across {len(runs)} runs" + (f" of {_cell(app)}" if app else ""),
		"",
		f"**{len(groups)} distinct bugs** from {reports} reports · {how}.",
		"",
		"## Runs",
		"",
		"| Run | Persona | Date | Score |",
		"|---|---|---|---|",
	]
	for r in runs:
		score = f"{r.score}/10" if r.score is not None else "-"
		out.append(f"| [{r.run_id}](../{r.run_id}/report.md) | {_cell(r.persona_label or '-')} | {_cell(r.date or '-')} | {score} |")
	out += ["", "## Bugs", "", "| # | Severity | Bug | Found in | Reports |", "|---|---|---|---|---|"]
	for n, g in enumerate(groups, start=1):
		found = ", ".join(_cell(label.get(r, r)) for r in g.runs)
		every = " (every run)" if len(g.runs) == len(runs) and len(runs) > 1 else ""
		out.append(f"| {n} | {g.severity} | {_cell(g.title)} | {found}{every} | {len(g.members)} |")
	out.append("")
	for n, g in enumerate(groups, start=1):
		out += [f"### {n}. {g.title}", "", f"**Severity:** {g.severity} · **Category:** {g.category}", ""]
		for m in g.members:
			shots = ", ".join(f"[{s:02d}](../{m.run_id}/{s:02d}.png)" for s in m.screenshots) or "no screenshot"
			out.append(f"- **{_cell(label.get(m.run_id, m.run_id))}** · #{m.finding_id} {_cell(m.title)} · {m.severity}"
					   + (f" · {_cell(m.screen)}" if m.screen else "") + f" · {shots}")
		out.append("")
	out += ["---", "_Grouping is done by an AI from the issue titles. Check the screenshots before you file a bug._", ""]
	return "\n".join(out)
