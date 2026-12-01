import { Component, ErrorInfo, ReactNode } from "react";

import { T, alpha } from "./theme";

/**
 * Shows what went wrong, with a Reload button, instead of a blank window when
 * the UI throws while rendering.
 */
export default class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
    state = { error: null as Error | null };

    static getDerivedStateFromError(error: Error) {
        return { error };
    }

    componentDidCatch(error: Error, info: ErrorInfo) {
        console.error("Tezzy UI crashed:", error, info.componentStack);
    }

    render() {
        const { error } = this.state;
        if (!error) return this.props.children;
        return (
            <div style={{
                height: "100%", display: "flex", alignItems: "center", justifyContent: "center",
                background: T.bg, color: T.text, padding: 24,
            }}>
                <div style={{
                    maxWidth: 560, background: T.card, border: `1px solid ${alpha(T.error, 0.4)}`,
                    borderRadius: 14, padding: "22px 24px",
                }}>
                    <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 6 }}>Something went wrong in Tezzy's window</div>
                    <p style={{ margin: "0 0 12px", fontSize: 12, color: T.muted, lineHeight: 1.5 }}>
                        The page stopped drawing. Your runs and reports are not affected. Reload the window to continue.
                    </p>
                    <pre style={{
                        margin: "0 0 14px", padding: "10px 12px", borderRadius: 8, fontSize: 11,
                        background: alpha(T.error, 0.08), color: T.error, whiteSpace: "pre-wrap", wordBreak: "break-word",
                    }}>{error.message}</pre>
                    <button onClick={() => window.location.reload()} style={{
                        background: T.accent, color: T.onAccent, border: "none", borderRadius: 7,
                        padding: "8px 16px", fontSize: 12, fontWeight: 600, cursor: "pointer",
                    }}>Reload</button>
                </div>
            </div>
        );
    }
}
