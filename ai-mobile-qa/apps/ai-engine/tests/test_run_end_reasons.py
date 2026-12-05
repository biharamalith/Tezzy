"""Why a run stopped (1.13): provider errors become a code, a title and advice, never raw text."""
import httpx
import openai
import pytest
from fastapi.testclient import TestClient

from app.api import agent as agent_api
from app.llm.errors import ModelCallFailed, classify, describe
from app.main import create_app
from tests.test_agent_loop import LOGIN, start

REQ = httpx.Request("POST", "https://api.example.com/v1/chat/completions")


def api_error(status: int, message: str) -> openai.APIStatusError:
	resp = httpx.Response(status, request=REQ, json={"error": {"message": message}})
	cls = {401: openai.AuthenticationError, 404: openai.NotFoundError, 429: openai.RateLimitError,
		   400: openai.BadRequestError}.get(status, openai.APIStatusError)
	return cls(message, response=resp, body=None)


@pytest.mark.parametrize("exc, code", [
	(api_error(429, "Rate limit reached for requests"), "rate_limit"),
	(api_error(429, "You exceeded your current quota, please check your plan. RESOURCE_EXHAUSTED"), "quota"),
	(api_error(429, "insufficient_quota: You exceeded your current quota"), "no_credit"),
	(api_error(402, "This request requires more credits"), "no_credit"),
	(api_error(401, "Incorrect API key provided: sk-abc"), "auth"),
	(api_error(404, "The model `gpt-9` does not exist"), "model_not_found"),
	(api_error(503, "The model is overloaded"), "overloaded"),
	(api_error(400, "This model's maximum context length is 128000 tokens"), "too_long"),
	(api_error(400, "Invalid value for tool_choice"), "bad_request"),
	(openai.APITimeoutError(request=REQ), "timeout"),
	(openai.APIConnectionError(request=REQ), "network"),
	(ValueError("something odd"), "unknown"),
])
def test_each_provider_error_gets_a_code(exc, code):
	assert classify(exc) == code


def test_one_title_and_the_most_useful_advice():
	same = describe([("gemini", api_error(429, "Rate limit")), ("groq", api_error(429, "Rate limit"))])
	assert same["code"] == "model_rate_limit"
	assert same["title"] == "Every AI provider is rate-limited (too many requests) (gemini, groq)"
	mixed = describe([("gemini", api_error(429, "Rate limit")), ("groq", api_error(401, "bad key sk-zzz"))])
	assert mixed["code"] == "model_auth"  # a bad key is the thing to fix first
	assert "gemini is rate-limited" in mixed["title"] and "groq refused the API key" in mixed["title"]
	assert "apps/ai-engine/.env" in mixed["advice"]
	assert "sk-zzz" not in str(mixed)


@pytest.fixture
def client():
	yield TestClient(create_app())
	agent_api._completion_override = None
	agent_api._sessions.clear()


def test_a_failed_step_says_why_without_the_raw_error(client):
	async def quota_gone(messages, tools, tool_choice):
		raise ModelCallFailed([("gemini", api_error(429, "quota exceeded for key AIzaSECRET, RESOURCE_EXHAUSTED"))])
	run_id = start(client, quota_gone)
	r = client.post("/v1/agent/step", json={"run_id": run_id, "step": 1, "elements": LOGIN})
	assert r.status_code == 502
	detail = r.json()["detail"]
	assert detail["code"] == "model_quota" and detail["title"].startswith("Gemini has used up its quota")
	assert "AIzaSECRET" not in r.text


def test_an_unknown_run_says_the_engine_restarted(client):
	r = client.post("/v1/agent/step", json={"run_id": "agent-gone", "step": 1})
	assert r.status_code == 404 and r.json()["detail"]["code"] == "unknown_run"
