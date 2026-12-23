#!/usr/bin/env python3
"""Generate the launcher icon PNGs for xju-schedule with the standard library only.

Why not Pillow: installing a matching wheel is unreliable here (PyPI downloads are
reset mid-transfer behind this network, and pip cannot use temp dirs under the
workspace ACL). zlib + struct is enough for flat-colour raster icons.

Design: deep XJU red rounded square, a white schedule card with a red header band and
a 3x4 grid of subject cells. Colours follow res/values/colors.xml.
"""
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / "android" / "res"

RED = (0x8E, 0x1B, 0x1B)
RED_DARK = (0x6E, 0x14, 0x14)
WHITE = (0xFF, 0xFF, 0xFF)
CARD = (0xFF, 0xFF, 0xFF)
CELL = (0xF2, 0xD8, 0xD8)

DENSITIES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}


class Canvas:
    def __init__(self, size: int):
        self.size = size
        # RGBA buffer, fully transparent
        self.buf = bytearray(size * size * 4)

    def px(self, x: int, y: int, color, alpha: int = 255) -> None:
        if not (0 <= x < self.size and 0 <= y < self.size):
            return
        i = (y * self.size + x) * 4
        self.buf[i] = color[0]
        self.buf[i + 1] = color[1]
        self.buf[i + 2] = color[2]
        self.buf[i + 3] = alpha

    def rounded_rect(self, x0: float, y0: float, x1: float, y1: float, radius: float, color,
                     alpha: int = 255) -> None:
        r = max(0.0, radius)
        for y in range(int(y0), int(y1) + 1):
            for x in range(int(x0), int(x1) + 1):
                if x + 0.5 < x0 or x + 0.5 > x1 or y + 0.5 < y0 or y + 0.5 > y1:
                    continue
                # corner rejection: distance from the nearest corner circle centre
                if r > 0:
                    cx = min(max(x + 0.5, x0 + r), x1 - r)
                    cy = min(max(y + 0.5, y0 + r), y1 - r)
                    dx = x + 0.5 - cx
                    dy = y + 0.5 - cy
                    if dx * dx + dy * dy > r * r:
                        continue
                self.px(x, y, color, alpha)

    def png(self) -> bytes:
        raw = bytearray()
        stride = self.size * 4
        for y in range(self.size):
            raw.append(0)  # filter type 0
            raw.extend(self.buf[y * stride : (y + 1) * stride])

        def chunk(tag: bytes, data: bytes) -> bytes:
            return (struct.pack(">I", len(data)) + tag + data
                    + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF))

        ihdr = struct.pack(">IIBBBBB", self.size, self.size, 8, 6, 0, 0, 0)
        return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr)
                + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b""))


def draw_icon(size: int) -> Canvas:
    c = Canvas(size)
    s = float(size)
    # background plate (full square with generous rounding, Android masks it anyway)
    c.rounded_rect(0, 0, s - 1, s - 1, s * 0.22, RED)
    # subtle darker bottom band for depth
    c.rounded_rect(s * 0.10, s * 0.80, s * 0.90, s * 0.94, s * 0.05, RED_DARK)

    # schedule card
    card_x0, card_y0 = s * 0.18, s * 0.20
    card_x1, card_y1 = s * 0.82, s * 0.80
    c.rounded_rect(card_x0, card_y0, card_x1, card_y1, s * 0.06, CARD)
    # header band (red) clipped inside the card
    band_h = (card_y1 - card_y0) * 0.22
    c.rounded_rect(card_x0, card_y0, card_x1, card_y0 + band_h, s * 0.06, RED)
    # square off the bottom of the band so only the top corners stay round
    c.rounded_rect(card_x0, card_y0 + band_h - s * 0.06, card_x1, card_y0 + band_h, 0, RED)
    # two white tick marks in the band (binder rings)
    for k in (0.34, 0.66):
        cx = card_x0 + (card_x1 - card_x0) * k
        c.rounded_rect(cx - s * 0.018, card_y0 - s * 0.02, cx + s * 0.018,
                       card_y0 + band_h * 0.6, s * 0.012, WHITE)

    # 3 columns x 4 rows of cells
    grid_x0 = card_x0 + (card_x1 - card_x0) * 0.10
    grid_x1 = card_x1 - (card_x1 - card_x0) * 0.10
    grid_y0 = card_y0 + band_h + (card_y1 - card_y0 - band_h) * 0.10
    grid_y1 = card_y1 - (card_y1 - card_y0) * 0.08
    cols, rows = 3, 4
    gap = s * 0.022
    cw = ((grid_x1 - grid_x0) - gap * (cols - 1)) / cols
    ch = ((grid_y1 - grid_y0) - gap * (rows - 1)) / rows
    for row in range(rows):
        for col in range(cols):
            x0 = grid_x0 + col * (cw + gap)
            y0 = grid_y0 + row * (ch + gap)
            colour = CELL if (row + col) % 3 else RED
            c.rounded_rect(x0, y0, x0 + cw, y0 + ch, min(cw, ch) * 0.18, colour)
    return c


def main() -> None:
    written = []
    for density, size in DENSITIES.items():
        out_dir = RES / f"mipmap-{density}"
        out_dir.mkdir(parents=True, exist_ok=True)
        out = out_dir / "ic_launcher.png"
        data = draw_icon(size).png()
        out.write_bytes(data)
        written.append((out, len(data), size))
        print(f"wrote {out} ({size}x{size}, {len(data)} bytes)")
    print(f"{len(written)} launcher icons generated")


if __name__ == "__main__":
    main()
