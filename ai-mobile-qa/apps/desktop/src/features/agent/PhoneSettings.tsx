import type { DeviceSetup } from "../../lib/tauri";
import { T } from "../../app/theme";
import { FONT_SCALES, describeSetup } from "./personas";

const field: React.CSSProperties = {
    background: T.input, border: `1px solid ${T.border}`, color: T.text,
    padding: "5px 7px", borderRadius: 6, fontSize: 12, outline: "none", fontFamily: "inherit",
};

const LANGUAGES: { value: string; label: string }[] = [
    { value: "", label: "Unchanged" },
    { value: "es-ES", label: "Spanish (es-ES)" },
    { value: "fr-FR", label: "French (fr-FR)" },
    { value: "de-DE", label: "German (de-DE)" },
    { value: "pt-BR", label: "Portuguese (pt-BR)" },
    { value: "ar-EG", label: "Arabic, right to left (ar-EG)" },
    { value: "hi-IN", label: "Hindi (hi-IN)" },
    { value: "si-LK", label: "Sinhala (si-LK)" },
    { value: "ta-LK", label: "Tamil (ta-LK)" },
    { value: "ja-JP", label: "Japanese (ja-JP)" },
    { value: "zh-CN", label: "Chinese (zh-CN)" },
];

/**
 * The phone settings a run uses: filled from the persona, editable. Applied before the
 * run and restored after it (screen size is the phone profile, in the mirror header).
 */
export default function PhoneSettings({ value, onChange, disabled }: {
    value: DeviceSetup;
    onChange: (next: DeviceSetup) => void;
    disabled?: boolean;
}) {
    const set = (patch: Partial<DeviceSetup>) => onChange({ ...value, ...patch });
    const summary = describeSetup(value);
    const knownLanguage = LANGUAGES.some((l) => l.value === (value.locale ?? ""));

    return (
        <div style={{ border: `1px solid ${T.border}`, borderRadius: 8, padding: "10px 12px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8, gap: 8 }}>
                <span style={{ fontSize: 10, fontWeight: 700, letterSpacing: "0.6px", textTransform: "uppercase", color: T.dim }}>
                    Phone settings for this run
                </span>
                <span style={{ fontSize: 11, color: summary ? T.accent : T.dim }}>
                    {summary || "phone as it is"}
                </span>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", fontSize: 12, color: T.muted }}>
                <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    Font
                    <select style={field} disabled={disabled} value={value.fontScale ?? ""}
                        onChange={(e) => set({ fontScale: e.target.value === "" ? undefined : Number(e.target.value) })}>
                        <option value="">Unchanged</option>
                        {FONT_SCALES.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
                    </select>
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    Theme
                    <select style={field} disabled={disabled}
                        value={value.darkMode == null ? "" : value.darkMode ? "dark" : "light"}
                        onChange={(e) => set({ darkMode: e.target.value === "" ? undefined : e.target.value === "dark" })}>
                        <option value="">Unchanged</option>
                        <option value="dark">Dark</option>
                        <option value="light">Light</option>
                    </select>
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 6 }}
                    title="The language of the app under test (Android 13 or later). Your phone's own language does not change.">
                    App language
                    <select style={field} disabled={disabled} value={knownLanguage ? value.locale ?? "" : value.locale}
                        onChange={(e) => set({ locale: e.target.value || undefined })}>
                        {!knownLanguage && <option value={value.locale}>{value.locale}</option>}
                        {LANGUAGES.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
                    </select>
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                    <input type="checkbox" disabled={disabled} checked={!!value.highContrast}
                        onChange={(e) => set({ highContrast: e.target.checked || undefined })} />
                    High-contrast text
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 5, cursor: "pointer" }}>
                    <input type="checkbox" disabled={disabled} checked={!!value.reduceMotion}
                        onChange={(e) => set({ reduceMotion: e.target.checked || undefined })} />
                    Animations off
                </label>
            </div>
            <div style={{ fontSize: 11, color: T.dim, marginTop: 7 }}>
                Applied before the run and put back after it, even if the run fails. Screen size: the phone profile in the mirror header.
            </div>
        </div>
    );
}
