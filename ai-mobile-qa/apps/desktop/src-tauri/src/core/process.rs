use std::collections::HashSet;
use std::process::Command;

use tauri::async_runtime;

/// Captured output for short-lived commands (e.g., `adb devices -l`).
#[derive(Debug, Clone)]
pub struct CapturedOutput {
	pub status: i32,
	pub stdout: String,
	pub stderr: String,
}

/// Error wrapper with a user-facing message.
#[derive(Debug, Clone)]
pub struct ProcessError {
	pub message: String,
}

/// Executes trusted binaries without invoking a shell.
///
/// Security: executable names are allowlisted and validated to be bare names,
/// preventing path traversal or user-supplied shell injection.
pub struct ProcessRunner {
	allowlist: HashSet<String>,
}

impl ProcessRunner {
	pub fn new() -> Self {
		let mut allowlist = HashSet::new();
		allowlist.insert("adb".to_string());
		allowlist.insert("scrcpy".to_string());

		Self { allowlist }
	}

	fn validate_exe(&self, exe: &str) -> Result<(), ProcessError> {
		if exe.contains('/') || exe.contains('\\') {
			return Err(ProcessError {
				message: "Executable must be a bare name, not a path".to_string(),
			});
		}

		if !self.allowlist.contains(exe) {
			return Err(ProcessError {
				message: format!("Executable is not allowlisted: {exe}"),
			});
		}

		Ok(())
	}

	/// Run a short-lived command and capture stdout/stderr.
	///
	/// Complexity: O(n) in output length.
	pub async fn run_capture(
		&self,
		exe: &str,
		args: &[String],
	) -> Result<CapturedOutput, ProcessError> {
		self.validate_exe(exe)?;

		let exe = exe.to_string();
		let args = args.to_vec();

		let output = async_runtime::spawn_blocking(move || {
			Command::new(exe)
				.args(args)
				.output()
				.map_err(|err| ProcessError {
					message: format!("Failed to run command: {err}"),
				})
		})
		.await
		.map_err(|err| ProcessError {
			message: format!("Command task failed: {err}"),
		})??;

		Ok(CapturedOutput {
			status: output.status.code().unwrap_or(-1),
			stdout: String::from_utf8_lossy(&output.stdout).to_string(),
			stderr: String::from_utf8_lossy(&output.stderr).to_string(),
		})
	}
}
