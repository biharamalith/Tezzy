import { useEffect, useState } from "react";

import { T, ThemePref, alpha, getThemePref, setThemePref } from "../../app/theme";
import ApiKeysSection from "./ApiKeysSection";

/** Each choice is drawn with that theme's own colours, so it previews itself. */
const THEMES: {
    id: ThemePref;
    label: string;
    hint: string;
    swatch: { bg: string; panel: string; line: string; accent: string }[];
}[] = [
    {
        id: "dark",
        label: "Dark",
        hint: "Easy on the eyes for long sessions.",
        swatch: [{ bg: "#0D1117", panel: "#0F1420", line: "#2A3040", accent: "#9D7BFF" }],
    },
    {
        id: "light",
        label: "Light",
        hint: "Bright and clear, like most phone apps.",
        swatch: [{ bg: "#F4F6FA", panel: "#FFFFFF", line: "#D8DEE6", accent: "#7048E8" }],
    },
    {
        id: "system",
        label: "System",
        hint: "Follows the Windows setting, and changes with it.",
        swatch: [
            { bg: "#0D1117", panel: "#0F1420", line: "#2A3040", accent: "#9D7BFF" },
            { bg: "#F4F6FA", panel: "#FFFFFF", line: "#D8DEE6", accent: "#7048E8" },
        ],
    },
];

function Preview({ swatch }: { swatch: (typeof THEMES)[number]["swatch"] }) {
    return (
        <div style={{ display: "flex", height: 74, borderRadius: 8, overflow: "hidden", border: `1px solid ${T.border}` }}>
            {swatch.map((s, i) => (
                <div key={i} style={{ flex: 1, background: s.bg, padding: 8, display: "flex", gap: 6 }}>
                    <div style={{ width: 14, borderRadius: 3, background: s.panel, border: `1px solid ${s.line}` }} />
                    <div style={{ flex: 1, borderRadius: 4, background: s.panel, border: `1px solid ${s.line}`, padding: 6 }}>
                        <div style={{ width: "60%", height: 5, borderRadius: 3, background: s.accent, marginBottom: 5 }} />
                        <div style={{ width: "85%", height: 4, borderRadius: 3, background: s.line, marginBottom: 4 }} />
                        <div style={{ width: "70%", height: 4, borderRadius: 3, background: s.line }} />
                    </div>
                </div>
            ))}
        </div>
    );
}

export default function SettingsPanel() {
    const [theme, setTheme] = useState<ThemePref>(getThemePref);

    useEffect(() => { setThemePref(theme); }, [theme]);

    return (
        <div style={{
            background: T.card, border: `1px solid ${T.border}`, borderRadius: 14,
            padding: "22px 24px", color: T.text, maxWidth: 820,
        }}>
            <h2 style={{ margin: "0 0 4px", fontSize: 16, fontWeight: 700 }}>Settings</h2>
            <p style={{ margin: "0 0 22px", fontSize: 12, color: T.muted }}>Saved on this computer.</p>

            <section>
                <h3 style={{ margin: "0 0 4px", fontSize: 13, fontWeight: 700 }}>Appearance</h3>
                <p style={{ margin: "0 0 12px", fontSize: 12, color: T.muted }}>
                    The colour theme of Tezzy, including the window's title bar.
                </p>
                <div role="radiogroup" aria-label="Theme" style={{
                    display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 12,
                }}>
                    {THEMES.map((t) => {
                        const selected = theme === t.id;
                        return (
                            <button key={t.id} role="radio" aria-checked={selected} onClick={() => setTheme(t.id)}
                                style={{
                                    textAlign: "left", cursor: "pointer", padding: 10, borderRadius: 10,
                                    background: selected ? alpha(T.accent, 0.08) : T.input,
                                    border: `1.5px solid ${selected ? T.accent : T.border}`,
                                    color: T.text, fontFamily: "inherit",
                                    boxShadow: selected ? `0 0 0 3px ${alpha(T.accent, 0.15)}` : "none",
                                    transition: "border-color .15s, box-shadow .15s",
                                }}>
                                <Preview swatch={t.swatch} />
                                <div style={{ display: "flex", alignItems: "center", gap: 7, margin: "10px 2px 2px" }}>
                                    <span style={{
                                        width: 14, height: 14, borderRadius: "50%", flexShrink: 0,
                                        border: `2px solid ${selected ? T.accent : T.ghost}`,
                                        display: "flex", alignItems: "center", justifyContent: "center",
                                    }}>
                                        {selected && <span style={{ width: 6, height: 6, borderRadius: "50%", background: T.accent }} />}
                                    </span>
                                    <span style={{ fontSize: 13, fontWeight: 600 }}>{t.label}</span>
                                </div>
                                <div style={{ fontSize: 11, color: T.muted, margin: "2px 2px 0 23px", lineHeight: 1.4 }}>{t.hint}</div>
                            </button>
                        );
                    })}
                </div>
            </section>

            <ApiKeysSection />
        </div>
    );
}
