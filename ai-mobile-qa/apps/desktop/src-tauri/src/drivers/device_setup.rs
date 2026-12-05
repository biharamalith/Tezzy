//! Persona phone settings: font size, dark mode, app language, high-contrast text and
//! animations, applied before an agent run and always restored after it.
//!
//! The phone's own values are saved before anything changes. They are put back at the end
//! of the run, when a run is abandoned (Drop), and when Tezzy closes (`restore_on_exit`),
//! so a test never leaves someone's phone at 200% font in Arabic.
//! Screen size and density are not here: phone profiles (`commands/display.rs`) do those.

use std::sync::Mutex;

use serde::Deserialize;

use crate::drivers::adb::is_valid_serial;
use crate::drivers::device_signals::adb;

const ANIMATION_KEYS: [&str; 3] = ["window_animation_scale", "transition_animation_scale", "animator_duration_scale"];
/// Per-app languages (`cmd locale set-app-locales`) exist from Android 13.
const APP_LOCALES_MIN_SDK: u32 = 33;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceSetup {
	/// 1.0 = 100%. Android's own steps go from 0.85 to 2.0 (Android 14).
	pub font_scale: Option<f32>,
	pub dark_mode: Option<bool>,
	/// BCP-47 tag such as "es-ES" or "ar-EG" (right to left). Applied to the app under test.
	pub locale: Option<String>,
	pub high_contrast: Option<bool>,
	/// Turns the three animation scales to 0.
	pub reduce_motion: Option<bool>,
}

impl DeviceSetup {
	pub fn is_empty(&self) -> bool {
		self.font_scale.is_none()
			&& self.dark_mode.is_none()
			&& self.locale.as_deref().map_or(true, |l| l.trim().is_empty())
			&& !self.high_contrast.unwrap_or(false)
			&& !self.reduce_motion.unwrap_or(false)
	}
}

/// The phone's values before the run, to put back.
#[derive(Debug, Clone)]
struct Saved {
	serial: String,
	font_scale: Option<String>,
	night: Option<String>,
	high_contrast: Option<String>,
	animations: Vec<(&'static str, String)>,
	/// (package, its languages before the run, e.g. "" or "en-US,fr-FR")
	app_locales: Option<(String, String)>,
}

static SAVED: Mutex<Option<Saved>> = Mutex::new(None);

/// A locale tag that is safe to put on a device command line.
pub fn is_safe_locale(tag: &str) -> bool {
	!tag.is_empty() && tag.len() <= 20 && tag.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub fn is_safe_package(pkg: &str) -> bool {
	!pkg.is_empty() && pkg.len() <= 200 && pkg.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_')
}

/// `settings get` prints "null" for a value never set.
fn setting_value(stdout: &str) -> Option<String> {
	let v = stdout.trim();
	if v.is_empty() || v == "null" { None } else { Some(v.to_string()) }
}

/// "Night mode: yes" -> "yes" (yes, no, auto or custom).
fn parse_night(stdout: &str) -> Option<String> {
	stdout.split(':').nth(1).map(|v| v.trim().to_lowercase()).filter(|v| !v.is_empty())
}

/// "Locales for com.x for user 0 are [en-US,fr-FR]" -> "en-US,fr-FR" ("" when none).
fn parse_app_locales(stdout: &str) -> Option<String> {
	let start = stdout.find('[')?;
	let end = stdout[start..].find(']')? + start;
	Some(stdout[start + 1..end].split(',').map(str::trim).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(","))
}

/// The package of the app in front: from `dumpsys window`'s mCurrentFocus / mFocusedApp line.
pub fn parse_focused_package(dumpsys: &str) -> Option<String> {
	dumpsys
		.lines()
		.filter(|l| l.contains("mCurrentFocus") || l.contains("mFocusedApp"))
		.flat_map(|l| l.split_whitespace())
		.find_map(|tok| {
			let pkg = tok.split('/').next()?.trim_start_matches('{');
			(tok.contains('/') && pkg.contains('.') && is_safe_package(pkg)).then(|| pkg.to_string())
		})
}

/// Android's own dialogs that belong to the test (a permission request, "App isn't
/// responding"): being in front of the app is not leaving it.
pub fn is_system_dialog(pkg: &str) -> bool {
	let p = pkg.to_lowercase();
	p == "android"
		|| ["permissioncontroller", "packageinstaller", "com.android.systemui"].iter().any(|s| p.contains(s))
}

/// Brings an app to the front, as tapping its icon does (it keeps its state).
pub async fn relaunch(serial: &str, pkg: &str) -> Result<(), String> {
	if !is_safe_package(pkg) {
		return Err(format!("Invalid package name: {}", pkg));
	}
	let out = adb(serial, &["shell", "monkey", "-p", pkg, "-c", "android.intent.category.LAUNCHER", "1"], 20).await?;
	if out.contains("Events injected") {
		Ok(())
	} else {
		Err(format!("{} could not be opened ({})", pkg, out.lines().last().unwrap_or("").trim()))
	}
}

pub async fn foreground_package(serial: &str) -> Option<String> {
	let out = adb(serial, &["shell", "dumpsys", "window"], 10).await.ok()?;
	parse_focused_package(&out)
}

async fn get(serial: &str, ns: &str, key: &str) -> Option<String> {
	setting_value(&adb(serial, &["shell", "settings", "get", ns, key], 8).await.ok()?)
}

async fn put(serial: &str, ns: &str, key: &str, value: &str) -> Result<(), String> {
	adb(serial, &["shell", "settings", "put", ns, key, value], 8).await.map(|_| ())
}

async fn sdk_level(serial: &str) -> u32 {
	adb(serial, &["shell", "getprop", "ro.build.version.sdk"], 5)
		.await
		.ok()
		.and_then(|v| v.trim().parse().ok())
		.unwrap_or(0)
}

fn percent(scale: f32) -> String {
	format!("{}%", (scale * 100.0).round() as i32)
}

/// Saves the phone's current values, then applies `setup`. Returns one line per setting
/// applied, to tell the agent and the tester; a setting the phone refuses is skipped
/// with a note, never an error.
pub async fn apply(serial: &str, setup: &DeviceSetup, app_package: Option<&str>) -> Result<Vec<String>, String> {
	if !is_valid_serial(serial) {
		return Err(format!("Invalid device serial: {}", serial));
	}
	if setup.is_empty() {
		return Ok(Vec::new());
	}
	// Never stack runs: an earlier setup still applied is put back first.
	restore().await;

	let locale = setup.locale.as_deref().map(str::trim).filter(|l| !l.is_empty());
	let pkg = app_package.filter(|p| is_safe_package(p));
	let sdk = sdk_level(serial).await;

	let mut saved = Saved {
		serial: serial.to_string(),
		font_scale: None,
		night: None,
		high_contrast: None,
		animations: Vec::new(),
		app_locales: None,
	};
	if setup.font_scale.is_some() {
		saved.font_scale = Some(get(serial, "system", "font_scale").await.unwrap_or_else(|| "1.0".to_string()));
	}
	if setup.dark_mode.is_some() {
		saved.night = adb(serial, &["shell", "cmd", "uimode", "night"], 8).await.ok().and_then(|o| parse_night(&o));
	}
	if setup.high_contrast.unwrap_or(false) {
		saved.high_contrast = Some(get(serial, "secure", "high_text_contrast_enabled").await.unwrap_or_else(|| "0".to_string()));
	}
	if setup.reduce_motion.unwrap_or(false) {
		for key in ANIMATION_KEYS {
			saved.animations.push((key, get(serial, "global", key).await.unwrap_or_else(|| "1.0".to_string())));
		}
	}
	if let (Some(_), Some(p)) = (locale, pkg) {
		if sdk >= APP_LOCALES_MIN_SDK {
			let before = adb(serial, &["shell", "cmd", "locale", "get-app-locales", p], 8)
				.await
				.ok()
				.and_then(|o| parse_app_locales(&o))
				.unwrap_or_default();
			saved.app_locales = Some((p.to_string(), before));
		}
	}
	// Saved before the first change, so a failure halfway still restores everything.
	*SAVED.lock().unwrap_or_else(|p| p.into_inner()) = Some(saved);

	let mut notes = Vec::new();
	if let Some(scale) = setup.font_scale {
		let scale = scale.clamp(0.5, 3.0);
		match put(serial, "system", "font_scale", &format!("{:.2}", scale)).await {
			Ok(()) => notes.push(format!("font size {}", percent(scale))),
			Err(e) => notes.push(format!("font size not changed ({})", e)),
		}
	}
	if let Some(dark) = setup.dark_mode {
		let mode = if dark { "yes" } else { "no" };
		match adb(serial, &["shell", "cmd", "uimode", "night", mode], 8).await {
			Ok(_) => notes.push(if dark { "dark mode on" } else { "dark mode off" }.to_string()),
			Err(e) => notes.push(format!("dark mode not changed ({})", e)),
		}
	}
	if setup.high_contrast.unwrap_or(false) {
		match put(serial, "secure", "high_text_contrast_enabled", "1").await {
			Ok(()) => notes.push("high-contrast text on".to_string()),
			Err(e) => notes.push(format!("high-contrast text not changed ({})", e)),
		}
	}
	if setup.reduce_motion.unwrap_or(false) {
		let mut ok = true;
		for key in ANIMATION_KEYS {
			ok &= put(serial, "global", key, "0").await.is_ok();
		}
		notes.push(if ok { "animations off" } else { "animations partly off" }.to_string());
	}
	if let Some(tag) = locale {
		if !is_safe_locale(tag) {
			notes.push(format!("app language not changed (\"{}\" is not a language tag like es-ES)", tag));
		} else if pkg.is_none() {
			notes.push("app language not changed (the app under test could not be found)".to_string());
		} else if sdk < APP_LOCALES_MIN_SDK {
			notes.push(format!("app language not changed (needs Android 13; this phone is API {})", sdk));
		} else {
			match adb(serial, &["shell", "cmd", "locale", "set-app-locales", pkg.unwrap(), "--locales", tag], 8).await {
				Ok(_) => notes.push(format!("app language {}", tag)),
				Err(e) => notes.push(format!("app language not changed ({})", e)),
			}
		}
	}
	Ok(notes)
}

/// Puts back what `apply` changed. Safe to call when nothing was changed.
pub async fn restore() -> Vec<String> {
	let Some(saved) = SAVED.lock().unwrap_or_else(|p| p.into_inner()).take() else {
		return Vec::new();
	};
	let s = &saved.serial;
	let mut failed = Vec::new();
	if let Some(v) = &saved.font_scale {
		if put(s, "system", "font_scale", v).await.is_err() { failed.push("font size") }
	}
	if let Some(v) = &saved.night {
		// "custom" (a schedule) cannot be set back from here: leave the mode as Android had it before custom.
		let mode = if ["yes", "no", "auto"].contains(&v.as_str()) { v.as_str() } else { "auto" };
		if adb(s, &["shell", "cmd", "uimode", "night", mode], 8).await.is_err() { failed.push("dark mode") }
	}
	if let Some(v) = &saved.high_contrast {
		if put(s, "secure", "high_text_contrast_enabled", v).await.is_err() { failed.push("high-contrast text") }
	}
	for (key, v) in &saved.animations {
		if put(s, "global", key, v).await.is_err() { failed.push("animations") }
	}
	if let Some((pkg, before)) = &saved.app_locales {
		// '' (quoted for the phone's shell) clears the app's language: it follows the phone again.
		let value = if before.is_empty() { "''".to_string() } else { before.clone() };
		if adb(s, &["shell", "cmd", "locale", "set-app-locales", pkg, "--locales", &value], 8).await.is_err() {
			failed.push("app language")
		}
	}
	failed.dedup();
	failed.into_iter().map(|f| format!("{} could not be restored", f)).collect()
}

/// On exit, or when a run is dropped without restoring: put the phone back, blocking.
pub fn restore_blocking() {
	let Some(saved) = SAVED.lock().unwrap_or_else(|p| p.into_inner()).take() else { return };
	let mut cmds: Vec<Vec<String>> = Vec::new();
	let put = |ns: &str, key: &str, v: &str| vec!["settings".into(), "put".into(), ns.into(), key.into(), v.into()];
	if let Some(v) = &saved.font_scale { cmds.push(put("system", "font_scale", v)); }
	if let Some(v) = &saved.night {
		let mode = if ["yes", "no", "auto"].contains(&v.as_str()) { v.clone() } else { "auto".into() };
		cmds.push(vec!["cmd".into(), "uimode".into(), "night".into(), mode]);
	}
	if let Some(v) = &saved.high_contrast { cmds.push(put("secure", "high_text_contrast_enabled", v)); }
	for (key, v) in &saved.animations { cmds.push(put("global", key, v)); }
	if let Some((pkg, before)) = &saved.app_locales {
		let value = if before.is_empty() { "''".to_string() } else { before.clone() };
		cmds.push(vec!["cmd".into(), "locale".into(), "set-app-locales".into(), pkg.clone(), "--locales".into(), value]);
	}
	for args in cmds {
		let mut cmd = std::process::Command::new("adb");
		cmd.args(["-s", &saved.serial, "shell"]).args(&args);
		#[cfg(windows)]
		{
			use std::os::windows::process::CommandExt;
			cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
		}
		let _ = cmd.status();
	}
}

/// Restores on drop unless disarmed: covers runs that end on an early error.
pub struct RestoreGuard {
	armed: bool,
}

impl RestoreGuard {
	pub fn new() -> Self {
		Self { armed: true }
	}
	pub fn disarm(&mut self) {
		self.armed = false;
	}
}

impl Drop for RestoreGuard {
	fn drop(&mut self) {
		if self.armed {
			restore_blocking();
		}
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn parses_what_the_phone_prints() {
		assert_eq!(setting_value("null\n"), None);
		assert_eq!(setting_value("1.3\n"), Some("1.3".to_string()));
		assert_eq!(parse_night("Night mode: yes\n"), Some("yes".to_string()));
		assert_eq!(parse_app_locales("Locales for com.x for user 0 are [en-US,fr-FR]\n"), Some("en-US,fr-FR".to_string()));
		assert_eq!(parse_app_locales("Locales for com.x for user 0 are []\n"), Some(String::new()));
	}

	#[test]
	fn system_dialogs_are_not_leaving_the_app() {
		assert!(is_system_dialog("com.google.android.permissioncontroller"));
		assert!(is_system_dialog("android")); // "App isn't responding"
		assert!(!is_system_dialog("com.android.chrome"));
		assert!(!is_system_dialog("com.google.android.apps.nexuslauncher"));
		assert!(is_safe_package("com.example.app") && !is_safe_package("com.x; rm -rf"));
	}

	#[test]
	fn finds_the_app_in_front() {
		let out = "  mCurrentFocus=Window{4f2 u0 com.example.app/com.example.app.MainActivity}\n  mFocusedApp=ActivityRecord{9c u0 com.example.app/.MainActivity t12}";
		assert_eq!(parse_focused_package(out), Some("com.example.app".to_string()));
		assert_eq!(parse_focused_package("mCurrentFocus=null"), None);
	}

	#[test]
	fn only_safe_values_reach_the_phone() {
		assert!(is_safe_locale("es-ES") && is_safe_locale("zh-Hans-CN"));
		assert!(!is_safe_locale("es;rm -rf") && !is_safe_locale(""));
		assert!(DeviceSetup::default().is_empty());
		assert!(!DeviceSetup { dark_mode: Some(false), ..Default::default() }.is_empty());
	}
}
