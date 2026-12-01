"""/v1/requirements/extract: an app's SRS document → the requirements the agent can check."""
import base64
import binascii
import logging
from typing import Optional

from fastapi import APIRouter, HTTPException

from app.llm.client import LLMClient
from app.requirements.document import DocumentError, document_text
from app.requirements.extract import Completion, extract_requirements
from app.schemas.agent import RequirementsExtractInput, RequirementsExtractOutput

router = APIRouter(prefix="/requirements", tags=["requirements"])
logger = logging.getLogger(__name__)

# Tests replace this to extract without a model.
_completion_override: Optional[Completion] = None


@router.post("/extract", response_model=RequirementsExtractOutput)
async def requirements_extract(payload: RequirementsExtractInput) -> RequirementsExtractOutput:
	try:
		data = base64.b64decode(payload.content_b64, validate=True)
	except (binascii.Error, ValueError):
		raise HTTPException(status_code=400, detail="bad_document: the file content is not valid base64")
	try:
		text = document_text(payload.filename, data)
	except DocumentError as e:
		raise HTTPException(status_code=400, detail=f"bad_document: {e}")

	if _completion_override is not None:
		complete, model = _completion_override, "test-model"
	else:
		try:
			llm = LLMClient()
		except Exception:
			logger.exception("requirements: no model available")
			raise HTTPException(status_code=500, detail="no_model: set an API key in apps/ai-engine/.env")
		complete, model = llm.chat_text_tools, llm.text_model

	try:
		requirements, truncated = await extract_requirements(text, payload.app_name, complete)
	except ValueError as e:
		raise HTTPException(status_code=422, detail=f"extract_failed: {e}")
	except Exception:
		# Provider errors can carry keys or local paths: log them, return a stable code.
		logger.exception("requirements: extraction failed")
		raise HTTPException(status_code=502, detail="model_call_failed: see the AI engine log")

	return RequirementsExtractOutput(
		requirements=requirements, document_chars=len(text), truncated=truncated, model=model,
	)
