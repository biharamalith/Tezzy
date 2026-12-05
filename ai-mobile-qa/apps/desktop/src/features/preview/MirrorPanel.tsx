import { useCallback, useEffect, useRef, useState } from "react";
import {
    MirrorBounds,
    UnlistenFn,
    invokeSetMirrorBounds,
    invokeStartMirror,
    invokeStopMirror,
    listenScrcpyState,
} from "../../lib/tauri";

import { T, alpha } from "../../app/theme";
import PhoneProfileSelect, { useScreenProfile } from "./PhoneProfileSelect";
import RecordingBar from "./RecordingBar";

/** Width / height of a typical phone, until the real screen size is known. */
const DEFAULT_ASPECT = 9 / 20;

// The drawn phone, in CSS pixels.
const MARGIN = 14;        // space between the phone and the panel edges
const BEZEL = 9;          // frame thickness around the screen
const SCREEN_RADIUS = 20; // rounded screen corners (the mirror window is cut to match)
/** Phones are dark-framed in either theme. */
const BEZEL_COLOR = "#0B0D11";

type Size = { w: number; h: number };

/** The screen size (CSS px) that fits the slot in the phone's proportions, with room for the frame. */
function fitScreen(slot: Size, aspect: number): Size {
    const maxW = Math.max(0, slot.w - 2 * (MARGIN + BEZEL));
    const maxH = Math.max(0, slot.h - 2 * (MARGIN + BEZEL));
    const h = Math.min(maxH, maxW / aspect);
    return { w: Math.floor(h * aspect), h: Math.floor(h) };
}

/** The screen element's place in Tezzy's window, in physical pixels. */
function boundsOf(el: HTMLElement): MirrorBounds {
    const r = el.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    return {
        x: Math.round(r.left * dpr),
        y: Math.round(r.top * dpr),
        w: Math.round(r.width * dpr),
        h: Math.round(r.height * dpr),
        r: Math.round(SCREEN_RADIUS * dpr),
    };
}

/**
 * The phone mirror: scrcpy's own window placed over the drawn phone's screen
 * (Windows only). scrcpy draws and takes mouse and keyboard input itself; this
 * panel draws the phone frame and keeps the window on its screen area.
 *
 * `onFitWidth` gets the panel width (CSS px) at which the phone fills the panel's
 * full height: the layout uses it as the panel's maximum width.
 */
export default function MirrorPanel({ serial, onFitWidth }: {
    serial: string | null;
    onFitWidth?: (width: number) => void;
}) {
    const slot = useRef<HTMLDivElement>(null);
    const screen = useRef<HTMLDivElement>(null);
    const [slotSize, setSlotSize] = useState<Size>({ w: 0, h: 0 });
    const [running, setRunning] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const frame = useRef(0);

    // The screen apps are laid out at: the phone's own, or the phone profile chosen.
    const profile = useScreenProfile(serial);
    const aspect = profile && profile.width > 0 && profile.height > 0
        ? Math.min(profile.width, profile.height) / Math.max(profile.width, profile.height)
        : DEFAULT_ASPECT;

    // Track the slot's size; report the widest useful panel to the layout.
    useEffect(() => {
        const el = slot.current;
        if (!el) return;
        const measure = () => {
            const r = el.getBoundingClientRect();
            setSlotSize({ w: r.width, h: r.height });
            if (onFitWidth) {
                const panel = el.parentElement?.getBoundingClientRect().width ?? r.width;
                const chrome = panel - r.width; // borders around the slot
                const screenAtFullHeight = Math.max(0, r.height - 2 * (MARGIN + BEZEL)) * aspect;
                onFitWidth(Math.ceil(screenAtFullHeight + 2 * (MARGIN + BEZEL) + chrome));
            }
        };
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        measure();
        return () => ro.disconnect();
    }, [aspect, onFitWidth]);

    const screenSize = fitScreen(slotSize, aspect);

    const follow = useCallback(() => {
        cancelAnimationFrame(frame.current);
        frame.current = requestAnimationFrame(() => {
            const el = screen.current;
            if (!el) return;
            const b = boundsOf(el);
            invokeSetMirrorBounds(b, b.w > 0 && b.h > 0).catch(() => setRunning(false));
        });
    }, []);

    // Keep the window on the screen area: panel resizes (the dividers) and Tezzy window resizes.
    useEffect(() => {
        if (!running || !screen.current) return;
        const ro = new ResizeObserver(follow);
        ro.observe(screen.current);
        window.addEventListener("resize", follow);
        follow();
        return () => {
            ro.disconnect();
            window.removeEventListener("resize", follow);
            cancelAnimationFrame(frame.current);
        };
    }, [running, follow]);

    // The screen area moves without resizing when the panel's height changes: follow it too.
    useEffect(() => { if (running) follow(); }, [running, follow, screenSize.w, screenSize.h, slotSize.w, slotSize.h]);

    // scrcpy stops on its own when the phone is unplugged.
    useEffect(() => {
        let unlisten: UnlistenFn | undefined;
        listenScrcpyState((s) => {
            if (s.status === "stopped" || s.status === "error") setRunning(false);
        }).then((u) => { unlisten = u; });
        return () => { unlisten?.(); };
    }, []);

    async function start() {
        if (!screen.current) return;
        setBusy(true); setError(null);
        try {
            await invokeStartMirror(boundsOf(screen.current));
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

    // A new phone profile changes the phone's resolution. scrcpy then resizes its own
    // window and its drawing area falls out of step with it (the picture is cropped),
    // so restart the mirror: a fresh scrcpy starts at the new size.
    const profileKey = profile ? `${profile.width}x${profile.height}@${profile.density}` : "";
    const lastProfileKey = useRef(profileKey);
    useEffect(() => {
        const previous = lastProfileKey.current;
        lastProfileKey.current = profileKey;
        if (!running || !previous || !profileKey || previous === profileKey) return;
        let cancelled = false;
        (async () => {
            await stop();
            // Let the phone settle at its new size and the frame take its new shape.
            await new Promise((r) => setTimeout(r, 600));
            if (!cancelled) await start();
        })();
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [profileKey]);

    const canStart = !busy && (running || !!serial);

    return (
        <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
            <div style={{
                display: "flex", alignItems: "center", gap: 8, padding: "10px 14px",
                borderBottom: `1px solid ${T.border}`, flexShrink: 0,
            }}>
                <span style={{
                    width: 7, height: 7, borderRadius: "50%",
                    background: running ? T.success : T.dim,
                    boxShadow: running ? `0 0 6px ${T.success}` : "none",
                }} />
                <span style={{ fontSize: 12, fontWeight: 700, color: T.text, flex: 1, whiteSpace: "nowrap" }}>Phone mirror</span>
                <PhoneProfileSelect serial={serial} profile={profile} compact />
                <button disabled={!canStart} onClick={running ? stop : start} style={{
                    background: running ? alpha(T.error, 0.12) : alpha(T.accent, 0.13),
                    border: `1px solid ${alpha(running ? T.error : T.accent, 0.4)}`,
                    color: running ? T.error : T.accent, borderRadius: 6, padding: "4px 12px",
                    fontSize: 11, fontWeight: 600, cursor: canStart ? "pointer" : "default",
                    opacity: canStart ? 1 : 0.5,
                }}>
                    {busy ? "..." : running ? "Stop" : "Start"}
                </button>
            </div>

            <RecordingBar serial={serial} />

            <div ref={slot} style={{
                flex: 1, minHeight: 0, overflow: "hidden",
                display: "flex", alignItems: "center", justifyContent: "center",
                background: T.sunken,
            }}>
                {screenSize.w > 0 && (
                    // The phone: a dark frame around the screen area.
                    <div style={{
                        padding: BEZEL, borderRadius: SCREEN_RADIUS + BEZEL,
                        background: BEZEL_COLOR,
                        boxShadow: `0 0 0 1px ${T.borderStrong}, ${T.shadow}`,
                    }}>
                        {/* The scrcpy window is placed exactly over this element. */}
                        <div ref={screen} style={{
                            width: screenSize.w, height: screenSize.h, borderRadius: SCREEN_RADIUS,
                            background: "#000", overflow: "hidden",
                            display: "flex", alignItems: "center", justifyContent: "center",
                            textAlign: "center",
                        }}>
                            {!running && (
                                <div style={{ fontSize: 12, color: "#9AA4B2", lineHeight: 1.6, padding: 18 }}>
                                    {error ? (
                                        <span style={{ color: "#FF7B72" }}>{error}</span>
                                    ) : serial ? (
                                        <>
                                            <div style={{ color: "#E6EDF3", fontWeight: 600, marginBottom: 6 }}>{serial}</div>
                                            Press <b style={{ color: "#E6EDF3" }}>Start</b> to mirror the phone here.
                                            Click and type on it to control the phone.
                                        </>
                                    ) : (
                                        "Connect a phone to mirror it here."
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
