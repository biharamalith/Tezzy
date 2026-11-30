//! The phone mirror in the right panel: scrcpy's own window, embedded in Tezzy's.

use std::sync::Mutex;
use std::time::Duration;

use serde::Deserialize;
use tauri::{AppHandle, Window};

use crate::core::events::{emit_log, emit_scrcpy_state, LogLevel};
use crate::core::storage::get_active_device;
use crate::drivers::scrcpy::{is_scrcpy_running, scrcpy_pid, start_scrcpy, stop_scrcpy, ScrcpyOptions};
use crate::drivers::window_embed;

/// The embedded scrcpy window, while there is one.
static MIRROR_WINDOW: Mutex<Option<isize>> = Mutex::new(None);

/// Where the mirror goes: physical pixels in Tezzy's client area (CSS pixels × devicePixelRatio).
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct MirrorBounds {
	pub x: i32,
	pub y: i32,
	pub w: i32,
	pub h: i32,
	/// Corner radius, in the same pixels (0 = square).
	#[serde(default)]
	pub r: i32,
}

fn mirror_window() -> Option<isize> {
	*MIRROR_WINDOW.lock().unwrap()
}

/// Starts scrcpy for the active device and puts its window in the right panel.
#[tauri::command]
pub async fn start_mirror(app: AppHandle, window: Window, bounds: MirrorBounds) -> Result<String, String> {
	if is_scrcpy_running() {
		if let Some(hwnd) = mirror_window() {
			window_embed::place(hwnd, bounds.x, bounds.y, bounds.w, bounds.h, bounds.r)?;
			return Ok("Mirror already running".to_string());
		}
		return Err("scrcpy is already open in its own window (Live Preview). Stop it there first.".to_string());
	}

	let serial = get_active_device().ok_or_else(|| "No active device selected".to_string())?;
	// A normal framed window: `attach` removes the frame. Do not use scrcpy's
	// --window-borderless: SDL then sizes its drawing area itself and ignores the
	// size Tezzy sets, so the bottom of the phone screen is cut off.
	let opts = ScrcpyOptions {
		serial: serial.clone(),
		bitrate: Some("8M".to_string()),
		max_size: Some(1080),
	};
	start_scrcpy(&app, opts).await.map_err(|e| e.message)?;

	let pid = scrcpy_pid().ok_or_else(|| "scrcpy exited right after starting. See the System Log.".to_string())?;
	let found = tokio::task::spawn_blocking(move || window_embed::find_window_of_process(pid, Duration::from_secs(15)))
		.await
		.map_err(|e| e.to_string())?;
	let Some(child) = found else {
		let _ = stop_scrcpy(&app);
		return Err("scrcpy's window did not appear within 15s. See the System Log.".to_string());
	};

	let parent = window.hwnd().map_err(|e| format!("Cannot get Tezzy's window: {}", e))?.0;
	if let Err(e) = window_embed::attach(child, parent).and_then(|_| window_embed::place(child, bounds.x, bounds.y, bounds.w, bounds.h, bounds.r)) {
		let _ = stop_scrcpy(&app);
		return Err(format!("Could not embed the mirror: {}", e));
	}
	*MIRROR_WINDOW.lock().unwrap() = Some(child);

	emit_log(&app, LogLevel::Info, "[mirror] scrcpy embedded in the right panel").ok();
	emit_scrcpy_state(&app, "running", Some("Mirroring in the right panel".to_string()), Some(serial)).ok();
	Ok("Mirroring".to_string())
}

/// Moves the mirror to follow the right panel, or hides it.
#[tauri::command]
pub fn set_mirror_bounds(bounds: MirrorBounds, visible: bool) -> Result<(), String> {
	let Some(hwnd) = mirror_window() else { return Ok(()) };
	if !visible {
		window_embed::hide(hwnd);
		return Ok(());
	}
	if let Err(e) = window_embed::place(hwnd, bounds.x, bounds.y, bounds.w, bounds.h, bounds.r) {
		// scrcpy has closed (phone unplugged, or stopped elsewhere).
		*MIRROR_WINDOW.lock().unwrap() = None;
		return Err(e);
	}
	Ok(())
}

/// Stops the mirror.
#[tauri::command]
pub fn stop_mirror(app: AppHandle) -> Result<String, String> {
	*MIRROR_WINDOW.lock().unwrap() = None;
	let msg = stop_scrcpy(&app).map_err(|e| e.message)?;
	emit_scrcpy_state(&app, "stopped", Some(msg.clone()), None).ok();
	Ok(msg)
}
