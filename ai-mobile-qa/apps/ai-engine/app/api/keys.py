"""/v1/keys/test: does an API key the user typed in Settings work? (roadmap 10.6)

One tiny chat call on the model the agent would use, so it checks the key and the
model together. The key is used for this call only: it is not stored, not logged and
never sent back. Runs still take their keys from apps/ai-engine/.env.
"""
import logging
import time
from typing import Any, Awaitable, Callable, Literal, Optional

from fastapi import APIRouter
from pydantic import BaseModel, Field, field_validator

from app.llm.client import provider_with_key
from app.llm.errors import KINDS, classify

router = APIRouter(prefix="/keys", tags=["keys"])
logger = logging.getLogger(__name__)

TIMEOUT_S = 20.0

# Advice that fits a key typed in Settings, where KINDS points at the .env file.
SETTINGS_ADVICE = {
	"auth": "Check that you copied the whole key, and that it is not expired or revoked.",
	"quota": "The key works but has used up its quota (often the free tier's daily limit). Wait for it to reset, or use another provider.",
	"no_credit": "The key works but the account has no credit. Add credit on the provider's website.",
	"model_not_found": "The key works, but this provider does not offer the model Tezzy uses. For OpenRouter or another server, check the base URL.",
	"bad_request": "The provider rejected the test call. For OpenRouter or another server, check the base URL.",
}

# (provider, model) -> one test call. Tests replace this to run without a network.
TestCall = Callable[[Any, str], Awaitable[None]]
_call_override: Optional[TestCall] = None


class KeyTestInput(BaseModel):
	provider: Literal["gemini", "groq", "openai"]
	api_key: str = Field(min_length=1, max_length=512)
	# OpenAI-compatible servers only, e.g. https://openrouter.ai/api/v1.
	base_url: Optional[str] = Field(default=None, max_length=512)

	@field_validator("api_key")
	@classmethod
	def _strip_key(cls, v: str) -> str:
		v = v.strip()
		if not v or any(c.isspace() for c in v):
			raise ValueError("the key must be one word with no spaces")
		return v

	@field_validator("base_url")
	@classmethod
	def _check_url(cls, v: Optional[str]) -> Optional[str]:
		v = (v or "").strip()
		if not v:
			return None
		if not v.startswith(("https://", "http://")):
			raise ValueError("the base URL must start with https:// or http://")
		return v


class KeyTestOutput(BaseModel):
	ok: bool
	provider: str
	model: str
	code: str = ""       # "" when ok, else a stable code from app.llm.errors
	title: str = ""
	advice: str = ""
	latency_ms: int = 0


async def _real_call(provider: Any, model: str) -> None:
	await provider.client.chat.completions.create(
		model=model,
		messages=[{"role": "user", "content": "Reply with the word OK."}],
		max_tokens=8,
		timeout=TIMEOUT_S,
	)


@router.post("/test", response_model=KeyTestOutput)
async def keys_test(payload: KeyTestInput) -> KeyTestOutput:
	base_url = payload.base_url if payload.provider == "openai" else None
	provider = provider_with_key(payload.provider, payload.api_key, base_url)
	call = _call_override or _real_call
	started = time.monotonic()
	try:
		try:
			await call(provider, provider.model)
		finally:
			# A client per test: close its connections now, not when it is garbage-collected.
			await provider.client.close()
	except Exception as e:  # noqa: BLE001 - any failure is a result to show, not a crash
		code = classify(e)
		# The provider's message can carry the key: log the code and type only.
		logger.info("keys/test: %s failed (%s, %s)", payload.provider, code, type(e).__name__)
		return KeyTestOutput(
			ok=False, provider=payload.provider, model=provider.model, code=code,
			title=f"{payload.provider.capitalize()} {KINDS[code].title}",
			advice=SETTINGS_ADVICE.get(code, KINDS[code].advice),
			latency_ms=int((time.monotonic() - started) * 1000),
		)
	return KeyTestOutput(
		ok=True, provider=payload.provider, model=provider.model,
		latency_ms=int((time.monotonic() - started) * 1000),
	)
