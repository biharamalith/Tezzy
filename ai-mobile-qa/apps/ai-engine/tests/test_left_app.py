"""Knowing when the run has left the app under test (1.1)."""
import pytest
from fastapi.testclient import TestClient

from app.agent.observation import front_app_note
from app.api import agent as agent_api
from app.main import create_app
from tests.test_agent_loop import LOGIN, TINY_PNG, ScriptedModel, call, start

APP = "com.example.dropp"


@pytest.fixture
def client():
	yield TestClient(create_app())
	agent_api._completion_override = None
	agent_api._sessions.clear()


def step_with_front(client, run_id, n, front, result=None):
	r = client.post("/v1/agent/step", json={"run_id": run_id, "step": n, "screenshot_b64": TINY_PNG,
											"elements": LOGIN, "last_action_result": result,
											"foreground_package": front})
	assert r.status_code == 200, r.text
	return r.json()


@pytest.mark.parametrize("front, outside, words", [
	(APP, False, None),
	(None, False, None),
	("com.google.android.apps.nexuslauncher", True, "home screen"),
	("com.android.chrome", True, "another app"),
	("com.google.android.permissioncontroller", False, "permission"),
	("android", False, "not responding"),
])
def test_what_the_agent_is_told(front, outside, words):
	note, is_outside = front_app_note(APP, front)
	assert is_outside is outside
	if words is None:
		assert note is None
	else:
		assert words in note


def test_unknown_app_means_no_note():
	assert front_app_note(None, "com.android.chrome") == (None, False)


def test_the_agent_is_told_and_can_relaunch(client):
	model = ScriptedModel([
		{"tool_calls": [call("tap_element", index=2, why="open the help link")]},
		{"tool_calls": [call("relaunch_app", why="Chrome opened; go back to the app")]},
	])
	run_id = start(client, model, app_package=APP)
	step_with_front(client, run_id, 1, APP)
	out = step_with_front(client, run_id, 2, "com.android.chrome", result="ok")
	assert out["action"] == {**out["action"], "type": "relaunch", "label": f"relaunch {APP}"}
	assert "relaunch_app" in model.calls[0]["tools"]
	seen = model.calls[1]["messages"][-1]["content"][0]["text"]
	assert "OUTSIDE the app under test" in seen and "com.android.chrome" in seen
	assert agent_api._sessions[run_id][0].outside_steps == 1


def test_no_relaunch_tool_when_the_app_is_not_known(client):
	model = ScriptedModel([{"tool_calls": [call("relaunch_app", why="x")]}, {"tool_calls": [call("press_back", why="y")]}])
	run_id = start(client, model)
	out = step_with_front(client, run_id, 1, "com.android.chrome")
	assert "relaunch_app" not in model.calls[0]["tools"]
	# Called anyway: the error goes back to the model, which then picks another action.
	assert out["action"]["type"] == "back"
	tool_msgs = [m["content"] for m in model.calls[1]["messages"] if m["role"] == "tool"]
	assert any("cannot be relaunched" in t for t in tool_msgs)
