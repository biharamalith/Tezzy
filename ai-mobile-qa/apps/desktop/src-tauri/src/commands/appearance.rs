//! Window appearance that the web page cannot set itself: the title bar colour.

use tauri::Window;

/// Makes the Windows title bar dark or light, to match Tezzy's theme.
#[tauri::command]
pub fn set_title_bar_theme(window: Window, dark: bool) -> Result<(), String> {
	#[cfg(windows)]
	{
		let hwnd = window.hwnd().map_err(|e| e.to_string())?.0;
		imp::set_dark_title_bar(hwnd, dark)
	}
	#[cfg(not(windows))]
	{
		let _ = (window, dark);
		Ok(())
	}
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
