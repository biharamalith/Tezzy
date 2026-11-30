"""The AI Agent's model client: one tool-calling turn, tried on each provider in turn."""

import logging
import os
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional

from openai import AsyncOpenAI

logger = logging.getLogger(__name__)


def _env_first(*keys: str) -> Optional[str]:
	for key in keys:
		value = os.getenv(key)
		if value and value.strip():
			return value.strip()
	return None


GROQ_BASE_URL = "https://api.groq.com/openai/v1"
# Must accept images and tool calls: the agent sees every screenshot.
GROQ_DEFAULT_MODEL = "qwen/qwen3.8-27b"

# Google's OpenAI-compatible endpoint for Gemini models.
GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/"
# An alias Google keeps pointed at the current Flash-Lite model, so it does
# not break when a dated version is retired. Reads images and calls tools.
GEMINI_DEFAULT_MODEL = "gemini-flash-lite-latest"

# Sent last to a "grid1000" model. It overrides "device pixels" in the brief for tap_xy only.
GRID_NOTE = (
	"Coordinates for tap_xy: give x and y on a 0-1000 grid over the latest screenshot, "
	"not in device pixels. x=0 is the left edge and x=1000 the right edge; y=0 is the top "
	"and y=1000 the bottom. They are converted to device pixels for you."
)


@dataclass
class _Provider:
	"""One OpenAI-compatible endpoint and the model that drives the agent there."""

	name: str
	client: AsyncOpenAI
	model: str
	# How the model gives tap_xy positions: "pixels" (device pixels) or
	# "grid1000" (0-1000 over the screenshot, which Gemini is trained on; it lands
	# within a few pixels there and is far off when asked for pixels).
	coords: str = "pixels"


def _gemini_provider() -> Optional[_Provider]:
	key = _env_first("GEMINI_API_KEY", "GOOGLE_API_KEY")
	if not key:
		return None
	return _Provider(
		name="gemini",
		client=AsyncOpenAI(api_key=key, base_url=_env_first("GEMINI_BASE_URL") or GEMINI_BASE_URL),
		model=_env_first("GEMINI_AGENT_MODEL", "GEMINI_MODEL") or GEMINI_DEFAULT_MODEL,
		coords="grid1000",
	)


def _groq_provider() -> Optional[_Provider]:
	key = _env_first("GROQ_API_KEY")
	if not key:
		return None
	return _Provider(
		name="groq",
		client=AsyncOpenAI(api_key=key, base_url=_env_first("GROQ_BASE_URL") or GROQ_BASE_URL),
		model=_env_first("GROQ_AGENT_MODEL", "GROQ_VISION_MODEL") or GROQ_DEFAULT_MODEL,
	)


def _openai_provider() -> Optional[_Provider]:
	"""OpenAI, OpenRouter or any OpenAI-compatible URL."""
	api_key = _env_first("OPENAI_API_KEY", "OPENROUTER_API_KEY")
	if not api_key:
		return None
	base_url = _env_first("OPENAI_BASE_URL", "OPENROUTER_BASE_URL")
	# A sk-or-v1 key with no base URL is an OpenRouter key.
	if not base_url and api_key.startswith("sk-or-v1-"):
		base_url = "https://openrouter.ai/api/v1"
	openrouter = bool(base_url and "openrouter.ai" in base_url)

	headers = {
		header: value
		for header, value in (
			("HTTP-Referer", _env_first("OPENROUTER_SITE_URL")),
			("X-Title", _env_first("OPENROUTER_APP_NAME")),
		)
		if openrouter and value
	}
	return _Provider(
		name="openai",
		client=AsyncOpenAI(api_key=api_key, base_url=base_url, default_headers=headers or None),
		model=_env_first("TEZZY_AGENT_MODEL", "TEZZY_VISION_MODEL") or ("openai/gpt-4o" if openrouter else "gpt-4o"),
	)


_PROVIDER_FACTORIES: Dict[str, Callable[[], Optional[_Provider]]] = {
	"gemini": _gemini_provider,
	"groq": _groq_provider,
	"openai": _openai_provider,
}


def _build_providers() -> List[_Provider]:
	"""Providers with a key, in the order they are tried. The first is the main one.

	TEZZY_AGENT_PROVIDERS (e.g. "gemini,groq") sets the order. Gemini comes first by
	default: on apps without accessibility labels every tap is aimed from the
	screenshot, and Gemini aims within a few pixels where qwen on Groq misses by 150 px.
	"""
	order = [
		name.strip().lower()
		for name in (_env_first("TEZZY_AGENT_PROVIDERS") or "gemini,groq,openai").split(",")
		if name.strip()
	]
	providers = []
	for name in order:
		factory = _PROVIDER_FACTORIES.get(name)
		if factory is None:
			logger.warning("Unknown LLM provider %r in TEZZY_AGENT_PROVIDERS, ignored", name)
			continue
		provider = factory()
		if provider is not None:
			providers.append(provider)
	return providers


def _without_extra_content(messages: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
	"""The history without Gemini's per-call `extra_content`, for providers that reject unknown fields."""
	out = []
	for m in messages:
		calls = m.get("tool_calls")
		if calls and any("extra_content" in c for c in calls):
			m = {**m, "tool_calls": [{k: v for k, v in c.items() if k != "extra_content"} for c in calls]}
		out.append(m)
	return out


class LLMClient:
	def __init__(self) -> None:
		self._providers = _build_providers()
		if not self._providers:
			raise RuntimeError(
				"No LLM API key found. Set GEMINI_API_KEY, GROQ_API_KEY or OPENAI_API_KEY "
				"in apps/ai-engine/.env and restart the AI engine."
			)

	@property
	def agent_model(self) -> str:
		"""The main provider's model. It must read images: it sees every screenshot."""
		return self._providers[0].model

	async def chat_tools(
		self,
		messages: List[Dict[str, Any]],
		tools: List[Dict[str, Any]],
		tool_choice: Any = "required",
		*,
		temperature: float = 0.2,
		timeout_s: float = 120.0,
	) -> Dict[str, Any]:
		"""One tool-calling turn of the agent, tried on each provider until one answers.

		Any failure moves on to the next provider: quota (429), overload (503), a
		retired model (404), a timeout. Returns a plain dict so the agent session does
		not depend on the SDK's types:
		{"content": str | None, "tool_calls": [{"id", "name", "arguments", "extra_content"?}],
		 "usage": {...}, "model": str, "coords": "pixels" | "grid1000"}
		"""
		last_error: Optional[Exception] = None
		for index, provider in enumerate(self._providers):
			try:
				result = await self._call(provider, messages, tools, tool_choice, temperature, timeout_s)
				if index > 0:
					logger.info("LLM agent turn answered by fallback provider %s", provider.name)
				return result
			except Exception as e:  # noqa: BLE001 - any provider failure means try the next one
				last_error = e
				remaining = len(self._providers) - index - 1
				logger.warning(
					"LLM agent failed on %s (%s: %s)%s",
					provider.name,
					type(e).__name__,
					str(e)[:300],
					", trying the next provider" if remaining else ", no provider left",
				)
		assert last_error is not None
		raise last_error

	async def _call(
		self,
		provider: _Provider,
		messages: List[Dict[str, Any]],
		tools: List[Dict[str, Any]],
		tool_choice: Any,
		temperature: float,
		timeout_s: float,
	) -> Dict[str, Any]:
		sent = messages if provider.name == "gemini" else _without_extra_content(messages)
		if provider.coords == "grid1000":
			sent = [*sent, {"role": "system", "content": GRID_NOTE}]
		resp = await provider.client.chat.completions.create(
			model=provider.model,
			messages=sent,
			tools=tools,
			tool_choice=tool_choice,
			temperature=temperature,
			timeout=timeout_s,
		)
		if not resp.choices:
			raise ValueError("LLM returned no choices")
		msg = resp.choices[0].message
		usage = getattr(resp, "usage", None)
		return {
			"content": msg.content,
			"tool_calls": [
				{
					"id": c.id,
					"name": c.function.name,
					"arguments": c.function.arguments,
					# Gemini's thought signature: it must be sent back with this call
					# in the history, or Gemini rejects the next turn (HTTP 400).
					**({"extra_content": extra} if (extra := (c.model_extra or {}).get("extra_content")) else {}),
				}
				for c in (msg.tool_calls or [])
				if getattr(c, "function", None) is not None
			],
			"usage": {
				"prompt_tokens": getattr(usage, "prompt_tokens", 0) or 0,
				"completion_tokens": getattr(usage, "completion_tokens", 0) or 0,
			},
			"model": f"{provider.name}/{provider.model}",
			"coords": provider.coords,
		}
