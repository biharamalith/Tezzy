import { useEffect, useRef, useState } from "react";
import {
    AgentRunResult,
    BugMode,
    BugReport,
    DeviceSetup,
    AgentTurnEvent,
    UnlistenFn,
    invokeRunAiAgent,
    invokeStopAiAgent,
    listenAgentTurn,
} from "../../lib/tauri";

import { T, alpha } from "../../app/theme";
import { BugCheckForm, BugVerdictCard, EMPTY_BUG } from "./BugCheck";
import PhoneSettings from "./PhoneSettings";
import { PERSONAS } from "./personas";
import RequirementResults from "./RequirementResults";
import RequirementsPanel, { RequirementSet, loadRequirementSet } from "./RequirementsPanel";
// Same tokens as the layout.
const CARD = T.card;
const BORDER = T.border;
const TEXT = T.text;
const MUTED = T.muted;
const DIM = T.dim;
const ACCENT = T.accent;
const SUCCESS = T.success;
const WARN = T.warn;
const ERR = T.error;

const FORM_KEY = "tezzy.agent.form";


type Form = {
    appName: string;
    goal: string;
    personaId: string;
    notes: string;
    email: string;
    maxActions: number;
    recordVideo: boolean;
    /** Filled from the persona when it is chosen; editable. */
    device: DeviceSetup;
};

const DEFAULT_FORM: Form = {
    appName: "",
    goal: "Use the app like a new user: reach its main features and visit as many screens as you can.",
    personaId: "new",
    notes: "",
    email: "",
    maxActions: 30,
    recordVideo: true,
    device: {},
};

function loadForm(): Form {
    try {
        const raw = localStorage.getItem(FORM_KEY);
        return raw ? { ...DEFAULT_FORM, ...JSON.parse(raw) } : DEFAULT_FORM;
    } catch {
        return DEFAULT_FORM;
    }
}

const label: React.CSSProperties = {
    fontSize: 10, fontWeight: 700, letterSpacing: "0.6px", textTransform: "uppercase",
    color: DIM, display: "block", marginBottom: 5,
};

const input: React.CSSProperties = {
    width: "100%", boxSizing: "border-box", background: T.input, border: `1px solid ${BORDER}`,
    color: TEXT, padding: "7px 9px", borderRadius: 6, fontSize: 12, outline: "none", fontFamily: "inherit",
};

const button = (color: string, disabled: boolean): React.CSSProperties => ({
    background: disabled ? alpha(T.muted, 0.08) : `${alpha(color, 0.13)}`,
    border: `1px solid ${disabled ? BORDER : `${alpha(color, 0.4)}`}`,
    color: disabled ? DIM : color, padding: "8px 16px", borderRadius: 7,
    fontSize: 12, fontWeight: 600, cursor: disabled ? "default" : "pointer",
});

type Mode = "explore" | "srs" | "bug";

const MODES: { id: Mode; label: string; hint: string }[] = [
    { id: "explore", label: "Free exploration", hint: "The agent explores the app like a new user and reports what it finds." },
    { id: "srs", label: "SRS requirements", hint: "Load the app's SRS: the agent checks every requirement on the phone and reports pass, fail or missing." },
    { id: "bug", label: "Bug check", hint: "Paste a bug or read it from GitHub or Trello: the agent follows its steps and says whether it happens, or whether a fix worked." },
];

/** The goal sent in SRS mode: the requirements themselves are the instructions. */
const SRS_GOAL = "Check that the app meets each requirement of its SRS listed below.";
/** The goal sent in bug check mode: the bug report is the instruction. */
const BUG_GOAL = {
    reproduce: "Follow the bug report below and decide whether the bug happens.",
    verify_fix: "Follow the bug report below and decide whether the bug is fixed.",
} as const;
/** Rough actions one requirement needs (navigate, act, look), to suggest a budget. */
const ACTIONS_PER_REQUIREMENT = 8;
const MAX_BUDGET = 200;

/** How a run's ending is coloured: done, stopped short on purpose, or failed. */
function endColor(reason: string): string {
    if (reason === "finished") return SUCCESS;
    if (reason === "budget" || reason === "stopped") return WARN;
    return T.error;
}

export default function AgentPanel() {
    const [mode, setMode] = useState<Mode>("explore");
    const [reqSet, setReqSet] = useState<RequirementSet>(loadRequirementSet);
    const [bug, setBug] = useState<BugReport>(EMPTY_BUG);
    const [bugMode, setBugMode] = useState<BugMode>("reproduce");
    const [form, setForm] = useState<Form>(loadForm);
    const [password, setPassword] = useState("");
    const [running, setRunning] = useState(false);
    const [stopping, setStopping] = useState(false);
    const [turns, setTurns] = useState<AgentTurnEvent[]>([]);
    const [live, setLive] = useState<AgentTurnEvent | null>(null);
    const [result, setResult] = useState<AgentRunResult | null>(null);
    const [error, setError] = useState<string | null>(null);
    const feedEnd = useRef<HTMLDivElement>(null);

    useEffect(() => {
        localStorage.setItem(FORM_KEY, JSON.stringify(form)); // the password is never stored
    }, [form]);

    useEffect(() => {
        let unlisten: UnlistenFn | undefined;
        listenAgentTurn((ev) => {
            setLive(ev);
            if (ev.status === "action") setTurns((t) => [...t, ev].slice(-200));
        }).then((u) => { unlisten = u; });
        return () => { unlisten?.(); };
    }, []);

    useEffect(() => { feedEnd.current?.scrollIntoView({ block: "nearest" }); }, [turns.length]);

    const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((f) => ({ ...f, [key]: value }));

    const toCheck = reqSet.requirements.filter((r) => r.testable).length;
    const suggestedBudget = Math.min(MAX_BUDGET, Math.max(30, Math.ceil((toCheck * ACTIONS_PER_REQUIREMENT) / 5) * 5));
    const hasBug = (bug.title + bug.text).trim().length > 0;
    const canStart = mode === "explore" || (mode === "srs" && toCheck > 0) || (mode === "bug" && hasBug);
    const startHint = mode === "srs" ? "Load an SRS and tick at least one requirement first"
        : mode === "bug" ? "Paste the bug, or read it from a GitHub issue or Trello card first" : "";
    const startLabel = mode === "srs" ? `Check ${toCheck} requirement${toCheck === 1 ? "" : "s"}`
        : mode === "bug" ? (bugMode === "verify_fix" ? "Check the fix" : "Reproduce the bug") : "Start agent";

    async function start() {
        setRunning(true); setStopping(false); setTurns([]); setLive(null); setResult(null); setError(null);
        const persona = PERSONAS.find((p) => p.id === form.personaId)?.text || undefined;
        const srs = mode === "srs";
        const bugCheck = mode === "bug";
        try {
            const res = await invokeRunAiAgent({
                appName: form.appName || undefined,
                goal: srs ? SRS_GOAL : bugCheck ? BUG_GOAL[bugMode] : form.goal || undefined,
                bugReport: bugCheck ? bug : undefined,
                bugMode: bugCheck ? bugMode : undefined,
                persona,
                notes: form.notes || undefined,
                email: form.email || undefined,
                password: password || undefined,
                maxActions: form.maxActions,
                requirements: srs ? reqSet.requirements : undefined,
                recordVideo: form.recordVideo,
                deviceSetup: form.device,
                personaLabel: PERSONAS.find((p) => p.id === form.personaId)?.label,
            });
            setResult(res);
            // The result box explains how the run ended; the red box is for runs that could not start.
            if (res.error && !res.end_title) setError(res.error);
        } catch (e) {
            setError(String(e));
        } finally {
            setRunning(false); setStopping(false);
        }
    }

    function stop() {
        setStopping(true);
        invokeStopAiAgent();
    }

    const progress = live ? Math.min(100, Math.round((live.actions_taken / Math.max(live.max_actions, 1)) * 100)) : 0;

    return (
        <div style={{ background: CARD, border: `1px solid ${BORDER}`, borderRadius: 14, padding: "20px 22px", color: TEXT }}>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 4 }}>
                <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>AI Agent test</h2>
                <span style={{ fontSize: 11, color: DIM }}>one agent · sees every screenshot · remembers the whole run</span>
            </div>
            <p style={{ margin: "0 0 14px", fontSize: 12, color: MUTED, lineHeight: 1.5 }}>
                Needs a connected device; Tezzy opens the Appium session itself if there is none. The agent taps,
                types and scrolls through the app, reports issues as it finds them, and writes a report with
                numbered screenshots.
            </p>

            <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 16, flexWrap: "wrap" }}>
                <div role="tablist" aria-label="Test mode" style={{
                    display: "inline-flex", gap: 4, padding: 3,
                    background: T.input, border: `1px solid ${BORDER}`, borderRadius: 8,
                }}>
                    {MODES.map((m) => {
                        const active = mode === m.id;
                        return (
                            <button key={m.id} role="tab" aria-selected={active} disabled={running}
                                onClick={() => setMode(m.id)}
                                style={{
                                    padding: "6px 12px", borderRadius: 6, fontSize: 12, fontWeight: 600,
                                    border: "none", cursor: running ? "default" : "pointer",
                                    background: active ? `${alpha(ACCENT, 0.15)}` : "transparent",
                                    color: active ? TEXT : MUTED,
                                }}>
                                {m.label}
                            </button>
                        );
                    })}
                </div>
                <span style={{ fontSize: 11, color: DIM, flex: "1 1 240px" }}>{MODES.find((m) => m.id === mode)?.hint}</span>
            </div>

            <fieldset disabled={running} style={{ border: "none", padding: 0, margin: 0, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div>
                    <span style={label}>App name</span>
                    <input style={input} value={form.appName} placeholder="e.g. BillSnap"
                        onChange={(e) => set("appName", e.target.value)} />
                </div>
                <div>
                    <span style={label}>Tester persona</span>
                    <select style={input} value={form.personaId} onChange={(e) => {
                        const persona = PERSONAS.find((p) => p.id === e.target.value);
                        setForm((f) => ({ ...f, personaId: e.target.value, device: { ...(persona?.device ?? {}) } }));
                    }}>
                        {PERSONAS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                    </select>
                </div>
                <div style={{ gridColumn: "1 / -1" }}>
                    <PhoneSettings value={form.device} onChange={(device) => set("device", device)} disabled={running} />
                </div>
                {mode === "explore" ? (
                    <div style={{ gridColumn: "1 / -1" }}>
                        <span style={label}>Goal</span>
                        <textarea style={{ ...input, minHeight: 54, resize: "vertical" }} value={form.goal}
                            onChange={(e) => set("goal", e.target.value)} />
                    </div>
                ) : mode === "srs" ? (
                    <div style={{ gridColumn: "1 / -1" }}>
                        <span style={label}>Requirements (SRS)</span>
                        <RequirementsPanel value={reqSet} onChange={setReqSet} appName={form.appName} disabled={running} />
                    </div>
                ) : (
                    <div style={{ gridColumn: "1 / -1" }}>
                        <BugCheckForm bug={bug} onBug={setBug} mode={bugMode} onMode={setBugMode} disabled={running} />
                    </div>
                )}
                <div style={{ gridColumn: "1 / -1" }}>
                    <span style={label}>Notes for the agent (optional)</span>
                    <textarea style={{ ...input, minHeight: 40, resize: "vertical" }} value={form.notes}
                        placeholder="What to focus on, what is out of scope, known bugs to ignore..."
                        onChange={(e) => set("notes", e.target.value)} />
                </div>
                <div>
                    <span style={label}>Test e-mail (optional)</span>
                    <input style={input} value={form.email} placeholder="tester@example.com" autoComplete="off"
                        onChange={(e) => set("email", e.target.value)} />
                </div>
                <div>
                    <span style={label}>Test password (not saved)</span>
                    <input style={input} type="password" value={password} autoComplete="off"
                        onChange={(e) => setPassword(e.target.value)} />
                </div>
                <div>
                    <span style={label}>Action budget: {form.maxActions}</span>
                    <input type="range" min={5} max={mode === "srs" ? MAX_BUDGET : 100} step={5} value={form.maxActions} style={{ width: "100%" }}
                        onChange={(e) => set("maxActions", Number(e.target.value))} />
                    {mode === "srs" && toCheck > 0 && form.maxActions < suggestedBudget && (
                        <div style={{ fontSize: 11, color: WARN, marginTop: 4 }}>
                            About {suggestedBudget} actions suggested for {toCheck} requirements.{" "}
                            <button onClick={() => set("maxActions", suggestedBudget)} style={{
                                background: "none", border: "none", padding: 0, color: ACCENT, fontWeight: 600,
                                fontSize: 11, cursor: "pointer", textDecoration: "underline",
                            }}>Use {suggestedBudget}</button>
                        </div>
                    )}
                </div>
                <div style={{ display: "flex", alignItems: "flex-end", gap: 12, justifyContent: "flex-end" }}>
                    <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: MUTED, cursor: "pointer", marginBottom: 8 }}
                        title="Saves a video of the phone's screen in the run folder (free). Stop it any time from the recording bar under the phone mirror.">
                        <input type="checkbox" checked={form.recordVideo}
                            onChange={(e) => set("recordVideo", e.target.checked)} />
                        Record screen
                    </label>
                    {!running && (
                        <button style={button(ACCENT, !canStart)} disabled={!canStart} onClick={start}
                            title={canStart ? "" : startHint}>
                            {startLabel}
                        </button>
                    )}
                </div>
            </fieldset>
            {running && (
                <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
                    <button style={button(ERR, stopping)} disabled={stopping} onClick={stop}>
                        {stopping ? "Stopping, writing report..." : "Stop"}
                    </button>
                </div>
            )}

            {(running || live) && (
                <div style={{ marginTop: 18 }}>
                    <div style={{ display: "flex", gap: 16, fontSize: 12, color: MUTED, marginBottom: 6, flexWrap: "wrap" }}>
                        <span>Step <b style={{ color: TEXT }}>{live?.step ?? 0}</b></span>
                        <span>Actions <b style={{ color: TEXT }}>{live?.actions_taken ?? 0}/{live?.max_actions ?? form.maxActions}</b></span>
                        <span>Screen <b style={{ color: TEXT }}>{live?.screen_id ?? "-"}</b></span>
                        <span>Issues <b style={{ color: (live?.findings_count ?? 0) > 0 ? WARN : TEXT }}>{live?.findings_count ?? 0}</b></span>
                        {(live?.requirements_total ?? 0) > 0 && (
                            <span>Requirements <b style={{ color: TEXT }}>{live?.requirements_done}/{live?.requirements_total}</b></span>
                        )}
                        {running && (live?.status === "reconnecting"
                            ? <span style={{ color: WARN }}>phone disconnected, reconnecting...</span>
                            : <span style={{ color: ACCENT }}>{live?.status === "observing" ? "looking at the screen..." : "acting..."}</span>)}
                    </div>
                    <div style={{ height: 4, background: BORDER, borderRadius: 2, overflow: "hidden" }}>
                        <div style={{ width: `${progress}%`, height: "100%", background: ACCENT, transition: "width .3s" }} />
                    </div>
                </div>
            )}

            {turns.length > 0 && (
                <div style={{
                    marginTop: 14, maxHeight: 320, overflowY: "auto", border: `1px solid ${BORDER}`,
                    borderRadius: 8, background: T.input,
                }}>
                    {turns.map((t, i) => (
                        <div key={`${t.run_id}-${t.step}-${i}`} style={{
                            display: "grid", gridTemplateColumns: "34px 36px 1fr", gap: 8, padding: "7px 10px",
                            borderBottom: `1px solid ${BORDER}`, fontSize: 12,
                        }}>
                            <span style={{ color: DIM, fontFamily: "monospace" }}>{String(t.step).padStart(2, "0")}</span>
                            <span style={{ color: t.new_screen ? SUCCESS : DIM, fontFamily: "monospace" }} title={t.new_screen ? "new screen" : ""}>
                                {t.screen_id ?? ""}{t.new_screen ? "*" : ""}
                            </span>
                            <span>
                                <span style={{ color: TEXT, fontFamily: "monospace" }}>{t.action}</span>
                                {t.thought && <span style={{ color: MUTED }}> · {t.thought}</span>}
                            </span>
                        </div>
                    ))}
                    <div ref={feedEnd} />
                </div>
            )}

            {error && (
                <div style={{
                    marginTop: 14, padding: "10px 12px", borderRadius: 8, fontSize: 12,
                    background: alpha(T.error, 0.08), border: `1px solid ${alpha(T.error, 0.3)}`, color: ERR,
                }}>{error}</div>
            )}

            {result && (
                <div style={{ marginTop: 14, padding: "14px 16px", borderRadius: 10, border: `1px solid ${BORDER}`, background: T.input }}>
                    <div style={{ display: "flex", gap: 18, flexWrap: "wrap", fontSize: 12, color: MUTED, marginBottom: 8 }}>
                        <span style={{ color: endColor(result.end_reason), fontWeight: 700 }}>
                            {result.end_title || result.end_reason}
                        </span>
                        <span>Goal reached: <b style={{ color: TEXT }}>{result.goal_reached ?? "-"}</b></span>
                        <span>Score: <b style={{ color: TEXT }}>{result.score != null ? `${result.score}/10` : "-"}</b></span>
                        <span>Screens: <b style={{ color: TEXT }}>{result.screens_reached}</b></span>
                        <span>Issues: <b style={{ color: result.findings_count ? WARN : TEXT }}>{result.findings_count}</b></span>
                        <span>Actions: <b style={{ color: TEXT }}>{result.actions_taken}</b></span>
                    </div>
                    {(result.end_advice || (result.error && result.error !== result.end_title)) && (
                        <div style={{
                            margin: "0 0 12px", padding: "9px 12px", borderRadius: 8, fontSize: 12, lineHeight: 1.5,
                            border: `1px solid ${alpha(endColor(result.end_reason), 0.35)}`,
                            background: alpha(endColor(result.end_reason), 0.07), color: TEXT,
                        }}>
                            {result.end_advice && <div><b>What to do:</b> {result.end_advice}</div>}
                            {result.error && result.error !== result.end_title && (
                                <details style={{ marginTop: result.end_advice ? 6 : 0, color: MUTED }}>
                                    <summary style={{ cursor: "pointer" }}>Technical details</summary>
                                    <div style={{ marginTop: 4, wordBreak: "break-word" }}>{result.error}</div>
                                </details>
                            )}
                        </div>
                    )}
                    {result.bug_verdict && (
                        <BugVerdictCard verdict={result.bug_verdict} mode={result.bug_mode ?? "reproduce"} runDir={result.run_dir} />
                    )}
                    {result.summary && <p style={{ margin: "0 0 10px", fontSize: 13, lineHeight: 1.5 }}>{result.summary}</p>}
                    {result.requirements && result.requirements.length > 0 && (
                        <RequirementResults results={result.requirements} runDir={result.run_dir} />
                    )}
                    {result.report_path && (
                        <div style={{ fontSize: 11, color: DIM }}>
                            Report: <code style={{ color: MUTED, userSelect: "all" }}>{result.report_path}</code>
                        </div>
                    )}
                    {result.videos && result.videos.length > 0 && (
                        <div style={{ fontSize: 11, color: DIM, marginTop: 4 }}>
                            Screen recording{result.videos.length > 1 ? ` (${result.videos.length} parts)` : ""}:{" "}
                            {result.videos.map((v) => (
                                <code key={v} style={{ color: MUTED, userSelect: "all", marginRight: 8 }}>{v}</code>
                            ))}
                        </div>
                    )}
                    <div style={{ fontSize: 11, color: DIM, marginTop: 4 }}>
                        Model: {result.model} · Open each issue's screenshots before filing it: the agent can misread a screen.
                    </div>
                </div>
            )}
        </div>
    );
}
