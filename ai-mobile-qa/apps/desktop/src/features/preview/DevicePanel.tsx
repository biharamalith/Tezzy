import { DragEvent, useState } from "react";
import { open } from "@tauri-apps/api/dialog";

import { Device, invokeInstallAndLaunchApk } from "../../lib/tauri";
import { T, alpha } from "../../app/theme";
import PhoneProfileSelect, { useScreenProfile } from "./PhoneProfileSelect";
import { dpSize, findProfile } from "./phoneProfiles";

type Install = { state: "idle" } | { state: "busy"; name: string } | { state: "done" | "error"; text: string };

function Row({ label, value }: { label: string; value: React.ReactNode }) {
    return (
        <div style={{ display: "flex", justifyContent: "space-between", gap: 12, padding: "7px 0", borderBottom: `1px solid ${T.border}` }}>
            <span style={{ fontSize: 12, color: T.muted }}>{label}</span>
            <span style={{ fontSize: 12, color: T.text, fontWeight: 600, textAlign: "right" }}>{value}</span>
        </div>
    );
}

function UploadIcon({ color, size = 28 }: { color: string; size?: number }) {
    return (
        <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4" /><polyline points="17 8 12 3 7 8" /><line x1="12" y1="3" x2="12" y2="15" />
        </svg>
    );
}

/**
 * The connected phone: its details, and installing an app on it (drop an .apk, or choose one).
 * Mirroring lives in the right panel.
 */
export default function DevicePanel({ device }: { device: Device | null }) {
    const [dragging, setDragging] = useState(false);
    const [install, setInstall] = useState<Install>({ state: "idle" });
    const profile = useScreenProfile(device?.serial ?? null);
    const imitated = profile?.overridden ? findProfile(profile.width, profile.height, profile.density) : undefined;

    async function installApk(path: string) {
        const name = path.split(/[/\\]/).pop() ?? path;
        if (!name.toLowerCase().endsWith(".apk")) {
            setInstall({ state: "error", text: "That is not an .apk file." });
            return;
        }
        setInstall({ state: "busy", name });
        try {
            const r = await invokeInstallAndLaunchApk(path);
            setInstall(r.success
                ? { state: "done", text: `${name} installed and opened${r.package_name ? ` (${r.package_name})` : ""}.` }
                : { state: "error", text: `Install failed: ${r.message}` });
        } catch (e) {
            setInstall({ state: "error", text: String(e) });
        }
    }

    async function choose() {
        const picked = await open({ multiple: false, filters: [{ name: "Android app", extensions: ["apk"] }] });
        if (typeof picked === "string") installApk(picked);
    }

    function onDrop(e: DragEvent<HTMLDivElement>) {
        e.preventDefault();
        setDragging(false);
        const file = Array.from(e.dataTransfer.files)[0] as (File & { path?: string }) | undefined;
        if (file?.path) installApk(file.path);
    }

    const busy = install.state === "busy";
    const connected = !!device && device.state === "device";

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {/* The phone */}
            <div style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 14, padding: "18px 20px" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
                    <div style={{
                        width: 38, height: 38, borderRadius: 10, background: alpha(T.accent, 0.12),
                        display: "flex", alignItems: "center", justifyContent: "center",
                    }}>
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={T.accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <rect x="5" y="2" width="14" height="20" rx="2" /><line x1="12" y1="18" x2="12.01" y2="18" />
                        </svg>
                    </div>
                    <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 15, fontWeight: 700, color: T.text }}>
                            {device ? (device.model?.replace(/_/g, " ") || device.serial) : "No phone connected"}
                        </div>
                        <div style={{ fontSize: 12, color: T.muted }}>
                            {device ? device.serial : "Connect a phone with USB debugging on, then press Refresh in the sidebar."}
                        </div>
                    </div>
                    {device && (
                        <span style={{
                            display: "flex", alignItems: "center", gap: 6, padding: "4px 10px", borderRadius: 20,
                            fontSize: 11, fontWeight: 600,
                            color: connected ? T.success : T.warn,
                            background: alpha(connected ? T.success : T.warn, 0.1),
                            border: `1px solid ${alpha(connected ? T.success : T.warn, 0.3)}`,
                        }}>
                            <span style={{ width: 6, height: 6, borderRadius: "50%", background: connected ? T.success : T.warn }} />
                            {connected ? "Connected" : device.state}
                        </span>
                    )}
                </div>
                {device && (
                    <div>
                        <Row label="Serial" value={device.serial} />
                        {device.product && <Row label="Product" value={device.product} />}
                        <Row label="Screen" value={profile
                            ? `${profile.physical_width} × ${profile.physical_height} · ${profile.physical_density} dpi`
                            : "–"} />
                        <Row label="Mirror" value={<span style={{ color: T.muted, fontWeight: 500 }}>Start it in the panel on the right →</span>} />
                    </div>
                )}
            </div>

            {/* Test other screen sizes */}
            {device && (
                <div style={{ background: T.card, border: `1px solid ${T.border}`, borderRadius: 14, padding: "18px 20px" }}>
                    <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12, marginBottom: 4 }}>
                        <span style={{ fontSize: 14, fontWeight: 700, color: T.text }}>Test other screen sizes</span>
                        {profile?.overridden && (
                            <span style={{
                                fontSize: 11, fontWeight: 600, color: T.warn, padding: "2px 8px", borderRadius: 10,
                                background: alpha(T.warn, 0.1), border: `1px solid ${alpha(T.warn, 0.3)}`,
                            }}>
                                Imitating {imitated?.label ?? "another screen"}
                            </span>
                        )}
                    </div>
                    <p style={{ margin: "0 0 12px", fontSize: 12, color: T.muted, lineHeight: 1.5 }}>
                        The phone lays apps out like the phone you choose: same screen size and density, so text,
                        buttons and lists overflow exactly as they would there. Check it in the mirror. Tezzy puts the
                        real screen back when you choose <b>Real screen</b> or close Tezzy.
                    </p>
                    <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                        <div style={{ flex: "1 1 240px", display: "flex" }}>
                            <PhoneProfileSelect serial={device.serial} profile={profile} />
                        </div>
                        {profile && (
                            <div style={{ fontSize: 12, color: T.muted }}>
                                Apps see <b style={{ color: T.text }}>{dpSize(profile.width, profile.height, profile.density)}</b>
                                {profile.overridden && (
                                    <span> · {profile.width} × {profile.height} px @ {profile.density} dpi</span>
                                )}
                            </div>
                        )}
                    </div>
                    <p style={{ margin: "12px 0 0", fontSize: 11, color: T.dim, lineHeight: 1.5 }}>
                        iPhone sizes copy the screen size only: the app is still the Android build, with Android's
                        status and navigation bars. A screen with other proportions than your phone shows with black
                        bars on the phone itself.
                    </p>
                </div>
            )}

            {/* Install an app */}
            <div
                onDragOver={(e) => { e.preventDefault(); if (connected) setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={connected ? onDrop : (e) => e.preventDefault()}
                style={{
                    background: dragging ? alpha(T.accent, 0.08) : T.card,
                    border: `${dragging ? 2 : 1}px ${dragging ? "dashed" : "solid"} ${dragging ? T.accent : T.border}`,
                    borderRadius: 14, padding: "22px 20px",
                    display: "flex", flexDirection: "column", alignItems: "center", gap: 10, textAlign: "center",
                    transition: "background .15s, border-color .15s",
                }}
            >
                <div style={{
                    width: 54, height: 54, borderRadius: 14, background: alpha(T.accent, dragging ? 0.2 : 0.1),
                    display: "flex", alignItems: "center", justifyContent: "center",
                }}>
                    <UploadIcon color={T.accent} />
                </div>
                <div style={{ fontSize: 14, fontWeight: 700, color: T.text }}>
                    {dragging ? "Drop to install" : "Install an app"}
                </div>
                <div style={{ fontSize: 12, color: T.muted, maxWidth: 360, lineHeight: 1.5 }}>
                    Drop an <b>.apk</b> file here, or choose one. Tezzy installs it on the phone and opens it.
                </div>
                <button onClick={choose} disabled={!connected || busy} style={{
                    marginTop: 4, padding: "8px 18px", borderRadius: 8, fontSize: 12, fontWeight: 600,
                    border: "none", color: T.onAccent,
                    background: !connected || busy ? T.ghost : T.accent,
                    cursor: !connected || busy ? "default" : "pointer",
                }}>
                    {busy ? "Installing..." : "Choose APK"}
                </button>
                {install.state !== "idle" && (
                    <div style={{
                        marginTop: 4, padding: "8px 12px", borderRadius: 8, fontSize: 12, lineHeight: 1.5, maxWidth: 480,
                        color: install.state === "error" ? T.error : install.state === "done" ? T.success : T.muted,
                        background: alpha(install.state === "error" ? T.error : install.state === "done" ? T.success : T.muted, 0.08),
                        wordBreak: "break-word",
                    }}>
                        {install.state === "busy" ? `Installing ${install.name}...` : install.text}
                    </div>
                )}
            </div>
        </div>
    );
}
