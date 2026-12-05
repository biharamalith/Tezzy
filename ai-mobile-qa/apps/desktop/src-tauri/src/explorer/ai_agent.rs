//! The single-agent test loop, device side.
//!
//! Each step: take a screenshot, read the UI tree and the crash log, send them to the
//! AI engine (`/v1/agent/step`), execute the one action it returns, wait, repeat.
//! The engine keeps the agent's conversation between steps; this side owns the device,
//! the files and the stop button. At the end `/v1/agent/finish` returns the report,
//! written next to the screenshots as report.md and findings.json.

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::commands::ai_engine::post_json_with_start;
use crate::commands::appium::recover_session;
use crate::drivers::adb;
use crate::core::events::{emit_log, emit_screenshot_taken, LogLevel};
use crate::core::storage::{get_active_device, get_active_session};
use crate::drivers::ai_engine_server::ensure_ai_engine_running;
use crate::drivers::appium_client;
use crate::drivers::appium_server::ensure_appium_running;
use crate::drivers::device_signals;
use crate::drivers::device_setup::{self, DeviceSetup, RestoreGuard};
use crate::drivers::keyboard;
use crate::drivers::screen_recorder;
use crate::explorer::drops::{self, DropRecord};
use crate::explorer::run_end::{self, EndInfo};
use crate::drivers::uihierarchy::{get_screen_size, parse_elements, UiElement};

const AGENT_TURN_EVENT: &str = "tezzy:agent_turn";
const DEFAULT_MAX_ACTIONS: u32 = 30;
const MAX_ACTIONS_LIMIT: u32 = 100;
const DEFAULT_STEP_DELAY_MS: u64 = 1200;
/// Steps beyond the action budget, for turns where the agent only waits or reports.
const EXTRA_STEPS: u32 = 10;
const ENTER_KEYCODE: u32 = 66;
/// Times one run may lose the phone and get it back before it gives up.
const MAX_RECONNECTS: u32 = 3;
/// How long to wait for the phone to come back after each drop.
const RECONNECT_WAIT: Duration = Duration::from_secs(90);
/// Observations in a row outside the app under test before Tezzy brings it back by itself,
/// and how many times a run may do that (an app that keeps leaving must not loop forever).
const OUTSIDE_LIMIT: u32 = 4;
const MAX_AUTO_RELAUNCHES: u32 = 3;

/// Told to the agent after a reconnect, as the result of its last action.
const RECONNECTED_NOTE: &str = "The connection to the phone dropped and was restored. \
	Your last action may or may not have happened: look at this screen before acting.";

static STOP_REQUESTED: AtomicBool = AtomicBool::new(false);
static RUNNING: AtomicBool = AtomicBool::new(false);

/// Asks a running agent to stop after its current step. The agent still writes its report.
pub fn request_stop() {
	STOP_REQUESTED.store(true, Ordering::Relaxed);
}

/// Clears RUNNING when the run ends, whichever way it ends.
struct RunningGuard;
impl Drop for RunningGuard {
	fn drop(&mut self) {
		RUNNING.store(false, Ordering::Relaxed);
	}
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentRunOptions {
	pub app_name: Option<String>,
	pub goal: Option<String>,
	pub persona: Option<String>,
	/// The persona's short name ("Large text"), saved for comparing runs.
	pub persona_label: Option<String>,
	pub notes: Option<String>,
	pub email: Option<String>,
	pub password: Option<String>,
	pub max_actions: Option<u32>,
	pub step_delay_ms: Option<u64>,
	/// SRS mode: the requirements to check, as the engine's Requirement objects.
	pub requirements: Option<Value>,
	/// Record the phone's screen into the run folder (default on).
	pub record_video: Option<bool>,
	/// Persona phone settings (font size, dark mode, language...), restored after the run.
	pub device_setup: Option<DeviceSetup>,
	/// Bug check mode: the bug ({title, text, source, url}) to reproduce or whose fix to check.
	pub bug_report: Option<Value>,
	/// "reproduce" (default) or "verify_fix".
	pub bug_mode: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AgentTurnEvent {
	pub run_id: String,
	pub step: u32,
	pub max_actions: u32,
	pub actions_taken: u32,
	/// "observing" | "action" | "reconnecting" | "done" | "error"
	pub status: String,
	pub action: Option<String>,
	pub thought: Option<String>,
	pub screen_id: Option<String>,
	pub new_screen: bool,
	pub findings_count: u32,
	pub screenshot: Option<String>,
	/// SRS mode: requirements with a verdict so far, of all requirements (0 of 0 otherwise).
	pub requirements_done: u32,
	pub requirements_total: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct AgentRunResult {
	pub run_id: String,
	pub run_dir: String,
	pub model: String,
	/// finished, budget, stopped, session_lost, engine_unreachable, unknown_run, engine_error,
	/// no_api_key, model_<kind> (rate_limit, quota, no_credit, auth, overloaded...) or error.
	pub end_reason: String,
	pub steps: u32,
	pub actions_taken: u32,
	pub findings_count: u32,
	pub screens_reached: u32,
	pub goal_reached: Option<String>,
	pub score: Option<i64>,
	pub summary: Option<String>,
	pub report_path: Option<String>,
	pub error: Option<String>,
	/// SRS mode: one result per requirement (id, title, status, summary, screenshots).
	pub requirements: Option<Value>,
	/// Screen recording of the run: run-01.mp4, run-02.mp4... (one per ~3 minutes).
	pub videos: Vec<String>,
	/// Bug check mode: "reproduce" or "verify_fix", and the verdict {result, summary, steps_followed, screenshots}.
	pub bug_mode: Option<String>,
	pub bug_verdict: Option<Value>,
	/// Why the run ended, for people: "Gemini has used up its quota"...
	pub end_title: String,
	/// What to do about it, when there is something to do.
	pub end_advice: Option<String>,
}

/// The app under test: the Appium session's appPackage, else the app in front.
/// A launcher in front means no app is open: no package, so no language is applied to it.
async fn app_under_test(serial: &str) -> Option<String> {
	let from_session = get_active_session().and_then(|s| {
		["appPackage", "appium:appPackage"]
			.iter()
			.find_map(|k| s.capabilities.get(*k).and_then(Value::as_str).map(str::to_string))
	});
	let pkg = match from_session {
		Some(p) => Some(p),
		None => device_setup::foreground_package(serial).await,
	}?;
	(!pkg.to_lowercase().contains("launcher")).then_some(pkg)
}

/// The run's recording parts (run-01.mp4, run-02.mp4...), in order.
fn run_videos(run_dir: &std::path::Path) -> Vec<String> {
	let mut files: Vec<String> = std::fs::read_dir(run_dir)
		.map(|entries| {
			entries
				.filter_map(Result::ok)
				.map(|e| e.path())
				.filter(|p| {
					let name = p.file_name().map(|f| f.to_string_lossy().to_string()).unwrap_or_default();
					name.starts_with("run-") && name.ends_with(".mp4")
				})
				.map(|p| p.to_string_lossy().to_string())
				.collect()
		})
		.unwrap_or_default();
	files.sort();
	files
}

/// Adds the screen recording to the engine's report, as links relative to report.md.
fn with_recording_section(markdown: String, videos: &[String]) -> String {
	if videos.is_empty() {
		return markdown;
	}
	let links: Vec<String> = videos
		.iter()
		.filter_map(|v| std::path::Path::new(v).file_name().map(|f| f.to_string_lossy().to_string()))
		.map(|f| format!("[{}]({})", f, f))
		.collect();
	let section = format!(
		"## Screen recording

{}{}

",
		links.join(" · "),
		if links.len() > 1 { " (one file per ~3 minutes, in order)" } else { "" }
	);
	// Right after the header block, before the verdict.
	match markdown.find("
## ") {
		Some(i) => format!("{}
{}{}", &markdown[..i], section, &markdown[i + 1..]),
		None => format!("{}
{}", markdown, section),
	}
}

fn non_empty(v: &Option<String>) -> Option<String> {
	v.as_ref().map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

fn u32_of(v: &Value, key: &str) -> u32 {
	v.get(key).and_then(Value::as_u64).unwrap_or(0) as u32
}

fn str_of(v: &Value, key: &str) -> Option<String> {
	v.get(key).and_then(Value::as_str).map(str::to_string)
}

fn truncate(s: &str, max: usize) -> String {
	if s.chars().count() <= max {
		return s.to_string();
	}
	format!("{}...", s.chars().take(max).collect::<String>())
}

/// Engine run ids become folder names: accept only what the engine produces.
fn is_safe_run_id(id: &str) -> bool {
	!id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn emit_turn(app: &AppHandle, ev: AgentTurnEvent) {
	let _ = app.emit_all(AGENT_TURN_EVENT, ev);
}

/// The UI tree through Appium. An empty list is a real answer: apps without
/// accessibility labels (Flutter, games, canvases) have none, and the agent then
/// taps by pixel from the screenshot. There is no adb `uiautomator dump` fallback:
/// it would take over UiAutomation and kill the session (see `dump_hierarchy`).
async fn observe_elements(app: &AppHandle, session_id: &str) -> Vec<UiElement> {
	match appium_client::get_page_source(session_id, None).await {
		Ok(xml) => parse_elements(&xml),
		Err(e) => {
			emit_log(app, LogLevel::Debug, format!("[agent] page source failed: {}", truncate(&e, 200))).ok();
			Vec::new()
		}
	}
}

/// The phone's adb state ("device", "offline", "unauthorized"), or None when it is not listed.
async fn device_state(serial: &str) -> Option<String> {
	adb::list_devices()
		.await
		.ok()?
		.into_iter()
		.find(|d| d.serial == serial)
		.map(|d| d.state)
}

/// After the Appium session is lost: waits for the phone to be back on adb (a loose
/// cable or a USB reset drops it for a few seconds), then opens a new session on it.
/// Returns the new session id.
async fn reconnect(app: &AppHandle, serial: &str) -> Result<String, String> {
	emit_log(
		app,
		LogLevel::Warn,
		format!(
			"[agent] Lost the phone. Waiting up to {}s for it to come back (check the USB cable)...",
			RECONNECT_WAIT.as_secs()
		),
	)
	.ok();

	// The Appium server itself may be gone too (e.g. Tezzy restarted).
	ensure_appium_running(app).await?;

	let deadline = Instant::now() + RECONNECT_WAIT;
	let mut last_state = String::new();
	loop {
		if STOP_REQUESTED.load(Ordering::Relaxed) {
			return Err("stopped while waiting for the phone".to_string());
		}
		let state = device_state(serial).await.unwrap_or_else(|| "disconnected".to_string());
		if state == "device" {
			break;
		}
		if state != last_state {
			let hint = match state.as_str() {
				"unauthorized" => " Accept the \"Allow USB debugging\" prompt on the phone.",
				"offline" => " adb sees the phone but cannot talk to it.",
				_ => "",
			};
			emit_log(app, LogLevel::Warn, format!("[agent] Phone is {}.{}", state, hint)).ok();
			last_state = state;
		}
		if Instant::now() >= deadline {
			return Err(format!(
				"the phone did not come back within {}s (last state: {})",
				RECONNECT_WAIT.as_secs(),
				last_state
			));
		}
		tokio::time::sleep(Duration::from_secs(2)).await;
	}

	// Let adbd settle before Appium reinstalls and starts its server.
	tokio::time::sleep(Duration::from_secs(2)).await;
	let mut last_err = String::new();
	for attempt in 1..=3 {
		match recover_session(app, serial).await {
			Ok(session) => {
				emit_log(app, LogLevel::Info, "[agent] Phone reconnected, new Appium session open. Continuing.").ok();
				return Ok(session.session_id);
			}
			Err(e) => {
				emit_log(
					app,
					LogLevel::Warn,
					format!("[agent] New session attempt {}/3 failed: {}", attempt, truncate(&e, 200)),
				)
				.ok();
				last_err = e;
				tokio::time::sleep(Duration::from_secs(3)).await;
			}
		}
	}
	Err(format!("the phone came back but no Appium session could be opened: {}", truncate(&last_err, 200)))
}

/// `reconnect`, at most MAX_RECONNECTS times per run.
async fn reconnect_during_run(app: &AppHandle, serial: &str, reconnects: &mut u32) -> Result<String, String> {
	if *reconnects >= MAX_RECONNECTS {
		return Err(format!(
			"the phone already dropped {} times in this run, so the run stopped. Check the USB cable or use wireless debugging.",
			MAX_RECONNECTS
		));
	}
	*reconnects += 1;
	emit_log(
		app,
		LogLevel::Warn,
		format!("[agent] Reconnect {}/{}", *reconnects, MAX_RECONNECTS),
	)
	.ok();
	reconnect(app, serial).await
}

/// One retry on a transient failure. An unknown run (engine restarted) is not retried.
async fn post_step(app: &AppHandle, body: &Value) -> Result<Value, String> {
	match post_json_with_start(app, "/agent/step", body).await {
		Ok(v) => Ok(v),
		// No point retrying a bad key, no credit or a restarted engine.
		Err(e) if run_end::engine_detail(&e).map_or(false, |d| run_end::is_lasting(&d.code)) => Err(e),
		Err(e) => {
			emit_log(app, LogLevel::Warn, format!("[agent] step failed, retrying once: {}", truncate(&e, 300))).ok();
			tokio::time::sleep(Duration::from_secs(2)).await;
			post_json_with_start(app, "/agent/step", body).await
		}
	}
}

/// Executes one engine action. Returns the result the agent reads on its next turn.
async fn execute(app: &AppHandle, session_id: &str, serial: &str, action: &Value, app_package: Option<&str>) -> String {
	let int = |k: &str| action.get(k).and_then(Value::as_i64).map(|v| v as i32);
	let flag = |k: &str| action.get(k).and_then(Value::as_bool).unwrap_or(false);

	let result: Result<(), String> = match action.get("type").and_then(Value::as_str).unwrap_or("") {
		"tap" => match (int("x"), int("y")) {
			(Some(x), Some(y)) => appium_client::tap_xy(app, session_id, x, y, None).await,
			_ => Err("tap without coordinates".to_string()),
		},
		"swipe" => match (int("x"), int("y"), int("x2"), int("y2")) {
			(Some(x1), Some(y1), Some(x2), Some(y2)) => {
				let ms = action.get("duration_ms").and_then(Value::as_u64).unwrap_or(400).clamp(100, 3000);
				appium_client::swipe(app, session_id, x1, y1, x2, y2, ms, None).await
			}
			_ => Err("swipe without coordinates".to_string()),
		},
		"type_text" => {
			let text = action.get("text").and_then(Value::as_str).unwrap_or("");
			if flag("clear_first") {
				let _ = appium_client::clear_focused_field(app, session_id, None).await;
			}
			let mut typed = if text.is_empty() {
				Ok(())
			} else {
				appium_client::input_text(app, session_id, text, None).await
			};
			if typed.is_err() && !text.is_empty() {
				// Some fields refuse Appium's keys; adb types into whatever has focus.
				typed = device_signals::input_text(serial, text).await;
			}
			match typed {
				Ok(()) if flag("submit") => device_signals::key_event(serial, ENTER_KEYCODE).await,
				other => other,
			}
		}
		"back" => appium_client::back(app, session_id, None).await,
		"hide_keyboard" => match appium_client::hide_keyboard(app, session_id, None).await {
			Ok(()) => Ok(()),
			// Already closed is the result wanted.
			Err(e) if e.to_lowercase().contains("not present") || e.to_lowercase().contains("not shown") => Ok(()),
			Err(e) => Err(e),
		},
		"relaunch" => match app_package {
			Some(pkg) => device_setup::relaunch(serial, pkg).await,
			None => Err("the app under test is not known".to_string()),
		},
		"wait" => {
			let ms = action.get("duration_ms").and_then(Value::as_u64).unwrap_or(1000).clamp(200, 10_000);
			tokio::time::sleep(Duration::from_millis(ms)).await;
			Ok(())
		}
		other => Err(format!("unknown action type '{}'", other)),
	};

	match result {
		Ok(()) => "ok".to_string(),
		Err(e) => format!("failed: {}", truncate(&e, 200)),
	}
}

pub async fn run_ai_agent(
	app: &AppHandle,
	opts: AgentRunOptions,
	runs_dir: PathBuf,
) -> Result<AgentRunResult, String> {
	if RUNNING.swap(true, Ordering::Relaxed) {
		return Err("An AI agent run is already in progress.".to_string());
	}
	let _guard = RunningGuard;
	STOP_REQUESTED.store(false, Ordering::Relaxed);

	// ── Pre-flight ────────────────────────────────────────────────────────
	let serial = get_active_device().ok_or_else(|| "No active device selected".to_string())?;
	let mut session_id = match get_active_session() {
		Some(s) if appium_client::is_session_alive(&s.session_id, None).await => s.session_id,
		// No session yet, or it died since (e.g. the cable dropped): open one.
		_ => reconnect(app, &serial)
			.await
			.map_err(|e| format!("No usable Appium session: {}. Open the Automation tab and create one.", e))?,
	};
	ensure_ai_engine_running(app).await?;

	let max_actions = opts.max_actions.unwrap_or(DEFAULT_MAX_ACTIONS).clamp(1, MAX_ACTIONS_LIMIT);
	let delay_ms = opts.step_delay_ms.unwrap_or(DEFAULT_STEP_DELAY_MS).clamp(300, 10_000);
	let (screen_w, screen_h) = get_screen_size(&serial).await.unwrap_or((1080, 1920));
	let density = device_signals::screen_density(&serial).await;

	// The app under test: to tell the agent when another app is in front, and to bring it back.
	let target_pkg = app_under_test(&serial).await;
	if target_pkg.is_none() {
		emit_log(app, LogLevel::Warn, "[agent] could not tell which app is under test (open it on the phone first): \
			the agent will not be warned when it leaves the app").ok();
	}

	// Persona phone settings. The guard puts the phone back if the run ends early.
	let mut setup_guard: Option<RestoreGuard> = None;
	let mut setup_notes: Vec<String> = Vec::new();
	if let Some(setup) = opts.device_setup.as_ref().filter(|s| !s.is_empty()) {
		setup_guard = Some(RestoreGuard::new());
		match device_setup::apply(&serial, setup, target_pkg.as_deref()).await {
			Ok(notes) => setup_notes = notes,
			Err(e) => {
				emit_log(app, LogLevel::Warn, format!("[agent] phone settings not applied: {}", e)).ok();
			}
		}
		if !setup_notes.is_empty() {
			emit_log(app, LogLevel::Info, format!("[agent] phone set up for the persona: {}", setup_notes.join(", "))).ok();
			// Apps redraw (or restart their screen) after a font, theme or language change.
			tokio::time::sleep(Duration::from_millis(1500)).await;
		}
	}

	let mut start = json!({
		"app_name": non_empty(&opts.app_name).unwrap_or_else(|| "the app".to_string()),
		"max_actions": max_actions,
		"screen_width": screen_w,
		"screen_height": screen_h,
		"density_dpi": density,
	});
	if let Some(goal) = non_empty(&opts.goal) {
		start["goal"] = json!(goal);
	}
	if let Some(label) = non_empty(&opts.persona_label) {
		start["persona_label"] = json!(label);
	}
	let setup_line = (!setup_notes.is_empty()).then(|| {
		format!(
			"The phone is set up for this persona: {}. Judge every screen as it looks with these settings \
			 (cut or overlapping text at large font sizes, untranslated text, layout mirrored for right-to-left \
			 languages, contrast in dark mode).",
			setup_notes.join(", ")
		)
	});
	match (non_empty(&opts.persona), setup_line) {
		(Some(p), Some(l)) => start["persona"] = json!(format!("{}\n{}", p, l)),
		(Some(p), None) => start["persona"] = json!(p),
		(None, Some(l)) => start["persona"] = json!(l),
		(None, None) => {}
	}
	if let Some(bug) = opts.bug_report.as_ref().filter(|b| b.is_object()) {
		start["bug_report"] = bug.clone();
		let mode = match opts.bug_mode.as_deref() {
			Some("verify_fix") => "verify_fix",
			_ => "reproduce",
		};
		start["bug_mode"] = json!(mode);
	}
	if let Some(pkg) = &target_pkg {
		start["app_package"] = json!(pkg);
	}
	let req_total = match &opts.requirements {
		Some(Value::Array(list)) if !list.is_empty() => {
			start["requirements"] = Value::Array(list.clone());
			list.len() as u32
		}
		_ => 0,
	};
	if let Some(notes) = non_empty(&opts.notes) {
		start["notes"] = json!(notes);
	}
	let (email, password) = (non_empty(&opts.email), non_empty(&opts.password));
	if email.is_some() || password.is_some() {
		start["credentials"] = json!({ "email": email, "password": password });
	}

	let started = post_json_with_start(app, "/agent/start", &start).await.map_err(|e| {
		let end = run_end::from_engine_error(&e);
		format!("{}. {}", end.title, end.advice.unwrap_or_default()).trim().to_string()
	})?;
	let run_id = str_of(&started, "run_id").unwrap_or_default();
	if !is_safe_run_id(&run_id) {
		return Err("The AI engine returned an invalid run id.".to_string());
	}
	let model = str_of(&started, "model").unwrap_or_default();
	let run_dir = runs_dir.join(&run_id);
	std::fs::create_dir_all(&run_dir).map_err(|e| format!("Cannot create run folder: {}", e))?;

	emit_log(
		app,
		LogLevel::Info,
		format!(
			"[agent] {} started: model {}, {} actions, screen {}x{} @ {} dpi",
			run_id, model, max_actions, screen_w, screen_h, density
		),
	)
	.ok();
	device_signals::clear_logcat(&serial).await;

	if opts.record_video.unwrap_or(true) {
		if screen_recorder::status().active {
			emit_log(app, LogLevel::Info, "[agent] a screen recording is already running: it goes on and is saved where it was started").ok();
		} else if let Err(e) = screen_recorder::begin(
			app, &serial, screen_w, screen_h, &run_id, run_dir.clone(), "run", Some(run_id.clone()),
		) {
			emit_log(app, LogLevel::Warn, format!("[agent] screen recording not started: {}", e)).ok();
		}
	}

	// ── Loop ──────────────────────────────────────────────────────────────
	let mut step: u32 = 0;
	let mut actions_taken: u32 = 0;
	let mut findings_count: u32 = 0;
	let mut last_result: Option<String> = None;
	let mut end_reason = "budget".to_string();
	// Set when the engine said why it could not go on (AI provider failures).
	let mut end_detail: Option<EndInfo> = None;
	let mut error: Option<String> = None;
	let mut reconnects: u32 = 0;
	// 1.10: evidence of each mid-run drop, and the action before it.
	let mut drop_records: Vec<DropRecord> = Vec::new();
	let mut last_label = "(start of the run)".to_string();
	let mut req_done: u32 = 0;
	// Observations in a row with another app (or the home screen) in front of the app under test.
	let mut outside_streak: u32 = 0;
	let mut auto_relaunches: u32 = 0;

	while step < max_actions + EXTRA_STEPS {
		if STOP_REQUESTED.load(Ordering::Relaxed) {
			end_reason = "stopped".to_string();
			break;
		}
		step += 1;

		// Observe.
		let shot = run_dir.join(format!("{:02}.png", step));
		let (shot_path, shot_b64) =
			match appium_client::screenshot_with_b64(app, &session_id, &shot, None).await {
				Ok((path, b64)) => (Some(path), Some(b64)),
				Err(e) => {
					if !appium_client::is_session_alive(&session_id, None).await {
						emit_turn(app, AgentTurnEvent {
							run_id: run_id.clone(), step, max_actions, actions_taken, status: "reconnecting".to_string(),
							action: None, thought: None, screen_id: None, new_screen: false, findings_count, screenshot: None, requirements_done: req_done, requirements_total: req_total,
						});
						let n = drop_records.len() as u32 + 1;
						drop_records.push(drops::capture(&serial, &run_dir, n, step, &last_label, &truncate(&e, 300)).await);
						match reconnect_during_run(app, &serial, &mut reconnects).await {
							Ok(id) => {
								session_id = id;
								last_result = Some(RECONNECTED_NOTE.to_string());
								step -= 1; // this step's screenshot is taken again
								continue;
							}
							Err(why) => {
								end_reason = "session_lost".to_string();
								error = Some(format!("Appium session lost ({}); {}", truncate(&e, 160), why));
								break;
							}
						}
					}
					emit_log(app, LogLevel::Warn, format!("[agent] screenshot failed: {}", truncate(&e, 200))).ok();
					(None, None)
				}
			};
		if let Some(p) = &shot_path {
			emit_screenshot_taken(app, p).ok();
		}
		let elements = observe_elements(app, &session_id).await;
		let crash_log = device_signals::read_crash_log(&serial).await;
		if !crash_log.is_empty() {
			emit_log(app, LogLevel::Warn, format!("[agent] {} crash log line(s) at step {}", crash_log.len(), step)).ok();
		}

		// Which app is in front. A run stuck outside the app under test is brought back.
		let front = device_setup::foreground_package(&serial).await;
		match (&target_pkg, &front) {
			(Some(target), Some(f)) if f != target && !device_setup::is_system_dialog(f) => outside_streak += 1,
			_ => outside_streak = 0,
		}
		if outside_streak >= OUTSIDE_LIMIT && auto_relaunches < MAX_AUTO_RELAUNCHES {
			if let Some(target) = &target_pkg {
				auto_relaunches += 1;
				emit_log(app, LogLevel::Warn, format!(
					"[agent] outside {} for {} steps ({} in front): bringing it back ({} of {})",
					target, outside_streak, front.as_deref().unwrap_or("?"), auto_relaunches, MAX_AUTO_RELAUNCHES
				)).ok();
				let relaunched = device_setup::relaunch(&serial, target).await;
				let note = match &relaunched {
					Ok(()) => format!(
						"Tezzy brought the app under test back to the front: another app (or the home screen) \
						 had been in front for {} steps.", outside_streak),
					Err(e) => format!(
						"Tezzy tried to bring the app back after {} steps outside it, but failed: {}",
						outside_streak, truncate(e, 160)),
				};
				outside_streak = 0;
				last_result = Some(match last_result.take() {
					Some(prev) => format!("{} | {}", prev, note),
					None => note,
				});
				if relaunched.is_ok() {
					tokio::time::sleep(Duration::from_millis(1500)).await;
					step -= 1; // this step's screenshot is taken again, with the app in front
					continue;
				}
			}
		}
		emit_turn(app, AgentTurnEvent {
			run_id: run_id.clone(), step, max_actions, actions_taken, status: "observing".to_string(),
			action: None, thought: None, screen_id: None, new_screen: false, findings_count,
			screenshot: shot_path.clone(), requirements_done: req_done, requirements_total: req_total,
		});

		// Decide.
		let body = json!({
			"run_id": run_id,
			"step": step,
			"screenshot_b64": shot_b64,
			"elements": elements,
			"crash_log": crash_log,
			"foreground_package": front,
			"keyboard": keyboard::read(&serial).await,
			"last_action_result": last_result,
		});
		let resp = match post_step(app, &body).await {
			Ok(v) => v,
			Err(e) => {
				let end = run_end::from_engine_error(&e);
				emit_log(app, LogLevel::Error, format!("[agent] {} ({})", end.title, truncate(&e, 300))).ok();
				end_reason = end.code.clone();
				error = Some(end.title.clone());
				end_detail = Some(end);
				break;
			}
		};
		actions_taken = u32_of(&resp, "actions_taken");
		findings_count = u32_of(&resp, "findings_count");
		req_done = u32_of(&resp, "requirements_done");
		let thought = str_of(&resp, "thought").map(|t| truncate(&t, 400));
		let screen_id = str_of(&resp, "screen_id");
		let new_screen = resp.get("new_screen").and_then(Value::as_bool).unwrap_or(false);

		if resp.get("status").and_then(Value::as_str) == Some("done") {
			end_reason = if actions_taken >= max_actions { "budget" } else { "finished" }.to_string();
			emit_turn(app, AgentTurnEvent {
				run_id: run_id.clone(), step, max_actions, actions_taken, status: "done".to_string(),
				action: None, thought, screen_id, new_screen, findings_count, screenshot: shot_path, requirements_done: req_done, requirements_total: req_total,
			});
			break;
		}

		// Act.
		let action = resp.get("action").cloned().unwrap_or(Value::Null);
		let label = str_of(&action, "label").unwrap_or_else(|| "?".to_string());
		last_label = label.clone();
		emit_log(
			app,
			LogLevel::Info,
			format!(
				"[agent] step {} ({}): {}{}",
				step,
				screen_id.clone().unwrap_or_default(),
				label,
				thought.as_ref().map(|t| format!(" - {}", t)).unwrap_or_default()
			),
		)
		.ok();
		emit_turn(app, AgentTurnEvent {
			run_id: run_id.clone(), step, max_actions, actions_taken, status: "action".to_string(),
			action: Some(label), thought, screen_id, new_screen, findings_count, screenshot: shot_path, requirements_done: req_done, requirements_total: req_total,
		});

		let mut result = execute(app, &session_id, &serial, &action, target_pkg.as_deref()).await;
		if result != "ok" {
			emit_log(app, LogLevel::Warn, format!("[agent] action {}", result)).ok();
			if !appium_client::is_session_alive(&session_id, None).await {
				emit_turn(app, AgentTurnEvent {
					run_id: run_id.clone(), step, max_actions, actions_taken, status: "reconnecting".to_string(),
					action: None, thought: None, screen_id: None, new_screen: false, findings_count, screenshot: None, requirements_done: req_done, requirements_total: req_total,
				});
				let n = drop_records.len() as u32 + 1;
				drop_records.push(drops::capture(&serial, &run_dir, n, step, &last_label, &truncate(&result, 300)).await);
				match reconnect_during_run(app, &serial, &mut reconnects).await {
					Ok(id) => {
						session_id = id;
						result = RECONNECTED_NOTE.to_string();
					}
					Err(why) => {
						end_reason = "session_lost".to_string();
						error = Some(format!("Appium session lost after an action; {}", why));
						break;
					}
				}
			}
		}
		last_result = Some(result);
		tokio::time::sleep(Duration::from_millis(delay_ms)).await;
	}

	// ── Recording ─────────────────────────────────────────────────────────
	// Stops the recording only if this run started it; you may also have stopped it
	// yourself from the recording bar. Either way its parts are in the run folder.
	if let Some(saved) = screen_recorder::end(app, Some(&run_id)).await {
		if let Some(e) = saved.error {
			emit_log(app, LogLevel::Warn, format!("[agent] no screen recording: {}", e)).ok();
		}
	}
	let videos = run_videos(&run_dir);

	// Persona phone settings back to the phone's own.
	if let Some(mut guard) = setup_guard.take() {
		let failed = device_setup::restore().await;
		guard.disarm();
		if failed.is_empty() {
			emit_log(app, LogLevel::Info, "[agent] phone settings restored").ok();
		} else {
			emit_log(app, LogLevel::Warn, format!("[agent] {}", failed.join(", "))).ok();
		}
	}

	// ── Report ────────────────────────────────────────────────────────────
	let end = end_detail.unwrap_or_else(|| run_end::describe(&end_reason));
	let mut result = AgentRunResult {
		run_id: run_id.clone(),
		run_dir: run_dir.to_string_lossy().to_string(),
		model,
		end_reason: end_reason.clone(),
		steps: step,
		actions_taken,
		findings_count,
		screens_reached: 0,
		goal_reached: None,
		score: None,
		summary: None,
		report_path: None,
		error,
		requirements: None,
		bug_mode: None,
		bug_verdict: None,
		videos: videos.clone(),
		end_title: end.title.clone(),
		end_advice: end.advice.clone(),
	};

	match post_json_with_start(app, "/agent/finish", &json!({ "run_id": run_id, "reason": end.title })).await {
		Ok(mut report) => {
			let final_ = report.get("final").cloned().unwrap_or(Value::Null);
			result.goal_reached = str_of(&final_, "goal_reached");
			result.score = final_.get("score").and_then(Value::as_i64);
			result.summary = str_of(&final_, "summary");
			result.actions_taken = u32_of(&report, "actions_taken");
			result.screens_reached = u32_of(&report, "screens_reached");
			result.findings_count = report.get("findings").and_then(Value::as_array).map_or(0, |f| f.len() as u32);
			result.requirements = report.get("requirements").filter(|r| r.as_array().map_or(false, |a| !a.is_empty())).cloned();
			result.bug_verdict = report.get("bug_verdict").filter(|v| v.is_object()).cloned();
			result.bug_mode = str_of(&report, "bug_mode").filter(|m| !m.is_empty());
			if let Some(list) = result.requirements.as_ref().and_then(Value::as_array) {
				req_done = list.iter().filter(|r| r.get("status").and_then(Value::as_str) != Some("not_tested")).count() as u32;
			}

			let markdown = report
				.as_object_mut()
				.and_then(|o| o.remove("markdown"))
				.and_then(|m| m.as_str().map(str::to_string))
				.unwrap_or_default();
			let report_path = run_dir.join("report.md");
			let markdown = format!("{}{}", with_recording_section(markdown, &videos), drops::report_section(&drop_records));
			match std::fs::write(&report_path, markdown) {
				Ok(()) => result.report_path = Some(report_path.to_string_lossy().to_string()),
				Err(e) => {
					emit_log(app, LogLevel::Error, format!("[agent] cannot write report.md: {}", e)).ok();
				}
			}
			let findings_json = serde_json::to_string_pretty(&report).unwrap_or_default();
			if let Err(e) = std::fs::write(run_dir.join("findings.json"), findings_json) {
				emit_log(app, LogLevel::Error, format!("[agent] cannot write findings.json: {}", e)).ok();
			}
		}
		Err(e) => {
			let msg = format!("Report not written: {}", truncate(&e, 300));
			emit_log(app, LogLevel::Error, format!("[agent] {}", msg)).ok();
			result.error = Some(result.error.map_or(msg.clone(), |prev| format!("{} | {}", prev, msg)));
		}
	}

	emit_log(
		app,
		LogLevel::Info,
		format!(
			"[agent] {} ended ({}): {} actions, {} screens, {} issues. Report: {}",
			result.run_id,
			result.end_reason,
			result.actions_taken,
			result.screens_reached,
			result.findings_count,
			result.report_path.clone().unwrap_or_else(|| "none".to_string())
		),
	)
	.ok();
	emit_turn(app, AgentTurnEvent {
		run_id: result.run_id.clone(), step, max_actions, actions_taken: result.actions_taken,
		status: if result.error.is_some() { "error" } else { "done" }.to_string(),
		action: None, thought: result.summary.clone(), screen_id: None, new_screen: false,
		findings_count: result.findings_count, screenshot: None, requirements_done: req_done, requirements_total: req_total,
	});
	Ok(result)
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn run_ids_from_the_engine_are_the_only_folder_names() {
		assert!(is_safe_run_id("agent-0123456789ab"));
		assert!(!is_safe_run_id("../etc"));
		assert!(!is_safe_run_id("agent/1"));
		assert!(!is_safe_run_id(""));
	}

	#[test]
	fn recording_section_goes_before_the_first_heading() {
		let md = "# Run

- App: X

## Verdict

ok
".to_string();
		let out = with_recording_section(md.clone(), &["C:/runs/a/run-01.mp4".to_string(), "C:/runs/a/run-02.mp4".to_string()]);
		assert!(out.contains("## Screen recording

[run-01.mp4](run-01.mp4) · [run-02.mp4](run-02.mp4)"));
		assert!(out.find("## Screen recording").unwrap() < out.find("## Verdict").unwrap());
		assert_eq!(with_recording_section(md.clone(), &[]), md);
	}

	#[test]
	fn truncate_keeps_short_strings() {
		assert_eq!(truncate("abc", 5), "abc");
		assert_eq!(truncate("abcdef", 3), "abc...");
	}
}
