//! Bug check mode (7.1): read a bug from its link, so the agent can reproduce it or check its fix.
//!
//! - GitHub issue: `owner/repo#123` or its URL. Uses the `gh` CLI when it is installed (your own
//!   sign-in, so private repos work), else GitHub's public API (`GITHUB_TOKEN` if set).
//! - Trello card: its URL. Public boards work as is; private boards need `TRELLO_KEY` and
//!   `TRELLO_TOKEN` in the environment, otherwise paste the card's text.
//! Anything else (Jira, e-mail, chat): paste the text in the app, no fetch needed.

use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tokio::process::Command;

const MAX_TEXT: usize = 20_000;
const MAX_COMMENTS: usize = 10;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct FetchedBug {
	pub title: String,
	pub text: String,
	/// "github" or "trello"
	pub source: String,
	pub url: String,
}

#[derive(Debug, PartialEq)]
enum Link {
	GitHub { owner: String, repo: String, number: u64 },
	Trello { card: String },
}

fn safe_part(s: &str) -> bool {
	!s.is_empty() && s.len() <= 100 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_' || c == '.')
}

fn parse_link(input: &str) -> Option<Link> {
	let s = input.trim().trim_end_matches('/');
	// owner/repo#123 (exactly: a link with "#comment" falls through to the URL forms below)
	if let Some((repo_part, num)) = s.split_once('#') {
		if let (Some((owner, repo)), Ok(number)) = (repo_part.split_once('/'), num.parse::<u64>()) {
			if !repo.contains('/') && safe_part(owner) && safe_part(repo) && !owner.contains('.') {
				return Some(Link::GitHub { owner: owner.into(), repo: repo.into(), number });
			}
		}
	}
	let path = s
		.strip_prefix("https://")
		.or_else(|| s.strip_prefix("http://"))
		.unwrap_or(s)
		.trim_start_matches("www.");
	let path = path.split(['?', '#']).next().unwrap_or(path);
	let parts: Vec<&str> = path.split('/').collect();
	match parts.as_slice() {
		["github.com", owner, repo, "issues" | "pull", num, ..] => {
			let number = num.parse().ok()?;
			(safe_part(owner) && safe_part(repo)).then(|| Link::GitHub { owner: (*owner).into(), repo: (*repo).into(), number })
		}
		["trello.com", "c", card, ..] => safe_part(card).then(|| Link::Trello { card: (*card).into() }),
		_ => None,
	}
}

fn cut(text: String) -> String {
	if text.chars().count() <= MAX_TEXT {
		text
	} else {
		format!("{}\n[... cut]", text.chars().take(MAX_TEXT).collect::<String>())
	}
}

fn client() -> Result<reqwest::Client, String> {
	reqwest::Client::builder()
		.timeout(Duration::from_secs(20))
		.user_agent("Tezzy-desktop")
		.build()
		.map_err(|e| e.to_string())
}

/// The issue through the gh CLI, if it is installed and signed in.
async fn github_via_gh(owner: &str, repo: &str, number: u64) -> Option<Value> {
	let child = Command::new("gh")
		.args(["issue", "view", &number.to_string(), "-R", &format!("{}/{}", owner, repo), "--json", "title,body,url,comments"])
		.stdout(Stdio::piped())
		.stderr(Stdio::null())
		.kill_on_drop(true)
		.spawn()
		.ok()?;
	let out = tokio::time::timeout(Duration::from_secs(20), child.wait_with_output()).await.ok()?.ok()?;
	if !out.status.success() {
		return None;
	}
	serde_json::from_slice(&out.stdout).ok()
}

async fn github_via_api(owner: &str, repo: &str, number: u64) -> Result<Value, String> {
	let http = client()?;
	let get = |url: String| {
		let mut req = http.get(url).header("Accept", "application/vnd.github+json");
		if let Ok(token) = std::env::var("GITHUB_TOKEN") {
			if !token.trim().is_empty() {
				req = req.bearer_auth(token.trim());
			}
		}
		req
	};
	let base = format!("https://api.github.com/repos/{}/{}/issues/{}", owner, repo, number);
	let resp = get(base.clone()).send().await.map_err(|e| format!("GitHub could not be reached: {}", e))?;
	match resp.status().as_u16() {
		200 => {}
		404 => return Err("GitHub issue not found, or the repo is private (install and sign in to the gh CLI, or paste the text)".into()),
		403 | 429 => return Err("GitHub refused the request (rate limit): try again later, or paste the text".into()),
		code => return Err(format!("GitHub answered {}", code)),
	}
	let mut issue: Value = resp.json().await.map_err(|e| e.to_string())?;
	if issue.get("comments").and_then(Value::as_u64).unwrap_or(0) > 0 {
		if let Ok(r) = get(format!("{}/comments?per_page={}", base, MAX_COMMENTS)).send().await {
			if let Ok(list) = r.json::<Value>().await {
				// Same shape as gh: [{author: {login}, body}]
				let comments: Vec<Value> = list.as_array().into_iter().flatten()
					.map(|c| serde_json::json!({
						"author": { "login": c.pointer("/user/login").cloned().unwrap_or(Value::Null) },
						"body": c.get("body").cloned().unwrap_or(Value::Null),
					}))
					.collect();
				issue["comments"] = Value::Array(comments);
			}
		}
	}
	issue["url"] = issue.get("html_url").cloned().unwrap_or(Value::Null);
	Ok(issue)
}

fn github_text(issue: &Value) -> String {
	let mut text = issue.get("body").and_then(Value::as_str).unwrap_or("").trim().to_string();
	let comments: Vec<String> = issue.get("comments").and_then(Value::as_array).into_iter().flatten()
		.take(MAX_COMMENTS)
		.filter_map(|c| {
			let body = c.get("body").and_then(Value::as_str)?.trim();
			let who = c.pointer("/author/login").and_then(Value::as_str).unwrap_or("someone");
			(!body.is_empty()).then(|| format!("- {}: {}", who, body))
		})
		.collect();
	if !comments.is_empty() {
		text.push_str("\n\nComments:\n");
		text.push_str(&comments.join("\n"));
	}
	text
}

async fn fetch_trello(card: &str) -> Result<Value, String> {
	let http = client()?;
	let key = std::env::var("TRELLO_KEY").ok().filter(|k| !k.trim().is_empty());
	let token = std::env::var("TRELLO_TOKEN").ok().filter(|t| !t.trim().is_empty());
	let resp = match (key, token) {
		(Some(k), Some(t)) => http
			.get(format!("https://api.trello.com/1/cards/{}", card))
			.query(&[("key", k.trim()), ("token", t.trim()), ("fields", "name,desc,url")])
			.send()
			.await,
		// A public card's JSON, without an API key.
		_ => http.get(format!("https://trello.com/c/{}.json", card)).send().await,
	}
	.map_err(|e| format!("Trello could not be reached: {}", e))?;
	match resp.status().as_u16() {
		200 => resp.json().await.map_err(|e| e.to_string()),
		401 | 403 | 404 => Err("This Trello card is private or does not exist: paste its text instead \
			 (or set TRELLO_KEY and TRELLO_TOKEN)".into()),
		code => Err(format!("Trello answered {}", code)),
	}
}

/// Reads a bug from a GitHub issue or a Trello card link.
#[tauri::command]
pub async fn fetch_bug_report(link: String) -> Result<FetchedBug, String> {
	match parse_link(&link) {
		Some(Link::GitHub { owner, repo, number }) => {
			let issue = match github_via_gh(&owner, &repo, number).await {
				Some(v) => v,
				None => github_via_api(&owner, &repo, number).await?,
			};
			Ok(FetchedBug {
				title: issue.get("title").and_then(Value::as_str).unwrap_or("").to_string(),
				text: cut(github_text(&issue)),
				source: "github".into(),
				url: issue.get("url").and_then(Value::as_str)
					.map(str::to_string)
					.unwrap_or_else(|| format!("https://github.com/{}/{}/issues/{}", owner, repo, number)),
			})
		}
		Some(Link::Trello { card }) => {
			let c = fetch_trello(&card).await?;
			Ok(FetchedBug {
				title: c.get("name").and_then(Value::as_str).unwrap_or("").to_string(),
				text: cut(c.get("desc").and_then(Value::as_str).unwrap_or("").to_string()),
				source: "trello".into(),
				url: c.get("url").and_then(Value::as_str).map(str::to_string)
					.unwrap_or_else(|| format!("https://trello.com/c/{}", card)),
			})
		}
		None => Err("Not a GitHub issue or Trello card link. For anything else, paste the bug's text.".into()),
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn reads_github_and_trello_links() {
		let gh = |o: &str, r: &str, n| Some(Link::GitHub { owner: o.into(), repo: r.into(), number: n });
		assert_eq!(parse_link("localsend/localsend#123"), gh("localsend", "localsend", 123));
		assert_eq!(parse_link("https://github.com/ankidroid/Anki-Android/issues/42"), gh("ankidroid", "Anki-Android", 42));
		assert_eq!(parse_link("github.com/a/b/issues/7#issuecomment-1"), gh("a", "b", 7));
		assert_eq!(parse_link("https://trello.com/c/AbCd1234/57-login-bug"), Some(Link::Trello { card: "AbCd1234".into() }));
		assert_eq!(parse_link("https://jira.example.com/browse/X-1"), None);
		assert_eq!(parse_link("a b/c#1"), None);
		assert_eq!(parse_link("a/b#x"), None);
	}

	#[test]
	fn issue_text_includes_comments() {
		let issue = serde_json::json!({
			"body": "Steps: tap Save",
			"comments": [{"author": {"login": "dev"}, "body": "Fixed in 1.2"}, {"author": {"login": "qa"}, "body": "  "}]
		});
		assert_eq!(github_text(&issue), "Steps: tap Save\n\nComments:\n- dev: Fixed in 1.2");
	}
}
