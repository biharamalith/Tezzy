//! Window appearance that the web page cannot set itself: the title bar colour.

use tauri::Window;

/// Makes the Windows title bar dark or light, to match Tezzy's theme. `caption` ("#RRGGBB")
/// also colours it, like the Light theme's lavender frame: Windows 11 only, ignored elsewhere.
#[tauri::command]
pub fn set_title_bar_theme(window: Window, dark: bool, caption: Option<String>) -> Result<(), String> {
	let caption = caption.as_deref().and_then(parse_hex_color);
	#[cfg(windows)]
	{
		let hwnd = window.hwnd().map_err(|e| e.to_string())?.0;
		imp::set_caption_color(hwnd, caption);
		imp::set_dark_title_bar(hwnd, dark)
	}
	#[cfg(not(windows))]
	{
		let _ = (window, dark, caption);
		Ok(())
	}
}

/// "#D6CCF7" -> (0xD6, 0xCC, 0xF7). Anything else -> None (the default title bar colour).
fn parse_hex_color(s: &str) -> Option<(u8, u8, u8)> {
	let hex = s.trim().strip_prefix('#')?;
	if hex.len() != 6 || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
		return None;
	}
	let byte = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).ok();
	Some((byte(0)?, byte(2)?, byte(4)?))
}

#[cfg(windows)]
mod imp {
	/// DWMWA_USE_IMMERSIVE_DARK_MODE: 20 on Windows 10 2004+ and 11, 19 on older Windows 10 builds.
	const DARK_MODE_ATTRIBUTES: [u32; 2] = [20, 19];
	const SWP_NOSIZE: u32 = 0x0001;
	const SWP_NOMOVE: u32 = 0x0002;
	const SWP_NOZORDER: u32 = 0x0004;
	const SWP_NOACTIVATE: u32 = 0x0010;
	const SWP_FRAMECHANGED: u32 = 0x0020;

	#[link(name = "dwmapi")]
	extern "system" {
		fn DwmSetWindowAttribute(hwnd: isize, attribute: u32, value: *const i32, size: u32) -> i32;
	}

	#[link(name = "user32")]
	extern "system" {
		fn SetWindowPos(hwnd: isize, after: isize, x: i32, y: i32, cx: i32, cy: i32, flags: u32) -> i32;
	}

	/// DWMWA_CAPTION_COLOR (Windows 11 build 22000+). Older Windows refuse it: nothing changes.
	const CAPTION_COLOR_ATTRIBUTE: u32 = 35;
	/// DWMWA_COLOR_DEFAULT: back to the system's own title bar colour.
	const COLOR_DEFAULT: u32 = 0xFFFF_FFFF;

	pub fn set_caption_color(hwnd: isize, rgb: Option<(u8, u8, u8)>) {
		// COLORREF is 0x00BBGGRR.
		let value = rgb.map_or(COLOR_DEFAULT, |(r, g, b)| (b as u32) << 16 | (g as u32) << 8 | r as u32);
		unsafe {
			DwmSetWindowAttribute(hwnd, CAPTION_COLOR_ATTRIBUTE, &value as *const u32 as *const i32, std::mem::size_of::<u32>() as u32);
		}
	}

	pub fn set_dark_title_bar(hwnd: isize, dark: bool) -> Result<(), String> {
		let value: i32 = dark as i32;
		let applied = DARK_MODE_ATTRIBUTES.iter().any(|&attribute| unsafe {
			DwmSetWindowAttribute(hwnd, attribute, &value, std::mem::size_of::<i32>() as u32) == 0
		});
		if !applied {
			return Err("This version of Windows cannot change the title bar colour".to_string());
		}
		// Windows repaints the title bar only when the frame changes.
		unsafe {
			SetWindowPos(hwnd, 0, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
		}
		Ok(())
	}
}

#[cfg(test)]
mod tests {
	use super::parse_hex_color;

	#[test]
	fn reads_hex_colours_only() {
		assert_eq!(parse_hex_color("#D6CCF7"), Some((0xD6, 0xCC, 0xF7)));
		assert_eq!(parse_hex_color(" #d6ccf7 "), Some((0xD6, 0xCC, 0xF7)));
		assert_eq!(parse_hex_color(""), None);
		assert_eq!(parse_hex_color("var(--frame)"), None);
		assert_eq!(parse_hex_color("#FFF"), None);
	}
}
