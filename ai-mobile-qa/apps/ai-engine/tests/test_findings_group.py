"""Grouping issues across agent runs (4.4), with a scripted model (no network)."""
import json

import pytest
from fastapi.testclient import TestClient

from app.api import findings as findings_api
from app.findings.group import FindingIn, group_by_title, parse_groups
from app.main import create_app

RUNS = [
	{"run_id": "agent-a", "app_name": "DROPP", "persona_label": "New user", "score": 7, "date": "2026-12-01 10:00"},
	{"run_id": "agent-b", "app_name": "DROPP", "persona_label": "Large text", "score": 5},
	{"run_id": "agent-c", "app_name": "DROPP", "persona_label": "Spanish speaker"},
]
FINDINGS = [
	{"run_id": "agent-a", "finding_id": 1, "title": "Mojibake in phone number error", "severity": "minor",
	 "category": "copy", "screen": "Add contact", "screenshots": [19]},
	{"run_id": "agent-b", "finding_id": 2, "title": "Save button hidden by keyboard", "severity": "major",
	 "category": "layout", "screen": "Profile", "screenshots": [7, 8]},
	{"run_id": "agent-b", "finding_id": 3, "title": "Broken characters in the phone-number error", "severity": "major",
	 "category": "copy", "screen": "Add contact", "screenshots": [12]},
	{"run_id": "agent-c", "finding_id": 1, "title": "Error del teléfono con caracteres rotos", "severity": "minor",
	 "category": "copy", "screen": "Añadir contacto", "screenshots": []},
]


def model_answer(groups):
	async def complete(messages, tools, tool_choice):
		complete.sent = messages
		return {"content": None, "tool_calls": [
			{"id": "c1", "name": "report_groups", "arguments": json.dumps({"groups": groups})}]}
	return complete


@pytest.fixture
def client():
	yield TestClient(create_app())
	findings_api._completion_override = None


def test_the_model_groups_the_same_bug_across_runs_and_languages(client):
	complete = model_answer([
		{"title": "Phone number error shows broken characters", "category": "copy", "ids": [1, 3, 4]},
		{"title": "Save button hidden by the keyboard", "category": "layout", "ids": [2]},
	])
	findings_api._completion_override = complete
	r = client.post("/v1/findings/group", json={"runs": RUNS, "findings": FINDINGS})
	assert r.status_code == 200, r.text
	out = r.json()
	assert out["grouped_by"] == "model" and len(out["groups"]) == 2
	first = out["groups"][0]
	# Most severe first: the merged group takes its most severe member (major).
	assert first["title"] == "Phone number error shows broken characters" and first["severity"] == "major"
	assert first["runs"] == ["agent-a", "agent-b", "agent-c"] and len(first["members"]) == 3
	md = out["markdown"]
	assert "**2 distinct bugs** from 4 reports" in md
	assert "New user, Large text, Spanish speaker (every run)" in md
	assert "[19](../agent-a/19.png)" in md
	# The model sees titles and screens, labelled by persona, numbered from 1.
	prompt = complete.sent[-1]["content"]
	assert "1. [New user, minor, copy, Add contact] Mojibake in phone number error" in prompt


def test_a_sloppy_answer_still_puts_every_issue_in_exactly_one_group():
	buckets = parse_groups({"groups": [
		{"title": "A", "category": "copy", "ids": [1, 3, 3, 99, "x"]},  # duplicate, unknown, junk
		{"title": "B", "category": "copy", "ids": [3, 2]},               # 3 already taken
	]}, n=4)
	ids = sorted(i for _, _, members in buckets for i in members)
	assert ids == [0, 1, 2, 3]
	assert buckets[0][2] == [0, 2] and buckets[1][2] == [1] and buckets[2][2] == [3]


def test_without_a_model_identical_titles_are_merged(client):
	async def broken(messages, tools, tool_choice):
		raise RuntimeError("quota exceeded for key sk-secret")
	findings_api._completion_override = broken
	rows = FINDINGS + [{**FINDINGS[1], "run_id": "agent-c", "finding_id": 9, "title": "save button hidden by keyboard!"}]
	r = client.post("/v1/findings/group", json={"runs": RUNS, "findings": rows})
	out = r.json()
	assert r.status_code == 200 and out["grouped_by"] == "title"
	assert "could not be reached" in out["note"] and "sk-secret" not in r.text
	merged = next(g for g in out["groups"] if len(g["members"]) == 2)
	assert merged["runs"] == ["agent-b", "agent-c"]
	assert len(out["groups"]) == 4


def test_one_issue_needs_no_model(client):
	async def never(messages, tools, tool_choice):
		raise AssertionError("no model call expected")
	findings_api._completion_override = never
	out = client.post("/v1/findings/group", json={"runs": RUNS[:1], "findings": FINDINGS[:1]}).json()
	assert out["grouped_by"] == "none" and len(out["groups"]) == 1
	assert "nothing to group" in out["markdown"]


def test_group_by_title_ignores_case_and_punctuation():
	rows = [FindingIn(**f) for f in FINDINGS[:2]] + [FindingIn(**{**FINDINGS[1], "title": "SAVE button hidden, by keyboard"})]
	groups = group_by_title(rows)
	assert sorted(len(g.members) for g in groups) == [1, 2]
