//! Settings → AI provider keys: check that a key the user typed works (roadmap 10.6).
//!
//! The key goes to the AI engine for one test call and is not stored. Runs still
//! read their keys from apps/ai-engine/.env.

use serde_json::{json, Value};
use tauri::AppHandle;

use crate::commands::ai_engine::post_json_with_start;
use crate::core::events::{emit_log, LogLevel};
use crate::drivers::ai_engine_server::ensure_ai_engine_running;

const PROVIDERS: [&str; 3] = ["gemini", "groq", "openai"];

/// Returns the engine's answer: `{ ok, provider, model, code, title, advice, latency_ms }`.
#[tauri::command]
pub async fn test_api_key(app: AppHandle, provider: String, api_key: String, base_url: Option<String>) -> Result<Value, String> {
	if !PROVIDERS.contains(&provider.as_str()) {
		return Err(format!("Unknown provider: {}", provider));
	}
	let key = api_key.trim();
	if key.is_empty() {
		return Err("Enter a key first.".to_string());
	}
	if key.chars().any(char::is_whitespace) {
		return Err("The key has a space in it: copy it again, as one word.".to_string());
	}

	ensure_ai_engine_running(&app).await?;
	let body = json!({
		"provider": provider,
		"api_key": key,
		"base_url": base_url.map(|u| u.trim().to_string()).filter(|u| !u.is_empty()),
	});
	// Never log the request or the engine's raw error: both can hold the key.
	match post_json_with_start(&app, "/keys/test", &body).await {
		Ok(v) => {
			let ok = v.get("ok").and_then(Value::as_bool).unwrap_or(false);
			let code = v.get("code").and_then(Value::as_str).unwrap_or("");
			let line = if ok { "the key works".to_string() } else { format!("the key failed ({})", code) };
			emit_log(&app, LogLevel::Info, format!("[keys] {}: {}", provider, line)).ok();
			Ok(v)
		}
		Err(e) if e.contains("[422]") => {
			Err("Check the key (one word, no spaces) and the base URL (it must start with https:// or http://).".to_string())
		}
		Err(_) => {
			emit_log(&app, LogLevel::Error, format!("[keys] {}: the AI engine could not test the key", provider)).ok();
			Err("The AI engine could not test the key. Check that it is running (System Log), then try again.".to_string())
		}
	}
}
