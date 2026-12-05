"""Every failure the agent sees becomes an issue (1.9)."""
import pytest
from fastapi.testclient import TestClient

from app.agent import observation as obs
from app.api import agent as agent_api
from app.main import create_app
from tests.test_agent_loop import ScriptedModel, call, el, parsed, start, step

ERROR_SCREEN = [
	el("My Complaints", "android.widget.TextView", "[0,100][1080,200]", clickable=False),
	el("Unable to load complaints. Pull down to retry.", "android.widget.TextView", "[0,1100][1080,1200]", clickable=False),
	el("Retry", bounds="[300,1300][780,1420]"),
]


def test_failure_words_and_validation_messages():
	texts = obs.error_texts(parsed(ERROR_SCREEN))
	assert texts == ["Unable to load complaints. Pull down to retry."]
	ok = parsed([el("Enter 7-15 digits", "android.widget.TextView", "[0,0][500,100]", clickable=False),
				 el("Invalid e-mail address", "android.widget.TextView", "[0,200][500,300]", clickable=False)])
	assert obs.error_texts(ok) == []


def test_summary_sentences_that_report_failures():
	summary = ("I opened every tab. The complaints screen showed 'Unable to load complaints' and Retry did not help. "
			   "No crashes or errors on the other screens. Settings saved fine.")
	assert obs.failure_sentences(summary) == ["The complaints screen showed 'Unable to load complaints' and Retry did not help."]
	assert obs.covered_by_issue(summary, ["Complaints fail to load: Unable to load complaints"])
	assert not obs.covered_by_issue(summary, ["Save button hidden by keyboard"])


@pytest.fixture
def client():
	yield TestClient(create_app())
	agent_api._completion_override = None
	agent_api._sessions.clear()


def test_the_agent_is_pointed_at_failure_text_once(client):
	model = ScriptedModel([{"tool_calls": [call("press_back", why="x")]}] * 2)
	run_id = start(client, model)
	step(client, run_id, 1, ERROR_SCREEN)
	step(client, run_id, 2, ERROR_SCREEN, result="ok")
	texts = [c["messages"][-1]["content"][0]["text"] for c in model.calls]
	assert 'Failure text on this screen: "Unable to load complaints. Pull down to retry."' in texts[0]
	assert "Failure text on this screen" not in texts[1]  # already pointed out


def test_a_failure_only_in_the_summary_is_filed_before_the_run_closes(client):
	model = ScriptedModel([
		{"tool_calls": [call("finish", summary="Most screens worked. My Complaints showed 'Unable to load complaints'.",
							 goal_reached="partly", score=6, opinion="")]},
		{"tool_calls": [call("report_issue", title="My Complaints fails to load", severity="major", category="functional",
							 screen="My Complaints", steps_to_reproduce="Account > My complaints",
							 expected="The list of complaints", actual="Unable to load complaints", screenshots=[1])]},
	])
	run_id = start(client, model)
	assert step(client, run_id, 1, ERROR_SCREEN)["status"] == "done"
	report = client.post("/v1/agent/finish", json={"run_id": run_id, "reason": "finished"}).json()
	assert [f["title"] for f in report["findings"]] == ["My Complaints fails to load"]
	assert report["final"]["summary"].startswith("Most screens worked.")  # the summary is kept
	asked = model.calls[1]["messages"][-1]["content"]
	assert "no reported issue covers" in asked and "Unable to load complaints" in asked
	assert model.calls[1]["tools"] == ["report_issue"]


def test_no_extra_call_when_the_failure_is_already_an_issue(client):
	model = ScriptedModel([{"tool_calls": [
		call("report_issue", title="Complaints fail to load", severity="major", category="functional", screen="My Complaints",
			 steps_to_reproduce="-", expected="-", actual="Unable to load complaints", screenshots=[1]),
		call("finish", summary="My Complaints showed 'Unable to load complaints'.", goal_reached="partly", score=6, opinion=""),
	]}])
	run_id = start(client, model)
	step(client, run_id, 1, ERROR_SCREEN)
	client.post("/v1/agent/finish", json={"run_id": run_id, "reason": "finished"})
	assert len(model.calls) == 1
