/**
 * Theme tokens and switching.
 *
 * Components style themselves with `T.<token>` (a CSS variable defined in
 * theme.css), never with raw colours, so Dark and Light both apply everywhere.
 */

import { invoke } from "@tauri-apps/api/tauri";

export const T = {
    bg: "var(--bg)",
    surface: "var(--surface)",
    sunken: "var(--sunken)",
    card: "var(--card)",
    input: "var(--input)",
    border: "var(--border)",
    borderStrong: "var(--border-strong)",
    text: "var(--text)",
    text2: "var(--text-2)",
    muted: "var(--muted)",
    dim: "var(--dim)",
    ghost: "var(--ghost)",
    accent: "var(--accent)",
    accentStrong: "var(--accent-strong)",
    onAccent: "var(--on-accent)",
    success: "var(--success)",
    warn: "var(--warn)",
    error: "var(--error)",
    info: "var(--info)",
    shadow: "var(--shadow)",
    // The frame around the panels (lavender in Light, invisible in Dark).
    frame: "var(--frame)",
    frameMuted: "var(--frame-muted)",
    headerEdge: "var(--header-edge)",
    gutter: "var(--gutter)",
    panelRadius: "var(--panel-radius)",
    panelEdge: "var(--panel-edge)",
    handleMargin: "var(--handle-margin)",
    statusBg: "var(--status-bg)",
    statusText: "var(--status-text)",
    statusSep: "var(--status-sep)",
    statusEdge: "var(--status-edge)",
} as const;

/** `color` at `opacity` (0-1): a tint that works with any theme colour, including var(--...). */
export function alpha(color: string, opacity: number): string {
    const pct = Math.round(Math.min(1, Math.max(0, opacity)) * 1000) / 10;
    return `color-mix(in srgb, ${color} ${pct}%, transparent)`;
}

// ── Switching ─────────────────────────────────────────────────────────────────

export type ThemePref = "dark" | "light" | "system";
export type ThemeName = "dark" | "light";

const STORAGE_KEY = "tezzy.theme";
const EVENT = "tezzy:theme";
const systemDark = () => window.matchMedia("(prefers-color-scheme: dark)");

export function getThemePref(): ThemePref {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === "light" || saved === "system" ? saved : "dark";
}

export function resolveTheme(pref: ThemePref): ThemeName {
    if (pref === "system") return systemDark().matches ? "dark" : "light";
    return pref;
}

function apply(pref: ThemePref) {
    const name = resolveTheme(pref);
    document.documentElement.dataset.theme = name;
    // The Windows title bar is outside the page: ask the backend to match it. Its colour
    // (the frame's) only takes on Windows 11; Windows 10 keeps a plain light or dark bar.
    const caption = getComputedStyle(document.documentElement).getPropertyValue("--frame-caption").trim();
    invoke("set_title_bar_theme", { dark: name === "dark", caption: caption || null })
        .catch(() => { /* not on Windows */ });
    window.dispatchEvent(new CustomEvent<ThemeName>(EVENT, { detail: name }));
}

/** Saves the choice and restyles the app now. */
export function setThemePref(pref: ThemePref) {
    localStorage.setItem(STORAGE_KEY, pref);
    apply(pref);
}

/** Call once before the first render, so the app never flashes the wrong theme. */
export function initTheme() {
    apply(getThemePref());
    // "System" follows Windows when it switches between dark and light.
    systemDark().addEventListener("change", () => {
        if (getThemePref() === "system") apply("system");
    });
}

/** The theme in use now ("dark" or "light"). */
export function currentTheme(): ThemeName {
    return document.documentElement.dataset.theme === "light" ? "light" : "dark";
}

/** Calls `handler` whenever the theme in use changes. Returns an unsubscribe function. */
export function onThemeChange(handler: (name: ThemeName) => void): () => void {
    const listener = (e: Event) => handler((e as CustomEvent<ThemeName>).detail);
    window.addEventListener(EVENT, listener);
    return () => window.removeEventListener(EVENT, listener);
}
