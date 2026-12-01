//! SRS requirement testing: send the app's SRS document to the AI engine, get its requirements back.

use std::path::Path;

use base64::Engine as _;
use serde_json::{json, Value};
use tauri::AppHandle;

use crate::commands::ai_engine::post_json_with_start;
use crate::core::events::{emit_log, LogLevel};
use crate::drivers::ai_engine_server::ensure_ai_engine_running;

const MAX_DOCUMENT_BYTES: u64 = 20 * 1024 * 1024;
const SUPPORTED: [&str; 5] = ["pdf", "docx", "md", "markdown", "txt"];

/// Reads the SRS at `path` and returns the engine's answer:
/// `{ requirements: [...], document_chars, truncated, model }`.
#[tauri::command]
pub async fn extract_requirements(app: AppHandle, path: String, app_name: Option<String>) -> Result<Value, String> {
	let file = Path::new(&path);
	let ext = file
		.extension()
		.and_then(|e| e.to_str())
		.map(|e| e.to_ascii_lowercase())
		.unwrap_or_default();
	if !SUPPORTED.contains(&ext.as_str()) {
		return Err("Choose a PDF, Word (.docx), Markdown or text file.".to_string());
	}
	let size = std::fs::metadata(file).map_err(|e| format!("Cannot open the document: {}", e))?.len();
	if size > MAX_DOCUMENT_BYTES {
		return Err(format!("The document is {} MB; the limit is 20 MB.", size / (1024 * 1024)));
	}
	let bytes = std::fs::read(file).map_err(|e| format!("Cannot read the document: {}", e))?;
	let filename = file.file_name().and_then(|n| n.to_str()).unwrap_or("srs").to_string();

	emit_log(&app, LogLevel::Info, format!("[requirements] Reading {} ({} KB)...", filename, size / 1024)).ok();
	ensure_ai_engine_running(&app).await?;

	let body = json!({
		"filename": filename,
		"content_b64": base64::engine::general_purpose::STANDARD.encode(&bytes),
		"app_name": app_name.filter(|n| !n.trim().is_empty()),
	});
	let result = post_json_with_start(&app, "/requirements/extract", &body).await;
	match &result {
		Ok(v) => {
			let count = v.get("requirements").and_then(Value::as_array).map_or(0, |r| r.len());
			emit_log(&app, LogLevel::Info, format!("[requirements] {} requirements found in {}", count, filename)).ok();
		}
		Err(e) => {
			emit_log(&app, LogLevel::Error, format!("[requirements] {}", e)).ok();
		}
	}
	result.map_err(|e| friendly_error(&e))
}

/// The engine's error code, as a sentence for the user.
fn friendly_error(e: &str) -> String {
	if let Some(rest) = e.split("bad_document: ").nth(1) {
		return rest.trim_end_matches(|c| c == '"' || c == '}').to_string();
	}
	if let Some(rest) = e.split("extract_failed: ").nth(1) {
		return rest.trim_end_matches(|c| c == '"' || c == '}').to_string();
	}
	if e.contains("no_model") {
		return "No AI model is configured: add an API key to apps/ai-engine/.env.".to_string();
	}
	if e.contains("model_call_failed") {
		return "The AI model could not read the document (quota or network). See the System Log and try again.".to_string();
	}
	e.to_string()
}
