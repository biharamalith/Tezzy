/**
 * Phones the connected device can imitate (Device tab and mirror header).
 *
 * What matters for layout and overflow is the screen in dp (density-independent
 * pixels): width = px × 160 / dpi. Each profile uses the phone's real resolution
 * and density, so an app is laid out exactly as on that phone.
 *
 * iPhones: the screen size in points (= dp) only. The app is still the Android
 * build, with Android's status and navigation bars.
 */
export type PhoneProfile = {
    id: string;
    label: string;
    group: "Android" | "iPhone (screen size only)" | "Tablet";
    width: number;  // px
    height: number; // px
    density: number; // dpi
};

export const PHONE_PROFILES: PhoneProfile[] = [
    { id: "small-5in", label: "Small phone (5\")", group: "Android", width: 720, height: 1280, density: 320 },
    { id: "galaxy-z-fold5-cover", label: "Galaxy Z Fold5 (cover screen)", group: "Android", width: 904, height: 2316, density: 420 },
    { id: "galaxy-s23", label: "Samsung Galaxy S23", group: "Android", width: 1080, height: 2340, density: 480 },
    { id: "galaxy-s23-ultra", label: "Samsung Galaxy S23 Ultra", group: "Android", width: 1080, height: 2316, density: 450 },
    { id: "galaxy-a14", label: "Samsung Galaxy A14", group: "Android", width: 1080, height: 2408, density: 420 },
    { id: "pixel-7", label: "Google Pixel 7", group: "Android", width: 1080, height: 2400, density: 420 },
    { id: "pixel-8-pro", label: "Google Pixel 8 Pro", group: "Android", width: 1344, height: 2992, density: 480 },
    { id: "iphone-se", label: "iPhone SE (2nd/3rd gen)", group: "iPhone (screen size only)", width: 750, height: 1334, density: 320 },
    { id: "iphone-12-mini", label: "iPhone 12 mini / 13 mini", group: "iPhone (screen size only)", width: 1125, height: 2436, density: 480 },
    { id: "iphone-12", label: "iPhone 12 / 13 / 14", group: "iPhone (screen size only)", width: 1170, height: 2532, density: 480 },
    { id: "iphone-15-pro-max", label: "iPhone 15 Pro Max", group: "iPhone (screen size only)", width: 1290, height: 2796, density: 480 },
    { id: "tablet-10in", label: "10\" tablet (Galaxy Tab A8)", group: "Tablet", width: 1200, height: 1920, density: 240 },
];

/** The screen in dp, e.g. "360 × 780 dp": what an app's layout actually gets. */
export function dpSize(width: number, height: number, density: number): string {
    const dp = (px: number) => Math.round((px * 160) / density);
    return `${dp(width)} × ${dp(height)} dp`;
}

/** The profile matching a screen, if it is one of ours. */
export function findProfile(width: number, height: number, density: number): PhoneProfile | undefined {
    return PHONE_PROFILES.find((p) => p.width === width && p.height === height && p.density === density);
}
