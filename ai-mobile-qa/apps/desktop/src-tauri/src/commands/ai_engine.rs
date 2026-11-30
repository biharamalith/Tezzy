use serde_json::Value;
use tauri::AppHandle;

use crate::core::events::{emit_log, LogLevel};
use crate::drivers::ai_engine_server::ensure_ai_engine_running;

fn ai_engine_base_url() -> String {
	let raw = std::env::var("TEZZY_AI_ENGINE_URL")
		.unwrap_or_else(|_| "http://127.0.0.1:8010/v1".to_string());
	raw.trim_end_matches('/').to_string()
}

fn is_connection_refused(err: &str) -> bool {
	let err = err.to_lowercase();
	err.contains("connection refused")
		|| err.contains("actively refused")
		|| err.contains("error trying to connect")
		|| err.contains("failed to connect")
}

async fn post_json_once(path: &str, payload: &Value) -> Result<Value, String> {
	let base = ai_engine_base_url();
	let url = format!("{}{}", base, path);

	let client = reqwest::Client::new();
	let resp = client
		.post(&url)
		.json(payload)
		.send()
		.await
		.map_err(|e| format!("AI engine request failed: {}", e))?;

	let status = resp.status();
	let text = resp.text().await.unwrap_or_default();

	if !status.is_success() {
		return Err(format!(
			"AI engine error [{}] {}: {}",
			status.as_u16(),
			url,
			text
		));
	}

	serde_json::from_str::<Value>(&text)
		.map_err(|e| format!("AI engine returned non-JSON: {}\nRaw: {}", e, text))
}

pub(crate) async fn post_json_with_start(app: &AppHandle, path: &str, payload: &Value) -> Result<Value, String> {
	match post_json_once(path, payload).await {
		Ok(value) => Ok(value),
		Err(err) if is_connection_refused(&err) => {
			emit_log(app, LogLevel::Warn, format!("[ai-engine] {} - attempting local restart", err)).ok();
			ensure_ai_engine_running(app).await?;
			post_json_once(path, payload).await
		}
		Err(err) => Err(err),
	}
}
