"""Draw the app icons (a cross-stitched heart on Aida) as PNGs.

Run from the project root:  python3 tools/make_icons.py
Standard library only.
"""
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "icons"

BG = (139, 46, 60)        # app accent colour
AIDA = (246, 241, 230)
RED = (200, 40, 60)
DARK = (120, 20, 35)

HEART = [
    "..........",
    ".XX....XX.",
    "XOOX..XOOX",
    "XOOOXXOOOX",
    "XOOOOOOOOX",
    ".XOOOOOOX.",
    "..XOOOOX..",
    "...XOOX...",
    "....XX....",
    "..........",
]


def pixel(x: float, y: float) -> tuple:
    """Colour at a point in the unit square."""
    # rounded-ish Aida square on the accent background
    m = 0.12
    if not (m <= x <= 1 - m and m <= y <= 1 - m):
        return BG
    u = (x - m) / (1 - 2 * m)
    v = (y - m) / (1 - 2 * m)
    n = len(HEART)
    cx, cy = min(int(u * n), n - 1), min(int(v * n), n - 1)
    ch = HEART[cy][cx]
    if ch == ".":
        return AIDA
    # draw each stitch as an X inside its cell
    fu, fv = u * n - cx, v * n - cy
    on_x = abs(fu - fv) < 0.22 or abs(fu + fv - 1) < 0.22
    if not on_x:
        return AIDA
    return DARK if ch == "X" else RED


def png(size: int) -> bytes:
    ss = 3  # supersampling
    rows = []
    for py in range(size):
        row = bytearray([0])
        for px in range(size):
            acc = [0, 0, 0]
            for sy in range(ss):
                for sx in range(ss):
                    c = pixel((px + (sx + 0.5) / ss) / size, (py + (sy + 0.5) / ss) / size)
                    acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2]
            row += bytes(round(a / (ss * ss)) for a in acc)
        rows.append(bytes(row))
    raw = b"".join(rows)

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )


def main() -> None:
    OUT.mkdir(exist_ok=True)
    for size in (180, 192, 512):
        (OUT / f"icon-{size}.png").write_bytes(png(size))
        print(f"icons/icon-{size}.png")


if __name__ == "__main__":
    main()
