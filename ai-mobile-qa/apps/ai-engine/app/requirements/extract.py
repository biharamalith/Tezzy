"""Turns an SRS document into requirements a tester can check on the phone (one model call)."""
import json
import logging
import re
from typing import Any, Awaitable, Callable, Dict, List, Optional, Tuple

from app.schemas.agent import Requirement

logger = logging.getLogger(__name__)

# (messages, tools, tool_choice) -> {"content", "tool_calls": [{"id","name","arguments"}], ...}
Completion = Callable[[List[Dict[str, Any]], List[Dict[str, Any]], Any], Awaitable[Dict[str, Any]]]

# About 30k tokens of document: enough for a typical SRS, and within every provider's context.
MAX_DOC_CHARS = 120_000
MAX_REQUIREMENTS = 150

EXTRACT_BRIEF = """You prepare test work for a QA tester. You get a Software Requirements Specification
(SRS) for a mobile app. The tester will check each requirement by using the app on an Android phone,
looking at the screen, tapping and typing: they have no access to the server, the database or the code.

Call save_requirements once with every requirement in the document.

## What to include
- Every functional requirement, and every non-functional one (usability, performance, security,
  reliability, compatibility...).
- Requirements written inside use cases, user stories, acceptance criteria, business rules and
  constraints, not only numbered lists. Skip the introduction, glossary, references and change history.
- One check per item. Split a requirement that asks for several separately checkable things, and give
  the parts letters: "FR-1 The rider shall sign in with e-mail and password. A wrong password shall show
  an error" becomes FR-1a "Sign in with e-mail and password" and FR-1b "Wrong password shows an error".
  "FR-4 Add a payment card and view recent transactions" becomes FR-4a and FR-4b.

## Testable or not
Decide this strictly: could a tester holding only the phone see whether it is met?
- testable: true for anything shown or done in the app's screens, including limits and validation
  ("up to 5 contacts", "7-15 digits") and layout on a screen size.
- testable: false when it happens out of sight: on the server ("stored hashed on the server", "the API
  responds in 200 ms"), in storage or encryption, under load or over time (uptime, many users), on other
  platforms, or in the development process. Example: "Passwords shall be stored hashed on the server" is
  NOT testable on the phone, even though the user types a password.
- A time limit the tester can see on screen ("the home screen loads within 3 s") is testable roughly:
  say in how_to_test to time it by eye from the screenshots.

## Each requirement
- id: the SRS's own ID (FR-3, NFR-1, 3.2.1, UC-4 step 2...), with a, b, c... for split parts. If it has
  none, use R-01, R-02... in order.
- title: a short name, e.g. "Cancel an ongoing ride".
- text: the requirement itself, close to the SRS wording.
- type: functional, usability, performance, security, reliability, compatibility or other.
- testable: see above.
- how_to_test: concrete steps in the app, e.g. "Open Ride, start a booking, then tap Cancel and confirm".
  Use the app's names for screens if the SRS gives them. Leave empty if not testable.
- pass_criteria: what the tester must SEE for a pass, e.g. "The ride appears under Cancelled".
- needs: what must exist first, e.g. "a signed-in account and an ongoing ride". Empty if nothing.

Do not invent requirements the document does not state."""

_ITEM = {
	"type": "object",
	"properties": {
		"id": {"type": "string"},
		"title": {"type": "string"},
		"text": {"type": "string"},
		"type": {"type": "string", "enum": [
			"functional", "usability", "performance", "security", "reliability", "compatibility", "other"]},
		"testable": {"type": "boolean"},
		"how_to_test": {"type": "string"},
		"pass_criteria": {"type": "string"},
		"needs": {"type": "string"},
	},
	"required": ["id", "title", "text", "type", "testable", "how_to_test", "pass_criteria", "needs"],
}

SAVE_TOOL: Dict[str, Any] = {
	"type": "function",
	"function": {
		"name": "save_requirements",
		"description": "Save every requirement of the SRS, in document order.",
		"parameters": {
			"type": "object",
			"properties": {"requirements": {"type": "array", "items": _ITEM}},
			"required": ["requirements"],
		},
	},
}


def _clean(value: Any, limit: int) -> str:
	return " ".join(str(value or "").split())[:limit]


def parse_requirements(arguments: str) -> List[Requirement]:
	"""The tool call's requirements, cleaned: every item has a unique id and a title."""
	try:
		data = json.loads(arguments or "{}")
	except json.JSONDecodeError as e:
		raise ValueError(f"The model's requirement list is not valid JSON: {e}") from e
	items = data.get("requirements") if isinstance(data, dict) else None
	if not isinstance(items, list):
		raise ValueError("The model returned no requirement list.")

	out: List[Requirement] = []
	seen: Dict[str, int] = {}
	for n, item in enumerate(items[:MAX_REQUIREMENTS], 1):
		if not isinstance(item, dict):
			continue
		rid = _clean(item.get("id"), 36) or f"R-{n:02d}"
		rid = re.sub(r"[^\w.\-]+", "-", rid).strip("-") or f"R-{n:02d}"
		if rid in seen:  # duplicate ids would make results ambiguous
			seen[rid] += 1
			rid = f"{rid}-{seen[rid]}"
		else:
			seen[rid] = 1
		text = _clean(item.get("text"), 2000)
		title = _clean(item.get("title"), 200) or text[:80] or rid
		testable = item.get("testable")
		out.append(Requirement(
			id=rid,
			title=title,
			text=text,
			type=_clean(item.get("type"), 40) or "functional",
			how_to_test=_clean(item.get("how_to_test"), 2000),
			pass_criteria=_clean(item.get("pass_criteria"), 1000),
			needs=_clean(item.get("needs"), 500),
			testable=testable if isinstance(testable, bool) else True,
		))
	return out


async def extract_requirements(
	text: str, app_name: Optional[str], complete: Completion
) -> Tuple[List[Requirement], bool]:
	"""The SRS's requirements, and whether the document was cut to fit the model."""
	truncated = len(text) > MAX_DOC_CHARS
	doc = text[:MAX_DOC_CHARS]
	app = f"App under test: {app_name}\n\n" if app_name else ""
	messages = [
		{"role": "system", "content": EXTRACT_BRIEF},
		{"role": "user", "content": f"{app}SRS document:\n<<<\n{doc}\n>>>"},
	]
	msg = await complete(messages, [SAVE_TOOL], "required")
	call = next((c for c in msg.get("tool_calls") or [] if c.get("name") == "save_requirements"), None)
	if call is None:
		raise ValueError("The model did not return a requirement list. Try again.")
	requirements = parse_requirements(call.get("arguments") or "")
	if not requirements:
		raise ValueError("No requirements were found in this document.")
	logger.info("extracted %d requirements (%d chars, truncated=%s)", len(requirements), len(doc), truncated)
	return requirements, truncated
