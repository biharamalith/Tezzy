import { useEffect, useRef, useState } from "react";

import { ResizeHandle, usePersistentWidth } from "./resizable";

import DevicePanel from "../features/preview/DevicePanel";
import TerminalLogPanel from "../features/logs/TerminalLogPanel";
import MirrorPanel from "../features/preview/MirrorPanel";
import SettingsPanel from "../features/settings/SettingsPanel";
import SessionPanel from "../features/sessions/SessionPanel";
import ScreenshotPanel from "../features/reports/ScreenshotPanel";
import InspectorPanel from "../features/explorer/InspectorPanel";
import AgentPanel from "../features/agent/AgentPanel";
import CompareRuns from "../features/agent/CompareRuns";
import {
    Device,
    DeviceState,
    EnvStatus,
    UiElement,
    UnlistenFn,
    invokeEnvCheck,
    invokeGetUiSnapshot,
    invokeListDevices,
    invokeSetActiveDevice,
    listenDeviceState,
} from "../lib/tauri";

import { T, alpha } from "./theme";
// ── Design tokens ──────────────────────────────────────────────────────────────
const BG        = T.bg;
const SURFACE   = T.surface;
const CARD      = T.card;
const ACCENT    = T.accent;
const SUCCESS   = T.success;
const ERR       = T.error;
const WARN      = T.warn;
const BORDER    = T.border;
const TEXT      = T.text;
const MUTED     = T.muted;
const DIM       = T.dim;
const GHOST     = T.ghost;

// ── Types ──────────────────────────────────────────────────────────────────────
/** "settings" is opened from the gear buttons, not from the tab bar. */
type CenterTab = "preview" | "automation" | "agent" | "inspector" | "log" | "settings";

const NAV: { id: CenterTab; label: string; dot: string }[] = [
    { id: "preview",    label: "Device",       dot: ACCENT   },
    { id: "automation", label: "Automation",   dot: SUCCESS  },
    { id: "agent",      label: "AI Agent",     dot: ACCENT   },
    { id: "inspector",  label: "Inspector",    dot: T.info },
    { id: "log",        label: "System Log",   dot: WARN     },
];

type StoredInspectorScreen = {
    elements: UiElement[];
    saved_at: number;
};

const INSPECTOR_CACHE_KEY = "tezzy:inspector:screen_cache:v1";
const INSPECTOR_BOOKMARK_KEY = "tezzy:inspector:last_bookmark:v1";
const MAX_INSPECTOR_CACHE_SCREENS = 40;

function readStorageJson<T>(key: string, fallback: T): T {
    if (typeof window === "undefined") return fallback;
    try {
        const raw = window.localStorage.getItem(key);
        if (!raw) return fallback;
        return JSON.parse(raw) as T;
    } catch {
        return fallback;
    }
}

function trimInspectorCache(
    cache: Record<string, StoredInspectorScreen>,
): Record<string, StoredInspectorScreen> {
    const entries = Object.entries(cache).sort((a, b) => b[1].saved_at - a[1].saved_at);
    return Object.fromEntries(entries.slice(0, MAX_INSPECTOR_CACHE_SCREENS));
}

// ── Tiny shared components ─────────────────────────────────────────────────────
function Dot({ color, glow }: { color: string; glow?: boolean }) {
    return (
        <span style={{
            width: 7, height: 7, borderRadius: "50%",
            background: color, flexShrink: 0, display: "inline-block",
            boxShadow: glow ? `0 0 7px ${color}` : "none",
        }} />
    );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
    return (
        <div style={{
            fontSize: 10, fontWeight: 700, letterSpacing: "0.8px",
            textTransform: "uppercase", color: GHOST,
            padding: "14px 16px 6px",
        }}>
            {children}
        </div>
    );
}

// Phone SVG
function PhoneIcon({ color = ACCENT }: { color?: string }) {
    return (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none"
            stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="5" y="2" width="14" height="20" rx="2" /><line x1="12" y1="18" x2="12.01" y2="18" />
        </svg>
    );
}
// Play-circle SVG
function PlayIcon({ color = ACCENT }: { color?: string }) {
    return (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none"
            stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="10" /><polygon points="10 8 16 12 10 16 10 8" />
        </svg>
    );
}
// Inspector grid SVG
function GridIcon({ color = ACCENT }: { color?: string }) {
    return (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none"
            stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="3" width="7" height="7" /><rect x="14" y="3" width="7" height="7" />
            <rect x="3" y="14" width="7" height="7" /><rect x="14" y="14" width="7" height="7" />
        </svg>
    );
}

// Spark SVG (AI agent)
function SparkIcon({ color = ACCENT }: { color?: string }) {
    return (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none"
            stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z" />
        </svg>
    );
}

// Gear SVG (settings)
function GearIcon({ color = ACCENT, size = 13 }: { color?: string; size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
            stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="3" />
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
    );
}

// Terminal SVG (system log)
function TerminalIcon({ color = ACCENT }: { color?: string }) {
    return (
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none"
            stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="4 17 10 11 4 5" /><line x1="12" y1="19" x2="20" y2="19" />
        </svg>
    );
}

function navIcon(id: CenterTab, color: string) {
    if (id === "preview")    return <PhoneIcon color={color} />;
    if (id === "automation") return <PlayIcon color={color} />;
    if (id === "agent")      return <SparkIcon color={color} />;
    if (id === "log")        return <TerminalIcon color={color} />;
    return <GridIcon color={color} />;
}

/** A status dot for the status bar: a white ring keeps it visible on the purple Light bar. */
function StatusDot({ ok }: { ok: boolean }) {
    return (
        <span style={{
            width: 7, height: 7, borderRadius: "50%", display: "inline-block", flexShrink: 0,
            background: ok ? SUCCESS : ERR,
            boxShadow: `0 0 0 1.5px ${alpha(T.statusText, 0.55)}`,
        }} />
    );
}

// ── Main component ─────────────────────────────────────────────────────────────
export default function Layout() {
    const [devices,          setDevices]          = useState<Device[]>([]);
    const [activeSerial,     setActiveSerial]     = useState<string | null>(null);
    const [adbStatus,        setAdbStatus]        = useState<string>("Checking...");
    const [adbOk,            setAdbOk]            = useState(false);
    const [centerTab,        setCenterTab]        = useState<CenterTab>("preview");
    const [prefillTap,       setPrefillTap]       = useState<{ x: number; y: number } | null>(null);
    const [narrow,           setNarrow]           = useState(window.innerWidth < 780);
    // Column widths the user drags; the centre takes the rest.
    const [leftWidth,  setLeftWidth,  resetLeftWidth]  = usePersistentWidth("tezzy.layout.left",  220, 160, 420);
    const [rightWidth, setRightWidth, resetRightWidth] = usePersistentWidth("tezzy.layout.right", 300, 220, 900);
    // The mirror panel is never wider than the phone screen at the panel's full height.
    const [mirrorFitWidth, setMirrorFitWidth] = useState<number | null>(null);
    const rightShown = Math.max(220, Math.min(rightWidth, mirrorFitWidth ?? Infinity));
    const dragStartWidth = useRef(0);
    /** Keeps at least this much room for the centre while a side panel grows. */
    const MIN_CENTER = 420;
    const roomFor = (otherSide: number) => window.innerWidth - otherSide - MIN_CENTER;

    // ── Shared inspector state (both panels stay in sync) ──────────────────
    const [inspectorElements, setInspectorElements] = useState<UiElement[]>([]);
    const [inspectorLoading,  setInspectorLoading]  = useState(false);
    const [inspectorError,    setInspectorError]    = useState<string | null>(null);
    const [inspectorScreenHash, setInspectorScreenHash] = useState<string | null>(null);
    const [inspectorScreenCache, setInspectorScreenCache] = useState<Record<string, StoredInspectorScreen>>(
        () => readStorageJson<Record<string, StoredInspectorScreen>>(INSPECTOR_CACHE_KEY, {}),
    );
    const [inspectorBookmarkHash, setInspectorBookmarkHash] = useState<string | null>(
        () => readStorageJson<string | null>(INSPECTOR_BOOKMARK_KEY, null),
    );

    useEffect(() => {
        if (typeof window === "undefined") return;
        try {
            window.localStorage.setItem(INSPECTOR_CACHE_KEY, JSON.stringify(inspectorScreenCache));
        } catch {
            // Ignore local storage write issues and keep runtime state only.
        }
    }, [inspectorScreenCache]);

    useEffect(() => {
        if (typeof window === "undefined") return;
        try {
            if (inspectorBookmarkHash) {
                window.localStorage.setItem(INSPECTOR_BOOKMARK_KEY, JSON.stringify(inspectorBookmarkHash));
            } else {
                window.localStorage.removeItem(INSPECTOR_BOOKMARK_KEY);
            }
        } catch {
            // Ignore local storage write issues and keep runtime state only.
        }
    }, [inspectorBookmarkHash]);

    const dumpInspector = async () => {
        setInspectorLoading(true);
        setInspectorError(null);
        try {
            const snap = await invokeGetUiSnapshot();
            const elements = snap.ui_elements ?? [];
            const screenHash = snap.screen_hash ?? null;
            setInspectorElements(elements);
            setInspectorScreenHash(screenHash);
            if (screenHash) {
                setInspectorScreenCache((prev) => {
                    const next = {
                        ...prev,
                        [screenHash]: {
                            elements,
                            saved_at: Date.now(),
                        },
                    };
                    return trimInspectorCache(next);
                });
            }
        } catch (err) {
            setInspectorError(String(err));
        } finally {
            setInspectorLoading(false);
        }
    };

    const bookmarkCurrentInspectorScreen = () => {
        if (!inspectorScreenHash) return;
        setInspectorBookmarkHash(inspectorScreenHash);
    };

    const restoreBookmarkedInspectorScreen = () => {
        if (!inspectorBookmarkHash) {
            setInspectorError("No bookmarked inspector screen found.");
            return;
        }
        const cached = inspectorScreenCache[inspectorBookmarkHash];
        if (!cached) {
            setInspectorError("Bookmarked screen is no longer cached. Dump the screen and bookmark again.");
            return;
        }
        setInspectorError(null);
        setInspectorElements(cached.elements);
        setInspectorScreenHash(inspectorBookmarkHash);
    };

    // Responsive sidebar collapse
    useEffect(() => {
        const handler = () => setNarrow(window.innerWidth < 780);
        window.addEventListener("resize", handler);
        return () => window.removeEventListener("resize", handler);
    }, []);

    // Device state listener
    useEffect(() => {
        let unlisten: UnlistenFn | undefined;
        listenDeviceState((state: DeviceState) => {
            setDevices(state.devices);
            setActiveSerial(state.activeSerial);
        }).then((stop) => { unlisten = stop; });
        return () => { unlisten?.(); };
    }, []);

    // ADB env check
    useEffect(() => {
        invokeEnvCheck()
            .then((status: EnvStatus) => {
                setAdbOk(status.adb_available);
                setAdbStatus(status.adb_available ? (status.version ?? "detected") : "missing");
            })
            .catch(() => { setAdbOk(false); setAdbStatus("error"); });
    }, []);

    const refreshDevices = async () => {
        const latest = await invokeListDevices();
        setDevices(latest);
    };

    const handleSelect = async (serial: string) => {
        await invokeSetActiveDevice(serial);
        setActiveSerial(serial);
        setInspectorScreenHash(null);
    };

    const handleTabClick = (tab: CenterTab) => {
        setCenterTab(tab);
    };

    // ── Render ─────────────────────────────────────────────────────────────────
    return (
        <div style={{
            background: T.frame, color: TEXT, height: "100%",
            display: "flex", flexDirection: "column",
            fontFamily: '"Segoe UI", system-ui, -apple-system, sans-serif',
            overflow: "hidden",
        }}>
            {/* ── HEADER ──────────────────────────────────────────────────────── */}
            <header style={{
                height: 46, flexShrink: 0,
                background: T.frame, borderBottom: `1px solid ${T.headerEdge}`,
                display: "flex", alignItems: "center", padding: "0 16px", gap: 12,
            }}>
                {/* Logo */}
                <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: narrow ? 0 : 200, flexShrink: 0 }}>
                    <div style={{
                        width: 30, height: 30, borderRadius: 9,
                        background: `linear-gradient(135deg, ${ACCENT} 0%, ${T.accentStrong} 100%)`,
                        display: "flex", alignItems: "center", justifyContent: "center",
                        boxShadow: `0 2px 12px ${alpha(T.accent, 0.45)}`,
                        flexShrink: 0,
                    }}>
                        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke={T.onAccent}
                            strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
                        </svg>
                    </div>
                    {!narrow && (
                        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <span style={{ fontSize: 15, fontWeight: 700, color: TEXT, letterSpacing: "-0.3px" }}>Tezzy</span>
                            <span style={{ fontSize: 9, fontWeight: 600, color: GHOST, background: BORDER, borderRadius: 4, padding: "1px 5px" }}>
                                v0.1.0
                            </span>
                        </div>
                    )}
                </div>

                {/* Center tab nav */}
                <div style={{ flex: 1, display: "flex", alignItems: "center", gap: 2 }}>
                    {NAV.map((item) => {
                        const active = centerTab === item.id;
                        return (
                            <button
                                key={item.id}
                                onClick={() => handleTabClick(item.id)}
                                style={{
                                    display: "flex", alignItems: "center", gap: 6,
                                    padding: "5px 12px", borderRadius: 7, border: "none",
                                    background: active ? alpha(T.accent, 0.13) : "transparent",
                                    color: active ? TEXT : T.frameMuted,
                                    fontSize: 12, fontWeight: active ? 600 : 500,
                                    cursor: "pointer",
                                    transition: "all 0.15s",
                                    outline: "none",
                                }}
                            >
                                <span style={{
                                    width: 7, height: 7, borderRadius: "50%",
                                    background: item.dot, display: "inline-block",
                                    boxShadow: active ? `0 0 6px ${item.dot}` : "none",
                                    transition: "box-shadow 0.15s",
                                }} />
                                {item.label}
                            </button>
                        );
                    })}
                </div>

                {/* ADB + Active device */}
                <div style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 11, color: T.frameMuted, flexShrink: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                        <Dot color={adbOk ? SUCCESS : ERR} glow={adbOk} />
                        <span style={{ color: adbOk ? SUCCESS : ERR, fontWeight: 600 }}>ADB {adbStatus}</span>
                    </div>
                    <span style={{ color: BORDER }}>·</span>
                    <span>Active: {activeSerial ?? "None"}</span>
                    <button
                        onClick={() => handleTabClick("settings")}
                        title="Settings"
                        aria-label="Settings"
                        style={{
                            display: "flex", alignItems: "center", justifyContent: "center",
                            width: 28, height: 28, marginLeft: 4, borderRadius: 7, cursor: "pointer",
                            border: `1px solid ${centerTab === "settings" ? alpha(T.accent, 0.4) : "transparent"}`,
                            background: centerTab === "settings" ? alpha(T.accent, 0.12) : "transparent",
                        }}
                    >
                        <GearIcon size={15} color={centerTab === "settings" ? ACCENT : T.frameMuted} />
                    </button>
                </div>
            </header>

            {/* ── BODY ────────────────────────────────────────────────────────── */}
            <div style={{
                flex: 1, display: "flex", overflow: "hidden", minHeight: 0,
                // Light: a lavender gap around the panels (none in Dark).
                padding: `calc(${T.gutter} / 2) ${T.gutter} ${T.gutter}`,
            }}>

                {/* SIDEBAR */}
                {!narrow && (
                    <aside style={{
                        width: leftWidth, flexShrink: 0,
                        background: SURFACE, borderRight: `1px solid ${T.panelEdge}`,
                        borderRadius: T.panelRadius,
                        display: "flex", flexDirection: "column",
                        overflow: "hidden",
                    }}>
                        {/* ─ EXPLORER ─ */}
                        <SectionLabel>Explorer</SectionLabel>
                        <div style={{ display: "flex", flexDirection: "column" }}>
                            {NAV.map((item) => {
                                const active = centerTab === item.id;
                                const ic = active ? item.dot : DIM;
                                return (
                                    <button
                                        key={item.id}
                                        onClick={() => handleTabClick(item.id)}
                                        style={{
                                            display: "flex", alignItems: "center", gap: 9,
                                            padding: "7px 16px",
                                            borderTop: "none", borderRight: "none", borderBottom: "none",
                                            borderLeft: `2px solid ${active ? ACCENT : "transparent"}`,
                                            background: active ? alpha(T.accent, 0.09) : "transparent",
                                            color: active ? TEXT : DIM,
                                            fontSize: 12, fontWeight: active ? 600 : 400,
                                            cursor: "pointer", textAlign: "left",
                                            width: "100%",
                                            transition: "all 0.12s",
                                            outline: "none",
                                        }}
                                    >
                                        {navIcon(item.id, ic)}
                                        {item.label}
                                    </button>
                                );
                            })}
                        </div>

                        <div style={{ height: 1, background: BORDER, margin: "8px 16px" }} />

                        {/* ─ DEVICES ─ */}
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 16px 6px" }}>
                            <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.8px", textTransform: "uppercase", color: GHOST }}>
                                Devices
                            </span>
                            <button
                                onClick={refreshDevices}
                                title="Refresh device list"
                                style={{
                                    display: "flex", alignItems: "center", gap: 4,
                                    background: "none", border: `1px solid ${BORDER}`,
                                    borderRadius: 5, color: MUTED,
                                    fontSize: 10, padding: "2px 7px", cursor: "pointer",
                                    outline: "none",
                                }}
                            >
                                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                                    strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                    <polyline points="23 4 23 10 17 10" /><polyline points="1 20 1 14 7 14" />
                                    <path d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15" />
                                </svg>
                                Refresh
                            </button>
                        </div>
                        <div style={{ padding: "0 16px 4px" }}>
                            <select
                                value={activeSerial ?? ""}
                                onChange={(e) => handleSelect(e.target.value)}
                                disabled={devices.length === 0}
                                style={{
                                    width: "100%",
                                    background: T.input, border: `1px solid ${BORDER}`,
                                    color: devices.length === 0 ? GHOST : TEXT,
                                    padding: "6px 8px", borderRadius: 6,
                                    fontSize: 11, outline: "none", cursor: devices.length > 0 ? "pointer" : "default",
                                }}
                            >
                                <option value="" disabled>
                                    {devices.length === 0 ? "No devices detected" : "Select a device"}
                                </option>
                                {devices.map((d) => (
                                    <option key={d.serial} value={d.serial}>{d.serial} ({d.state})</option>
                                ))}
                            </select>
                            <div style={{ fontSize: 10, color: GHOST, marginTop: 5 }}>
                                {devices.length} device{devices.length === 1 ? "" : "s"}
                                {activeSerial ? ` · ${activeSerial.substring(0, 12)}` : " · no active"}
                            </div>
                        </div>

                        <div style={{ height: 1, background: BORDER, margin: "8px 16px" }} />

                        {/* ─ ENVIRONMENT ─ */}
                        <SectionLabel>Environment</SectionLabel>
                        <div style={{ padding: "0 16px 8px", display: "flex", flexDirection: "column", gap: 4 }}>
                            <div style={{
                                display: "flex", alignItems: "center", gap: 7,
                                padding: "5px 9px", borderRadius: 6,
                                background: alpha(T.text, 0.025),
                                border: `1px solid ${BORDER}`,
                            }}>
                                <Dot color={adbOk ? SUCCESS : ERR} glow={adbOk} />
                                <span style={{ flex: 1, fontSize: 11, color: MUTED }}>adb</span>
                                <span style={{ fontSize: 10, color: DIM, fontFamily: "monospace" }}>
                                    {adbOk ? adbStatus : "–"}
                                </span>
                                <span style={{
                                    fontSize: 9, fontWeight: 700, padding: "1px 5px", borderRadius: 3,
                                    background: adbOk ? alpha(T.success, 0.12) : alpha(T.error, 0.12),
                                    color: adbOk ? SUCCESS : ERR, letterSpacing: "0.3px",
                                }}>
                                    {adbOk ? "OK" : "MISS"}
                                </span>
                            </div>
                        </div>

                        <div style={{ flex: 1 }} />

                        {/* Settings, pinned to the bottom of the sidebar */}
                        <div style={{ borderTop: `1px solid ${BORDER}`, padding: "6px 0" }}>
                            <button
                                onClick={() => handleTabClick("settings")}
                                style={{
                                    display: "flex", alignItems: "center", gap: 9,
                                    padding: "8px 16px", width: "100%",
                                    borderTop: "none", borderRight: "none", borderBottom: "none",
                                    borderLeft: `2px solid ${centerTab === "settings" ? ACCENT : "transparent"}`,
                                    background: centerTab === "settings" ? alpha(T.accent, 0.09) : "transparent",
                                    color: centerTab === "settings" ? TEXT : DIM,
                                    fontSize: 12, fontWeight: centerTab === "settings" ? 600 : 400,
                                    cursor: "pointer", textAlign: "left", outline: "none",
                                }}
                            >
                                <GearIcon color={centerTab === "settings" ? ACCENT : DIM} />
                                Settings
                            </button>
                        </div>
                    </aside>
                )}
                {!narrow && (
                    <ResizeHandle
                        label="Resize sidebar"
                        onDragStart={() => { dragStartWidth.current = leftWidth; }}
                        onDrag={(dx) => setLeftWidth(Math.min(dragStartWidth.current + dx, roomFor(rightShown)))}
                        onReset={resetLeftWidth}
                    />
                )}

                {/* CENTER CONTENT */}
                <main style={{
                    flex: 1, minWidth: 0,
                    display: "flex", flexDirection: "column",
                    overflow: "hidden", background: BG,
                    borderRadius: T.panelRadius,
                }}>
                    {/* Device tab: the phone's details and app install (the mirror is in the right panel) */}
                    <div style={{
                        display: centerTab === "preview" ? "flex" : "none",
                        flexDirection: "column", flex: 1,
                        overflow: "auto", padding: 16, gap: 12,
                    }}>
                        <div style={{ flexShrink: 0 }}>
                            <DevicePanel device={devices.find((d) => d.serial === activeSerial) ?? null} />
                        </div>
                        <div style={{ flexShrink: 0 }}>
                            <ScreenshotPanel />
                        </div>
                    </div>

                    {/* Automation tab */}
                    <div style={{
                        display: centerTab === "automation" ? "flex" : "none",
                        flexDirection: "column", flex: 1,
                        overflow: "auto", padding: 16, gap: 12,
                    }}>
                        <div style={{
                            background: CARD,
                            border: `1px solid ${BORDER}`,
                            borderRadius: 14, flexShrink: 0, overflow: "hidden",
                        }}>
                            <SessionPanel
                                prefillTap={prefillTap}
                                onPrefillConsumed={() => setPrefillTap(null)}
                            />
                        </div>
                        <div style={{ flexShrink: 0 }}>
                            <ScreenshotPanel />
                        </div>
                    </div>

                    {/* AI Agent tab */}
                    <div style={{
                        display: centerTab === "agent" ? "flex" : "none",
                        flexDirection: "column", flex: 1,
                        overflow: "auto", padding: 16, gap: 12,
                    }}>
                        <div style={{ flexShrink: 0 }}>
                            <AgentPanel />
                        </div>
                        <div style={{ flexShrink: 0 }}>
                            <CompareRuns />
                        </div>
                        <div style={{ flexShrink: 0 }}>
                            <ScreenshotPanel />
                        </div>
                    </div>

                    {/* Inspector tab */}
                    <div style={{
                        display: centerTab === "inspector" ? "flex" : "none",
                        flexDirection: "column", flex: 1,
                        overflow: "hidden", padding: 16,
                    }}>
                        <div style={{
                            flex: 1, background: CARD,
                            border: `1px solid ${BORDER}`,
                            borderRadius: 14, overflow: "hidden",
                            display: "flex", flexDirection: "column",
                        }}>
                            <InspectorPanel
                                serial={activeSerial}
                                elements={inspectorElements}
                                loading={inspectorLoading}
                                error={inspectorError}
                                screenHash={inspectorScreenHash}
                                bookmarkedScreenHash={inspectorBookmarkHash}
                                canRestoreBookmark={Boolean(inspectorBookmarkHash && inspectorScreenCache[inspectorBookmarkHash])}
                                onDump={dumpInspector}
                                onBookmarkCurrent={bookmarkCurrentInspectorScreen}
                                onRestoreBookmark={restoreBookmarkedInspectorScreen}
                                onTap={(x, y) => {
                                    setPrefillTap({ x, y });
                                    setCenterTab("automation");
                                }}
                            />
                        </div>
                    </div>

                    {/* System Log tab: always mounted, so no line is lost while another tab is open */}
                    <div style={{
                        display: centerTab === "log" ? "flex" : "none",
                        flexDirection: "column", flex: 1,
                        overflow: "hidden", padding: 16,
                    }}>
                        <div style={{
                            flex: 1, minHeight: 0, background: SURFACE,
                            border: `1px solid ${BORDER}`,
                            borderRadius: 14, overflow: "hidden",
                            display: "flex", flexDirection: "column",
                        }}>
                            <TerminalLogPanel />
                        </div>
                    </div>

                    {/* Settings */}
                    {centerTab === "settings" && (
                        <div style={{ flex: 1, overflow: "auto", padding: 16 }}>
                            <SettingsPanel />
                        </div>
                    )}
                </main>

                <ResizeHandle
                    label="Resize right panel"
                    onDragStart={() => { dragStartWidth.current = rightShown; }}
                    onDrag={(dx) => setRightWidth(Math.min(
                        dragStartWidth.current - dx,
                        roomFor(narrow ? 0 : leftWidth),
                        mirrorFitWidth ?? Infinity,
                    ))}
                    onReset={resetRightWidth}
                />

                {/* RIGHT PANEL */}
                <aside style={{
                    width: narrow ? Math.min(rightShown, 260) : rightShown, flexShrink: 0,
                    background: SURFACE, borderLeft: `1px solid ${T.panelEdge}`,
                    borderRadius: T.panelRadius,
                    display: "flex", flexDirection: "column",
                    overflow: "hidden",
                }}>
                    {/* Phone mirror: scrcpy's window embedded here */}
                    <MirrorPanel serial={activeSerial} onFitWidth={setMirrorFitWidth} />
                </aside>
            </div>

            {/* STATUS BAR (purple in Light, like VS Code's) */}
            <footer style={{
                height: 26, flexShrink: 0,
                background: T.statusBg, borderTop: `1px solid ${T.statusEdge}`,
                display: "flex", alignItems: "center",
                padding: "0 14px", gap: 14,
                fontSize: 11, color: T.statusText, letterSpacing: "0.2px",
                userSelect: "none",
            }}>
                <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <StatusDot ok={adbOk} />
                    <span>ADB {adbOk ? adbStatus : "–"}</span>
                </div>
                <span style={{ color: T.statusSep }}>·</span>
                <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                    <StatusDot ok={devices.length > 0} />
                    <span>{devices.length} device{devices.length === 1 ? "" : "s"}</span>
                </div>
                {activeSerial && (
                    <>
                        <span style={{ color: T.statusSep }}>·</span>
                        <span style={{ fontFamily: "monospace" }}>{activeSerial}</span>
                    </>
                )}
                <div style={{ flex: 1 }} />
                <span style={{ opacity: 0.8 }}>Tezzy v0.1.0</span>
            </footer>
        </div>
    );
}
