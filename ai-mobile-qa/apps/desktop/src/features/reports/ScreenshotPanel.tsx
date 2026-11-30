import { useCallback, useEffect, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/tauri";
import {
    invokeListScreenshots,
    listenScreenshotTaken,
    ScreenshotTakenEvent,
    UnlistenFn,
} from "../../lib/tauri";

import { T, alpha } from "../../app/theme";

/** A readable label for a screenshot file: the agent's step, or when it was taken. */
function describe(path: string): { title: string; detail: string } {
    const parts = path.split(/[/\\]/);
    const name = parts.pop() ?? "screenshot";
    const step = name.match(/^(\d+)\.png$/i);
    if (step) {
        const run = parts.pop() ?? "";
        return { title: `Step ${Number(step[1])}`, detail: run };
    }
    const ms = name.match(/(\d{12,})/);
    if (ms) {
        const d = new Date(Number(ms[1]));
        return { title: d.toLocaleTimeString(), detail: d.toLocaleDateString() };
    }
    return { title: name, detail: "" };
}

const navButton = (enabled: boolean): React.CSSProperties => ({
    flex: 1, padding: "7px 0", borderRadius: 7, fontSize: 12, fontWeight: 600,
    border: `1px solid ${enabled ? T.borderStrong : T.border}`,
    background: enabled ? T.input : "transparent",
    color: enabled ? T.text : T.ghost, cursor: enabled ? "pointer" : "default",
});

export default function ScreenshotPanel() {
    const [screenshots, setScreenshots] = useState<string[]>([]);
    const [selected, setSelected] = useState<string | null>(null);

    useEffect(() => {
        let unlisten: UnlistenFn | undefined;

        invokeListScreenshots()
            .then((paths) => setScreenshots(paths))
            .catch(() => {});

        listenScreenshotTaken((event: ScreenshotTakenEvent) => {
            setScreenshots((prev) => [event.path, ...prev.filter((p) => p !== event.path)]);
            setSelected(event.path);
        }).then((stop) => { unlisten = stop; });

        return () => { unlisten?.(); };
    }, []);

    const index = selected ? screenshots.indexOf(selected) : -1;
    // The list is newest first: "previous" is older, so further down the list.
    const go = useCallback((delta: number) => {
        if (index < 0) return;
        const next = screenshots[index + delta];
        if (next) setSelected(next);
    }, [index, screenshots]);

    // ← → move through the screenshots while one is open.
    useEffect(() => {
        if (!selected) return;
        const onKey = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement;
            if (target.closest("input, textarea, select")) return;
            if (e.key === "ArrowLeft") go(1);
            if (e.key === "ArrowRight") go(-1);
            if (e.key === "Escape") setSelected(null);
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [selected, go]);

    if (screenshots.length === 0) return null;

    const info = selected ? describe(selected) : null;

    return (
        <div style={{
            background: T.card, border: `1px solid ${T.border}`, borderRadius: 14,
            padding: "14px 18px 16px",
        }}>
            {/* Header */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 13, fontWeight: 700, color: T.text }}>Screenshots</span>
                    <span style={{
                        background: alpha(T.accent, 0.15), color: T.accent,
                        borderRadius: 10, padding: "1px 8px", fontSize: 11, fontWeight: 700,
                    }}>
                        {screenshots.length}
                    </span>
                </div>
                {selected && (
                    <button onClick={() => setSelected(null)} title="Close preview (Esc)" style={{
                        background: "none", border: `1px solid ${T.border}`, color: T.muted, borderRadius: 6,
                        fontSize: 11, cursor: "pointer", padding: "3px 10px",
                    }}>
                        Close
                    </button>
                )}
            </div>

            {/* Preview: the image on a neutral well, details beside it */}
            {selected && info && (
                <div style={{
                    display: "flex", gap: 16, marginBottom: 14, padding: 14, borderRadius: 12,
                    background: T.sunken, border: `1px solid ${T.border}`,
                }}>
                    <div style={{ flex: 1, minWidth: 0, display: "flex", justifyContent: "center" }}>
                        <img
                            src={convertFileSrc(selected)}
                            alt={info.title}
                            style={{
                                maxWidth: "100%", maxHeight: 440, objectFit: "contain", display: "block",
                                borderRadius: 14, boxShadow: `0 0 0 1px ${T.borderStrong}, ${T.shadow}`,
                                userSelect: "none",
                            }}
                        />
                    </div>
                    <div style={{ width: 170, flexShrink: 0, display: "flex", flexDirection: "column", gap: 4 }}>
                        <div style={{ fontSize: 15, fontWeight: 700, color: T.text }}>{info.title}</div>
                        {info.detail && (
                            <div style={{ fontSize: 11, color: T.muted, wordBreak: "break-all" }}>{info.detail}</div>
                        )}
                        <div style={{ fontSize: 11, color: T.dim, marginTop: 6 }}>
                            {screenshots.length - index} of {screenshots.length}
                        </div>
                        <div style={{ flex: 1 }} />
                        <div style={{ display: "flex", gap: 6 }}>
                            <button style={navButton(index < screenshots.length - 1)} disabled={index >= screenshots.length - 1}
                                onClick={() => go(1)} title="Previous (←)">‹ Prev</button>
                            <button style={navButton(index > 0)} disabled={index <= 0}
                                onClick={() => go(-1)} title="Next (→)">Next ›</button>
                        </div>
                    </div>
                </div>
            )}

            {/* Thumbnails: phone-shaped, newest first */}
            <div style={{ display: "flex", gap: 8, overflowX: "auto", paddingBottom: 4 }}>
                {screenshots.map((path, i) => {
                    const isActive = path === selected;
                    const label = describe(path).title;
                    return (
                        <button
                            key={path}
                            onClick={() => setSelected(isActive ? null : path)}
                            title={label}
                            style={{
                                flexShrink: 0, padding: 0, background: "none", border: "none",
                                cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", gap: 4,
                            }}
                        >
                            <span style={{
                                width: 54, height: 112, borderRadius: 8, overflow: "hidden", display: "block",
                                background: T.sunken,
                                border: `2px solid ${isActive ? T.accent : T.border}`,
                                boxShadow: isActive ? `0 0 0 3px ${alpha(T.accent, 0.2)}` : "none",
                                transition: "border-color .15s, box-shadow .15s",
                            }}>
                                <img
                                    src={convertFileSrc(path)}
                                    alt={label}
                                    loading="lazy"
                                    style={{ width: "100%", height: "100%", objectFit: "cover", objectPosition: "top", display: "block" }}
                                    onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }}
                                />
                            </span>
                            <span style={{ fontSize: 10, color: isActive ? T.accent : T.dim, fontWeight: isActive ? 700 : 500 }}>
                                {screenshots.length - i}
                            </span>
                        </button>
                    );
                })}
            </div>
        </div>
    );
}
