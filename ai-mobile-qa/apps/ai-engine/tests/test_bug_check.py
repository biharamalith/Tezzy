"""Bug check mode (7.1): reproduce a reported bug, or check that a fix works."""
import pytest
from fastapi.testclient import TestClient

from app.api import agent as agent_api
from app.main import create_app
from tests.test_agent_loop import LOGIN, ScriptedModel, call, start, step

BUG = {
	"title": "Sign in button does nothing",
	"text": "Steps: 1. Open the app 2. Enter email and password 3. Tap Sign in\nExpected: home screen\nActual: nothing happens",
	"source": "trello",
	"url": "https://trello.com/c/AbCd1234",
}


@pytest.fixture
def client():
	yield TestClient(create_app())
	agent_api._completion_override = None
	agent_api._sessions.clear()


def test_check_a_fix_that_did_not_work(client):
	model = ScriptedModel([
		{"tool_calls": [call("tap_element", index=2, why="tap Sign in as the report says")]},
		{"tool_calls": [
			call("bug_verdict", result="reproduced", summary="Tapping Sign in still leaves the login screen.",
				 steps_followed="1. Opened the app\n2. Tapped Sign in", screenshots=[2]),
			call("finish", summary="The bug is still there.", goal_reached="yes", score=3, opinion="Still broken."),
		]},
	])
	run_id = start(client, model, bug_report=BUG, bug_mode="verify_fix", goal="Check the reported bug")
	assert step(client, run_id, 1, LOGIN)["action"]["type"] == "tap"
	assert step(client, run_id, 2, LOGIN, result="ok")["status"] == "done"

	# The agent was given the bug, framed as a fix to check, and the verdict tool.
	first = model.calls[0]
	assert "bug_verdict" in first["tools"]
	context = first["messages"][1]["content"]
	assert "check that a bug is fixed" in context and "Sign in button does nothing" in context
	assert "https://trello.com/c/AbCd1234" in context

	report = client.post("/v1/agent/finish", json={"run_id": run_id, "reason": "finished"}).json()
	assert report["bug_mode"] == "verify_fix"
	assert report["bug_verdict"]["result"] == "reproduced" and report["bug_verdict"]["screenshots"] == [2]
	md = report["markdown"]
	assert "## Bug check: Is this bug fixed?" in md and "❌ Not fixed: the bug still happens" in md
	assert md.index("## Bug check") < md.index("## Verdict")


def test_reproduce_mode_words_the_same_result_differently(client):
	model = ScriptedModel([{"tool_calls": [
		call("bug_verdict", result="not_reproduced", summary="Sign in opened the home screen.",
			 steps_followed="1. Signed in", screenshots=[1]),
		call("finish", summary="Could not reproduce.", goal_reached="yes", score=8, opinion=""),
	]}])
	run_id = start(client, model, bug_report=BUG)
	step(client, run_id, 1, LOGIN)
	md = client.post("/v1/agent/finish", json={"run_id": run_id, "reason": "finished"}).json()["markdown"]
	assert "Does this bug happen?" in md and "✅ Not reproduced" in md


def test_the_verdict_is_asked_for_when_the_run_ends_without_one(client):
	model = ScriptedModel([
		{"tool_calls": [call("press_back", why="x")]},
		# At the end the agent is offered bug_verdict, and gives one.
		{"tool_calls": [call("bug_verdict", result="unclear", summary="There is no Sign in on this build.",
							 steps_followed="1. Looked for Sign in", screenshots=[1])]},
		{"tool_calls": [call("finish", summary="Blocked.", goal_reached="no", score=2, opinion="")]},
	])
	run_id = start(client, model, bug_report=BUG, bug_mode="verify_fix", max_actions=1)
	step(client, run_id, 1, LOGIN)
	assert step(client, run_id, 2, LOGIN, result="ok")["status"] == "done"
	report = client.post("/v1/agent/finish", json={"run_id": run_id, "reason": "budget"}).json()
	assert "bug_verdict" in model.calls[1]["tools"]
	assert report["bug_verdict"]["result"] == "unclear"


def test_no_verdict_at_all_counts_as_unclear(client):
	async def broken(messages, tools, tool_choice):
		raise RuntimeError("model down")
	run_id = start(client, broken, bug_report=BUG)
	report = client.post("/v1/agent/finish", json={"run_id": run_id, "reason": "error"}).json()
	assert report["bug_verdict"]["result"] == "unclear"
	assert "❓ Unclear" in report["markdown"]


def test_runs_without_a_bug_have_no_bug_tool_or_section(client):
	model = ScriptedModel([{"tool_calls": [call("finish", summary="ok", goal_reached="yes", score=7, opinion="")]}])
	run_id = start(client, model)
	step(client, run_id, 1, LOGIN)
	report = client.post("/v1/agent/finish", json={"run_id": run_id, "reason": "finished"}).json()
	assert "bug_verdict" not in model.calls[0]["tools"]
	assert report["bug_verdict"] is None and "Bug check" not in report["markdown"]
