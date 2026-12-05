"""Keyboard awareness (1.2): covered elements are marked, cannot be tapped blind, and the keyboard can be closed."""
import pytest
from fastapi.testclient import TestClient

from app.agent import observation as obs
from app.api import agent as agent_api
from app.main import create_app
from tests.test_agent_loop import TINY_PNG, ScriptedModel, call, el, parsed, start

# A sign-in form on a 1080x2400 screen: the button sits low, where the keyboard opens.
FORM = [
	el("Email", "android.widget.EditText", "[100,700][980,820]", rid="app:id/email"),
	el("Password", "android.widget.EditText", "[100,860][980,980]", rid="app:id/password"),
	el("Sign in", bounds="[100,1900][980,2040]", rid="app:id/sign_in"),
]
KEYBOARD = {"shown": True, "top": 1450, "bottom": 2400}


@pytest.fixture
def client():
	yield TestClient(create_app())
	agent_api._completion_override = None
	agent_api._sessions.clear()


def step(client, run_id, n, keyboard, result=None):
	r = client.post("/v1/agent/step", json={"run_id": run_id, "step": n, "screenshot_b64": TINY_PNG,
											"elements": FORM, "last_action_result": result, "keyboard": keyboard})
	assert r.status_code == 200, r.text
	return r.json()


def test_covered_elements_are_found_by_their_centre():
	elements = parsed(FORM)
	assert obs.covered_by_keyboard(elements, 1450, 2400) == {2}
	assert obs.covered_by_keyboard(elements, 0, 0) == set()
	note = obs.keyboard_note(elements, {2}, 1450, 2400, estimated=False)
	assert 'Hidden behind it: [2] button "Sign in"' in note and "hide_keyboard" in note
	assert "(under keyboard)" in obs.format_elements(elements, {2})


def test_a_blind_tap_under_the_keyboard_is_refused_and_hide_keyboard_works(client):
	model = ScriptedModel([
		{"tool_calls": [call("tap_element", index=2, why="sign in")]},       # refused: under the keyboard
		{"tool_calls": [call("hide_keyboard", why="the button is hidden")]},  # what it does instead
	])
	run_id = start(client, model)
	out = step(client, run_id, 1, KEYBOARD)
	assert out["action"] == {**out["action"], "type": "hide_keyboard", "label": "hide keyboard"}
	sent = model.calls[0]["messages"][-1]["content"][0]["text"]
	assert "The on-screen keyboard is open and covers y 1450-2400" in sent
	assert '[2] button "Sign in" at (540,1970) id=sign_in (under keyboard)' in sent
	refusal = [m["content"] for m in model.calls[1]["messages"] if m["role"] == "tool"]
	assert any("under the on-screen keyboard" in t for t in refusal)
	assert "hide_keyboard" in model.calls[0]["tools"]
	assert agent_api._sessions[run_id][0].keyboard_steps == 1


def test_a_keyboard_with_no_position_assumes_the_bottom_40_percent(client):
	model = ScriptedModel([{"tool_calls": [call("press_back", why="x")]}])
	run_id = start(client, model)
	step(client, run_id, 1, {"shown": True})
	sent = model.calls[0]["messages"][-1]["content"][0]["text"]
	assert "covers the bottom of the screen (about y 1440-2400)" in sent


def test_no_keyboard_no_note(client):
	model = ScriptedModel([{"tool_calls": [call("tap_element", index=2, why="sign in")]}])
	run_id = start(client, model)
	out = step(client, run_id, 1, {"shown": False})
	assert out["action"]["type"] == "tap"
	assert "keyboard" not in model.calls[0]["messages"][-1]["content"][0]["text"].lower()
