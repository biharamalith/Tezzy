import { useCallback, useEffect, useRef, useState } from "react";
import {
    MirrorBounds,
    UnlistenFn,
    invokeGetDeviceScreenSize,
    invokeSetMirrorBounds,
    invokeStartMirror,
    invokeStopMirror,
    listenScrcpyState,
} from "../../lib/tauri";

const BORDER = "#1C2333";
const TEXT = "#E6EDF3";
const MUTED = "#8B949E";
const DIM = "#6E7681";
const ACCENT = "#9D7BFF";
const SUCCESS = "#3FB950";
const ERR = "#F85149";

/** Width / height of a typical phone, until the real screen size is known. */
const DEFAULT_ASPECT = 9 / 20;

/**
 * The largest box with the phone's proportions that fits in `el`, centred,
 * in physical pixels of Tezzy's window: what the embedded scrcpy window needs.
 */
function fitBounds(el: HTMLElement, aspect: number): MirrorBounds {
    const r = el.getBoundingClientRect();
    const h = Math.min(r.height, r.width / aspect);
    const w = h * aspect;
    const dpr = window.devicePixelRatio || 1;
    return {
        x: Math.round((r.left + (r.width - w) / 2) * dpr),
        y: Math.round((r.top + (r.height - h) / 2) * dpr),
        w: Math.round(w * dpr),
        h: Math.round(h * dpr),
    };
}

/**
 * The phone mirror: scrcpy's own window placed over the `slot` div (Windows only).
 * scrcpy draws and takes mouse and keyboard input itself; this panel only keeps
 * its window on the slot, in the phone's proportions, when the layout changes.
 *
 * `onFitWidth` gets the panel width (CSS px) at which the phone fills the slot's
 * full height: the layout uses it as the panel's maximum width.
 */
export default function MirrorPanel({ serial, onFitWidth }: {
    serial: string | null;
    onFitWidth?: (width: number) => void;
}) {
    const slot = useRef<HTMLDivElement>(null);
    const [aspect, setAspect] = useState(DEFAULT_ASPECT);
    const [running, setRunning] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const frame = useRef(0);

    // The phone's proportions, from its screen size (portrait).
    useEffect(() => {
        if (!serial) return;
        invokeGetDeviceScreenSize()
            .then((s) => {
                if (s.width > 0 && s.height > 0) {
                    setAspect(Math.min(s.width, s.height) / Math.max(s.width, s.height));
                }
            })
            .catch(() => { /* keep the default */ });
    }, [serial]);

    // Report the widest useful panel: the slot's height times the phone's proportions.
    useEffect(() => {
        const el = slot.current;
        if (!el || !onFitWidth) return;
        const report = () => {
            const panel = el.parentElement?.getBoundingClientRect().width ?? 0;
            const r = el.getBoundingClientRect();
            const chrome = panel - r.width; // borders around the slot
            onFitWidth(Math.ceil(r.height * aspect + chrome));
        };
        const ro = new ResizeObserver(report);
        ro.observe(el);
        report();
        return () => ro.disconnect();
    }, [aspect, onFitWidth]);

    const follow = useCallback(() => {
        cancelAnimationFrame(frame.current);
        frame.current = requestAnimationFrame(() => {
            const el = slot.current;
            if (!el) return;
            const b = fitBounds(el, aspect);
            invokeSetMirrorBounds(b, b.w > 0 && b.h > 0).catch(() => setRunning(false));
        });
    }, [aspect]);

    // Keep the window on the slot: panel resizes (the dividers) and Tezzy window resizes.
    useEffect(() => {
        if (!running || !slot.current) return;
        const ro = new ResizeObserver(follow);
        ro.observe(slot.current);
        window.addEventListener("resize", follow);
        follow();
        return () => {
            ro.disconnect();
            window.removeEventListener("resize", follow);
            cancelAnimationFrame(frame.current);
        };
    }, [running, follow]);

    // scrcpy stops on its own when the phone is unplugged.
    useEffect(() => {
        let unlisten: UnlistenFn | undefined;
        listenScrcpyState((s) => {
            if (s.status === "stopped" || s.status === "error") setRunning(false);
        }).then((u) => { unlisten = u; });
        return () => { unlisten?.(); };
    }, []);

    async function start() {
        if (!slot.current) return;
        setBusy(true); setError(null);
        try {
            await invokeStartMirror(fitBounds(slot.current, aspect));
            setRunning(true);
        } catch (e) {
            setError(String(e));
        } finally {
            setBusy(false);
        }
    }

    async function stop() {
        setBusy(true);
        try { await invokeStopMirror(); } catch { /* already stopped */ }
        setRunning(false); setBusy(false);
    }

    return (
        <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
            <div style={{
                display: "flex", alignItems: "center", gap: 8, padding: "10px 14px",
                borderBottom: `1px solid ${BORDER}`, flexShrink: 0,
            }}>
                <span style={{
                    width: 7, height: 7, borderRadius: "50%",
                    background: running ? SUCCESS : DIM, boxShadow: running ? `0 0 6px ${SUCCESS}` : "none",
                }} />
                <span style={{ fontSize: 12, fontWeight: 700, color: ACCENT, flex: 1 }}>Phone mirror</span>
                <button disabled={busy || (!running && !serial)} onClick={running ? stop : start} style={{
                    background: running ? `${ERR}1f` : `${ACCENT}22`,
                    border: `1px solid ${running ? `${ERR}66` : `${ACCENT}66`}`,
                    color: running ? ERR : ACCENT, borderRadius: 6, padding: "4px 12px",
                    fontSize: 11, fontWeight: 600, cursor: busy ? "default" : "pointer",
                    opacity: busy || (!running && !serial) ? 0.5 : 1,
                }}>
                    {busy ? "..." : running ? "Stop" : "Start"}
                </button>
            </div>

            {/* The scrcpy window is placed over this slot, in the phone's proportions. */}
            <div ref={slot} style={{
                flex: 1, minHeight: 0, background: "#05070B",
                display: "flex", alignItems: "center", justifyContent: "center",
                textAlign: "center", overflow: "hidden",
            }}>
                {!running && (
                    <div style={{ fontSize: 12, color: MUTED, lineHeight: 1.6, maxWidth: 240, padding: 20 }}>
                        {error ? (
                            <span style={{ color: ERR }}>{error}</span>
                        ) : serial ? (
                            <>
                                <div style={{ color: TEXT, fontWeight: 600, marginBottom: 4 }}>Mirror {serial} here</div>
                                Press <b>Start</b>. You can click and type on the mirror to control the phone.
                                Drag the divider on the left to resize it.
                            </>
                        ) : (
                            "Connect a phone to mirror it here."
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
