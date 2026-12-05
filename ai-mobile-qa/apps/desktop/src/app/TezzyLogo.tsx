/**
 * Tezzy's logo: two interlocking L shapes, tilted 35°. Drawn as a vector, so it is sharp
 * at any size. Its colour follows the theme (`--logo` in theme.css).
 * The same shape is in src-tauri/icons/tezzy-logo.svg, the source of the app icon.
 */
export const LOGO_PATH = "M-320 -370H-130V30H70V220H-320Z M320 370H130V-30H-70V-220H320Z";

export default function TezzyLogo({ size = 28, color = "var(--logo)", title = "Tezzy" }: {
    size?: number;
    color?: string;
    title?: string;
}) {
    return (
        <svg width={size} height={size} viewBox="-512 -512 1024 1024" role="img" aria-label={title}
            style={{ display: "block", flexShrink: 0 }}>
            <title>{title}</title>
            <g transform="rotate(-35)">
                <path fill={color} d={LOGO_PATH} />
            </g>
        </svg>
    );
}
