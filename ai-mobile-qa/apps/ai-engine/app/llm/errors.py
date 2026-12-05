"""Why a model call failed, in words a tester can act on (roadmap 1.13).

Each provider's error is classified into a stable code. The run then reports one title
("Every AI provider is rate-limited") and one piece of advice, never the provider's raw
message, which can carry keys, account ids or local paths.
"""
from dataclasses import dataclass
from typing import Dict, List, Tuple

import openai


@dataclass(frozen=True)
class Kind:
	title: str     # completes "gemini ..." / "every AI provider ..."
	advice: str


KINDS: Dict[str, Kind] = {
	"rate_limit": Kind("is rate-limited (too many requests)",
		"Wait a minute and run again, or lower the action budget. Adding a second provider's key lets Tezzy switch."),
	"quota": Kind("has used up its quota (often the free tier's daily limit)",
		"Wait for the quota to reset (free tiers reset daily), or add a key for another provider in apps/ai-engine/.env."),
	"no_credit": Kind("has no API credit left",
		"Add credit to that provider's account, or add a key for another provider in apps/ai-engine/.env."),
	"auth": Kind("refused the API key",
		"Check the key in apps/ai-engine/.env (copied whole, not expired or revoked), then close and reopen Tezzy."),
	"overloaded": Kind("is overloaded or down",
		"The provider is having trouble: run again in a few minutes, or add a key for another provider."),
	"timeout": Kind("took too long to answer",
		"Run again. If it keeps happening, the provider is slow right now: try later or use another provider."),
	"network": Kind("could not be reached",
		"Check this computer's internet connection (and any VPN or firewall), then run again."),
	"model_not_found": Kind("does not offer the model Tezzy asked for",
		"The model name in apps/ai-engine/.env may be wrong or retired: check TEZZY_*_MODEL and the provider's model list."),
	"too_long": Kind("refused a request that was too long",
		"Lower the action budget, or split a long SRS into smaller runs."),
	"bad_request": Kind("rejected the request",
		"This is likely a Tezzy bug with this provider or model: try another provider and see the AI engine log."),
	"unknown": Kind("failed for an unknown reason",
		"See the AI engine log for details, and run again."),
}

# The most useful advice first when providers fail for different reasons.
PRIORITY = ["auth", "no_credit", "quota", "model_not_found", "rate_limit", "overloaded",
			"network", "timeout", "too_long", "bad_request", "unknown"]


class ModelCallFailed(Exception):
	"""Every provider failed. `errors` keeps (provider name, exception) for each attempt."""

	def __init__(self, errors: List[Tuple[str, BaseException]]):
		self.errors = errors
		names = ", ".join(f"{p}: {classify(e)}" for p, e in errors)
		super().__init__(f"all AI providers failed ({names})")


def classify(exc: BaseException) -> str:
	"""A stable code for one provider error."""
	text = str(exc).lower()
	status = getattr(exc, "status_code", None)
	if isinstance(exc, openai.APITimeoutError):
		return "timeout"
	if isinstance(exc, openai.APIConnectionError):
		return "network"
	if status == 402 or any(w in text for w in ("insufficient_quota", "insufficient credit", "credit balance", "billing")):
		return "no_credit"
	if status == 429:
		return "quota" if ("quota" in text or "resource_exhausted" in text or "per day" in text) else "rate_limit"
	if status in (401, 403) or "api key" in text and ("invalid" in text or "not valid" in text):
		return "auth"
	if status == 404:
		return "model_not_found"
	if status in (500, 502, 503, 504, 529) or "overloaded" in text or "unavailable" in text:
		return "overloaded"
	if status in (400, 413, 422):
		if any(w in text for w in ("context length", "context_length", "too long", "too many tokens", "maximum context", "request too large")):
			return "too_long"
		return "bad_request"
	if "timed out" in text or "timeout" in text:
		return "timeout"
	return "unknown"


def describe(errors: List[Tuple[str, BaseException]]) -> Dict[str, object]:
	"""One code, title and piece of advice for a failed model call, plus each provider's code."""
	per = [(provider, classify(e)) for provider, e in errors] or [("ai", "unknown")]
	codes = [c for _, c in per]
	code = min(codes, key=PRIORITY.index)
	if len(set(codes)) == 1:
		who = per[0][0] if len(per) == 1 else "every AI provider"
		title = f"{who.capitalize() if who != 'every AI provider' else 'Every AI provider'} {KINDS[code].title}"
		if len(per) > 1:
			title += f" ({', '.join(p for p, _ in per)})"
	else:
		title = "The AI providers failed: " + "; ".join(f"{p} {KINDS[c].title}" for p, c in per)
	return {
		"code": f"model_{code}",
		"title": title,
		"advice": KINDS[code].advice,
		"providers": [{"provider": p, "code": c} for p, c in per],
	}


NO_API_KEY = {
	"code": "no_api_key",
	"title": "No AI provider is set up",
	"advice": "Add GEMINI_API_KEY, GROQ_API_KEY or OPENAI_API_KEY to apps/ai-engine/.env, then close and reopen Tezzy.",
	"providers": [],
}
