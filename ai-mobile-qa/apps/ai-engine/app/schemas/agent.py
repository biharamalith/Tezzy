"""Contracts for the single-agent test loop (/v1/agent/*).

The desktop app owns the device: it sends an observation (screenshot, UI elements,
crash log, result of the last action) and gets back exactly one action to execute.
The engine owns the agent: one conversation per run, kept between steps.
"""
from typing import List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


class AgentCredentials(BaseModel):
	email: Optional[str] = None
	password: Optional[str] = None


class Requirement(BaseModel):
	"""One requirement from the app's SRS, as a tester checks it on the phone."""

	model_config = ConfigDict(extra="ignore")

	id: str = Field(max_length=40)
	title: str = Field(max_length=200)
	text: str = Field(default="", max_length=2000)
	type: str = Field(default="functional", max_length=40)
	how_to_test: str = Field(default="", max_length=2000)
	pass_criteria: str = Field(default="", max_length=1000)
	needs: str = Field(default="", max_length=500)
	# False: cannot be checked through the app's screens (backend, performance, security...).
	testable: bool = True


RequirementStatus = Literal["pass", "fail", "missing", "blocked", "not_testable", "not_tested"]


class RequirementResult(BaseModel):
	id: str
	title: str
	status: RequirementStatus
	summary: str = ""
	screenshots: List[int] = Field(default_factory=list)


class BugReport(BaseModel):
	"""A bug to check on the phone: pasted text, or fetched from a GitHub issue or Trello card."""

	title: str = Field(default="", max_length=300)
	text: str = Field(default="", max_length=20000)
	# "text" (pasted), "github" or "trello"
	source: str = Field(default="text", max_length=40)
	url: str = Field(default="", max_length=500)


# reproduce: does this reported bug happen? verify_fix: a fix was made; is the bug gone?
BugMode = Literal["reproduce", "verify_fix"]
BugResult = Literal["reproduced", "not_reproduced", "unclear"]


class BugVerdict(BaseModel):
	result: BugResult
	summary: str = ""
	steps_followed: str = ""
	screenshots: List[int] = Field(default_factory=list)


class AgentStartInput(BaseModel):
	app_name: str = Field(default="the app", max_length=200)
	goal: str = Field(
		default="Use the app like a new user: reach its main features and visit as many screens as you can.",
		max_length=2000,
	)
	persona: Optional[str] = Field(default=None, max_length=1000)
	# The persona's short name ("Large text"), for reports that compare runs.
	persona_label: Optional[str] = Field(default=None, max_length=100)
	notes: Optional[str] = Field(default=None, max_length=4000)
	credentials: Optional[AgentCredentials] = None
	max_actions: int = Field(default=30, ge=1, le=200)
	screen_width: int = Field(default=1080, ge=1)
	screen_height: int = Field(default=1920, ge=1)
	density_dpi: int = Field(default=420, ge=80, le=1000)
	# SRS mode: the agent checks each requirement and records a result. Empty = free exploration.
	requirements: List[Requirement] = Field(default_factory=list, max_length=150)
	# Bug check mode: follow this bug's steps and give a verdict.
	bug_report: Optional[BugReport] = None
	bug_mode: BugMode = "reproduce"
	# The app under test's package. Known: the agent is told when another app is in front,
	# and gets relaunch_app to bring it back.
	app_package: Optional[str] = Field(default=None, max_length=200)


class AgentStartOutput(BaseModel):
	run_id: str
	model: str


class UiElementIn(BaseModel):
	"""One element of the Android UI tree, as the desktop app's UiElement serialises it."""

	model_config = ConfigDict(extra="ignore", populate_by_name=True)

	class_name: str = Field(default="", alias="class")
	class_full: str = ""
	text: str = ""
	content_desc: str = ""
	resource_id: str = ""
	clickable: bool = False
	enabled: bool = True
	scrollable: bool = False
	checkable: bool = False
	checked: bool = False
	bounds: str = ""
	center_x: int = 0
	center_y: int = 0
	depth: int = 0


class AgentStepInput(BaseModel):
	run_id: str
	step: int = Field(ge=1)
	screenshot_b64: Optional[str] = None
	elements: List[UiElementIn] = Field(default_factory=list)
	crash_log: List[str] = Field(default_factory=list)
	last_action_result: Optional[str] = Field(default=None, max_length=2000)
	# The package of the app in front of the phone, read each step (None: could not tell).
	foreground_package: Optional[str] = Field(default=None, max_length=200)
	# The on-screen keyboard, read each step (None: could not tell).
	keyboard: Optional["KeyboardIn"] = None


class KeyboardIn(BaseModel):
	shown: bool
	# The rows of the screen it covers, in device pixels (top..bottom).
	top: int = 0
	bottom: int = 0
	# True when the phone did not say where it is and the usual bottom 40% is assumed.
	estimated: bool = False


AgentStepInput.model_rebuild()

ActionType = Literal["tap", "swipe", "type_text", "back", "wait", "relaunch", "hide_keyboard"]


class DeviceAction(BaseModel):
	"""A concrete action for the desktop app. Coordinates are device pixels."""

	type: ActionType
	x: Optional[int] = None
	y: Optional[int] = None
	x2: Optional[int] = None
	y2: Optional[int] = None
	duration_ms: Optional[int] = None
	text: Optional[str] = None
	clear_first: bool = False
	submit: bool = False
	# Human-readable, with credentials redacted. Safe to log and show.
	label: str


class AgentStepOutput(BaseModel):
	status: Literal["action", "done"]
	action: Optional[DeviceAction] = None
	thought: Optional[str] = None
	actions_taken: int
	findings_count: int
	screen_id: Optional[str] = None
	new_screen: bool = False
	# SRS mode: requirements with a result so far, of all requirements.
	requirements_done: int = 0
	requirements_total: int = 0


Severity = Literal["blocker", "major", "minor", "cosmetic"]


class AgentFinding(BaseModel):
	id: int
	title: str
	severity: Severity
	category: str
	screen: str = ""
	steps_to_reproduce: str = ""
	expected: str = ""
	actual: str = ""
	screenshots: List[int] = Field(default_factory=list)
	source: Literal["agent", "logcat"] = "agent"


class AgentFinal(BaseModel):
	summary: str
	goal_reached: Literal["yes", "partly", "no"]
	score: Optional[int] = None
	opinion: str = ""
	end_reason: str


class AgentFinishInput(BaseModel):
	run_id: str
	reason: str = Field(default="finished", max_length=200)


class AgentReport(BaseModel):
	run_id: str
	model: str
	final: AgentFinal
	findings: List[AgentFinding]
	actions_taken: int
	screens_reached: int
	steps: List[dict]
	usage: dict
	markdown: str
	# SRS mode: one result per requirement, in SRS order.
	requirements: List[RequirementResult] = Field(default_factory=list)
	# What was tested and by whom: read back when runs are compared (4.4).
	app_name: str = ""
	goal: str = ""
	persona: str = ""
	persona_label: str = ""
	# Bug check mode: the bug, what was asked, and the verdict.
	bug_report: Optional[BugReport] = None
	bug_mode: str = ""
	bug_verdict: Optional[BugVerdict] = None


class RequirementsExtractInput(BaseModel):
	filename: str = Field(max_length=260)
	content_b64: str = Field(max_length=40_000_000)
	app_name: Optional[str] = Field(default=None, max_length=200)


class RequirementsExtractOutput(BaseModel):
	requirements: List[Requirement]
	document_chars: int
	# The document was longer than the model reads at once: only the start was used.
	truncated: bool
	model: str
