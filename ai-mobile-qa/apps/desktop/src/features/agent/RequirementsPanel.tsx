import { useState } from "react";
import { confirm, open } from "@tauri-apps/api/dialog";

import { Requirement, invokeExtractRequirements } from "../../lib/tauri";
import { T, alpha } from "../../app/theme";

export type RequirementSet = {
    /** The SRS file the list came from (name only), or null for a hand-written list. */
    source: string | null;
    requirements: Requirement[];
    /** Note about how the list was read, e.g. that the document was cut. */
    note?: string;
};

const STORAGE_KEY = "tezzy.agent.requirements";

export function loadRequirementSet(): RequirementSet {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw) as RequirementSet;
            if (Array.isArray(parsed.requirements)) return parsed;
        }
    } catch { /* start empty */ }
    return { source: null, requirements: [] };
}

export function saveRequirementSet(set: RequirementSet) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(set));
}

const TYPE_COLOR: Record<string, string> = {
    functional: T.info,
    usability: T.accent,
    performance: T.warn,
    security: T.error,
    reliability: T.success,
};

const fieldStyle: React.CSSProperties = {
    width: "100%", boxSizing: "border-box", background: T.card, border: `1px solid ${T.border}`,
    color: T.text, padding: "6px 8px", borderRadius: 6, fontSize: 12, outline: "none",
    fontFamily: "inherit", resize: "vertical",
};

function smallButton(enabled = true, color: string = T.accent): React.CSSProperties {
    return {
        background: enabled ? alpha(color, 0.12) : "transparent", color: enabled ? color : T.ghost,
        border: `1px solid ${enabled ? alpha(color, 0.35) : T.border}`, borderRadius: 6,
        padding: "5px 11px", fontSize: 11, fontWeight: 600, cursor: enabled ? "pointer" : "default",
        whiteSpace: "nowrap",
    };
}

/**
 * The SRS mode's setup: read the app's SRS into requirements, then review them.
 * Ticked = the agent checks it; unticked = reported as "not testable" (kept for coverage).
 */
export default function RequirementsPanel({ value, onChange, appName, disabled }: {
    value: RequirementSet;
    onChange: (set: RequirementSet) => void;
    appName: string;
    disabled: boolean;
}) {
    const [reading, setReading] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [expanded, setExpanded] = useState<Set<string>>(new Set());

    const reqs = value.requirements;
    const toCheck = reqs.filter((r) => r.testable).length;

    function update(next: Requirement[], extra: Partial<RequirementSet> = {}) {
        const set = { ...value, ...extra, requirements: next };
        saveRequirementSet(set);
        onChange(set);
    }

    function edit(id: string, patch: Partial<Requirement>) {
        update(reqs.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    }

    function toggleOpen(id: string) {
        setExpanded((s) => {
            const n = new Set(s);
            if (n.has(id)) n.delete(id); else n.add(id);
            return n;
        });
    }

    async function chooseDocument() {
        const picked = await open({
            multiple: false,
            filters: [{ name: "SRS document", extensions: ["pdf", "docx", "md", "markdown", "txt"] }],
        });
        if (typeof picked !== "string") return;
        const name = picked.split(/[/\\]/).pop() ?? picked;
        setReading(name); setError(null);
        try {
            const out = await invokeExtractRequirements(picked, appName || undefined);
            const notes = [`Read by ${out.model}`];
            if (out.truncated) notes.push("the document was long, so only its first part was read: check nothing is missing");
            update(out.requirements, { source: name, note: notes.join(" · ") });
            setExpanded(new Set());
        } catch (e) {
            setError(String(e));
        } finally {
            setReading(null);
        }
    }

    /** Removes the loaded SRS and its requirements, after asking: ticks and edits are lost. */
    async function removeSrs() {
        const what = value.source ? `"${value.source}" and its ${reqs.length} requirements` : `these ${reqs.length} requirements`;
        const ok = await confirm(`Remove ${what}? Your ticks and edits to them will be lost.`, {
            title: "Remove SRS", type: "warning",
        });
        if (!ok) return;
        update([], { source: null, note: undefined });
        setExpanded(new Set());
        setError(null);
    }

    function addRequirement() {
        let n = reqs.length + 1;
        while (reqs.some((r) => r.id === `R-${String(n).padStart(2, "0")}`)) n++;
        const id = `R-${String(n).padStart(2, "0")}`;
        update([...reqs, {
            id, title: "New requirement", text: "", type: "functional",
            how_to_test: "", pass_criteria: "", needs: "", testable: true,
        }]);
        setExpanded((s) => new Set(s).add(id));
    }

    return (
        <div style={{ border: `1px solid ${T.border}`, borderRadius: 10, background: T.input, overflow: "hidden" }}>
            {/* Header */}
            <div style={{
                display: "flex", alignItems: "center", gap: 10, padding: "10px 12px",
                borderBottom: reqs.length ? `1px solid ${T.border}` : "none", flexWrap: "wrap",
            }}>
                <div style={{ flex: "1 1 200px", minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: T.text }}>
                        {value.source ?? (reqs.length ? "Requirements" : "No SRS loaded")}
                    </div>
                    <div style={{ fontSize: 11, color: T.muted }}>
                        {reading
                            ? `Reading ${reading}... this takes up to a minute.`
                            : reqs.length
                                ? `${reqs.length} requirements · ${toCheck} to check on the phone`
                                : "Choose the app's SRS (PDF, Word, Markdown or text). Tezzy lists its requirements for you to review."}
                    </div>
                </div>
                {reqs.length > 0 && (
                    <>
                        <button style={smallButton(!disabled)} disabled={disabled}
                            onClick={() => update(reqs.map((r) => ({ ...r, testable: true })))}>Tick all</button>
                        <button style={smallButton(!disabled)} disabled={disabled} onClick={addRequirement}>+ Add</button>
                    </>
                )}
                <button onClick={chooseDocument} disabled={disabled || !!reading} style={{
                    background: disabled || reading ? T.ghost : T.accent, color: T.onAccent, border: "none",
                    borderRadius: 7, padding: "7px 14px", fontSize: 12, fontWeight: 600,
                    cursor: disabled || reading ? "default" : "pointer", whiteSpace: "nowrap",
                }}>
                    {reading ? "Reading..." : reqs.length ? "Load another SRS" : "Choose SRS document"}
                </button>
                {reqs.length > 0 && (
                    <button onClick={removeSrs} disabled={disabled || !!reading}
                        title="Remove this SRS" aria-label="Remove this SRS"
                        style={{
                            display: "flex", alignItems: "center", justifyContent: "center",
                            width: 30, height: 30, flexShrink: 0, borderRadius: 7,
                            border: `1px solid ${T.border}`, background: "transparent",
                            color: disabled || reading ? T.ghost : T.muted,
                            cursor: disabled || reading ? "default" : "pointer",
                        }}
                        onMouseEnter={(e) => {
                            if (disabled || reading) return;
                            e.currentTarget.style.color = T.error;
                            e.currentTarget.style.borderColor = alpha(T.error, 0.45);
                            e.currentTarget.style.background = alpha(T.error, 0.08);
                        }}
                        onMouseLeave={(e) => {
                            e.currentTarget.style.color = disabled || reading ? T.ghost : T.muted;
                            e.currentTarget.style.borderColor = T.border;
                            e.currentTarget.style.background = "transparent";
                        }}>
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                            strokeWidth="2.6" strokeLinecap="round" aria-hidden="true">
                            <line x1="6" y1="6" x2="18" y2="18" /><line x1="18" y1="6" x2="6" y2="18" />
                        </svg>
                    </button>
                )}
            </div>

            {(error || value.note) && (
                <div style={{
                    padding: "8px 12px", fontSize: 11, lineHeight: 1.5,
                    color: error ? T.error : T.muted, background: error ? alpha(T.error, 0.07) : "transparent",
                    borderBottom: reqs.length ? `1px solid ${T.border}` : "none",
                }}>
                    {error ?? value.note}
                </div>
            )}

            {/* The list */}
            {reqs.length > 0 && (
                <div style={{ maxHeight: 420, overflowY: "auto" }}>
                    {reqs.map((r) => {
                        const isOpen = expanded.has(r.id);
                        const color = TYPE_COLOR[r.type] ?? T.muted;
                        return (
                            <div key={r.id} style={{ borderBottom: `1px solid ${T.border}`, opacity: r.testable ? 1 : 0.6 }}>
                                <div style={{ display: "flex", alignItems: "flex-start", gap: 9, padding: "8px 12px" }}>
                                    <input type="checkbox" checked={r.testable} disabled={disabled}
                                        title={r.testable ? "The agent checks this on the phone" : "Not checked on the phone: reported as not testable"}
                                        onChange={(e) => edit(r.id, { testable: e.target.checked })}
                                        style={{ marginTop: 2, accentColor: T.accent, cursor: disabled ? "default" : "pointer" }} />
                                    <button onClick={() => toggleOpen(r.id)} style={{
                                        flex: 1, minWidth: 0, textAlign: "left", background: "none", border: "none",
                                        padding: 0, cursor: "pointer", color: T.text, fontFamily: "inherit",
                                    }}>
                                        <div style={{ display: "flex", alignItems: "center", gap: 7, flexWrap: "wrap" }}>
                                            <span style={{ fontSize: 11, fontWeight: 700, color: T.accent, fontFamily: "monospace" }}>{r.id}</span>
                                            <span style={{ fontSize: 12, fontWeight: 600 }}>{r.title}</span>
                                            <span style={{
                                                fontSize: 9, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.4px",
                                                padding: "1px 6px", borderRadius: 4, color, background: alpha(color, 0.12),
                                            }}>{r.type}</span>
                                            {!r.testable && <span style={{ fontSize: 10, color: T.dim }}>not on the phone</span>}
                                        </div>
                                        {!isOpen && r.text && (
                                            <div style={{
                                                fontSize: 11, color: T.muted, marginTop: 2,
                                                overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                                            }}>{r.text}</div>
                                        )}
                                    </button>
                                    <span style={{ fontSize: 11, color: T.dim, marginTop: 1 }}>{isOpen ? "▲" : "▼"}</span>
                                </div>
                                {isOpen && (
                                    <div style={{ display: "grid", gap: 8, padding: "0 12px 12px 34px" }}>
                                        <label style={{ fontSize: 10, color: T.dim, fontWeight: 700 }}>TITLE
                                            <input style={fieldStyle} value={r.title} disabled={disabled}
                                                onChange={(e) => edit(r.id, { title: e.target.value })} />
                                        </label>
                                        <label style={{ fontSize: 10, color: T.dim, fontWeight: 700 }}>REQUIREMENT
                                            <textarea style={{ ...fieldStyle, minHeight: 40 }} value={r.text} disabled={disabled}
                                                onChange={(e) => edit(r.id, { text: e.target.value })} />
                                        </label>
                                        <label style={{ fontSize: 10, color: T.dim, fontWeight: 700 }}>HOW TO TEST IT ON THE PHONE
                                            <textarea style={{ ...fieldStyle, minHeight: 40 }} value={r.how_to_test} disabled={disabled}
                                                placeholder="e.g. Open Ride, start a booking, tap Cancel and confirm"
                                                onChange={(e) => edit(r.id, { how_to_test: e.target.value })} />
                                        </label>
                                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                                            <label style={{ fontSize: 10, color: T.dim, fontWeight: 700 }}>PASSES IF
                                                <textarea style={{ ...fieldStyle, minHeight: 34 }} value={r.pass_criteria} disabled={disabled}
                                                    placeholder="What the screen must show"
                                                    onChange={(e) => edit(r.id, { pass_criteria: e.target.value })} />
                                            </label>
                                            <label style={{ fontSize: 10, color: T.dim, fontWeight: 700 }}>NEEDS FIRST
                                                <textarea style={{ ...fieldStyle, minHeight: 34 }} value={r.needs} disabled={disabled}
                                                    placeholder="e.g. a signed-in account"
                                                    onChange={(e) => edit(r.id, { needs: e.target.value })} />
                                            </label>
                                        </div>
                                        <div>
                                            <button style={smallButton(!disabled, T.error)} disabled={disabled}
                                                onClick={() => update(reqs.filter((x) => x.id !== r.id))}>Remove</button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
