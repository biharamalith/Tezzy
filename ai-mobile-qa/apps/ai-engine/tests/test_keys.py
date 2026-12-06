"""Testing an API key typed in Settings (10.6), with a scripted provider (no network)."""
import logging

import pytest
from fastapi.testclient import TestClient

from app.api import keys as keys_api
from app.llm.client import provider_with_key
from app.main import create_app

KEY = "sk-test-SECRET-1234567890"


class ProviderError(Exception):
	"""Stands in for an openai.APIStatusError: classify() reads status_code."""

	def __init__(self, status_code: int, message: str):
		super().__init__(message)
		self.status_code = status_code


def answers(error=None):
	async def call(provider, model):
		call.seen = (provider, model)
		if error is not None:
			raise error
	return call


@pytest.fixture
def client():
	yield TestClient(create_app())
	keys_api._call_override = None


def test_a_working_key_reports_the_model(client):
	keys_api._call_override = answers()
	r = client.post("/v1/keys/test", json={"provider": "groq", "api_key": f"  {KEY}\n"})
	assert r.status_code == 200
	body = r.json()
	assert body["ok"] is True and body["provider"] == "groq" and body["model"]
	assert body["code"] == "" and body["latency_ms"] >= 0
	provider, model = keys_api._call_override.seen
	assert provider.client.api_key == KEY  # trimmed, and this key, not the .env one
	assert model == provider.model


def test_a_refused_key_says_what_to_check_and_never_echoes_it(client, caplog):
	keys_api._call_override = answers(ProviderError(401, f"Incorrect API key provided: {KEY}"))
	with caplog.at_level(logging.DEBUG):
		r = client.post("/v1/keys/test", json={"provider": "gemini", "api_key": KEY})
	body = r.json()
	assert body["ok"] is False and body["code"] == "auth"
	assert body["title"] == "Gemini refused the API key"
	assert ".env" not in body["advice"]
	assert KEY not in r.text
	assert KEY not in caplog.text


@pytest.mark.parametrize("status,message,code", [
	(429, "You exceeded your current quota, per day limit", "quota"),
	(429, "Too many requests", "rate_limit"),
	(404, "model not found", "model_not_found"),
	(503, "overloaded", "overloaded"),
])
def test_each_failure_gets_its_own_code(client, status, message, code):
	keys_api._call_override = answers(ProviderError(status, message))
	body = client.post("/v1/keys/test", json={"provider": "openai", "api_key": KEY}).json()
	assert body["ok"] is False and body["code"] == code and body["advice"]


def test_openrouter_keys_and_base_urls(client, monkeypatch):
	# The developer's own .env may set these; the test is about the typed values.
	for name in ("OPENAI_BASE_URL", "OPENROUTER_BASE_URL"):
		monkeypatch.delenv(name, raising=False)
	keys_api._call_override = answers()
	client.post("/v1/keys/test", json={"provider": "openai", "api_key": "sk-or-v1-abc"})
	provider, _ = keys_api._call_override.seen
	assert "openrouter.ai" in str(provider.client.base_url)

	client.post("/v1/keys/test", json={"provider": "openai", "api_key": KEY, "base_url": "http://localhost:11434/v1"})
	provider, _ = keys_api._call_override.seen
	assert str(provider.client.base_url).startswith("http://localhost:11434/v1")


def test_the_base_url_is_ignored_for_gemini_and_groq(client):
	keys_api._call_override = answers()
	client.post("/v1/keys/test", json={"provider": "groq", "api_key": KEY, "base_url": "https://evil.example/v1"})
	provider, _ = keys_api._call_override.seen
	assert "api.groq.com" in str(provider.client.base_url)


@pytest.mark.parametrize("payload", [
	{"provider": "anthropic", "api_key": KEY},
	{"provider": "groq", "api_key": "   "},
	{"provider": "groq", "api_key": "two words"},
	{"provider": "openai", "api_key": KEY, "base_url": "file:///etc/passwd"},
])
def test_bad_input_is_refused_before_any_call(client, payload):
	keys_api._call_override = answers()
	r = client.post("/v1/keys/test", json=payload)
	assert r.status_code == 422
	assert not hasattr(keys_api._call_override, "seen")


def test_the_env_key_is_not_used_or_changed(monkeypatch):
	monkeypatch.setenv("GROQ_API_KEY", "env-key")
	assert provider_with_key("groq", "typed-key").client.api_key == "typed-key"
	import os
	assert os.environ["GROQ_API_KEY"] == "env-key"
