import { useState } from "react";
import { BugMode, BugReport, BugVerdict, invokeFetchBugReport } from "../../lib/tauri";
import { T, alpha } from "../../app/theme";

export const EMPTY_BUG: BugReport = { title: "", text: "", source: "text", url: "" };

const field: React.CSSProperties = {
    width: "100%", boxSizing: "border-box", background: T.input, border: `1px solid ${T.border}`,
    color: T.text, padding: "7px 9px", borderRadius: 6, fontSize: 12, outline: "none", fontFamily: "inherit",
};

const MODES: { id: BugMode; label: string; hint: string }[] = [
    { id: "reproduce", label: "Reproduce a bug", hint: "Does this reported bug happen in this build?" },
    { id: "verify_fix", label: "Check a fix", hint: "The bug was fixed: is it really gone in this build?" },
];

/** Where the bug comes from (link or pasted text), what it says, and what to check. */
export function BugCheckForm({ bug, onBug, mode, onMode, disabled }: {
    bug: BugReport;
    onBug: (b: BugReport) => void;
    mode: BugMode;
    onMode: (m: BugMode) => void;
    disabled?: boolean;
}) {
    const [link, setLink] = useState(bug.url);
    const [fetching, setFetching] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function fetchLink() {
        setFetching(true); setError(null);
        try {
            onBug(await invokeFetchBugReport(link.trim()));
        } catch (e) {
            setError(String(e));
        } finally {
            setFetching(false);
        }
    }

    const canFetch = !disabled && !fetching && link.trim().length > 0;

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                {MODES.map((m) => {
                    const active = mode === m.id;
                    return (
                        <label key={m.id} style={{
                            flex: "1 1 220px", display: "flex", gap: 8, alignItems: "flex-start", cursor: disabled ? "default" : "pointer",
                            padding: "8px 10px", borderRadius: 8, fontSize: 12,
                            border: `1px solid ${active ? alpha(T.accent, 0.5) : T.border}`,
                            background: active ? alpha(T.accent, 0.08) : "transparent",
                        }}>
                            <input type="radio" name="bug-mode" checked={active} disabled={disabled} onChange={() => onMode(m.id)} />
                            <span>
                                <b style={{ color: T.text }}>{m.label}</b>
                                <span style={{ display: "block", color: T.muted, marginTop: 2 }}>{m.hint}</span>
                            </span>
                        </label>
                    );
                })}
            </div>

            <div>
                <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.6px", textTransform: "uppercase", color: T.dim, display: "block", marginBottom: 5 }}>
                    GitHub issue or Trello card (optional)
                </span>
                <div style={{ display: "flex", gap: 8 }}>
                    <input style={field} value={link} disabled={disabled}
                        placeholder="owner/repo#123, https://github.com/.../issues/123 or https://trello.com/c/..."
                        onChange={(e) => setLink(e.target.value)}
                        onKeyDown={(e) => { if (e.key === "Enter" && canFetch) fetchLink(); }} />
                    <button onClick={fetchLink} disabled={!canFetch} style={{
                        whiteSpace: "nowrap", padding: "0 14px", borderRadius: 6, fontSize: 12, fontWeight: 600,
                        border: `1px solid ${canFetch ? alpha(T.accent, 0.4) : T.border}`,
                        background: canFetch ? alpha(T.accent, 0.13) : "transparent",
                        color: canFetch ? T.accent : T.dim, cursor: canFetch ? "pointer" : "default",
                    }}>{fetching ? "Reading..." : "Read"}</button>
                </div>
                {error && <div style={{ fontSize: 11, color: T.error, marginTop: 5 }}>{error}</div>}
                {bug.url && !error && (
                    <div style={{ fontSize: 11, color: T.success, marginTop: 5 }}>
                        Read from {bug.source === "github" ? "GitHub" : bug.source === "trello" ? "Trello" : bug.source}: {bug.url}
                    </div>
                )}
            </div>

            <div>
                <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.6px", textTransform: "uppercase", color: T.dim, display: "block", marginBottom: 5 }}>
                    The bug (paste it here from Jira, an e-mail or a chat, or edit what was read)
                </span>
                <input style={{ ...field, marginBottom: 6 }} value={bug.title} disabled={disabled} placeholder="Title, e.g. Sign in button does nothing"
                    onChange={(e) => onBug({ ...bug, title: e.target.value })} />
                <textarea style={{ ...field, minHeight: 110, resize: "vertical" }} value={bug.text} disabled={disabled}
                    placeholder={"Steps to reproduce, expected result, actual result.\n1. Open the app\n2. Enter e-mail and password\n3. Tap Sign in\nExpected: the home screen. Actual: nothing happens."}
                    onChange={(e) => onBug({ ...bug, text: e.target.value, source: bug.url ? bug.source : "text" })} />
            </div>
        </div>
    );
}

const VERDICT: Record<BugMode, Record<BugVerdict["result"], { label: string; color: string }>> = {
    reproduce: {
        reproduced: { label: "🐞 Reproduced: the bug happens", color: T.error },
        not_reproduced: { label: "✅ Not reproduced: the app behaved correctly", color: T.success },
        unclear: { label: "❓ Unclear: the steps could not be followed", color: T.warn },
    },
    verify_fix: {
        reproduced: { label: "❌ Not fixed: the bug still happens", color: T.error },
        not_reproduced: { label: "✅ Fixed: the bug no longer happens", color: T.success },
        unclear: { label: "❓ Unclear: the steps could not be followed", color: T.warn },
    },
};

/** The verdict of a bug check, at the top of the run's result. */
export function BugVerdictCard({ verdict, mode, runDir }: { verdict: BugVerdict; mode: BugMode; runDir: string }) {
    const v = VERDICT[mode]?.[verdict.result] ?? VERDICT.reproduce.unclear;
    return (
        <div style={{
            margin: "0 0 12px", padding: "12px 14px", borderRadius: 8,
            border: `1px solid ${alpha(v.color, 0.4)}`, background: alpha(v.color, 0.08),
        }}>
            <div style={{ fontSize: 14, fontWeight: 700, color: v.color, marginBottom: 6 }}>{v.label}</div>
            {verdict.summary && <div style={{ fontSize: 13, color: T.text, lineHeight: 1.5 }}>{verdict.summary}</div>}
            {verdict.steps_followed && (
                <details style={{ marginTop: 8, fontSize: 12, color: T.muted }}>
                    <summary style={{ cursor: "pointer" }}>Steps the agent followed</summary>
                    <div style={{ whiteSpace: "pre-wrap", marginTop: 4 }}>{verdict.steps_followed}</div>
                </details>
            )}
            {verdict.screenshots.length > 0 && (
                <div style={{ fontSize: 11, color: T.dim, marginTop: 8 }}>
                    Screenshots:{" "}
                    {verdict.screenshots.map((s) => (
                        <code key={s} style={{ userSelect: "all", marginRight: 8 }}>{`${runDir}\\${String(s).padStart(2, "0")}.png`}</code>
                    ))}
                </div>
            )}
        </div>
    );
}
