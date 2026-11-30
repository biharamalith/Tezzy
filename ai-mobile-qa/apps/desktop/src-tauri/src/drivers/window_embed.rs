//! Puts another program's window (scrcpy) inside Tezzy's window, as a child window.
//!
//! Windows only: it uses `SetParent` from user32. The child keeps rendering itself
//! (full frame rate, keyboard and mouse go straight to scrcpy); Tezzy only decides
//! where it sits. On other systems every call returns an error.

#[cfg(windows)]
mod imp {
	use std::time::{Duration, Instant};

	const GWL_STYLE: i32 = -16;
	const WS_CHILD: isize = 0x4000_0000;
	const WS_VISIBLE: isize = 0x1000_0000;
	const WS_CLIPSIBLINGS: isize = 0x0400_0000;
	const WS_POPUP: isize = 0x8000_0000u32 as i32 as isize;
	const WS_CAPTION: isize = 0x00C0_0000;
	const WS_THICKFRAME: isize = 0x0004_0000;
	const WS_SYSMENU: isize = 0x0008_0000;
	const WS_MINIMIZEBOX: isize = 0x0002_0000;
	const WS_MAXIMIZEBOX: isize = 0x0001_0000;
	const HWND_TOP: isize = 0;
	const SWP_NOACTIVATE: u32 = 0x0010;
	const SWP_SHOWWINDOW: u32 = 0x0040;
	const SWP_FRAMECHANGED: u32 = 0x0020;
	const SW_HIDE: i32 = 0;

	#[link(name = "user32")]
	extern "system" {
		fn EnumWindows(callback: unsafe extern "system" fn(isize, isize) -> i32, lparam: isize) -> i32;
		fn GetWindowThreadProcessId(hwnd: isize, pid: *mut u32) -> u32;
		fn IsWindowVisible(hwnd: isize) -> i32;
		fn IsWindow(hwnd: isize) -> i32;
		fn SetParent(child: isize, parent: isize) -> isize;
		fn GetWindowLongPtrW(hwnd: isize, index: i32) -> isize;
		fn SetWindowLongPtrW(hwnd: isize, index: i32, value: isize) -> isize;
		fn SetWindowPos(hwnd: isize, after: isize, x: i32, y: i32, cx: i32, cy: i32, flags: u32) -> i32;
		fn ShowWindow(hwnd: isize, cmd: i32) -> i32;
		fn SetWindowRgn(hwnd: isize, region: isize, redraw: i32) -> i32;
	}

	#[link(name = "gdi32")]
	extern "system" {
		fn CreateRoundRectRgn(x1: i32, y1: i32, x2: i32, y2: i32, w: i32, h: i32) -> isize;
	}

	struct Search {
		pid: u32,
		found: isize,
	}

	unsafe extern "system" fn match_pid(hwnd: isize, lparam: isize) -> i32 {
		let search = &mut *(lparam as *mut Search);
		let mut pid = 0u32;
		GetWindowThreadProcessId(hwnd, &mut pid);
		if pid == search.pid && IsWindowVisible(hwnd) != 0 {
			search.found = hwnd;
			return 0; // stop
		}
		1
	}

	/// The visible top-level window of process `pid`, waiting up to `timeout` for it to open.
	pub fn find_window_of_process(pid: u32, timeout: Duration) -> Option<isize> {
		let deadline = Instant::now() + timeout;
		loop {
			let mut search = Search { pid, found: 0 };
			unsafe { EnumWindows(match_pid, &mut search as *mut Search as isize) };
			if search.found != 0 {
				return Some(search.found);
			}
			if Instant::now() >= deadline {
				return None;
			}
			std::thread::sleep(Duration::from_millis(100));
		}
	}

	/// Makes `child` a borderless child window of `parent`.
	pub fn attach(child: isize, parent: isize) -> Result<(), String> {
		unsafe {
			let style = GetWindowLongPtrW(child, GWL_STYLE);
			let frame = WS_POPUP | WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX;
			SetWindowLongPtrW(child, GWL_STYLE, (style & !frame) | WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS);
			if SetParent(child, parent) == 0 {
				return Err("SetParent failed".to_string());
			}
			SetWindowPos(child, HWND_TOP, 0, 0, 0, 0, SWP_FRAMECHANGED | SWP_NOACTIVATE);
		}
		Ok(())
	}

	/// Places `child` at (x, y) with size (w, h), in physical pixels of the parent's client area,
	/// with corners rounded to `radius` pixels (0 = square).
	pub fn place(child: isize, x: i32, y: i32, w: i32, h: i32, radius: i32) -> Result<(), String> {
		unsafe {
			if IsWindow(child) == 0 {
				return Err("the mirror window is gone".to_string());
			}
			let (w, h) = (w.max(1), h.max(1));
			// On top of the webview, which is a sibling child window.
			SetWindowPos(child, HWND_TOP, x, y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW);
			// The window's shape: Windows takes ownership of the region. Null = rectangle.
			let region = if radius > 0 { CreateRoundRectRgn(0, 0, w + 1, h + 1, radius * 2, radius * 2) } else { 0 };
			SetWindowRgn(child, region, 1);
		}
		Ok(())
	}

	pub fn hide(child: isize) {
		unsafe {
			if IsWindow(child) != 0 {
				ShowWindow(child, SW_HIDE);
			}
		}
	}
}

#[cfg(windows)]
pub use imp::{attach, find_window_of_process, hide, place};

#[cfg(not(windows))]
mod imp_other {
	use std::time::Duration;
	pub fn find_window_of_process(_pid: u32, _timeout: Duration) -> Option<isize> {
		None
	}
	pub fn attach(_child: isize, _parent: isize) -> Result<(), String> {
		Err("Embedding the mirror is only supported on Windows".to_string())
	}
	pub fn place(_child: isize, _x: i32, _y: i32, _w: i32, _h: i32, _radius: i32) -> Result<(), String> {
		Err("Embedding the mirror is only supported on Windows".to_string())
	}
	pub fn hide(_child: isize) {}
}

#[cfg(not(windows))]
pub use imp_other::{attach, find_window_of_process, hide, place};
