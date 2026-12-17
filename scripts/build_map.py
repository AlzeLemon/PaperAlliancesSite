"""Rebuild the site's map assets from the game's Spring 1901 political board.

The source is a 3840 x 2160 rectified capture of the game's CampaignMap: the
live board at the opening 1901 position, with the seven powers' political
colours, province labels and starting units, cropped inside the wooden frame
and perspective-corrected. The grade softly calms the palette toward the site's
candle-lit look and writes three WebPs:

    assets/img/map-1901.webp       3840 x 2160  desktop / zoomed map
    assets/img/map-1901-1920.webp  1920 x 1080  narrow-screen srcset candidate
    assets/img/map-1901-blur.webp   480 x 270   first-paint placeholder

Usage (from anywhere):
    python scripts/build_map.py --source "path/to/political-rectified-3840.png"
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
IMG = ROOT / "assets" / "img"
DEFAULT_SOURCE = ROOT.parent / "DiplomacyGame" / "Build" / "SitePoliticalMap" / "political-rectified-3840.png"
LARGE = (3840, 2160)
SMALL = (1920, 1080)
PLACEHOLDER = (480, 270)


def grade(rgb: Image.Image) -> Image.Image:
    """Calm saturation slightly, cool the highlights and deepen the shadows."""
    arr = np.asarray(rgb, dtype=np.float32) / 255.0
    lum = (arr[..., 0] * 0.2126 + arr[..., 1] * 0.7152 + arr[..., 2] * 0.0722)[..., None]
    arr = lum + (arr - lum) * 0.90
    arr = arr * np.array([0.94, 0.96, 0.97], dtype=np.float32)
    arr = np.clip((arr - 0.012) * 1.025, 0.0, 1.0)
    return Image.fromarray((arr * 255).astype(np.uint8), "RGB")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    args = parser.parse_args()
    if not args.source.is_file():
        print(f"ERROR: rectified political map not found: {args.source}", file=sys.stderr)
        print("Pass --source pointing at the 3840 x 2160 rectified political board capture.", file=sys.stderr)
        return 1

    IMG.mkdir(parents=True, exist_ok=True)
    with Image.open(args.source) as source:
        board = source.convert("RGB")
        if board.size != LARGE:
            print(f"Resizing {board.size} source to {LARGE}")
            board = board.resize(LARGE, Image.Resampling.LANCZOS)
        board = grade(board)

    large = IMG / "map-1901.webp"
    small = IMG / "map-1901-1920.webp"
    placeholder = IMG / "map-1901-blur.webp"
    board.save(large, "WEBP", quality=88, method=6)
    board.resize(SMALL, Image.Resampling.LANCZOS).save(small, "WEBP", quality=84, method=6)
    board.resize(PLACEHOLDER, Image.Resampling.LANCZOS).save(placeholder, "WEBP", quality=58, method=6)
    print(f"{large.name}: {LARGE[0]}x{LARGE[1]}, {large.stat().st_size / 1024:.0f} KB")
    print(f"{small.name}: {SMALL[0]}x{SMALL[1]}, {small.stat().st_size / 1024:.0f} KB")
    print(f"{placeholder.name}: {PLACEHOLDER[0]}x{PLACEHOLDER[1]}, {placeholder.stat().st_size / 1024:.0f} KB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
