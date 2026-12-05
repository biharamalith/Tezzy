"""/v1/findings/group: the issues of several agent runs, grouped into distinct bugs."""
import logging
from typing import Optional

from fastapi import APIRouter

from app.findings.group import (
	Completion,
	GroupInput,
	GroupOutput,
	group_by_title,
	group_with_model,
	render_markdown,
)
from app.llm.client import LLMClient

router = APIRouter(prefix="/findings", tags=["findings"])
logger = logging.getLogger(__name__)

# Tests replace this to group without a model. Set to a callable returning None to force "no model".
_completion_override: Optional[Completion] = None


@router.post("/group", response_model=GroupOutput)
async def findings_group(payload: GroupInput) -> GroupOutput:
	findings, runs = payload.findings, payload.runs
	# One issue or none: nothing to group, and no model call.
	grouped_by, model, note = ("title" if len(findings) > 1 else "none"), "", ""
	groups = None

	if len(findings) > 1:
		complete: Optional[Completion] = _completion_override
		if complete is None:
			try:
				llm = LLMClient()
				complete, model = llm.chat_text_tools, llm.text_model
			except Exception:
				logger.info("findings/group: no model available, merging identical titles")
				note = "No AI model is set up, so only identical titles were merged."
		else:
			model = "test-model"
		if complete is not None:
			try:
				groups = await group_with_model(findings, runs, complete)
				grouped_by = "model"
			except Exception:
				# Provider errors can carry keys: log them, fall back, and say so.
				logger.exception("findings/group: the model call failed, merging identical titles")
				note = "The AI model could not be reached, so only identical titles were merged."
				model = ""

	if groups is None:
		groups = group_by_title(findings)
	return GroupOutput(
		groups=groups, grouped_by=grouped_by, model=model, note=note,
		markdown=render_markdown(groups, runs, grouped_by, model),
	)
