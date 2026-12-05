//! The recording bar: record the phone's screen by hand, and stop it any time.
//! Free: Android's own screenrecord, no model and no network.

use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::AppHandle;

use crate::core::storage::get_active_device;
use crate::drivers::screen_recorder::{self, is_safe_name, RecordingSaved, RecordingStatus};
use crate::drivers::uihierarchy::get_screen_size;

/// Starts recording the active phone into `<app data>/recordings/<name>/part-01.mp4`...
/// `name` comes from the UI (its local date and time); anything unsafe falls back to a timestamp.
#[tauri::command]
pub async fn recording_start(app: AppHandle, name: Option<String>) -> Result<RecordingStatus, String> {
	let serial = get_active_device().ok_or_else(|| "No active device selected".to_string())?;
	let name = name.filter(|n| is_safe_name(n)).unwrap_or_else(|| {
		let secs = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
		format!("rec-{}", secs)
	});
	let (w, h) = get_screen_size(&serial).await.unwrap_or((1080, 1920));
	let base = app.path_resolver().app_local_data_dir().unwrap_or_else(|| PathBuf::from("reports"));
	let dest = base.join("recordings").join(&name);
	screen_recorder::begin(&app, &serial, w, h, &name, dest, "part", None)
}

/// Stops the recording (also one an agent run started) and saves its parts.
#[tauri::command]
pub async fn recording_stop(app: AppHandle) -> Result<RecordingSaved, String> {
	screen_recorder::end(&app, None)
		.await
		.ok_or_else(|| "No screen recording is running.".to_string())
}

#[tauri::command]
pub fn recording_status() -> RecordingStatus {
	screen_recorder::status()
}
