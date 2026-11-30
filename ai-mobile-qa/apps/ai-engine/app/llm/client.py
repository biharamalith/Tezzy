import json
import logging
import os
from dataclasses import dataclass
from typing import Any, Awaitable, Callable, Dict, List, Optional, TypeVar

from openai import AsyncOpenAI

logger = logging.getLogger(__name__)

T = TypeVar("T")


def _env_first(*keys: str) -> Optional[str]:
	for key in keys:
		value = os.getenv(key)
		if value and value.strip():
			return value.strip()
	return None


GROQ_BASE_URL = "https://api.groq.com/openai/v1"
# Text-only calls (planner, critic, reports...).
GROQ_DEFAULT_MODEL = "openai/gpt-oss-120b"
# Screenshots and the agent loop: must accept images and tool calls.
GROQ_DEFAULT_VISION_MODEL = "qwen/qwen3.8-27b"

# Google's OpenAI-compatible endpoint for Gemini models.
GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai/"
# An alias Google keeps pointed at the current Flash-Lite model, so it does
# not break when a dated version is retired. Reads images and calls tools.
GEMINI_DEFAULT_MODEL = "gemini-flash-lite-latest"

# Sent last to a "grid1000" agent model. It overrides "device pixels" in the brief for tap_xy only.
GRID_NOTE = (
	"Coordinates for tap_xy: give x and y on a 0-1000 grid over the latest screenshot, "
	"not in device pixels. x=0 is the left edge and x=1000 the right edge; y=0 is the top "
	"and y=1000 the bottom. They are converted to device pixels for you."
)


@dataclass
class _Provider:
	"""One OpenAI-compatible endpoint with the models used for each kind of call."""

	name: str
	text_client: AsyncOpenAI
	text_model: str
	vision_client: AsyncOpenAI
	vision_model: str
	agent_model: str
	# How the agent model gives tap_xy positions: "pixels" (device pixels) or
	# "grid1000" (0-1000 over the screenshot, which Gemini is trained on; it lands
	# within a few pixels there and is far off when asked for pixels).
	coords: str = "pixels"


def _groq_provider() -> Optional[_Provider]:
	key = _env_first("GROQ_API_KEY")
	if not key:
		return None
	client = AsyncOpenAI(api_key=key, base_url=_env_first("GROQ_BASE_URL") or GROQ_BASE_URL)
	vision_model = _env_first("GROQ_VISION_MODEL") or GROQ_DEFAULT_VISION_MODEL
	return _Provider(
		name="groq",
		text_client=client,
		text_model=_env_first("GROQ_MODEL") or GROQ_DEFAULT_MODEL,
		vision_client=client,
		vision_model=vision_model,
		agent_model=_env_first("GROQ_AGENT_MODEL") or vision_model,
	)


def _gemini_provider() -> Optional[_Provider]:
	key = _env_first("GEMINI_API_KEY", "GOOGLE_API_KEY")
	if not key:
		return None
	client = AsyncOpenAI(api_key=key, base_url=_env_first("GEMINI_BASE_URL") or GEMINI_BASE_URL)
	model = _env_first("GEMINI_MODEL") or GEMINI_DEFAULT_MODEL
	vision_model = _env_first("GEMINI_VISION_MODEL") or model
	return _Provider(
		name="gemini",
		text_client=client,
		text_model=model,
		vision_client=client,
		vision_model=vision_model,
		agent_model=_env_first("GEMINI_AGENT_MODEL") or vision_model,
		coords="grid1000",
	)


def _openai_provider() -> Optional[_Provider]:
	"""OpenAI, OpenRouter or any OpenAI-compatible URL, configured by the original variables."""
	api_key = _env_first("OPENAI_API_KEY", "OPENROUTER_API_KEY")
	if not api_key:
		return None
	base_url = _env_first("OPENAI_BASE_URL", "OPENROUTER_BASE_URL")

	# Auto-wire OpenRouter URL when a sk-or-v1 style key is present and
	# no explicit base URL was configured.
	if not base_url and api_key.startswith("sk-or-v1-"):
		base_url = "https://openrouter.ai/api/v1"
	openrouter = bool(base_url and "openrouter.ai" in base_url)

	default_headers: Optional[Dict[str, str]] = None
	if openrouter:
		default_headers = {}
		site_url = _env_first("OPENROUTER_SITE_URL")
		app_name = _env_first("OPENROUTER_APP_NAME")
		if site_url:
			default_headers["HTTP-Referer"] = site_url
		if app_name:
			default_headers["X-Title"] = app_name
		default_headers = default_headers or None

	client = AsyncOpenAI(api_key=api_key, base_url=base_url, default_headers=default_headers)

	vision_base_url = _env_first("OPENAI_VISION_BASE_URL") or base_url
	vision_client = (
		client
		if vision_base_url == base_url and not _env_first("OPENAI_VISION_API_KEY")
		else AsyncOpenAI(
			api_key=_env_first("OPENAI_VISION_API_KEY") or api_key,
			base_url=vision_base_url,
			default_headers=default_headers if vision_base_url == base_url else None,
		)
	)
	vision_model = _env_first("TEZZY_VISION_MODEL") or ("openai/gpt-4o" if openrouter else "gpt-4o")
	return _Provider(
		name="openai",
		text_client=client,
		text_model=_env_first("TEZZY_LLM_MODEL") or "gpt-4.1-mini",
		vision_client=vision_client,
		vision_model=vision_model,
		agent_model=_env_first("TEZZY_AGENT_MODEL") or vision_model,
	)


_PROVIDER_FACTORIES: Dict[str, Callable[[], Optional[_Provider]]] = {
	"groq": _groq_provider,
	"gemini": _gemini_provider,
	"openai": _openai_provider,
}


def _build_providers(env_var: str, default_order: str) -> List[_Provider]:
	"""Providers in the order they are tried. The first is the main one.

	`env_var` (e.g. "groq,gemini") sets the order; by default every provider
	with a key is used, in `default_order`.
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


def _parse_json(content: Optional[str], what: str) -> Dict[str, Any]:
	if not content:
		raise ValueError(f"LLM returned empty {what}")
	try:
		return json.loads(content)
	except json.JSONDecodeError as e:
		raise ValueError(f"LLM did not return valid JSON ({what}): {e}\nRaw: {content}")


class LLMClient:
	def __init__(self, *, api_key: Optional[str] = None, model: Optional[str] = None) -> None:
		if api_key:
			os.environ.setdefault("OPENAI_API_KEY", api_key)
		# Text and screenshot calls.
		self._providers = _build_providers("TEZZY_LLM_PROVIDERS", "groq,gemini,openai")
		# The AI Agent's tool calls. Gemini first: on apps without accessibility
		# labels every tap is aimed from the screenshot, and Gemini aims within a
		# few pixels where qwen on Groq misses by 150 px.
		self._agent_providers = _build_providers("TEZZY_AGENT_PROVIDERS", "gemini,groq,openai")
		if not self._providers:
			raise RuntimeError(
				"No LLM API key found. Set GROQ_API_KEY, GEMINI_API_KEY or OPENAI_API_KEY "
				"in apps/ai-engine/.env and restart the AI engine."
			)
		# An explicit model name belongs to the main provider.
		self._model_override = model

	@property
	def _main(self) -> _Provider:
		return self._providers[0]

	async def _with_fallback(
		self,
		what: str,
		call: Callable[[_Provider], Awaitable[T]],
		providers: Optional[List[_Provider]] = None,
	) -> T:
		"""Run `call` on each provider in turn until one succeeds.

		Any failure moves on to the next provider: quota (429), overload (503),
		a retired model (404), a timeout, or a reply that is not valid JSON.
		"""
		providers = providers or self._providers
		last_error: Optional[Exception] = None
		for index, provider in enumerate(providers):
			try:
				result = await call(provider)
				if index > 0:
					logger.info("LLM %s answered by fallback provider %s", what, provider.name)
				return result
			except Exception as e:  # noqa: BLE001 - any provider failure means try the next one
				last_error = e
				remaining = len(providers) - index - 1
				logger.warning(
					"LLM %s failed on %s (%s: %s)%s",
					what,
					provider.name,
					type(e).__name__,
					str(e)[:300],
					", trying the next provider" if remaining else ", no provider left",
				)
		assert last_error is not None
		raise last_error

	async def chat_json_messages(
		self,
		*,
		system_prompt: str,
		user_messages: list[str],
		temperature: float = 0.0,
		model: Optional[str] = None,
		timeout_s: float = 60.0,
	) -> Dict[str, Any]:
		# OpenAI requires the literal word "json" somewhere in the messages when using
		# `response_format={"type": "json_object"}`. Some of our prompt templates only
		# mention "JSON" (uppercase), so we always prepend a minimal guard message that
		# contains lowercase "json" without mutating the templates.
		messages: list[dict[str, str]] = [
			{"role": "system", "content": "Respond with json only."},
			{"role": "system", "content": system_prompt},
			*[{"role": "user", "content": m} for m in user_messages],
		]
		explicit_model = model or self._model_override

		async def call(provider: _Provider) -> Dict[str, Any]:
			resp = await provider.text_client.chat.completions.create(
				model=(explicit_model if explicit_model and provider is self._main else provider.text_model),
				temperature=temperature,
				response_format={"type": "json_object"},
				timeout=timeout_s,
				messages=messages,
			)
			return _parse_json(resp.choices[0].message.content, "content")

		return await self._with_fallback("text", call)

	async def chat_json(
		self,
		*,
		system_prompt: str,
		user_prompt: str,
		temperature: float = 0.0,
		model: Optional[str] = None,
		timeout_s: float = 60.0,
	) -> Dict[str, Any]:
		return await self.chat_json_messages(
			system_prompt=system_prompt,
			user_messages=[user_prompt],
			temperature=temperature,
			model=model,
			timeout_s=timeout_s,
		)

	async def chat_vision_json(
		self,
		*,
		system_prompt: str,
		text_prompt: str,
		image_b64: str,
		temperature: float = 0.0,
		timeout_s: float = 90.0,
	) -> Dict[str, Any]:
		"""Send a screenshot + text prompt to each provider's vision model and return parsed JSON.

		`image_b64` must be a raw base64-encoded PNG/JPEG string (no data-URL prefix).
		"""
		messages: List[dict] = [
			{"role": "system", "content": "Respond with json only."},
			{"role": "system", "content": system_prompt},
			{
				"role": "user",
				"content": [
					{
						"type": "image_url",
						"image_url": {
							"url": f"data:image/png;base64,{image_b64}",
							"detail": "high",
						},
					},
					{"type": "text", "text": text_prompt},
				],
			},
		]

		async def call(provider: _Provider) -> Dict[str, Any]:
			resp = await provider.vision_client.chat.completions.create(
				model=provider.vision_model,
				temperature=temperature,
				response_format={"type": "json_object"},
				timeout=timeout_s,
				messages=messages,
			)
			return _parse_json(resp.choices[0].message.content, "vision response")

		return await self._with_fallback("vision", call)

	@property
	def agent_model(self) -> str:
		"""The main model of the single-agent loop. It must read images: it sees every screenshot."""
		return self._agent_providers[0].agent_model

	async def chat_tools(
		self,
		messages: List[Dict[str, Any]],
		tools: List[Dict[str, Any]],
		tool_choice: Any = "required",
		*,
		temperature: float = 0.2,
		timeout_s: float = 120.0,
	) -> Dict[str, Any]:
		"""One tool-calling turn of the agent, on each provider's vision-capable model.

		Returns a plain dict so the agent session does not depend on the SDK's types:
		{"content": str | None, "tool_calls": [{"id", "name", "arguments"}], "usage": {...},
		 "model": str, "coords": "pixels" | "grid1000"}
		"""

		async def call(provider: _Provider) -> Dict[str, Any]:
			sent = messages if provider.name == "gemini" else _without_extra_content(messages)
			if provider.coords == "grid1000":
				sent = [*sent, {"role": "system", "content": GRID_NOTE}]
			resp = await provider.vision_client.chat.completions.create(
				model=provider.agent_model,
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
				"model": f"{provider.name}/{provider.agent_model}",
				"coords": provider.coords,
			}

		return await self._with_fallback("agent", call, self._agent_providers)
