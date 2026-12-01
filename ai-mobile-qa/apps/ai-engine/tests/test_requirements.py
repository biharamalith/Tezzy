"""SRS requirement testing: extraction from a document, and the agent's verdicts (scripted model, no network)."""
import base64
import io
import json
import zipfile

import pytest
from fastapi.testclient import TestClient

from app.api import agent as agent_api
from app.api import requirements as requirements_api
from app.main import create_app
from app.requirements.document import DocumentError, document_text
from app.requirements.extract import parse_requirements
from tests.test_agent_loop import HOME, LOGIN, ScriptedModel, call, start, step

REQUIREMENTS = [
	{"id": "FR-1", "title": "Sign in", "text": "Users sign in with e-mail and password.",
	 "how_to_test": "Open the app, enter the test account", "pass_criteria": "The home screen opens"},
	{"id": "FR-2", "title": "Settings", "text": "Users can open Settings from the home screen."},
	{"id": "NFR-1", "title": "Encrypted storage", "text": "Passwords are stored encrypted.", "testable": False},
]


@pytest.fixture
def client():
	yield TestClient(create_app())
	agent_api._completion_override = None
	agent_api._sessions.clear()
	requirements_api._completion_override = None


# ── the agent checks requirements ──────────────────────────────────────────

def test_requirements_get_verdicts_and_a_report_section(client):
	model = ScriptedModel([
		{"tool_calls": [call("tap_element", index=2, why="sign in")]},
		{"tool_calls": [
			call("requirement_result", id="FR-9", status="pass", summary="?", screenshots=[2]),
			call("requirement_result", id="FR-1", status="pass", summary="Signed in; home opened.", screenshots=[2]),
			call("tap_element", index=1, why="open settings"),
		]},
		{"tool_calls": [
			call("requirement_result", id="FR-2", status="fail", summary="Settings does not open.", screenshots=[3]),
			call("finish", summary="Checked both.", goal_reached="partly", score=6, opinion="OK."),
		]},
	])
	run_id = start(client, model, requirements=REQUIREMENTS)

	out = step(client, run_id, 1, LOGIN)
	assert out["requirements_total"] == 3 and out["requirements_done"] == 1, "NFR-1 is not testable: done at start"
	assert "requirement_result" in model.calls[0]["tools"]
	brief = model.calls[0]["messages"][1]["content"]
	assert "[FR-1] Sign in" in brief and "Pass if: The home screen opens" in brief
	assert "NFR-1" not in brief, "untestable requirements are not given to the agent"

	out = step(client, run_id, 2, HOME, result="ok")
	assert out["requirements_done"] == 2

	out = step(client, run_id, 3, HOME, result="ok")
	assert out["status"] == "done" and out["requirements_done"] == 3
	# Answers to step 2's calls reach the model with its next call.
	tool_msgs = [m["content"] for m in model.calls[-1]["messages"] if m["role"] == "tool"]
	assert any("no requirement 'FR-9'" in t for t in tool_msgs), "unknown ids go back to the model"
	assert any(t.startswith("Recorded FR-1: pass") for t in tool_msgs)

	report = client.post("/v1/agent/finish", json={"run_id": run_id, "reason": "finished"}).json()
	results = {r["id"]: r for r in report["requirements"]}
	assert [r["id"] for r in report["requirements"]] == ["FR-1", "FR-2", "NFR-1"], "SRS order"
	assert results["FR-1"]["status"] == "pass" and results["FR-1"]["screenshots"] == [2]
	assert results["FR-2"]["status"] == "fail"
	assert results["NFR-1"]["status"] == "not_testable"
	md = report["markdown"]
	assert "## Requirements (3)" in md and "**1 of 2 checked requirements pass.**" in md
	assert md.index("**FR-2**") < md.index("**FR-1**"), "failures are listed first"


def test_requirements_without_a_verdict_are_not_tested(client):
	model = ScriptedModel([{"tool_calls": [call("press_back", why="x")]}] * 2 + [
		{"tool_calls": [call("finish", summary="Stopped.", goal_reached="no", score=3, opinion="")]}])
	run_id = start(client, model, requirements=REQUIREMENTS)
	step(client, run_id, 1, HOME)
	report = client.post("/v1/agent/finish", json={"run_id": run_id, "reason": "stopped"}).json()
	assert {r["id"]: r["status"] for r in report["requirements"]} == {
		"FR-1": "not_tested", "FR-2": "not_tested", "NFR-1": "not_testable"}
	# At the end the agent may still record verdicts for what it checked.
	assert "requirement_result" in model.calls[-1]["tools"]


def test_free_exploration_has_no_requirement_tool(client):
	model = ScriptedModel([{"tool_calls": [call("press_back", why="x")]}])
	run_id = start(client, model)
	out = step(client, run_id, 1, HOME)
	assert "requirement_result" not in model.calls[0]["tools"]
	assert out["requirements_total"] == 0
	report = client.post("/v1/agent/finish", json={"run_id": run_id, "reason": "stopped"}).json()
	assert report["requirements"] == [] and "## Requirements" not in report["markdown"]


# ── extraction ─────────────────────────────────────────────────────────────

SRS_MD = """# DROPP rider app SRS
## 3.1 Functional requirements
FR-1 The rider shall sign in with e-mail and password.
FR-2 The rider shall cancel an ongoing ride from the Ride tab.
## 3.2 Non-functional
NFR-1 The server shall answer within 200 ms.
"""


def b64(data: bytes) -> str:
	return base64.b64encode(data).decode()


def test_extract_reads_the_document_and_returns_requirements(client):
	model = ScriptedModel([{"tool_calls": [call("save_requirements", requirements=[
		{"id": "FR-1", "title": "Sign in", "text": "Sign in with e-mail and password", "type": "functional",
		 "testable": True, "how_to_test": "Open the app and sign in", "pass_criteria": "Home opens", "needs": "an account"},
		{"id": "FR-1", "title": "Duplicate", "text": "x", "type": "functional", "testable": True,
		 "how_to_test": "", "pass_criteria": "", "needs": ""},
		{"id": "NFR-1", "title": "Fast server", "text": "200 ms", "type": "performance", "testable": False,
		 "how_to_test": "", "pass_criteria": "", "needs": ""},
	])]}])
	requirements_api._completion_override = model
	r = client.post("/v1/requirements/extract", json={"filename": "srs.md", "content_b64": b64(SRS_MD.encode()),
													   "app_name": "DROPP"})
	assert r.status_code == 200, r.text
	body = r.json()
	assert [x["id"] for x in body["requirements"]] == ["FR-1", "FR-1-2", "NFR-1"], "duplicate ids are made unique"
	assert body["requirements"][2]["testable"] is False
	assert body["truncated"] is False and body["document_chars"] > 100
	sent = model.calls[0]["messages"][1]["content"]
	assert "App under test: DROPP" in sent and "FR-2 The rider shall cancel" in sent
	assert model.calls[0]["tools"] == ["save_requirements"]


def test_extract_rejects_bad_files(client):
	r = client.post("/v1/requirements/extract", json={"filename": "srs.exe", "content_b64": b64(b"x" * 100)})
	assert r.status_code == 400 and "Unsupported file type" in r.text
	r = client.post("/v1/requirements/extract", json={"filename": "srs.md", "content_b64": "not base64!"})
	assert r.status_code == 400
	r = client.post("/v1/requirements/extract", json={"filename": "srs.txt", "content_b64": b64(b"short")})
	assert r.status_code == 400 and "No text found" in r.text


def test_word_documents_keep_headings_and_tables():
	w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
	xml = (
		f'<w:document xmlns:w="{w}"><w:body>'
		'<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Functional requirements</w:t></w:r></w:p>'
		'<w:p><w:r><w:t>FR-1 The rider shall sign in </w:t></w:r><w:r><w:t>with e-mail.</w:t></w:r></w:p>'
		'<w:tbl><w:tr><w:tc><w:p><w:r><w:t>FR-2</w:t></w:r></w:p></w:tc>'
		'<w:tc><w:p><w:r><w:t>Cancel a ride</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
		'</w:body></w:document>'
	)
	buf = io.BytesIO()
	with zipfile.ZipFile(buf, "w") as z:
		z.writestr("word/document.xml", xml)
	text = document_text("srs.docx", buf.getvalue())
	assert "# Functional requirements" in text
	assert "FR-1 The rider shall sign in with e-mail." in text
	assert "FR-2 | Cancel a ride" in text


def test_unreadable_documents_raise():
	with pytest.raises(DocumentError):
		document_text("srs.docx", b"not a zip")
	with pytest.raises(DocumentError):
		document_text("srs.pdf", b"%PDF-1.4 broken")


def test_parse_requirements_fills_missing_fields():
	reqs = parse_requirements(json.dumps({"requirements": [
		{"title": "", "text": "The app shows a map on the home screen", "testable": "yes"},
		{"id": "UC 4 / step 2", "title": "Book", "text": "Book a ride"},
	]}))
	assert reqs[0].id == "R-01" and reqs[0].title.startswith("The app shows a map") and reqs[0].testable is True
	assert reqs[1].id == "UC-4-step-2"
