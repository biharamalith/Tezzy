//! Phone profiles: make the connected phone lay apps out like another phone.
//!
//! `adb shell wm size` and `wm density` change the screen size and density Android
//! uses for layout, so an app sees exactly the screen (in dp) of, say, a Galaxy S23
//! or a small phone, and its overflow shows up in the mirror. Tezzy resets the phone
//! when asked, and always when it closes.

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::core::events::{emit_log, LogLevel};
use crate::core::storage::get_active_device;
use crate::drivers::adb::is_valid_serial;
use crate::drivers::uihierarchy::{adb_timeout, parse_wm_size};

const DISPLAY_CHANGED_EVENT: &str = "tezzy:display_changed";

/// The phone Tezzy changed, so it can be reset when Tezzy closes.
static CHANGED_DEVICE: Mutex<Option<String>> = Mutex::new(None);

#[derive(Debug, Clone, Serialize)]
pub struct ScreenProfile {
	/// The size apps are laid out at now (the override, or the real size).
	pub width: i32,
	pub height: i32,
	pub density: i32,
	/// The phone's real screen.
	pub physical_width: i32,
	pub physical_height: i32,
	pub physical_density: i32,
	/// True while a profile is applied.
	pub overridden: bool,
}

async fn adb_shell(serial: &str, args: &[&str]) -> Result<String, String> {
	let mut full = vec!["-s", serial, "shell"];
	full.extend_from_slice(args);
	let out = adb_timeout(&full, Duration::from_secs(10)).await?;
	if !out.status.success() {
		return Err(format!("adb {} failed: {}", args.join(" "), String::from_utf8_lossy(&out.stderr).trim()));
	}
	Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

fn parse_density(stdout: &str, prefix: &str) -> Option<i32> {
	stdout
		.lines()
		.find(|l| l.trim_start().starts_with(prefix))
		.and_then(|l| l.split(':').nth(1))
		.and_then(|v| v.trim().parse().ok())
}

fn active_serial() -> Result<String, String> {
	let serial = get_active_device().ok_or_else(|| "No active device selected".to_string())?;
	if !is_valid_serial(&serial) {
		return Err(format!("Invalid device serial: {}", serial));
	}
	Ok(serial)
}

async fn read_profile(serial: &str) -> Result<ScreenProfile, String> {
	let size = adb_shell(serial, &["wm", "size"]).await?;
	let density = adb_shell(serial, &["wm", "density"]).await?;
	let physical = size
		.lines()
		.find(|l| l.trim_start().starts_with("Physical size"))
		.and_then(parse_wm_size)
		.ok_or_else(|| format!("Could not read the screen size: {}", size.trim()))?;
	let (width, height) = parse_wm_size(&size).unwrap_or(physical);
	let physical_density = parse_density(&density, "Physical density").unwrap_or(160);
	let current_density = parse_density(&density, "Override density").unwrap_or(physical_density);
	Ok(ScreenProfile {
		width,
		height,
		density: current_density,
		physical_width: physical.0,
		physical_height: physical.1,
		physical_density,
		overridden: (width, height) != physical || current_density != physical_density,
	})
}

fn announce(app: &AppHandle, profile: &ScreenProfile) {
	let _ = app.emit_all(DISPLAY_CHANGED_EVENT, profile.clone());
}

/// The phone's current screen size and density, and its real ones.
#[tauri::command]
pub async fn get_screen_profile() -> Result<ScreenProfile, String> {
	read_profile(&active_serial()?).await
}

/// Lays apps out at `width` x `height` pixels and `density` dpi, like another phone.
#[tauri::command]
pub async fn set_screen_profile(app: AppHandle, width: i32, height: i32, density: i32, label: String) -> Result<ScreenProfile, String> {
	if !(240..=4096).contains(&width) || !(240..=4096).contains(&height) || !(72..=800).contains(&density) {
		return Err(format!("Screen {}x{} @ {} dpi is out of range", width, height, density));
	}
	let serial = active_serial()?;
	adb_shell(&serial, &["wm", "size", &format!("{}x{}", width, height)]).await?;
	adb_shell(&serial, &["wm", "density", &density.to_string()]).await?;
	*CHANGED_DEVICE.lock().unwrap() = Some(serial.clone());

	let profile = read_profile(&serial).await?;
	emit_log(
		&app,
		LogLevel::Info,
		format!("[display] {} now lays apps out as {} ({}x{} @ {} dpi)", serial, label, width, height, density),
	)
	.ok();
	announce(&app, &profile);
	Ok(profile)
}

/// Gives the phone its real screen size and density back.
#[tauri::command]
pub async fn reset_screen_profile(app: AppHandle) -> Result<ScreenProfile, String> {
	let serial = active_serial()?;
	adb_shell(&serial, &["wm", "size", "reset"]).await?;
	adb_shell(&serial, &["wm", "density", "reset"]).await?;
	*CHANGED_DEVICE.lock().unwrap() = None;

	let profile = read_profile(&serial).await?;
	emit_log(&app, LogLevel::Info, format!("[display] {} back to its real screen", serial)).ok();
	announce(&app, &profile);
	Ok(profile)
}

/// On exit: never leave the phone pretending to be another phone.
pub fn reset_on_exit() {
	let Some(serial) = CHANGED_DEVICE.lock().unwrap().take() else { return };
	for args in [["wm", "size", "reset"], ["wm", "density", "reset"]] {
		let mut cmd = std::process::Command::new("adb");
		cmd.args(["-s", &serial, "shell"]).args(args);
		#[cfg(windows)]
		{
			use std::os::windows::process::CommandExt;
			cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
		}
		let _ = cmd.status();
	}
}
