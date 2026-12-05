"""Telling screens apart on apps with no labels (1.8): the screenshot's fingerprint."""
import base64
import io

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.agent import observation as obs
from app.api import agent as agent_api
from app.main import create_app
from tests.test_agent_loop import ScriptedModel, call, start

W, H = 540, 1200


def screen(blocks, clock="12:00", dark=False) -> str:
	"""A fake app screen: a status bar with a clock, and some coloured blocks."""
	bg, fg = ((20, 24, 32), (230, 230, 240)) if dark else ((250, 250, 252), (40, 40, 60))
	im = Image.new("RGB", (W, H), bg)
	d = ImageDraw.Draw(im)
	d.text((10, 10), clock, fill=fg)  # inside the status bar, which is ignored
	for x, y, w, h, col in blocks:
		d.rectangle((x, y, x + w, y + h), fill=col)
	buf = io.BytesIO()
	im.save(buf, format="PNG")
	return base64.b64encode(buf.getvalue()).decode()


HOME = [(20, 120, 500, 300, (66, 133, 244)), (20, 460, 240, 240, (52, 168, 83)), (280, 460, 240, 240, (251, 188, 5))]
SETTINGS = [(20, 120, 500, 80, (120, 120, 120)), (20, 220, 500, 80, (120, 120, 120)), (20, 320, 500, 80, (200, 60, 60))]
PROFILE = [(170, 150, 200, 200, (156, 39, 176)), (20, 420, 500, 60, (90, 90, 90)), (20, 500, 500, 60, (90, 90, 90))]


def fp(blocks, **kw):
	return obs.screen_fingerprint(screen(blocks, **kw))


def test_the_clock_does_not_change_a_screen_but_its_content_does():
	home, home_later = fp(HOME, clock="12:00"), fp(HOME, clock="23:59")
	assert obs.picture_distance(home, home_later) <= 2
	assert obs.picture_distance(home, fp(SETTINGS)) > obs.SAME_PICTURE
	assert obs.picture_distance(fp(SETTINGS), fp(PROFILE)) > obs.SAME_PICTURE


def test_unreadable_screenshots_give_no_fingerprint():
	assert obs.screen_fingerprint(None) is None
	assert obs.screen_fingerprint("not base64 png") is None


def test_screens_without_labels_are_told_apart_by_picture():
	m = obs.ScreenMap()
	assert m.locate(set(), 1, "(no text)", fp(HOME)) == ("S1", True)
	assert m.locate(set(), 2, "(no text)", fp(SETTINGS)) == ("S2", True)
	assert m.locate(set(), 3, "(no text)", fp(HOME, clock="12:05")) == ("S1", False)
	assert m.locate(set(), 4, "(no text)", fp(PROFILE)) == ("S3", True)

	# Two screens with enough labels are compared by their labels, whatever their pictures.
	labelled = obs.ScreenMap()
	labels = {"button:a", "button:b", "button:c"}
	assert labelled.locate(labels, 1, "A", fp(HOME)) == ("S1", True)
	assert labelled.locate(labels, 2, "A", fp(PROFILE)) == ("S1", False)
	assert labelled.locate({"button:x", "button:y", "button:z"}, 3, "B", fp(HOME)) == ("S2", True)
	# One side without labels (e.g. still loading): the pictures decide.
	assert labelled.locate(set(), 4, "(no text)", fp(HOME)) == ("S1", False)
	assert labelled.locate(set(), 5, "(no text)", fp(SETTINGS)) == ("S3", True)


@pytest.fixture
def client():
	yield TestClient(create_app())
	agent_api._completion_override = None
	agent_api._sessions.clear()


def test_a_flutter_like_run_counts_its_screens_and_sees_changes(client):
	model = ScriptedModel([{"tool_calls": [call("tap_xy", x=100, y=200, why="go on")]}] * 4)
	run_id = start(client, model)
	shots = [HOME, SETTINGS, SETTINGS, PROFILE]
	outs = []
	for n, blocks in enumerate(shots, start=1):
		r = client.post("/v1/agent/step", json={"run_id": run_id, "step": n, "screenshot_b64": screen(blocks),
												"elements": [], "last_action_result": None if n == 1 else "ok"})
		assert r.status_code == 200, r.text
		outs.append(r.json())
	assert [o["screen_id"] for o in outs] == ["S1", "S2", "S2", "S3"]
	texts = [m["messages"][-1]["content"][0]["text"] for m in model.calls]
	# Only step 3 repeated a screen: only there is the agent told nothing changed.
	assert ["did not change" in t for t in texts] == [False, False, True, False]
	report = client.post("/v1/agent/finish", json={"run_id": run_id, "reason": "stopped"}).json()
	assert report["screens_reached"] == 3
