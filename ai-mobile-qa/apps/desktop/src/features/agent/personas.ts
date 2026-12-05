import type { DeviceSetup } from "../../lib/tauri";

/**
 * Tester personas: how the agent behaves (text), and how the phone is set up for them
 * (device). Device settings are applied before the run and restored after it.
 */
export type Persona = {
    id: string;
    label: string;
    text: string;
    device: DeviceSetup;
};

export const PERSONAS: Persona[] = [
    { id: "new", label: "New user (default)", text: "", device: {} },
    {
        id: "careful",
        label: "Careful first-timer",
        text: "Reads every label before tapping, gets confused by jargon, gives up on screens that do not explain themselves.",
        device: {},
    },
    {
        id: "fast",
        label: "Impatient power user",
        text: "Skips onboarding and optional steps, taps fast, expects the main feature within a few taps. Uses dark mode with animations off.",
        device: { darkMode: true, reduceMotion: true },
    },
    {
        id: "adversarial",
        label: "Input breaker",
        text: "Tries empty fields, very long text, emoji, wrong formats and double taps to see how the app copes.",
        device: {},
    },
    {
        id: "large-text",
        label: "Older user, large text",
        text: "68, retired, uses a larger font, low patience with jargon and small buttons.",
        device: { fontScale: 1.3 },
    },
    {
        id: "low-vision",
        label: "Low vision, largest text",
        text: "74, low vision, uses the largest font and high-contrast text; must read every screen and finish a task without zooming.",
        device: { fontScale: 2.0, highContrast: true },
    },
    {
        id: "night",
        label: "Night user, dark mode",
        text: "Uses the phone in bed at night with dark mode everywhere; notices anything bright, unreadable or invisible in dark mode.",
        device: { darkMode: true },
    },
    {
        id: "spanish",
        label: "Spanish speaker",
        text: "Teacher, 47, reads Spanish only; notices any text left in English or cut because the Spanish is longer.",
        device: { locale: "es-ES" },
    },
    {
        id: "arabic",
        label: "Arabic speaker (right to left)",
        text: "Pharmacist, 39, reads Arabic; expects every screen to flow right to left, with mirrored icons and arrows.",
        device: { locale: "ar-EG" },
    },
];

export const FONT_SCALES: { value: number; label: string }[] = [
    { value: 0.85, label: "Small (85%)" },
    { value: 1.0, label: "Default (100%)" },
    { value: 1.15, label: "Large (115%)" },
    { value: 1.3, label: "Larger (130%)" },
    { value: 1.5, label: "Huge (150%)" },
    { value: 2.0, label: "Largest (200%, Android 14)" },
];

/** Short summary of a setup, e.g. "font 130% · dark mode · es-ES". Empty when nothing changes. */
export function describeSetup(d: DeviceSetup): string {
    const parts: string[] = [];
    if (d.fontScale != null) parts.push(`font ${Math.round(d.fontScale * 100)}%`);
    if (d.darkMode === true) parts.push("dark mode");
    if (d.darkMode === false) parts.push("light mode");
    if (d.locale) parts.push(d.locale);
    if (d.highContrast) parts.push("high contrast");
    if (d.reduceMotion) parts.push("no animations");
    return parts.join(" · ");
}
