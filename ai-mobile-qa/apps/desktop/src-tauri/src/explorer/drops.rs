//! Evidence of a mid-run connection drop (roadmap 1.10).
//!
//! On DROPP the UiAutomator2 server restarted twice, right after a tap, with the USB cable
//! stable. Auto-reconnect covers it, but the cause was unknown because nothing was kept.
//! Now each drop saves, in `<run>/drops/drop-NN/`: the end of Appium's log, the phone's log
//! since the last step, and what happened; the likely cause is read from known log patterns
//! and listed in report.md.

use std::path::Path;

use serde::Serialize;

use crate::drivers::appium_server::appium_log_path;
use crate::drivers::device_signals::adb;

const APPIUM_TAIL_LINES: usize = 400;

#[derive(Debug, Clone, Serialize)]
pub struct DropRecord {
	pub n: u32,
	pub step: u32,
	/// The action just before the drop ("tap [3] button "Account"").
	pub after: String,
	pub folder: String,
	pub causes: Vec<String>,
}

/// Likely causes read from the phone's log and Appium's log. Empty: no known pattern.
pub fn likely_causes(logcat: &str, appium: &str) -> Vec<String> {
	let l = logcat.to_lowercase();
	let a = appium.to_lowercase();
	let mut causes = Vec::new();
	let mut add = |cond: bool, text: &str| {
		if cond && !causes.iter().any(|c: &String| c == text) {
			causes.push(text.to_string());
		}
	};
	let server_died = l.lines().any(|x| x.contains("io.appium.uiautomator2") && (x.contains("died") || x.contains("kill") || x.contains("force stopping")));
	add(l.contains("lowmemorykiller") || l.contains("lmkd") || l.contains("low memory"),
		"Android was low on memory and killed processes (the app under test may use a lot of memory on that screen)");
	add(server_died, "Android stopped the UiAutomator2 test server on the phone");
	add(l.lines().any(|x| x.contains("fatal exception") && x.contains("io.appium")) || a.contains("instrumentation process is not running"),
		"The UiAutomator2 test server crashed (its instrumentation stopped)");
	add(a.contains("device offline") || a.contains("device not found") || a.contains("no devices/emulators found") || a.contains("device '") && a.contains("not found"),
		"adb lost the phone (USB or wireless debugging dropped)");
	add(a.contains("socket hang up") || a.contains("econnreset") || a.contains("econnrefused"),
		"Appium lost its connection to the test server on the phone");
	add(a.contains("waitforidle") || a.contains("wait for idle") || a.contains("timed out waiting"),
		"UiAutomator2 timed out waiting for the app to become idle (long animations or a busy main thread)");
	causes
}

fn tail(text: &str, lines: usize) -> String {
	let all: Vec<&str> = text.lines().collect();
	all[all.len().saturating_sub(lines)..].join("\n")
}

/// Saves the evidence of drop `n` and reads its likely cause. Best effort: never fails the run.
pub async fn capture(serial: &str, run_dir: &Path, n: u32, step: u32, after: &str, error: &str) -> DropRecord {
	let dir = run_dir.join("drops").join(format!("drop-{:02}", n));
	let _ = std::fs::create_dir_all(&dir);

	let appium = match appium_log_path() {
		Some(p) => tail(&std::fs::read_to_string(&p).unwrap_or_default(), APPIUM_TAIL_LINES),
		None => "(Appium was not started by Tezzy, so its log is not available. Start it from the Automation tab.)".into(),
	};
	// The phone's log since the last step (the agent clears it each step).
	let logcat = adb(serial, &["logcat", "-d", "-v", "time", "-b", "main", "-b", "system", "-b", "crash"], 15)
		.await
		.unwrap_or_else(|e| format!("(the phone's log could not be read: {})", e));

	let causes = likely_causes(&logcat, &appium);
	let what = format!(
		"Drop {} at step {}\nAfter: {}\nError: {}\nLikely cause:\n{}\n",
		n,
		step,
		after,
		error,
		if causes.is_empty() { "  none of the known patterns: see appium.log and logcat.txt".to_string() }
		else { causes.iter().map(|c| format!("  - {}", c)).collect::<Vec<_>>().join("\n") }
	);
	let _ = std::fs::write(dir.join("appium.log"), appium);
	let _ = std::fs::write(dir.join("logcat.txt"), logcat);
	let _ = std::fs::write(dir.join("what-happened.txt"), what);

	DropRecord { n, step, after: after.to_string(), folder: format!("drops/drop-{:02}", n), causes }
}

/// The "Connection drops" section of report.md (empty when the run had none).
pub fn report_section(drops: &[DropRecord]) -> String {
	if drops.is_empty() {
		return String::new();
	}
	let mut out = format!("\n## Connection drops ({})\n\nTezzy reconnected each time; the logs are in the run folder.\n\n", drops.len());
	for d in drops {
		let cause = if d.causes.is_empty() { "no known cause in the logs".to_string() } else { d.causes.join("; ") };
		out.push_str(&format!(
			"- **Drop {}** at step {:02}, after `{}`: {}. Logs: [{}]({}/what-happened.txt)\n",
			d.n, d.step, d.after.replace('`', "'"), cause, d.folder, d.folder
		));
	}
	out
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn reads_known_causes_from_the_logs() {
		let logcat = "12-06 10:01:02.123 I/ActivityManager( 999): Process io.appium.uiautomator2.server (pid 4321) has died: fg TOP\n\
		              12-06 10:01:02.100 I/lowmemorykiller(  88): Kill 'com.example' (1234), adj 0";
		let appium = "[HTTP] --> POST /session/x/actions\n[UiAutomator2] The instrumentation process is not running (probably crashed)";
		let causes = likely_causes(logcat, appium);
		assert_eq!(causes.len(), 3);
		assert!(causes[0].contains("low on memory"));
		assert!(causes[1].contains("stopped the UiAutomator2"));
		assert!(causes[2].contains("crashed"));
		assert!(likely_causes("nothing", "nothing").is_empty());
		assert!(likely_causes("", "Error: socket hang up")[0].contains("lost its connection"));
	}

	#[test]
	fn the_report_lists_each_drop() {
		let drops = vec![DropRecord { n: 1, step: 7, after: "tap [3] button \"Account\"".into(), folder: "drops/drop-01".into(), causes: vec![] }];
		let md = report_section(&drops);
		assert!(md.contains("## Connection drops (1)"));
		assert!(md.contains("**Drop 1** at step 07, after `tap [3] button \"Account\"`: no known cause in the logs"));
		assert!(report_section(&[]).is_empty());
	}
}
