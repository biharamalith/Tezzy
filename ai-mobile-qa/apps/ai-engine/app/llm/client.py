"""The AI Agent's model client: one tool-calling turn, tried on each provider in turn."""

import logging
import os
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional, Tuple

from openai import AsyncOpenAI

from app.llm.errors import ModelCallFailed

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
# Text-only work (reading an SRS): a strong reasoning model. It splits combined requirements
# and tells server-side ones apart, where Flash-Lite does neither.
GROQ_TEXT_MODEL = "openai/gpt-oss-120b"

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
	# The model for text-only work (no screenshots), e.g. reading an SRS.
	text_model: str = ""


# Each factory reads its key from the environment, unless one is given (the
# Settings screen's "Test key" passes the key the user typed).

def _gemini_provider(key: Optional[str] = None) -> Optional[_Provider]:
	key = key or _env_first("GEMINI_API_KEY", "GOOGLE_API_KEY")
	if not key:
		return None
	return _Provider(
		name="gemini",
		client=AsyncOpenAI(api_key=key, base_url=_env_first("GEMINI_BASE_URL") or GEMINI_BASE_URL),
		model=_env_first("GEMINI_AGENT_MODEL", "GEMINI_MODEL") or GEMINI_DEFAULT_MODEL,
		coords="grid1000",
		text_model=_env_first("GEMINI_TEXT_MODEL", "GEMINI_MODEL") or GEMINI_DEFAULT_MODEL,
	)


def _groq_provider(key: Optional[str] = None) -> Optional[_Provider]:
	key = key or _env_first("GROQ_API_KEY")
	if not key:
		return None
	return _Provider(
		name="groq",
		client=AsyncOpenAI(api_key=key, base_url=_env_first("GROQ_BASE_URL") or GROQ_BASE_URL),
		model=_env_first("GROQ_AGENT_MODEL", "GROQ_VISION_MODEL") or GROQ_DEFAULT_MODEL,
		text_model=_env_first("GROQ_TEXT_MODEL") or GROQ_TEXT_MODEL,
	)


def _openai_provider(key: Optional[str] = None, base_url: Optional[str] = None) -> Optional[_Provider]:
	"""OpenAI, OpenRouter or any OpenAI-compatible URL."""
	api_key = key or _env_first("OPENAI_API_KEY", "OPENROUTER_API_KEY")
	if not api_key:
		return None
	base_url = base_url or _env_first("OPENAI_BASE_URL", "OPENROUTER_BASE_URL")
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
		text_model=_env_first("TEZZY_TEXT_MODEL") or ("openai/gpt-4o" if openrouter else "gpt-4o"),
	)


_PROVIDER_FACTORIES: Dict[str, Callable[[], Optional[_Provider]]] = {
	"gemini": _gemini_provider,
	"groq": _groq_provider,
	"openai": _openai_provider,
}

PROVIDER_NAMES = tuple(_PROVIDER_FACTORIES)


def provider_with_key(name: str, key: str, base_url: Optional[str] = None) -> _Provider:
	"""The provider `name` with the given key instead of the one in the environment.

	The model is the one the agent would use. `base_url` applies to "openai" only
	(OpenRouter or any OpenAI-compatible server).
	"""
	if name == "openai":
		provider = _openai_provider(key, base_url)
	elif name in _PROVIDER_FACTORIES:
		provider = _PROVIDER_FACTORIES[name](key)
	else:
		raise ValueError(f"unknown provider {name!r}")
	if provider is None:
		raise ValueError("empty key")
	return provider


def _build_providers(env_var: str = "TEZZY_AGENT_PROVIDERS", default_order: str = "gemini,groq,openai") -> List[_Provider]:
	"""Providers with a key, in the order they are tried. The first is the main one.

	TEZZY_AGENT_PROVIDERS (e.g. "gemini,groq") sets the agent's order. Gemini comes first by
	default: on apps without accessibility labels every tap is aimed from the
	screenshot, and Gemini aims within a few pixels where qwen on Groq misses by 150 px.
	TEZZY_TEXT_PROVIDERS sets the order for text-only work (Groq first).
	"""
	order = [
		name.strip().lower()
		for name in (_env_first(env_var) or default_order).split(",")
		if name.strip()
	]
	providers = []
	for name in order:
		factory = _PROVIDER_FACTORIES.get(name)
		if factory is None:
			logger.warning("Unknown LLM provider %r in %s, ignored", name, env_var)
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
		self._text_providers = _build_providers("TEZZY_TEXT_PROVIDERS", "groq,gemini,openai")
		if not self._providers:
			raise RuntimeError(
				"No LLM API key found. Set GEMINI_API_KEY, GROQ_API_KEY or OPENAI_API_KEY "
				"in apps/ai-engine/.env and restart the AI engine."
			)

	@property
	def agent_model(self) -> str:
		"""The main provider's model. It must read images: it sees every screenshot."""
		return self._providers[0].model

	@property
	def text_model(self) -> str:
		"""The main model for text-only work (reading an SRS)."""
		return self._text_providers[0].text_model

	async def chat_text_tools(
		self,
		messages: List[Dict[str, Any]],
		tools: List[Dict[str, Any]],
		tool_choice: Any = "required",
	) -> Dict[str, Any]:
		"""A tool call on the text models (no screenshots): Groq's reasoning model first."""
		return await self.chat_tools(messages, tools, tool_choice, temperature=0.1, timeout_s=180.0, text=True)

	async def chat_tools(
		self,
		messages: List[Dict[str, Any]],
		tools: List[Dict[str, Any]],
		tool_choice: Any = "required",
		*,
		temperature: float = 0.2,
		timeout_s: float = 120.0,
		text: bool = False,
	) -> Dict[str, Any]:
		"""One tool-calling turn of the agent, tried on each provider until one answers.

		Any failure moves on to the next provider: quota (429), overload (503), a
		retired model (404), a timeout. Returns a plain dict so the agent session does
		not depend on the SDK's types:
		{"content": str | None, "tool_calls": [{"id", "name", "arguments", "extra_content"?}],
		 "usage": {...}, "model": str, "coords": "pixels" | "grid1000"}
		"""
		providers = self._text_providers if text else self._providers
		errors: List[Tuple[str, BaseException]] = []
		for index, provider in enumerate(providers):
			try:
				result = await self._call(provider, messages, tools, tool_choice, temperature, timeout_s, text)
				if index > 0:
					logger.info("LLM agent turn answered by fallback provider %s", provider.name)
				return result
			except Exception as e:  # noqa: BLE001 - any provider failure means try the next one
				errors.append((provider.name, e))
				remaining = len(providers) - index - 1
				logger.warning(
					"LLM agent failed on %s (%s: %s)%s",
					provider.name,
					type(e).__name__,
					str(e)[:300],
					", trying the next provider" if remaining else ", no provider left",
				)
		raise ModelCallFailed(errors)

	async def _call(
		self,
		provider: _Provider,
		messages: List[Dict[str, Any]],
		tools: List[Dict[str, Any]],
		tool_choice: Any,
		temperature: float,
		timeout_s: float,
		text: bool = False,
	) -> Dict[str, Any]:
		sent = messages if provider.name == "gemini" else _without_extra_content(messages)
		if provider.coords == "grid1000" and not text:
			sent = [*sent, {"role": "system", "content": GRID_NOTE}]
		model = provider.text_model if text else provider.model
		resp = await provider.client.chat.completions.create(
			model=model,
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
			"model": f"{provider.name}/{model}",
			"coords": provider.coords,
		}
