import { useEffect, useRef, useState } from "react";

import { T, alpha } from "./theme";
const ACCENT = T.accent;

/** A panel width the user can change, remembered between launches. */
export function usePersistentWidth(key: string, initial: number, min: number, max: number) {
    const clamp = (w: number) => Math.round(Math.min(max, Math.max(min, w)));
    const [width, setWidth] = useState(() => {
        const saved = Number(localStorage.getItem(key));
        return Number.isFinite(saved) && saved > 0 ? clamp(saved) : initial;
    });
    useEffect(() => {
        localStorage.setItem(key, String(width));
    }, [key, width]);
    return [width, (w: number) => setWidth(clamp(w)), () => setWidth(initial)] as const;
}

/**
 * A vertical bar between two panels. Drag it to resize; double-click to reset.
 * `onDrag` gets how far the pointer has moved (px) since the drag started.
 */
export function ResizeHandle({ onDragStart, onDrag, onReset, label }: {
    onDragStart: () => void;
    onDrag: (dx: number) => void;
    onReset: () => void;
    label: string;
}) {
    const startX = useRef<number | null>(null);
    const [active, setActive] = useState(false);
    const [hover, setHover] = useState(false);

    const end = (e: React.PointerEvent<HTMLDivElement>) => {
        if (startX.current === null) return;
        startX.current = null;
        setActive(false);
        e.currentTarget.releasePointerCapture(e.pointerId);
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
    };

    return (
        <div
            role="separator"
            aria-orientation="vertical"
            aria-label={label}
            title={`${label} (drag to resize, double-click to reset)`}
            onPointerDown={(e) => {
                if (e.button !== 0) return;
                startX.current = e.clientX;
                setActive(true);
                onDragStart();
                e.currentTarget.setPointerCapture(e.pointerId);
                // Keep the resize cursor and stop text selection while dragging over other panels.
                document.body.style.cursor = "col-resize";
                document.body.style.userSelect = "none";
            }}
            onPointerMove={(e) => {
                if (startX.current !== null) onDrag(e.clientX - startX.current);
            }}
            onPointerUp={end}
            onPointerCancel={end}
            onDoubleClick={onReset}
            onPointerEnter={() => setHover(true)}
            onPointerLeave={() => setHover(false)}
            style={{
                width: 6, margin: T.handleMargin, flexShrink: 0, position: "relative", zIndex: 5,
                cursor: "col-resize", touchAction: "none",
                display: "flex", justifyContent: "center",
            }}
        >
            <div style={{
                width: 2, height: "100%",
                background: active ? ACCENT : hover ? `${alpha(ACCENT, 0.53)}` : "transparent",
                transition: "background .15s",
            }} />
        </div>
    );
}
