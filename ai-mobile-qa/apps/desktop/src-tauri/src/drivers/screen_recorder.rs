//! Records the phone's screen with Android's own `screenrecord` (free: no model, no network).
//!
//! `screenrecord` stops by itself after 3 minutes, so the recorder chains parts on the
//! device (`/sdcard/tezzy-<name>-01.mp4`, `-02`...): a new part every 170 s. Stopping sends SIGINT, which makes screenrecord finish
//! the file properly, then the parts are copied to the computer as `<prefix>-01.mp4`,
//! `<prefix>-02.mp4`... and deleted from the phone.
//!
//! One recording at a time, shared by the recording bar (by hand) and the AI agent
//! (when a run has "Record screen" on). Recording is best-effort: a phone that refuses to
//! record never fails an agent run.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tokio::task::JoinHandle;

use crate::drivers::adb::is_valid_serial;
use crate::drivers::device_signals::adb;

const SEGMENT_SECS: u32 = 170;
const BIT_RATE: &str = "4000000";
const STATE_EVENT: &str = "tezzy:recording_state";

/// Half the screen, rounded down to multiples of 16, which every video encoder accepts.
pub fn record_size(screen_w: i32, screen_h: i32) -> (i32, i32) {
	let even = |v: i32| ((v / 2) / 16 * 16).max(160);
	(even(screen_w), even(screen_h))
}

/// Names become device and folder paths: letters, digits, dashes and underscores only.
pub fn is_safe_name(name: &str) -> bool {
	!name.is_empty() && name.len() <= 64 && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

// ── One recording on the phone ────────────────────────────────────────────

struct ScreenRecorder {
	serial: String,
	remote_prefix: String,
	stop: Arc<AtomicBool>,
	task: Option<JoinHandle<Result<u32, String>>>,
}

impl ScreenRecorder {
	fn start(serial: &str, name: &str, screen_w: i32, screen_h: i32) -> Result<Self, String> {
		if !is_valid_serial(serial) {
			return Err(format!("Invalid device serial: {}", serial));
		}
		if !is_safe_name(name) {
			return Err("Invalid recording name".to_string());
		}
		let (w, h) = record_size(screen_w, screen_h);
		let size = format!("{}x{}", w, h);
		let remote_prefix = format!("/sdcard/tezzy-{}", name);
		let stop = Arc::new(AtomicBool::new(false));

		let (serial_c, prefix_c, stop_c) = (serial.to_string(), remote_prefix.clone(), stop.clone());
		let task = tokio::spawn(async move {
			let mut parts = 0u32;
			while !stop_c.load(Ordering::Relaxed) {
				let n = parts + 1;
				let remote = format!("{}-{:02}.mp4", prefix_c, n);
				let limit = SEGMENT_SECS.to_string();
				let began = Instant::now();
				let res = adb(
					&serial_c,
					&["shell", "screenrecord", "--size", &size, "--bit-rate", BIT_RATE, "--time-limit", &limit, &remote],
					SEGMENT_SECS as u64 + 30,
				)
				.await;
				let asked_to_end = stop_c.load(Ordering::Relaxed);
				// A part that dies at once, unasked, means this phone cannot record (old
				// Android, encoder refusing the size, phone unplugged): stop trying.
				if let Err(e) = res {
					if began.elapsed() < Duration::from_secs(3) && !asked_to_end {
						return if parts == 0 { Err(e) } else { Ok(parts) };
					}
				}
				parts = n;
			}
			Ok(parts)
		});

		Ok(Self { serial: serial.to_string(), remote_prefix, stop, task: Some(task) })
	}

	/// False when the phone stopped recording by itself (unplugged, or it cannot record).
	fn is_alive(&self) -> bool {
		self.task.as_ref().map_or(false, |t| !t.is_finished())
	}

	async fn finish(mut self, dest_dir: &Path, file_prefix: &str) -> Result<Vec<PathBuf>, String> {
		self.stop.store(true, Ordering::Relaxed);
		interrupt(&self.serial).await;

		let parts = match self.task.take() {
			Some(task) => match tokio::time::timeout(Duration::from_secs(20), task).await {
				Ok(Ok(Ok(n))) => n,
				Ok(Ok(Err(e))) => return Err(format!("this phone did not record: {}", e)),
				Ok(Err(e)) => return Err(format!("recorder task failed: {}", e)),
				Err(_) => return Err("the recorder did not stop in time".to_string()),
			},
			None => 0,
		};
		// screenrecord writes the end of the file just after SIGINT.
		tokio::time::sleep(Duration::from_millis(800)).await;

		std::fs::create_dir_all(dest_dir).map_err(|e| format!("Cannot create {}: {}", dest_dir.display(), e))?;
		let mut files = Vec::new();
		let mut kept = 0u32;
		for n in 1..=parts {
			let remote = format!("{}-{:02}.mp4", self.remote_prefix, n);
			// Number the kept files without gaps: a part stopped at once may be empty.
			let local = dest_dir.join(format!("{}-{:02}.mp4", file_prefix, kept + 1));
			let local_str = local.to_string_lossy().to_string();
			let pulled = adb(&self.serial, &["pull", &remote, &local_str], 180).await.is_ok();
			if pulled && std::fs::metadata(&local).map(|m| m.len() > 1024).unwrap_or(false) {
				kept += 1;
				files.push(local);
			} else {
				let _ = std::fs::remove_file(&local);
			}
			let _ = adb(&self.serial, &["shell", "rm", "-f", &remote], 10).await;
		}
		Ok(files)
	}
}

/// SIGINT lets screenrecord close the file properly; a kill would leave it unreadable.
async fn interrupt(serial: &str) {
	if adb(serial, &["shell", "pkill", "-INT", "screenrecord"], 10).await.is_err() {
		let _ = adb(serial, &["shell", "kill -2 $(pidof screenrecord)"], 10).await;
	}
}

impl Drop for ScreenRecorder {
	/// If a recording is dropped without `finish`, stop it anyway: otherwise the phone
	/// would keep starting new parts.
	fn drop(&mut self) {
		if self.task.is_some() {
			self.stop.store(true, Ordering::Relaxed);
			let _ = std::process::Command::new("adb")
				.args(["-s", &self.serial, "shell", "pkill", "-INT", "screenrecord"])
				.stdout(std::process::Stdio::null())
				.stderr(std::process::Stdio::null())
				.spawn();
		}
	}
}

// ── The shared recording (recording bar + AI agent) ───────────────────────

struct Active {
	rec: ScreenRecorder,
	dest: PathBuf,
	file_prefix: String,
	/// The agent run that started it, if any.
	owner_run: Option<String>,
	since: Instant,
}

static ACTIVE: OnceLock<Mutex<Option<Active>>> = OnceLock::new();

fn active() -> std::sync::MutexGuard<'static, Option<Active>> {
	ACTIVE.get_or_init(|| Mutex::new(None)).lock().unwrap_or_else(|p| p.into_inner())
}

#[derive(Debug, Clone, Serialize)]
pub struct RecordingStatus {
	pub active: bool,
	/// False when the phone stopped recording by itself; Stop still saves what was recorded.
	pub alive: bool,
	/// Time since the recording started.
	pub seconds: u64,
	pub folder: Option<String>,
	pub owner_run: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct RecordingSaved {
	pub folder: String,
	pub files: Vec<String>,
	pub error: Option<String>,
}

pub fn status() -> RecordingStatus {
	match active().as_ref() {
		Some(a) => RecordingStatus {
			active: true,
			alive: a.rec.is_alive(),
			seconds: a.since.elapsed().as_secs(),
			folder: Some(a.dest.to_string_lossy().to_string()),
			owner_run: a.owner_run.clone(),
		},
		None => RecordingStatus { active: false, alive: false, seconds: 0, folder: None, owner_run: None },
	}
}

fn emit(app: &AppHandle) -> RecordingStatus {
	let s = status();
	let _ = app.emit_all(STATE_EVENT, s.clone());
	s
}

/// Starts the shared recording. `name` names the parts on the phone; files go to `dest`
/// as `<file_prefix>-01.mp4`...
pub fn begin(
	app: &AppHandle,
	serial: &str,
	screen_w: i32,
	screen_h: i32,
	name: &str,
	dest: PathBuf,
	file_prefix: &str,
	owner_run: Option<String>,
) -> Result<RecordingStatus, String> {
	let mut guard = active();
	if guard.is_some() {
		return Err("A screen recording is already running.".to_string());
	}
	let rec = ScreenRecorder::start(serial, name, screen_w, screen_h)?;
	*guard = Some(Active {
		rec,
		dest,
		file_prefix: file_prefix.to_string(),
		owner_run,
		since: Instant::now(),
	});
	drop(guard);
	Ok(emit(app))
}

/// Stops the shared recording and saves it. With `only_run`, stops it only if that agent
/// run started it (an agent never stops a recording you started by hand).
pub async fn end(app: &AppHandle, only_run: Option<&str>) -> Option<RecordingSaved> {
	let taken = {
		let mut guard = active();
		match (guard.as_ref(), only_run) {
			(None, _) => None,
			(Some(a), Some(run)) if a.owner_run.as_deref() != Some(run) => None,
			_ => guard.take(),
		}
	};
	let a = taken?;
	emit(app);
	let folder = a.dest.to_string_lossy().to_string();
	Some(match a.rec.finish(&a.dest, &a.file_prefix).await {
		Ok(files) => RecordingSaved {
			folder,
			files: files.iter().map(|p| p.to_string_lossy().to_string()).collect(),
			error: None,
		},
		Err(e) => RecordingSaved { folder, files: Vec::new(), error: Some(e) },
	})
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn record_size_is_half_the_screen_in_multiples_of_16() {
		assert_eq!(record_size(1080, 2400), (528, 1200));
		assert_eq!(record_size(1440, 3200), (720, 1600));
		assert_eq!(record_size(100, 100), (160, 160));
	}

	#[test]
	fn names_are_safe_for_paths() {
		assert!(is_safe_name("rec-2026-12-06_10-15-30"));
		assert!(is_safe_name("agent-2026-12-06_10-15-30-2"));
		assert!(!is_safe_name("../x"));
		assert!(!is_safe_name("a b"));
		assert!(!is_safe_name(""));
	}
}
