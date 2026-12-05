import { useEffect, useState } from "react";
import {
    FindingGroup,
    GroupedRuns,
    RunSummary,
    invokeGroupAgentRuns,
    invokeListAgentRuns,
} from "../../lib/tauri";
import { T, alpha } from "../../app/theme";

const SEVERITY_COLOR: Record<string, string> = {
    blocker: T.error, major: T.warn, minor: T.info, cosmetic: T.dim,
};

/** Local date and time: as text for the list, and as a safe name for the summary file. */
function when(ms: number): string {
    return ms ? new Date(ms).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "";
}
function summaryName(): string {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    return `summary-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

const btn = (color: string, enabled: boolean): React.CSSProperties => ({
    background: enabled ? alpha(color, 0.13) : "transparent",
    border: `1px solid ${enabled ? alpha(color, 0.4) : T.border}`,
    color: enabled ? color : T.dim, borderRadius: 7, padding: "6px 14px",
    fontSize: 12, fontWeight: 600, cursor: enabled ? "pointer" : "default",
});

/**
 * Compare runs (roadmap 4.4): tick past runs, and the issues they reported are grouped
 * into distinct bugs, showing which runs (personas) hit each one.
 */
const OPEN_KEY = "tezzy.compareRuns.open";

/** Older runs were saved with the engine's default name: show them as unnamed. */
function appLabel(name: string): string {
    return name && name !== "the app" ? name : "Unnamed app";
}

export default function CompareRuns() {
    // Closed by default: one header line until the tester wants it.
    const [expanded, setExpanded] = useState(() => localStorage.getItem(OPEN_KEY) === "1");
    const [runs, setRuns] = useState<RunSummary[]>([]);
    const [picked, setPicked] = useState<Set<string>>(new Set());
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<GroupedRuns | null>(null);
    const [open, setOpen] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);

    const refresh = () => invokeListAgentRuns().then(setRuns).catch((e) => setError(String(e)));
    useEffect(() => { refresh(); }, []);

    function toggleExpanded() {
        const next = !expanded;
        setExpanded(next);
        localStorage.setItem(OPEN_KEY, next ? "1" : "0");
        if (next) refresh(); // a run may have finished since
    }

    const toggle = (id: string) => setPicked((s) => {
        const next = new Set(s);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });

    async function group() {
        setBusy(true); setError(null); setResult(null); setOpen(null);
        try {
            // Oldest first, so the table reads in the order the runs were made.
            const ids = runs.filter((r) => picked.has(r.run_id)).reverse().map((r) => r.run_id);
            setResult(await invokeGroupAgentRuns(ids, summaryName()));
        } catch (e) {
            setError(String(e));
        } finally {
            setBusy(false);
        }
    }

    const label = (runId: string) =>
        result?.runs.find((r) => r.run_id === runId)?.persona_label || runId;
    const reports = result ? result.groups.reduce((n, g) => n + g.members.length, 0) : 0;
    const canGroup = !busy && picked.size >= 1;

    return (
        <div style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 14, color: T.text, overflow: "hidden" }}>
            {/* Header: the whole bar opens and closes the panel */}
            <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "12px 22px" }}>
                <button onClick={toggleExpanded} aria-expanded={expanded} aria-controls="compare-runs-body"
                    style={{
                        flex: 1, minWidth: 0, display: "flex", alignItems: "center", gap: 10,
                        background: "none", border: "none", padding: 0, cursor: "pointer",
                        color: T.text, textAlign: "left",
                    }}>
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke={T.muted} strokeWidth="2.5"
                        strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
                        style={{ flexShrink: 0, transition: "transform .15s", transform: expanded ? "rotate(90deg)" : "none" }}>
                        <polyline points="9 6 15 12 9 18" />
                    </svg>
                    <span style={{ fontSize: 15, fontWeight: 700 }}>Compare runs</span>
                    <span style={{
                        fontSize: 11, fontWeight: 600, color: T.muted, background: alpha(T.text, 0.06),
                        borderRadius: 10, padding: "1px 8px",
                    }}>{runs.length} past run{runs.length === 1 ? "" : "s"}</span>
                    {!expanded && (
                        <span style={{ fontSize: 12, color: T.dim, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {result ? `Last result: ${result.groups.length} distinct bug${result.groups.length === 1 ? "" : "s"}`
                                : "Merge duplicate issues across runs"}
                        </span>
                    )}
                </button>
                {expanded && (
                    <button onClick={refresh} style={{ ...btn(T.muted, true), padding: "3px 10px", fontSize: 11 }}>Refresh</button>
                )}
            </div>

            {expanded && (
            <div id="compare-runs-body" style={{ padding: "0 22px 18px" }}>
            <p style={{ margin: "0 0 12px", fontSize: 12, color: T.muted, lineHeight: 1.5 }}>
                Tick runs of the same app (for example one per persona) to merge the issues that describe
                the same bug, and see which personas hit each one. One text-model call; no screenshots are sent.
            </p>

            {runs.length === 0 ? (
                <div style={{ fontSize: 12, color: T.dim }}>No finished runs yet: run the AI agent first.</div>
            ) : (
                <div style={{ maxHeight: 230, overflowY: "auto", border: `1px solid ${T.border}`, borderRadius: 8, background: T.input }}>
                    {runs.map((r) => (
                        <label key={r.run_id} style={{
                            display: "grid", gridTemplateColumns: "20px 1fr auto auto auto", gap: 10, alignItems: "center",
                            padding: "7px 10px", borderBottom: `1px solid ${T.border}`, fontSize: 12, cursor: "pointer",
                            background: picked.has(r.run_id) ? alpha(T.accent, 0.07) : "transparent",
                        }}>
                            <input type="checkbox" checked={picked.has(r.run_id)} onChange={() => toggle(r.run_id)} disabled={busy} />
                            <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                <b style={{ color: T.text }}>{appLabel(r.app_name)}</b>
                                <span style={{ color: T.muted }}> · {r.persona_label}</span>
                            </span>
                            <span style={{ color: T.dim, whiteSpace: "nowrap" }}>{when(r.modified_ms)}</span>
                            <span style={{ color: r.findings ? T.warn : T.dim, whiteSpace: "nowrap" }}>
                                {r.findings} issue{r.findings === 1 ? "" : "s"}
                            </span>
                            <span style={{ color: T.dim, whiteSpace: "nowrap", minWidth: 36, textAlign: "right" }}>
                                {r.score != null ? `${r.score}/10` : "-"}
                            </span>
                        </label>
                    ))}
                </div>
            )}

            <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 12 }}>
                <button style={btn(T.accent, canGroup)} disabled={!canGroup} onClick={group}>
                    {busy ? "Grouping..." : `Group issues${picked.size ? ` (${picked.size} run${picked.size === 1 ? "" : "s"})` : ""}`}
                </button>
                {picked.size > 0 && !busy && (
                    <button onClick={() => setPicked(new Set())} style={{ background: "none", border: "none", color: T.dim, fontSize: 11, cursor: "pointer" }}>
                        Clear
                    </button>
                )}
            </div>

            {error && (
                <div style={{ marginTop: 12, padding: "9px 12px", borderRadius: 8, fontSize: 12, color: T.error,
                    background: alpha(T.error, 0.08), border: `1px solid ${alpha(T.error, 0.3)}` }}>{error}</div>
            )}

            {result && (
                <div style={{ marginTop: 14 }}>
                    <div style={{ fontSize: 13, marginBottom: 6 }}>
                        <b>{result.groups.length} distinct bug{result.groups.length === 1 ? "" : "s"}</b>
                        <span style={{ color: T.muted }}> from {reports} report{reports === 1 ? "" : "s"} in {result.runs.length} run{result.runs.length === 1 ? "" : "s"}
                            {result.grouped_by === "model" && ` · grouped by ${result.model}`}</span>
                    </div>
                    {result.note && <div style={{ fontSize: 12, color: T.warn, marginBottom: 6 }}>{result.note}</div>}
                    {result.groups.length > 0 && (
                        <div style={{ border: `1px solid ${T.border}`, borderRadius: 8, overflow: "hidden" }}>
                            {result.groups.map((g, i) => (
                                <GroupRow key={i} n={i + 1} group={g} runCount={result.runs.length} label={label}
                                    open={open === i} onToggle={() => setOpen(open === i ? null : i)} runsDir={result.runs[0]?.dir} />
                            ))}
                        </div>
                    )}
                    {result.summary_path && (
                        <div style={{ fontSize: 11, color: T.dim, marginTop: 8 }}>
                            Saved: <code style={{ color: T.muted, userSelect: "all", wordBreak: "break-all" }}>{result.summary_path}</code>
                        </div>
                    )}
                    <div style={{ fontSize: 11, color: T.dim, marginTop: 4 }}>
                        Grouping is done by an AI from the issue titles: open the screenshots before you file a bug.
                    </div>
                </div>
            )}
            </div>
            )}
        </div>
    );
}

function GroupRow({ n, group, runCount, label, open, onToggle, runsDir }: {
    n: number;
    group: FindingGroup;
    runCount: number;
    label: (runId: string) => string;
    open: boolean;
    onToggle: () => void;
    runsDir?: string;
}) {
    const color = SEVERITY_COLOR[group.severity] ?? T.dim;
    const everyRun = runCount > 1 && group.runs.length === runCount;
    // Screenshots are in <agent-runs>/<run id>/NN.png; runsDir is one run's folder.
    const base = runsDir ? runsDir.replace(/[\\/][^\\/]+$/, "") : "";
    return (
        <div style={{ borderBottom: `1px solid ${T.border}` }}>
            <button onClick={onToggle} style={{
                display: "grid", gridTemplateColumns: "26px 74px 1fr auto", gap: 10, alignItems: "center", width: "100%",
                padding: "8px 10px", background: open ? alpha(T.accent, 0.06) : "transparent", border: "none",
                color: T.text, fontSize: 12, textAlign: "left", cursor: "pointer",
            }}>
                <span style={{ color: T.dim }}>{n}</span>
                <span style={{ color, fontWeight: 700, textTransform: "capitalize" }}>{group.severity}</span>
                <span>
                    {group.title}
                    <span style={{ color: T.muted }}> · {group.runs.map(label).join(", ")}{everyRun ? " (every run)" : ""}</span>
                </span>
                <span style={{ color: T.dim, whiteSpace: "nowrap" }}>
                    {group.members.length} report{group.members.length === 1 ? "" : "s"} {open ? "▴" : "▾"}
                </span>
            </button>
            {open && (
                <div style={{ padding: "2px 12px 10px 46px", fontSize: 12, display: "flex", flexDirection: "column", gap: 6 }}>
                    {group.members.map((m) => (
                        <div key={`${m.run_id}-${m.finding_id}`} style={{ color: T.text2 }}>
                            <b>{label(m.run_id)}</b>
                            <span style={{ color: T.muted }}> · #{m.finding_id} {m.title} · {m.severity}{m.screen ? ` · ${m.screen}` : ""}</span>
                            {m.screenshots.length > 0 && base && (
                                <div style={{ color: T.dim, fontSize: 11, marginTop: 2 }}>
                                    Screenshots:{" "}
                                    {m.screenshots.map((s) => (
                                        <code key={s} style={{ userSelect: "all", marginRight: 8 }}>
                                            {`${base}\\${m.run_id}\\${String(s).padStart(2, "0")}.png`}
                                        </code>
                                    ))}
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
