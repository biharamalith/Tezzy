//! Past AI agent runs: list them, and group the issues of several runs into distinct bugs
//! (roadmap 4.4). Runs live in `<app data>/agent-runs/<run id>/`; combined summaries go to
//! `<app data>/agent-runs/summaries/`.

use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::AppHandle;

use crate::commands::ai_engine::post_json_with_start;
use crate::drivers::ai_engine_server::ensure_ai_engine_running;

const MAX_RUNS_TO_GROUP: usize = 50;

#[derive(Debug, Clone, Serialize)]
pub struct RunSummary {
	pub run_id: String,
	pub dir: String,
	pub app_name: String,
	pub persona_label: String,
	pub goal: String,
	pub score: Option<i64>,
	pub findings: u32,
	pub actions: u32,
	pub model: String,
	/// When the run folder last changed, in ms since 1970 (the UI shows it in local time).
	pub modified_ms: u64,
	pub has_report: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct GroupedRuns {
	/// The engine's groups: title, severity, category, runs, members.
	pub groups: Value,
	/// "model", "title" (identical titles only: no model) or "none" (nothing to group).
	pub grouped_by: String,
	pub model: String,
	pub note: String,
	pub summary_path: Option<String>,
	pub runs: Vec<RunSummary>,
}

fn runs_dir(app: &AppHandle) -> PathBuf {
	app.path_resolver()
		.app_local_data_dir()
		.unwrap_or_else(|| PathBuf::from("reports"))
		.join("agent-runs")
}

/// Run ids become paths: letters, digits, dashes and underscores only.
fn is_safe_name(id: &str) -> bool {
	!id.is_empty() && id.len() <= 80 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn str_at<'a>(v: &'a Value, key: &str) -> &'a str {
	v.get(key).and_then(Value::as_str).unwrap_or("")
}

/// "- **Persona:** text" from an older report.md, which did not save it in findings.json.
fn report_field(report_md: &str, name: &str) -> String {
	let prefix = format!("- **{}:** ", name);
	report_md
		.lines()
		.find_map(|l| l.strip_prefix(&prefix))
		.map(|v| v.trim().to_string())
		.unwrap_or_default()
}

/// A short name for an older run's persona, which was saved only as a description:
/// its first sentence, cut at a word boundary to about 40 characters.
fn short_label(persona: &str) -> String {
	let first = persona.split(['.', '\n']).next().unwrap_or("").trim();
	if first.is_empty() {
		return "Default persona".to_string();
	}
	if first.chars().count() <= 40 {
		return first.to_string();
	}
	let cut: String = first.chars().take(40).collect();
	let at_word = cut.rsplit_once(' ').map_or(cut.as_str(), |(head, _)| head);
	format!("{}...", at_word.trim_end_matches([',', ';', ' ']))
}

/// "agent-2026-11-30_18-20-57" -> "2026-11-30 18:20". Older runs have random ids: "".
fn date_from_id(id: &str) -> String {
	let rest = id.strip_prefix("agent-").unwrap_or("");
	let b = rest.as_bytes();
	if rest.len() >= 16 && b[4] == b'-' && b[7] == b'-' && b[10] == b'_' && b[13] == b'-' {
		format!("{} {}:{}", &rest[..10], &rest[11..13], &rest[14..16])
	} else {
		String::new()
	}
}

fn summarize(dir: &Path) -> Option<(RunSummary, Value)> {
	let run_id = dir.file_name()?.to_string_lossy().to_string();
	if !is_safe_name(&run_id) {
		return None;
	}
	let data: Value = serde_json::from_str(&std::fs::read_to_string(dir.join("findings.json")).ok()?).ok()?;
	let report_md = std::fs::read_to_string(dir.join("report.md")).unwrap_or_default();
	let pick = |key: &str, md_name: &str| {
		let v = str_at(&data, key);
		if v.is_empty() { report_field(&report_md, md_name) } else { v.to_string() }
	};
	let persona = pick("persona", "Persona");
	let mut persona_label = str_at(&data, "persona_label").to_string();
	if persona_label.is_empty() {
		persona_label = short_label(&persona);
	}
	let modified_ms = std::fs::metadata(dir.join("findings.json"))
		.and_then(|m| m.modified())
		.ok()
		.and_then(|t| t.duration_since(UNIX_EPOCH).ok())
		.map_or(0, |d| d.as_millis() as u64);
	let summary = RunSummary {
		run_id,
		dir: dir.to_string_lossy().to_string(),
		app_name: pick("app_name", "App"),
		persona_label,
		goal: pick("goal", "Goal"),
		score: data.get("final").and_then(|f| f.get("score")).and_then(Value::as_i64),
		findings: data.get("findings").and_then(Value::as_array).map_or(0, |f| f.len() as u32),
		actions: data.get("actions_taken").and_then(Value::as_u64).unwrap_or(0) as u32,
		model: str_at(&data, "model").to_string(),
		modified_ms,
		has_report: !report_md.is_empty(),
	};
	Some((summary, data))
}

/// Every finished run (one with findings.json), newest first.
#[tauri::command]
pub fn list_agent_runs(app: AppHandle) -> Result<Vec<RunSummary>, String> {
	let dir = runs_dir(&app);
	let Ok(entries) = std::fs::read_dir(&dir) else {
		return Ok(Vec::new()); // no run yet
	};
	let mut runs: Vec<RunSummary> = entries
		.filter_map(Result::ok)
		.map(|e| e.path())
		.filter(|p| p.is_dir())
		.filter_map(|p| summarize(&p).map(|(s, _)| s))
		.collect();
	runs.sort_by(|a, b| b.modified_ms.cmp(&a.modified_ms));
	Ok(runs)
}

/// Groups the issues of the chosen runs into distinct bugs and saves a combined summary.
/// `name` (the UI's local date and time) names the summary file.
#[tauri::command]
pub async fn group_agent_runs(app: AppHandle, run_ids: Vec<String>, name: Option<String>) -> Result<GroupedRuns, String> {
	if run_ids.is_empty() {
		return Err("Choose at least one run.".to_string());
	}
	if run_ids.len() > MAX_RUNS_TO_GROUP {
		return Err(format!("Choose at most {} runs.", MAX_RUNS_TO_GROUP));
	}
	let base = runs_dir(&app);
	let mut runs = Vec::new();
	let mut runs_payload = Vec::new();
	let mut findings_payload = Vec::new();
	for id in &run_ids {
		if !is_safe_name(id) {
			return Err(format!("Invalid run id: {}", id));
		}
		let (summary, data) = summarize(&base.join(id)).ok_or_else(|| format!("Run {} has no findings.json", id))?;
		runs_payload.push(json!({
			"run_id": summary.run_id,
			"app_name": summary.app_name,
			"persona_label": summary.persona_label,
			"score": summary.score,
			"date": date_from_id(&summary.run_id),
		}));
		for f in data.get("findings").and_then(Value::as_array).into_iter().flatten() {
			findings_payload.push(json!({
				"run_id": summary.run_id,
				"finding_id": f.get("id").and_then(Value::as_i64).unwrap_or(0),
				"title": str_at(f, "title").chars().take(300).collect::<String>(),
				"severity": str_at(f, "severity"),
				"category": str_at(f, "category"),
				"screen": str_at(f, "screen").chars().take(200).collect::<String>(),
				"screenshots": f.get("screenshots").cloned().unwrap_or(json!([])),
			}));
		}
		runs.push(summary);
	}

	ensure_ai_engine_running(&app).await?;
	let out = post_json_with_start(&app, "/findings/group", &json!({ "runs": runs_payload, "findings": findings_payload })).await?;

	// Save the combined report next to the runs, so its screenshot links (../<run>/NN.png) work.
	let file = name
		.filter(|n| is_safe_name(n))
		.unwrap_or_else(|| format!("summary-{}", runs.first().map_or(0, |r| r.modified_ms)));
	let summaries = base.join("summaries");
	let summary_path = std::fs::create_dir_all(&summaries)
		.ok()
		.and_then(|_| {
			let md = summaries.join(format!("{}.md", file));
			std::fs::write(&md, str_at(&out, "markdown")).ok()?;
			let mut saved = out.clone();
			if let Some(o) = saved.as_object_mut() {
				o.remove("markdown");
			}
			let _ = std::fs::write(summaries.join(format!("{}.json", file)), serde_json::to_string_pretty(&saved).unwrap_or_default());
			Some(md.to_string_lossy().to_string())
		});

	Ok(GroupedRuns {
		groups: out.get("groups").cloned().unwrap_or(json!([])),
		grouped_by: str_at(&out, "grouped_by").to_string(),
		model: str_at(&out, "model").to_string(),
		note: str_at(&out, "note").to_string(),
		summary_path,
		runs,
	})
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn reads_older_reports() {
		let md = "# Tezzy agent run `x`\n\n- **App:** DROPP\n- **Goal:** Explore\n- **Persona:** 68, retired, uses a larger font.\n";
		assert_eq!(report_field(md, "App"), "DROPP");
		assert_eq!(report_field(md, "Persona"), "68, retired, uses a larger font.");
		assert_eq!(report_field(md, "Model"), "");
		assert_eq!(short_label("68, retired, uses a larger font."), "68, retired, uses a larger font");
		assert_eq!(short_label(""), "Default persona");
		assert_eq!(
			short_label("Reads every label before tapping, gets confused by jargon."),
			"Reads every label before tapping, gets..."
		);
	}

	#[test]
	fn dates_come_from_dated_run_ids_only() {
		assert_eq!(date_from_id("agent-2026-11-30_18-20-57"), "2026-11-30 18:20");
		assert_eq!(date_from_id("agent-d1eeed581ed3"), "");
		assert!(is_safe_name("agent-2026-11-30_18-20-57") && !is_safe_name("../x") && !is_safe_name("a b"));
	}
}
