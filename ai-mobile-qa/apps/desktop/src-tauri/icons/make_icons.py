"""Makes Tezzy's app icon files from the logo's shape. Needs Pillow (pip install pillow).

    python make_icons.py          (run from this folder)

Writes, next to this script:
- tezzy-logo.svg        the logo as a vector (same shape as src/app/TezzyLogo.tsx)
- tezzy-logo-1024.png   1024 x 1024, transparent
- Tezzy-Logo.ico        16 to 256 px, the 256 px image FIRST: Tauri uses the first image of
                        the .ico as the window and taskbar icon, so a small first image looks blurry.

After changing the icon, touch ../build.rs: Tauri only re-embeds it when the build script reruns.
"""
import io
import math
import os
import struct

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
COLOR = "#D898FF"
TILT = -35  # degrees
# The two L shapes, centred on 0 in a -512..512 box, before the tilt. The second is the first turned 180 degrees.
LEFT = [(-320, -370), (-130, -370), (-130, 30), (70, 30), (70, 220), (-320, 220)]
RIGHT = [(-x, -y) for x, y in LEFT]
ICO_SIZES = [256, 128, 64, 48, 40, 32, 24, 20, 16]  # largest first


def path_d(shape):
	(x0, y0), rest = shape[0], shape[1:]
	return f"M{x0} {y0}" + "".join(f"L{x} {y}" for x, y in rest) + "Z"


def render(size: int, supersample: int = 4) -> Image.Image:
	big = size * supersample
	img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
	draw = ImageDraw.Draw(img)
	a, scale = math.radians(TILT), big / 1024
	for shape in (LEFT, RIGHT):
		pts = [((x * math.cos(a) - y * math.sin(a) + 512) * scale, (x * math.sin(a) + y * math.cos(a) + 512) * scale)
			   for x, y in shape]
		draw.polygon(pts, fill=COLOR)
	return img.resize((size, size), Image.LANCZOS)


def write_ico(src: Image.Image, path: str) -> None:
	blobs = []
	for s in ICO_SIZES:
		buf = io.BytesIO()
		src.resize((s, s), Image.LANCZOS).save(buf, format="PNG")
		blobs.append(buf.getvalue())
	offset = 6 + 16 * len(ICO_SIZES)
	entries = b""
	for s, data in zip(ICO_SIZES, blobs):
		entries += struct.pack("<BBBBHHII", s % 256, s % 256, 0, 0, 1, 32, len(data), offset)
		offset += len(data)
	tmp = path + ".tmp"
	with open(tmp, "wb") as f:
		f.write(struct.pack("<HHH", 0, 1, len(ICO_SIZES)) + entries + b"".join(blobs))
	os.replace(tmp, path)


def main() -> None:
	png = render(1024)
	png.save(os.path.join(HERE, "tezzy-logo-1024.png"))
	write_ico(png, os.path.join(HERE, "Tezzy-Logo.ico"))
	svg = (
		'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-512 -512 1024 1024" width="1024" height="1024">\n'
		"  <title>Tezzy</title>\n"
		f'  <g transform="rotate({TILT})">\n'
		f'    <path fill="{COLOR}" d="{path_d(LEFT)} {path_d(RIGHT)}"/>\n'
		"  </g>\n</svg>\n"
	)
	with open(os.path.join(HERE, "tezzy-logo.svg"), "w", encoding="utf-8") as f:
		f.write(svg)
	print("Wrote tezzy-logo.svg, tezzy-logo-1024.png and Tezzy-Logo.ico (256 px first).")


if __name__ == "__main__":
	main()
