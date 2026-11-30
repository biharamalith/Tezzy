import { useState, useEffect } from "react";
import { invokeActionTap, invokeGetUiHierarchy, UiElement } from "../../lib/tauri";

import { T, alpha } from "../../app/theme";
const accent = T.accent;

// Map Android class names to friendly icons + short labels
function classIcon(cls: string): string {
    if (cls.includes("Button") || cls.includes("Chip")) return "⬜";
    if (cls.includes("EditText")) return "✎";
    if (cls.includes("TextView")) return "T";
    if (cls.includes("ImageView") || cls.includes("ImageButton")) return "⊡";
    if (cls.includes("CheckBox") || cls.includes("RadioButton")) return "◉";
    if (cls.includes("Switch") || cls.includes("Toggle")) return "⇌";
    if (cls.includes("RecyclerView") || cls.includes("ListView") || cls.includes("ScrollView")) return "≡";
    if (cls.includes("FrameLayout") || cls.includes("LinearLayout") || cls.includes("RelativeLayout") || cls.includes("ConstraintLayout")) return "▭";
    return "◇";
}

function classColor(cls: string): string {
    if (cls.includes("Button") || cls.includes("Chip")) return T.accentStrong;
    if (cls.includes("EditText")) return T.warn;
    if (cls.includes("TextView")) return T.muted;
    if (cls.includes("ImageView") || cls.includes("ImageButton")) return T.success;
    if (cls.includes("CheckBox") || cls.includes("RadioButton") || cls.includes("Switch")) return T.info;
    if (cls.includes("RecyclerView") || cls.includes("ListView") || cls.includes("ScrollView")) return T.error;
    return T.ghost;
}

function primaryLabel(el: UiElement): string {
    if (el.text) return el.text;
    if (el.content_desc) return el.content_desc;
    if (el.resource_id) {
        // Strip package prefix: "com.app:id/login_button" → "login_button"
        const parts = el.resource_id.split("/");
        return parts[parts.length - 1];
    }
    return el.class;
}

type Props = {
    serial?: string | null;
    onTap?: (x: number, y: number) => void;
    // Optional lifted state — when provided, this component acts as a controlled
    // display and both center + right panel instances share the same dump data.
    elements?: UiElement[];
    loading?: boolean;
    error?: string | null;
    onDump?: () => void | Promise<void>;
    screenHash?: string | null;
    bookmarkedScreenHash?: string | null;
    canRestoreBookmark?: boolean;
    onBookmarkCurrent?: () => void;
    onRestoreBookmark?: () => void;
};

function shortHash(hash: string): string {
    if (hash.length <= 14) return hash;
    return `${hash.slice(0, 10)}...${hash.slice(-4)}`;
}

export default function InspectorPanel({
    serial,
    onTap,
    elements: propElements,
    loading: propLoading,
    error: propError,
    onDump,
    screenHash,
    bookmarkedScreenHash,
    canRestoreBookmark,
    onBookmarkCurrent,
    onRestoreBookmark,
}: Props) {
    // Own state — used only when parent does NOT provide lifted state
    const [ownElements, setOwnElements] = useState<UiElement[]>([]);
    const [ownLoading,  setOwnLoading]  = useState(false);
    const [ownError,    setOwnError]    = useState<string | null>(null);

    // If parent provides shared state, use that; otherwise fall back to own state
    const controlled = propElements !== undefined;
    const elements   = controlled ? propElements : ownElements;
    const loading    = controlled ? (propLoading ?? false) : ownLoading;
    const error      = controlled ? (propError ?? null)   : ownError;

    const [filter, setFilter] = useState<"all" | "clickable">("clickable");
    const [tapping, setTapping] = useState<number | null>(null); // index being tapped

    const currentIsBookmarked = Boolean(screenHash && bookmarkedScreenHash && screenHash === bookmarkedScreenHash);

    // Clear hierarchy when device changes
    useEffect(() => {
        if (!controlled) {
            setOwnElements([]);
            setOwnError(null);
        }
    }, [serial, controlled]);

    const dump = async () => {
        if (onDump) {
            // Delegate to parent for shared state
            await onDump();
            return;
        }
        // Self-contained fallback
        setOwnLoading(true);
        setOwnError(null);
        try {
            const els = await invokeGetUiHierarchy();
            setOwnElements(els);
        } catch (err) {
            setOwnError(String(err));
        } finally {
            setOwnLoading(false);
        }
    };

    const tap = async (el: UiElement, idx: number) => {
        setTapping(idx);
        try {
            await invokeActionTap(el.center_x, el.center_y);
            onTap?.(el.center_x, el.center_y);
        } catch (err) {
            console.error(err);
        } finally {
            setTapping(null);
        }
    };

    const filtered = filter === "clickable"
        ? elements.filter(el => el.clickable || el.scrollable || el.checkable)
        : elements;

    const sectionLabel: React.CSSProperties = {
        fontSize: "11px", fontWeight: 700, letterSpacing: "0.6px",
        textTransform: "uppercase", color: T.ghost,
    };

    return (
        <div style={{ display: "flex", flexDirection: "column", height: "100%", overflow: "hidden" }}>
            {/* Header */}
            <div style={{
                padding: "14px 16px 10px",
                borderBottom: `1px solid ${T.border}`,
                display: "flex", alignItems: "center", justifyContent: "space-between",
                flexShrink: 0,
            }}>
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                    <div style={{
                        width: 26, height: 26, borderRadius: "7px",
                        background: alpha(T.accent, 0.12),
                        display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0,
                    }}>
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke={accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/>
                            <rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/>
                        </svg>
                    </div>
                    <span style={{ fontSize: "13px", fontWeight: 700, color: T.text }}>UI Inspector</span>
                    {elements.length > 0 && (
                        <span style={{
                            background: alpha(T.accent, 0.15), color: accent,
                            borderRadius: "10px", padding: "1px 7px", fontSize: "10px", fontWeight: 700,
                        }}>{filtered.length}</span>
                    )}
                </div>

                <button
                    onClick={dump}
                    disabled={loading}
                    style={{
                        border: `1px solid ${alpha(accent, 0.27)}`,
                        borderRadius: "8px", padding: "5px 12px",
                        background: alpha(T.accent, 0.08),
                        color: loading ? T.ghost : accent,
                        fontSize: "11px", fontWeight: 700, cursor: loading ? "not-allowed" : "pointer",
                        display: "flex", alignItems: "center", gap: "5px",
                        transition: "opacity 0.15s",
                    }}
                >
                    {loading ? (
                        <>
                            <span style={{ display: "inline-block", animation: "spin 1s linear infinite" }}>⟳</span>
                            Dumping...
                        </>
                    ) : (
                        <>⟳ Dump UI</>
                    )}
                </button>
            </div>

            {/* Filter bar */}
            {elements.length > 0 && (
                <div style={{
                    padding: "8px 16px",
                    borderBottom: `1px solid ${T.border}`,
                    display: "flex", alignItems: "center", gap: "6px",
                    flexShrink: 0,
                }}>
                    <span style={sectionLabel}>Show:</span>
                    {(["clickable", "all"] as const).map((f) => (
                        <button
                            key={f}
                            onClick={() => setFilter(f)}
                            style={{
                                padding: "3px 10px", borderRadius: "20px", fontSize: "10px", fontWeight: 700,
                                cursor: "pointer", letterSpacing: "0.3px",
                                border: `1px solid ${filter === f ? accent + "55" : T.border}`,
                                background: filter === f ? alpha(T.accent, 0.12) : "transparent",
                                color: filter === f ? accent : T.dim,
                            }}
                        >
                            {f === "clickable" ? "Interactive" : "All"}
                        </button>
                    ))}
                    <span style={{ marginLeft: "auto", fontSize: "10px", color: T.ghost }}>
                        {filtered.length} / {elements.length}
                    </span>
                </div>
            )}

            {(screenHash || bookmarkedScreenHash) && (
                <div style={{
                    padding: "8px 16px",
                    borderBottom: `1px solid ${T.border}`,
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    flexWrap: "wrap",
                    flexShrink: 0,
                    background: alpha(T.info, 0.04),
                }}>
                    <span style={{ ...sectionLabel, margin: 0, color: T.info, fontSize: "10px" }}>Screen</span>

                    {screenHash ? (
                        <span style={{
                            fontSize: "10px",
                            color: T.text2,
                            fontFamily: "monospace",
                            background: T.input,
                            border: `1px solid ${T.border}`,
                            borderRadius: "999px",
                            padding: "2px 8px",
                        }}>
                            {shortHash(screenHash)}
                        </span>
                    ) : (
                        <span style={{ fontSize: "10px", color: T.dim }}>No active hash</span>
                    )}

                    <button
                        onClick={onBookmarkCurrent}
                        disabled={!screenHash || loading || !onBookmarkCurrent}
                        style={{
                            border: `1px solid ${alpha(T.info, 0.35)}`,
                            borderRadius: "999px",
                            padding: "3px 9px",
                            background: currentIsBookmarked ? alpha(T.info, 0.2) : alpha(T.info, 0.1),
                            color: currentIsBookmarked ? T.text : T.info,
                            fontSize: "10px",
                            fontWeight: 700,
                            cursor: !screenHash || loading || !onBookmarkCurrent ? "not-allowed" : "pointer",
                            opacity: !screenHash || loading || !onBookmarkCurrent ? 0.45 : 1,
                        }}
                    >
                        {currentIsBookmarked ? "Bookmarked" : "Bookmark current"}
                    </button>

                    <button
                        onClick={onRestoreBookmark}
                        disabled={!canRestoreBookmark || loading || !onRestoreBookmark}
                        style={{
                            border: `1px solid ${alpha(T.accent, 0.35)}`,
                            borderRadius: "999px",
                            padding: "3px 9px",
                            background: alpha(T.accent, 0.1),
                            color: T.accent,
                            fontSize: "10px",
                            fontWeight: 700,
                            cursor: !canRestoreBookmark || loading || !onRestoreBookmark ? "not-allowed" : "pointer",
                            opacity: !canRestoreBookmark || loading || !onRestoreBookmark ? 0.45 : 1,
                        }}
                    >
                        Restore bookmark
                    </button>

                    {bookmarkedScreenHash && (
                        <span style={{
                            marginLeft: "auto",
                            fontSize: "10px",
                            color: T.muted,
                            fontFamily: "monospace",
                        }}>
                            Saved: {shortHash(bookmarkedScreenHash)}
                        </span>
                    )}
                </div>
            )}

            {/* Content */}
            <div style={{ flex: 1, overflowY: "auto", padding: "8px 8px" }}>
                {error && (
                    <div style={{
                        margin: "8px", padding: "10px 12px", borderRadius: "8px",
                        background: alpha(T.error, 0.07), border: `1px solid ${alpha(T.error, 0.2)}`,
                        fontSize: "11px", color: T.error, lineHeight: 1.6,
                    }}>
                        {error}
                    </div>
                )}

                {!loading && elements.length === 0 && !error && (
                    <div style={{ padding: "32px 16px", textAlign: "center" }}>
                        <div style={{ fontSize: "28px", marginBottom: "10px", opacity: 0.3 }}>⊞</div>
                        <div style={{ fontSize: "12px", color: T.ghost, lineHeight: 1.7 }}>
                            Click <strong style={{ color: accent }}>Dump UI</strong> to inspect<br />
                            the current screen elements
                        </div>
                    </div>
                )}

                {filtered.map((el, idx) => {
                    const label = primaryLabel(el);
                    const icon = classIcon(el.class);
                    const color = classColor(el.class);
                    const indent = Math.min(el.depth, 5) * 10;
                    const isTapping = tapping === idx;

                    return (
                        <div
                            key={idx}
                            style={{
                                display: "flex",
                                alignItems: "center",
                                gap: "8px",
                                padding: "5px 8px",
                                marginLeft: `${indent}px`,
                                borderRadius: "8px",
                                marginBottom: "2px",
                                background: "transparent",
                                transition: "background 0.1s",
                                cursor: "default",
                            }}
                            onMouseEnter={e => (e.currentTarget.style.background = T.card)}
                            onMouseLeave={e => (e.currentTarget.style.background = "transparent")}
                        >
                            {/* Type badge */}
                            <span style={{
                                flexShrink: 0,
                                width: 22, height: 22,
                                borderRadius: "5px",
                                background: color + "18",
                                border: `1px solid ${alpha(color, 0.19)}`,
                                display: "flex", alignItems: "center", justifyContent: "center",
                                fontSize: "11px", color,
                            }}>
                                {icon}
                            </span>

                            {/* Label + meta */}
                            <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{
                                    fontSize: "11px", fontWeight: 600,
                                    color: el.clickable ? T.text2 : T.dim,
                                    whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                                }}>
                                    {label || <span style={{ color: T.borderStrong, fontStyle: "italic" }}>unlabeled</span>}
                                </div>
                                <div style={{
                                    fontSize: "9px", color: T.ghost,
                                    whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                                }}>
                                    {el.class}
                                    {el.scrollable && <span style={{ color: "#58A6FF99", marginLeft: 4 }}>scroll</span>}
                                    {el.checkable && <span style={{ color: "#58A6FF99", marginLeft: 4 }}>{el.checked ? "✓" : "☐"}</span>}
                                    <span style={{ marginLeft: 5, color: T.borderStrong }}>
                                        ({el.center_x},{el.center_y})
                                    </span>
                                </div>
                            </div>

                            {/* Tap button */}
                            {(el.clickable || el.scrollable || el.checkable) && (
                                <button
                                    onClick={() => tap(el, idx)}
                                    disabled={isTapping}
                                    style={{
                                        flexShrink: 0,
                                        border: `1px solid ${alpha(accent, 0.2)}`,
                                        borderRadius: "6px",
                                        padding: "3px 9px",
                                        background: isTapping ? alpha(T.accent, 0.2) : alpha(T.accent, 0.08),
                                        color: accent,
                                        fontSize: "10px", fontWeight: 700,
                                        cursor: isTapping ? "not-allowed" : "pointer",
                                        whiteSpace: "nowrap",
                                    }}
                                >
                                    {isTapping ? "..." : "Tap"}
                                </button>
                            )}
                        </div>
                    );
                })}
            </div>

            <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
        </div>
    );
}
