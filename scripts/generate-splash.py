#!/usr/bin/env python3
"""Generate crisp, compact iOS & iPadOS launch splash PNGs (light & dark) with the WanderGrid mark.

Zero external dependencies: renders the SVG mark geometry directly into indexed PNG buffers
using Python stdlib (struct + zlib), keeping every file tiny (~3–12 KB).
"""
import os
import struct
import zlib

# Palette (indexed PNG with 16-color RGB palette)
THEMES = {
    "light": (0xEB, 0xE8, 0xE1),  # --rp-canvas light
    "dark": (0x11, 0x14, 0x12),   # --rp-canvas dark
}
MARK_BG = (0x2C, 0x5D, 0x4F)      # WanderGrid green square
MARK_FG = (0xF2, 0xEF, 0xE8)      # Route & origin dot
MARK_DIM = (0x67, 0x88, 0x7E)     # Subtle grid dots (30% #F2EFE8 over #2C5D4F)
MARK_GOLD = (0xF0, 0xC9, 0x4C)    # Destination mustard dot

# Key Apple device splash sizes: (slug, css_w, css_h, dpr, orientation, px_w, px_h)
DEVICES = [
    ("iphone-se", 375, 667, 2, "portrait", 750, 1334),
    ("iphone-13-14", 390, 844, 3, "portrait", 1170, 2532),
    ("iphone-15-16", 393, 852, 3, "portrait", 1179, 2556),
    ("iphone-16-pro", 402, 874, 3, "portrait", 1206, 2622),
    ("iphone-14-plus", 428, 926, 3, "portrait", 1284, 2778),
    ("iphone-15-16-pm", 430, 932, 3, "portrait", 1290, 2796),
    ("iphone-16-pm", 440, 956, 3, "portrait", 1320, 2868),
    ("ipad-mini", 744, 1133, 2, "portrait", 1488, 2266),
    ("ipad-10-air", 820, 1180, 2, "portrait", 1640, 2360),
    ("ipad-pro-11", 834, 1194, 2, "portrait", 1668, 2388),
    ("ipad-pro-13", 1024, 1366, 2, "portrait", 2048, 2732),
    ("ipad-mini-l", 744, 1133, 2, "landscape", 2266, 1488),
    ("ipad-10-air-l", 820, 1180, 2, "landscape", 2360, 1640),
    ("ipad-pro-11-l", 834, 1194, 2, "landscape", 2388, 1668),
    ("ipad-pro-13-l", 1024, 1366, 2, "landscape", 2732, 2048),
]


def png_chunk(chunk_type: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + chunk_type + data + struct.pack(">I", zlib.crc32(chunk_type + data) & 0xFFFFFFFF)


def make_splash_png(width: int, height: int, bg_rgb: tuple[int, int, int]) -> bytes:
    palette = [bg_rgb, MARK_BG, MARK_DIM, MARK_FG, MARK_GOLD]
    plte = b"".join(bytes(c) for c in palette)

    # Size the rounded icon square proportionally (~22% of shortest edge, capped cleanly)
    icon_size = max(120, min(320, int(min(width, height) * 0.22)))
    left = (width - icon_size) // 2
    top = (height - icon_size) // 2
    corner_r = icon_size * 0.22

    # Pre-render the icon mark into a byte array of palette indices (0..4)
    # Using normalized coordinates [0..512] matching public/icon.svg
    s = 512.0 / icon_size
    icon_rows = []
    for iy in range(icon_size):
        vy = (iy + 0.5) * s
        row = bytearray(icon_size)
        for ix in range(icon_size):
            vx = (ix + 0.5) * s
            # Rounded rectangle clip in pixel space
            cx = min(max(ix + 0.5, corner_r), icon_size - corner_r)
            cy = min(max(iy + 0.5, corner_r), icon_size - corner_r)
            if (ix + 0.5 - cx) ** 2 + (iy + 0.5 - cy) ** 2 > corner_r ** 2:
                row[ix] = 0
                continue
            color = 1  # MARK_BG

            # Subtle grid dots (opacity 0.3)
            for dx, dy in ((160, 160), (160, 256), (256, 160), (256, 256), (352, 352)):
                if (vx - dx) ** 2 + (vy - dy) ** 2 <= 14 ** 2:
                    color = 2
                    break

            # Path: M160 352 H256 A96 96 0 0 0 352 256 V160 (stroke-width 30 -> half-width 15)
            on_path = False
            if 160 <= vx <= 256 and abs(vy - 352) <= 15:
                on_path = True
            elif 160 <= vy <= 256 and abs(vx - 352) <= 15:
                on_path = True
            elif vx >= 256 and vy >= 256:
                dist = ((vx - 256) ** 2 + (vy - 256) ** 2) ** 0.5
                if abs(dist - 96) <= 15:
                    on_path = True
            if on_path:
                color = 3

            # Origin dot (160, 352, r=26)
            if (vx - 160) ** 2 + (vy - 352) ** 2 <= 26 ** 2:
                color = 3

            # Destination dot (352, 160, r=34)
            if (vx - 352) ** 2 + (vy - 160) ** 2 <= 34 ** 2:
                color = 4

            row[ix] = color
        icon_rows.append(bytes(row))

    # Build raw PNG scanlines (filter byte 0 + indexed pixels)
    bg_row = b"\x00" + (b"\x00" * width)
    left_pad = b"\x00" * left
    right_pad = b"\x00" * (width - left - icon_size)

    raw_parts = []
    if top > 0:
        raw_parts.append(bg_row * top)
    for irow in icon_rows:
        raw_parts.append(b"\x00" + left_pad + irow + right_pad)
    bottom = height - top - icon_size
    if bottom > 0:
        raw_parts.append(bg_row * bottom)

    compressed = zlib.compress(b"".join(raw_parts), level=9)
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 3, 0, 0, 0)  # 8-bit indexed color
    return b"\x89PNG\r\n\x1a\n" + png_chunk(b"IHDR", ihdr) + png_chunk(b"PLTE", plte) + png_chunk(b"IDAT", compressed) + png_chunk(b"IEND", b"")


def main():
    out_dir = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "public", "splash")
    os.makedirs(out_dir, exist_ok=True)
    tags = []
    total_bytes = 0
    for theme_name, bg in THEMES.items():
        for slug, cw, ch, dpr, orient, pw, ph in DEVICES:
            filename = f"{slug}-{theme_name}.png"
            path = os.path.join(out_dir, filename)
            data = make_splash_png(pw, ph, bg)
            with open(path, "wb") as f:
                f.write(data)
            total_bytes += len(data)
            media = (
                f"(device-width: {cw}px) and (device-height: {ch}px) "
                f"and (-webkit-device-pixel-ratio: {dpr}) "
                f"and (orientation: {orient}) "
                f"and (prefers-color-scheme: {theme_name})"
            )
            tags.append(f'  <link rel="apple-touch-startup-image" href="/splash/{filename}" media="{media}" />')
    print(f"Generated {len(tags)} splash images ({total_bytes / 1024:.1f} KB total) in {out_dir}")
    print("\n".join(tags))


if __name__ == "__main__":
    main()
