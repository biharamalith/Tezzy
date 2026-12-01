import { useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/tauri";

import { RequirementResult, RequirementStatus } from "../../lib/tauri";
import { T, alpha } from "../../app/theme";

const STATUS: Record<RequirementStatus, { label: string; color: string; icon: string }> = {
    fail: { label: "Fail", color: T.error, icon: "✕" },
    missing: { label: "Missing", color: T.warn, icon: "?" },
    blocked: { label: "Blocked", color: T.warn, icon: "⛔" },
    not_tested: { label: "Not tested", color: T.dim, icon: "…" },
    pass: { label: "Pass", color: T.success, icon: "✓" },
    not_testable: { label: "Not testable", color: T.ghost, icon: "–" },
};
/** Problems first, so they are read first. */
const ORDER: RequirementStatus[] = ["fail", "missing", "blocked", "not_tested", "pass", "not_testable"];

function shotPath(runDir: string, n: number): string {
    const sep = runDir.includes("\\") ? "\\" : "/";
    return `${runDir}${sep}${String(n).padStart(2, "0")}.png`;
}

/** The SRS check's outcome: coverage, then every requirement with what the agent saw. */
export default function RequirementResults({ results, runDir }: { results: RequirementResult[]; runDir: string }) {
    const [open, setOpen] = useState<string | null>(null);
    const counts = Object.fromEntries(ORDER.map((s) => [s, results.filter((r) => r.status === s).length])) as Record<RequirementStatus, number>;
    const checked = counts.pass + counts.fail + counts.missing + counts.blocked;
    const pct = checked ? Math.round((counts.pass / checked) * 100) : 0;
    const sorted = [...results].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));

    return (
        <div style={{ marginTop: 14 }}>
            {/* Coverage */}
            <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap", marginBottom: 10 }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: T.text }}>
                    {counts.pass} of {checked} checked requirements pass
                    <span style={{ color: T.muted, fontWeight: 500 }}> · {pct}%</span>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    {ORDER.filter((s) => counts[s] > 0).map((s) => (
                        <span key={s} style={{
                            fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 10,
                            color: STATUS[s].color, background: alpha(STATUS[s].color, 0.1),
                            border: `1px solid ${alpha(STATUS[s].color, 0.3)}`,
                        }}>{STATUS[s].label} {counts[s]}</span>
                    ))}
                </div>
            </div>
            <div style={{ height: 6, borderRadius: 3, overflow: "hidden", display: "flex", background: T.border, marginBottom: 12 }}>
                {ORDER.filter((s) => counts[s] > 0).map((s) => (
                    <div key={s} title={`${STATUS[s].label}: ${counts[s]}`}
                        style={{ width: `${(counts[s] / results.length) * 100}%`, background: STATUS[s].color }} />
                ))}
            </div>

            {/* Requirements */}
            <div style={{ border: `1px solid ${T.border}`, borderRadius: 8, overflow: "hidden" }}>
                {sorted.map((r) => {
                    const st = STATUS[r.status];
                    return (
                        <div key={r.id} style={{
                            display: "grid", gridTemplateColumns: "96px 1fr auto", gap: 10, alignItems: "start",
                            padding: "9px 12px", borderBottom: `1px solid ${T.border}`, background: T.card,
                        }}>
                            <span style={{
                                display: "inline-flex", alignItems: "center", gap: 5, justifySelf: "start",
                                fontSize: 11, fontWeight: 700, padding: "2px 8px", borderRadius: 6,
                                color: st.color, background: alpha(st.color, 0.12),
                            }}>
                                <span>{st.icon}</span>{st.label}
                            </span>
                            <div style={{ minWidth: 0 }}>
                                <div style={{ fontSize: 12, color: T.text }}>
                                    <b style={{ color: T.accent, fontFamily: "monospace", fontSize: 11 }}>{r.id}</b>{" "}
                                    <b>{r.title}</b>
                                </div>
                                {r.summary && <div style={{ fontSize: 12, color: T.muted, marginTop: 2, lineHeight: 1.45 }}>{r.summary}</div>}
                            </div>
                            <div style={{ display: "flex", gap: 4 }}>
                                {r.screenshots.slice(0, 3).map((n) => {
                                    const path = shotPath(runDir, n);
                                    return (
                                        <button key={n} onClick={() => setOpen(path)} title={`Screenshot ${n}`} style={{
                                            width: 30, height: 60, padding: 0, borderRadius: 4, overflow: "hidden",
                                            border: `1px solid ${T.border}`, background: T.sunken, cursor: "pointer",
                                        }}>
                                            <img src={convertFileSrc(path)} alt={`Screenshot ${n}`} loading="lazy"
                                                style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "top", display: "block" }}
                                                onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }} />
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* A screenshot, enlarged */}
            {open && (
                <div onClick={() => setOpen(null)} style={{
                    position: "fixed", inset: 0, zIndex: 50, background: "rgba(0,0,0,0.7)",
                    display: "flex", alignItems: "center", justifyContent: "center", cursor: "zoom-out",
                }}>
                    <img src={convertFileSrc(open)} alt="Screenshot"
                        style={{ maxHeight: "88vh", maxWidth: "80vw", borderRadius: 14, boxShadow: T.shadow }} />
                </div>
            )}
        </div>
    );
}
