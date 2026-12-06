#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod core;
mod drivers;
mod explorer;

fn main() {
	tauri::Builder::default()
		.invoke_handler(tauri::generate_handler![
			commands::devices::env_check,
			commands::devices::list_devices,
			commands::devices::set_active_device,
			commands::agent::run_ai_agent_cmd,
			commands::agent::stop_ai_agent_cmd,
			commands::bug_reports::fetch_bug_report,
			commands::runs::list_agent_runs,
			commands::runs::group_agent_runs,
			commands::recording::recording_start,
			commands::recording::recording_stop,
			commands::recording::recording_status,
			commands::requirements::extract_requirements,
			commands::keys::test_api_key,
			commands::scrcpy::start_scrcpy_preview,
			commands::scrcpy::stop_scrcpy_preview,
			commands::scrcpy::get_scrcpy_preview_status,
			commands::mirror::start_mirror,
			commands::mirror::set_mirror_bounds,
			commands::mirror::stop_mirror,
			commands::appearance::set_title_bar_theme,
			commands::display::get_screen_profile,
			commands::display::set_screen_profile,
			commands::display::reset_screen_profile,
			commands::apk::install_and_launch_apk,
			commands::appium::ensure_appium,
			commands::appium::start_appium,
			commands::appium::stop_appium,
			commands::appium::get_appium_status,
			commands::appium::create_appium_session,
			commands::appium::destroy_appium_session,
			commands::appium::action_tap,
			commands::appium::action_back,
			commands::appium::action_swipe,
			commands::appium::action_input,
			commands::appium::action_clear_field,
			commands::appium::action_screenshot,
			commands::appium::list_screenshots,
			commands::explorer::get_ui_hierarchy,
			commands::explorer::get_ui_snapshot,
			commands::explorer::get_device_screen_size,
		])
		.build(tauri::generate_context!())
		.expect("error while building tauri application")
		.run(|_app, event| {
			// Give the phone its real screen back if a phone profile is applied.
			if let tauri::RunEvent::Exit = event {
				commands::display::reset_on_exit();
				drivers::device_setup::restore_blocking();
			}
		});
}
