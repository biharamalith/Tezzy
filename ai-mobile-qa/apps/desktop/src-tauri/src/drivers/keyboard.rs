//! Is the on-screen keyboard open, and which rows of the screen does it cover? (roadmap 1.2)
//!
//! Android versions say it differently, so several signals are read:
//! - `dumpsys input_method`: `mInputShown=true` (older Android) or `mImeWindowVis=0x3`
//!   (bit 0x2 = visible, newer Android);
//! - `dumpsys window InputMethod`: the keyboard window, `isVisible=true` / `isOnScreen=true`,
//!   its `mFrame=[l,t][r,b]` (or `frame=`) and `mGivenContentInsets=[l,t][r,b]`: the keys start
//!   `insets.top` below the frame's top, because the window often spans the whole screen.
//! When nothing can be read, the result is None and the agent is told nothing (as before 1.2).

use serde::Serialize;

use crate::drivers::device_signals::adb;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Keyboard {
	pub shown: bool,
	/// The rows it covers, in device pixels. 0..0 with `estimated` when the phone did not say.
	pub top: i32,
	pub bottom: i32,
	pub estimated: bool,
}

/// `[l,t][r,b]` right after `key` on any line.
fn rect_after(dump: &str, key: &str) -> Option<(i32, i32, i32, i32)> {
	dump.lines().find_map(|line| {
		let rest = &line[line.find(key)? + key.len()..];
		let nums: Vec<i32> = rest
			.split(|c: char| !(c.is_ascii_digit() || c == '-'))
			.filter(|s| !s.is_empty())
			.take(4)
			.filter_map(|s| s.parse().ok())
			.collect();
		(nums.len() == 4 && rest.starts_with('[')).then(|| (nums[0], nums[1], nums[2], nums[3]))
	})
}

fn flag(dump: &str, key: &str) -> Option<bool> {
	dump.split_whitespace().find_map(|tok| match tok.strip_prefix(key) {
		Some("true") => Some(true),
		Some("false") => Some(false),
		_ => None,
	})
}

/// From `dumpsys input_method`: Some(shown) when a known field says, None otherwise.
pub fn parse_input_method(dump: &str) -> Option<bool> {
	if let Some(v) = flag(dump, "mInputShown=") {
		return Some(v);
	}
	dump.split_whitespace().find_map(|tok| {
		let hex = tok.strip_prefix("mImeWindowVis=")?.trim_start_matches("0x");
		u32::from_str_radix(hex, 16).ok().map(|v| v & 0x2 != 0)
	})
}

/// From `dumpsys window InputMethod`: (visible, covered rows top..bottom).
pub fn parse_ime_window(dump: &str) -> (Option<bool>, Option<(i32, i32)>) {
	if !dump.contains("InputMethod") {
		return (None, None);
	}
	let visible = flag(dump, "isVisible=")
		.or_else(|| flag(dump, "isOnScreen="))
		.or_else(|| flag(dump, "mHasSurface="));
	let frame = rect_after(dump, "mFrame=").or_else(|| rect_after(dump, " frame="));
	let rows = frame.map(|(_, t, _, b)| {
		let inset_top = rect_after(dump, "mGivenContentInsets=").map_or(0, |(_, it, _, _)| it.max(0));
		(t + inset_top, b)
	});
	(visible, rows.filter(|(t, b)| b > t))
}

/// Combines both dumps. None: the phone did not say whether the keyboard is open.
pub fn combine(input_method: Option<&str>, window: Option<&str>) -> Option<Keyboard> {
	let shown = input_method.and_then(parse_input_method);
	let (visible, rows) = window.map(parse_ime_window).unwrap_or((None, None));
	let shown = shown.or(visible)?;
	if !shown {
		return Some(Keyboard { shown: false, top: 0, bottom: 0, estimated: false });
	}
	Some(match rows {
		Some((top, bottom)) => Keyboard { shown: true, top, bottom, estimated: false },
		None => Keyboard { shown: true, top: 0, bottom: 0, estimated: true },
	})
}

pub async fn read(serial: &str) -> Option<Keyboard> {
	let im = adb(serial, &["shell", "dumpsys", "input_method"], 8).await.ok();
	let win = adb(serial, &["shell", "dumpsys", "window", "InputMethod"], 8).await.ok();
	combine(im.as_deref(), win.as_deref())
}

#[cfg(test)]
mod tests {
	use super::*;

	// Shapes of real `dumpsys window InputMethod` output.
	const WINDOW_FULLSCREEN_WITH_INSETS: &str = "Window #5 Window{a1b u0 InputMethod}:\n    mGivenContentInsets=[0,1048][0,0] mGivenVisibleInsets=[0,1048][0,0]\n    mHasSurface=true isReadyForDisplay()=true\n    Frames: parent=[0,72][1080,2340] display=[0,72][1080,2340]\n    mFrame=[0,72][1080,2340] last=[0,72][1080,2340]\n    isOnScreen=true\n    isVisible=true";
	const WINDOW_FRAME_ONLY: &str = "Window #3 Window{f00 u0 InputMethod}:\n    Frames: parent=[0,0][1080,2400] display=[0,0][1080,2400] frame=[0,1306][1080,2400]\n    isVisible=true";
	const WINDOW_HIDDEN: &str = "Window #3 Window{f00 u0 InputMethod}:\n    mHasSurface=false\n    isOnScreen=false\n    isVisible=false";

	#[test]
	fn reads_where_the_keyboard_is() {
		assert_eq!(combine(Some("  mInputShown=true\n"), Some(WINDOW_FULLSCREEN_WITH_INSETS)),
			Some(Keyboard { shown: true, top: 1120, bottom: 2340, estimated: false }));
		assert_eq!(combine(None, Some(WINDOW_FRAME_ONLY)),
			Some(Keyboard { shown: true, top: 1306, bottom: 2400, estimated: false }));
	}

	#[test]
	fn newer_android_says_it_with_window_visibility_flags() {
		assert_eq!(parse_input_method("  mImeWindowVis=0x3 mBackDisposition=0"), Some(true));
		assert_eq!(parse_input_method("  mImeWindowVis=0x1"), Some(false));
		assert_eq!(parse_input_method("nothing useful"), None);
	}

	#[test]
	fn hidden_unknown_and_position_unknown() {
		assert_eq!(combine(Some("mInputShown=false"), Some(WINDOW_HIDDEN)).map(|k| k.shown), Some(false));
		assert_eq!(combine(Some("no fields"), Some("no ime window here")), None);
		let est = combine(Some("mInputShown=true"), None).unwrap();
		assert!(est.shown && est.estimated && est.top == 0);
	}
}
