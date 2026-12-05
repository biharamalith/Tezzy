import { useEffect, useState } from "react";
import {
    RecordingSaved,
    RecordingStatus,
    UnlistenFn,
    invokeRecordingStart,
    invokeRecordingStatus,
    invokeRecordingStop,
    listenRecordingState,
} from "../../lib/tauri";
import { T, alpha } from "../../app/theme";

const IDLE: RecordingStatus = { active: false, alive: false, seconds: 0 };

function clock(total: number): string {
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** Local date and time, as the recording's folder name: rec-2026-12-06_10-15-30. */
function recordingName(): string {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    return `rec-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

const btn = (color: string, enabled: boolean): React.CSSProperties => ({
    background: alpha(color, 0.12), border: `1px solid ${alpha(color, 0.4)}`, color,
    borderRadius: 6, padding: "3px 10px", fontSize: 11, fontWeight: 600,
    cursor: enabled ? "pointer" : "default", opacity: enabled ? 1 : 0.5, whiteSpace: "nowrap",
});

/**
 * Record the phone's screen by hand: Record, then Stop any time. Also shows and stops
 * a recording an AI agent run started. Free: Android's own screenrecord.
 */
export default function RecordingBar({ serial }: { serial: string | null }) {
    const [st, setSt] = useState<RecordingStatus>(IDLE);
    const [seconds, setSeconds] = useState(0);
    const [busy, setBusy] = useState(false);
    const [saved, setSaved] = useState<RecordingSaved | null>(null);
    const [error, setError] = useState<string | null>(null);

    const apply = (s: RecordingStatus) => { setSt(s); setSeconds(s.seconds); };

    useEffect(() => {
        let unlisten: UnlistenFn | undefined;
        invokeRecordingStatus().then(apply).catch(() => {});
        listenRecordingState(apply).then((u) => { unlisten = u; });
        return () => { unlisten?.(); };
    }, []);

    // Tick locally while recording; the backend's count is the truth on every state change.
    useEffect(() => {
        if (!st.active || !st.alive) return;
        const id = setInterval(() => setSeconds((s) => s + 1), 1000);
        return () => clearInterval(id);
    }, [st.active, st.alive]);

    async function run(action: () => Promise<unknown>) {
        setBusy(true); setError(null);
        try { await action(); } catch (e) { setError(String(e)); } finally { setBusy(false); }
    }

    const record = () => run(async () => { setSaved(null); apply(await invokeRecordingStart(recordingName())); });
    const stop = () => run(async () => {
        const res = await invokeRecordingStop();
        setSaved(res);
        if (res.error) setError(res.error);
        apply(IDLE);
    });

    const canRecord = !busy && !!serial;
    const dotColor = !st.active ? T.dim : !st.alive ? T.warn : T.error;

    return (
        <div style={{ borderBottom: `1px solid ${T.border}`, padding: "7px 14px", flexShrink: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{
                    width: 8, height: 8, borderRadius: "50%", background: dotColor,
                    boxShadow: st.active && st.alive ? `0 0 6px ${T.error}` : "none",
                }} />
                <span style={{ fontSize: 11, color: T.muted, flex: 1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {!st.active && "Screen recording"}
                    {st.active && (
                        <>
                            <b style={{ color: T.text, fontVariantNumeric: "tabular-nums" }}>{clock(seconds)}</b>
                            {" "}{st.alive ? "recording" : "stopped by the phone, press Stop to save"}
                            {st.owner_run ? " · agent run" : ""}
                        </>
                    )}
                </span>
                {!st.active && (
                    <button style={btn(T.error, canRecord)} disabled={!canRecord} onClick={record}
                        title={serial ? "Record the phone's screen (free, saved on this computer)" : "Connect a phone first"}>
                        ⏺ Record
                    </button>
                )}
                {st.active && (
                    <button style={btn(T.text2, !busy)} disabled={busy} onClick={stop}
                        title="Stop and save the video on this computer">
                        {busy ? "Saving..." : "⏹ Stop"}
                    </button>
                )}
            </div>
            {error && <div style={{ fontSize: 11, color: T.error, marginTop: 5 }}>{error}</div>}
            {saved && !error && (
                <div style={{ fontSize: 11, color: T.dim, marginTop: 5, lineHeight: 1.5 }}>
                    {saved.files.length === 0 ? "Nothing was recorded." : (
                        <>
                            Saved {saved.files.length} file{saved.files.length === 1 ? "" : "s"} in{" "}
                            <code style={{ color: T.muted, userSelect: "all", wordBreak: "break-all" }}>{saved.folder}</code>
                            {saved.files.length > 1 && " (one per ~3 minutes, in order)"}
                        </>
                    )}
                </div>
            )}
        </div>
    );
}
