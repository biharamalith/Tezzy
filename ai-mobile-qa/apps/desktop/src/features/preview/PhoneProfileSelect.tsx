import { useEffect, useState } from "react";

import {
    ScreenProfile,
    UnlistenFn,
    invokeGetScreenProfile,
    invokeResetScreenProfile,
    invokeSetScreenProfile,
    listenScreenProfile,
} from "../../lib/tauri";
import { T } from "../../app/theme";
import { PHONE_PROFILES, findProfile } from "./phoneProfiles";

const REAL = "real";

/** The connected phone's screen profile, kept up to date when any picker changes it. */
export function useScreenProfile(serial: string | null): ScreenProfile | null {
    const [profile, setProfile] = useState<ScreenProfile | null>(null);

    useEffect(() => {
        setProfile(null);
        if (!serial) return;
        invokeGetScreenProfile().then(setProfile).catch(() => setProfile(null));
    }, [serial]);

    useEffect(() => {
        let unlisten: UnlistenFn | undefined;
        listenScreenProfile(setProfile).then((u) => { unlisten = u; });
        return () => { unlisten?.(); };
    }, []);

    return profile;
}

/** Makes the phone lay apps out like another phone, or gives it its real screen back. */
export default function PhoneProfileSelect({ serial, profile, compact = false }: {
    serial: string | null;
    profile: ScreenProfile | null;
    compact?: boolean;
}) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const current = profile?.overridden
        ? findProfile(profile.width, profile.height, profile.density)?.id ?? "custom"
        : REAL;

    async function choose(id: string) {
        setBusy(true); setError(null);
        try {
            if (id === REAL) {
                await invokeResetScreenProfile();
            } else {
                const p = PHONE_PROFILES.find((x) => x.id === id);
                if (p) await invokeSetScreenProfile(p.width, p.height, p.density, p.label);
            }
        } catch (e) {
            setError(String(e));
        } finally {
            setBusy(false);
        }
    }

    const groups = [...new Set(PHONE_PROFILES.map((p) => p.group))];

    return (
        <span style={{ display: "inline-flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
            <select
                value={current}
                disabled={!serial || !profile || busy}
                onChange={(e) => choose(e.target.value)}
                title="Lay apps out like another phone, to check for overflow"
                style={{
                    background: T.input, color: T.text, border: `1px solid ${T.border}`, borderRadius: 6,
                    fontSize: compact ? 11 : 12, padding: compact ? "3px 6px" : "7px 9px",
                    maxWidth: compact ? 170 : "100%", minWidth: 0, fontFamily: "inherit", outline: "none",
                    cursor: !serial || busy ? "default" : "pointer",
                }}
            >
                <option value={REAL}>
                    {profile ? `Real screen (${profile.physical_width}×${profile.physical_height})` : "Real screen"}
                </option>
                {current === "custom" && profile && (
                    <option value="custom" disabled>Custom ({profile.width}×{profile.height} @ {profile.density} dpi)</option>
                )}
                {groups.map((g) => (
                    <optgroup key={g} label={g}>
                        {PHONE_PROFILES.filter((p) => p.group === g).map((p) => (
                            <option key={p.id} value={p.id}>{p.label}</option>
                        ))}
                    </optgroup>
                ))}
            </select>
            {error && <span style={{ fontSize: 11, color: T.error }}>{error}</span>}
        </span>
    );
}
