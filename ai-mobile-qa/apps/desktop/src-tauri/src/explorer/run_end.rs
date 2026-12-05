//! Why an agent run ended, in words a tester can act on (roadmap 1.13).
//!
//! Every run ends with a code, a title and, when there is something to do, advice.
//! AI provider failures come from the engine already worded (`{"detail": {code, title,
//! advice}}`, never the provider's raw message); the other endings are described here.

use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct EndInfo {
	/// finished, budget, stopped, session_lost, engine_unreachable, unknown_run,
	/// engine_error, no_api_key, model_<kind> (rate_limit, quota, no_credit, auth...) or error.
	pub code: String,
	pub title: String,
	pub advice: Option<String>,
}

fn info(code: &str, title: &str, advice: Option<&str>) -> EndInfo {
	EndInfo { code: code.into(), title: title.into(), advice: advice.map(str::to_string) }
}

/// The endings decided on this side (the engine words its own failures).
pub fn describe(code: &str) -> EndInfo {
	match code {
		"finished" => info(code, "The agent finished its test", None),
		"budget" => info(code, "The action budget was used up",
			Some("Raise the action budget to let the agent go further.")),
		"stopped" => info(code, "Stopped by you", None),
		"session_lost" => info(code, "Lost the connection to the phone",
			Some("Check the USB cable and that the phone is unlocked, then run again. If the cable keeps dropping, \
			      use wireless debugging (adb pair).")),
		"engine_unreachable" => info(code, "The AI engine stopped responding",
			Some("Close Tezzy completely and open it again, then run again.")),
		_ => info("error", "The run stopped on an error", Some("See the System Log tab for details, and run again.")),
	}
}

/// The engine's worded failure inside an error such as
/// `AI engine error [502] http://...: {"detail": {"code": ..., "title": ..., "advice": ...}}`.
pub fn engine_detail(err: &str) -> Option<EndInfo> {
	let body: Value = serde_json::from_str(&err[err.find('{')?..]).ok()?;
	let d = body.get("detail")?;
	let field = |k: &str| d.get(k).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty());
	Some(EndInfo {
		code: field("code")?.to_string(),
		title: field("title")?.to_string(),
		advice: field("advice").map(str::to_string),
	})
}

/// The request never reached the engine (it is not running, or crashed).
pub fn is_engine_unreachable(err: &str) -> bool {
	let e = err.to_lowercase();
	e.contains("ai engine request failed") || e.contains("ai engine is unreachable") || e.contains("ai engine did not become ready")
}

/// How a failed engine call ends a run: the engine's own wording, else what we can tell.
pub fn from_engine_error(err: &str) -> EndInfo {
	engine_detail(err).unwrap_or_else(|| describe(if is_engine_unreachable(err) { "engine_unreachable" } else { "error" }))
}

/// Failures that will not go away by trying the same step again in two seconds.
pub fn is_lasting(code: &str) -> bool {
	matches!(
		code,
		"model_auth" | "model_no_credit" | "model_quota" | "model_model_not_found" | "model_too_long" | "model_bad_request"
			| "no_api_key" | "unknown_run"
	)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn reads_the_engines_worded_failure() {
		let err = r#"AI engine error [502] http://127.0.0.1:8010/v1/agent/step: {"detail":{"code":"model_quota","title":"Gemini has used up its quota","advice":"Wait for the quota to reset.","providers":[]}}"#;
		let end = from_engine_error(err);
		assert_eq!(end.code, "model_quota");
		assert_eq!(end.title, "Gemini has used up its quota");
		assert_eq!(end.advice.as_deref(), Some("Wait for the quota to reset."));
		assert!(is_lasting(&end.code));
	}

	#[test]
	fn other_failures_are_described_here() {
		assert_eq!(from_engine_error("AI engine request failed: error sending request").code, "engine_unreachable");
		assert_eq!(from_engine_error("AI engine error [500] x: Internal Server Error").code, "error");
		assert_eq!(from_engine_error(r#"AI engine error [500] x: {"detail":"old plain text"}"#).code, "error");
		assert!(describe("budget").advice.is_some() && describe("finished").advice.is_none());
		assert!(!is_lasting("model_rate_limit") && !is_lasting("engine_error"));
	}
}
