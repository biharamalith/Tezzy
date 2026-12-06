import { useState } from "react";

import { T, alpha } from "../../app/theme";
import { KeyProvider, KeyTestResult, invokeTestApiKey } from "../../lib/tauri";

/**
 * Settings → AI provider keys (roadmap 10.6, first part).
 * A key typed here is only tested: it stays in this screen's memory and is not saved.
 * Runs still read their keys from apps/ai-engine/.env.
 */

const PROVIDERS: { id: KeyProvider; label: string; hint: string; where: string; placeholder: string; baseUrl?: boolean }[] = [
    {
        id: "gemini", label: "Google Gemini", where: "aistudio.google.com/apikey", placeholder: "AIza...",
        hint: "Tezzy's first choice: it aims taps from the screenshot most accurately.",
    },
    {
        id: "groq", label: "Groq", where: "console.groq.com/keys", placeholder: "gsk_...",
        hint: "Fast. Used first for reading SRS documents, and as a backup for the agent.",
    },
    {
        id: "openai", label: "OpenAI or OpenRouter", where: "platform.openai.com/api-keys or openrouter.ai/keys",
        placeholder: "sk-... or sk-or-v1-...", baseUrl: true,
        hint: "Any OpenAI-compatible server. OpenRouter keys (sk-or-v1-) are recognised without a base URL.",
    },
];

type Row = { key: string; baseUrl: string; show: boolean; busy: boolean; result?: KeyTestResult; error?: string };

const EMPTY: Row = { key: "", baseUrl: "", show: false, busy: false };

const inputStyle = {
    flex: 1, minWidth: 0, padding: "7px 10px", borderRadius: 7, fontSize: 12,
    background: T.input, color: T.text, border: `1px solid ${T.border}`, fontFamily: "inherit", outline: "none",
} as const;

function smallButton(primary: boolean, disabled: boolean) {
    return {
        padding: "7px 12px", borderRadius: 7, fontSize: 12, fontWeight: 600, fontFamily: "inherit",
        cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.55 : 1, whiteSpace: "nowrap" as const,
        background: primary ? T.accent : T.input, color: primary ? T.onAccent : T.text,
        border: `1px solid ${primary ? T.accent : T.border}`,
    };
}

function Result({ row }: { row: Row }) {
    if (row.busy) return <div style={{ fontSize: 12, color: T.muted }}>Testing the key...</div>;
    if (row.error) return <div role="alert" style={{ fontSize: 12, color: T.error }}>{row.error}</div>;
    const r = row.result;
    if (!r) return null;
    const color = r.ok ? T.success : T.error;
    return (
        <div role="status" style={{
            fontSize: 12, lineHeight: 1.45, padding: "7px 10px", borderRadius: 7,
            background: alpha(color, 0.08), border: `1px solid ${alpha(color, 0.35)}`,
        }}>
            {r.ok ? (
                <span style={{ color }}>
                    <strong>The key works.</strong> {r.model} answered in {(r.latency_ms / 1000).toFixed(1)} s.
                </span>
            ) : (
                <>
                    <strong style={{ color }}>{r.title}.</strong>{" "}
                    <span style={{ color: T.text2 }}>{r.advice}</span>
                </>
            )}
        </div>
    );
}

export default function ApiKeysSection() {
    const [rows, setRows] = useState<Record<KeyProvider, Row>>({ gemini: EMPTY, groq: EMPTY, openai: EMPTY });

    const update = (id: KeyProvider, patch: Partial<Row>) =>
        setRows((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));

    async function test(id: KeyProvider) {
        const row = rows[id];
        update(id, { busy: true, result: undefined, error: undefined });
        try {
            const result = await invokeTestApiKey(id, row.key, row.baseUrl.trim() || undefined);
            update(id, { busy: false, result });
        } catch (e) {
            update(id, { busy: false, error: String(e) });
        }
    }

    return (
        <section style={{ marginTop: 28 }}>
            <h3 style={{ margin: "0 0 4px", fontSize: 13, fontWeight: 700 }}>AI provider keys</h3>
            <p style={{ margin: "0 0 10px", fontSize: 12, color: T.muted, lineHeight: 1.5 }}>
                Tezzy's agent uses your own key from an AI provider. One key is enough; with more than one,
                Tezzy switches provider when one is rate-limited or down.
            </p>
            <div style={{
                fontSize: 12, lineHeight: 1.5, color: T.text2, marginBottom: 14, padding: "8px 11px", borderRadius: 8,
                background: alpha(T.info, 0.08), border: `1px solid ${alpha(T.info, 0.3)}`,
            }}>
                For now you can only <strong>test</strong> a key here: it is not saved. Runs still use the keys
                in <code>apps/ai-engine/.env</code>.
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {PROVIDERS.map((p) => {
                    const row = rows[p.id];
                    const inputId = `key-${p.id}`;
                    return (
                        <div key={p.id} style={{
                            padding: "12px 14px", borderRadius: 10, background: T.surface, border: `1px solid ${T.border}`,
                        }}>
                            <label htmlFor={inputId} style={{ display: "block", fontSize: 13, fontWeight: 600 }}>{p.label}</label>
                            <div style={{ fontSize: 11, color: T.muted, margin: "2px 0 8px", lineHeight: 1.45 }}>
                                {p.hint} Get a key at <span style={{ color: T.text2 }}>{p.where}</span>.
                            </div>
                            <form
                                onSubmit={(e) => { e.preventDefault(); if (row.key.trim() && !row.busy) test(p.id); }}
                                style={{ display: "flex", flexDirection: "column", gap: 8 }}
                            >
                                <div style={{ display: "flex", gap: 8 }}>
                                    <input
                                        id={inputId} type={row.show ? "text" : "password"} value={row.key}
                                        placeholder={p.placeholder} autoComplete="off" spellCheck={false}
                                        onChange={(e) => update(p.id, { key: e.target.value, result: undefined, error: undefined })}
                                        style={{ ...inputStyle, fontFamily: "monospace" }}
                                    />
                                    <button type="button" onClick={() => update(p.id, { show: !row.show })}
                                        aria-label={row.show ? `Hide the ${p.label} key` : `Show the ${p.label} key`}
                                        style={smallButton(false, false)}>
                                        {row.show ? "Hide" : "Show"}
                                    </button>
                                    <button type="submit" disabled={!row.key.trim() || row.busy}
                                        style={smallButton(true, !row.key.trim() || row.busy)}>
                                        {row.busy ? "Testing..." : "Test key"}
                                    </button>
                                </div>
                                {p.baseUrl && (
                                    <input
                                        aria-label="Base URL (optional)" value={row.baseUrl}
                                        placeholder="Base URL (optional), e.g. https://openrouter.ai/api/v1"
                                        spellCheck={false}
                                        onChange={(e) => update(p.id, { baseUrl: e.target.value, result: undefined, error: undefined })}
                                        style={inputStyle}
                                    />
                                )}
                                <Result row={row} />
                            </form>
                        </div>
                    );
                })}
            </div>
        </section>
    );
}
