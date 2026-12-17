"""Rebuild the site's high-resolution terrain map from the game's cartography.

Source: Assets/Cartography/TerrainColor.jpg in the main game project
(16,384 x 8,192, NASA Blue Marble/NOAA ETOPO/Natural Earth/1900 basemap).
The crop is safely inside the valid part of the source and frames Europe from
Scandinavia through the Mediterranean in 16:9. It is colour-graded toward the
site's dark candle-lit palette and written as a 3840 x 2160 WebP, a 1920 x 1080
fallback for narrow screens, and a tiny 480 x 270 placeholder for first paint.

Usage (from anywhere):
    python scripts/build_map.py
    python scripts/build_map.py --source "D:/other/TerrainColor.jpg"
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None

ROOT = Path(__file__).resolve().parents[1]
IMG = ROOT / "assets" / "img"
DEFAULT_SOURCE = ROOT.parent / "DiplomacyGame" / "Assets" / "Cartography" / "TerrainColor.jpg"

# (left, top, right, bottom) in TerrainColor.jpg. Avoids the invalid pixels at
# the far right of the global source while keeping all of Europe in frame.
SOURCE_CROP = (600, 270, 14200, 7920)
LARGE = (3840, 2160)
SMALL = (1920, 1080)
PLACEHOLDER = (480, 270)


def grade(rgb: Image.Image) -> Image.Image:
    """Calm the satellite colour and cool the shadows toward the site palette."""
    arr = np.asarray(rgb, dtype=np.float32) / 255.0
    lum = (arr[..., 0] * 0.2126 + arr[..., 1] * 0.7152 + arr[..., 2] * 0.0722)[..., None]
    arr = lum + (arr - lum) * 0.86
    arr = arr * np.array([0.92, 0.95, 0.96], dtype=np.float32)
    arr = np.clip((arr - 0.018) * 1.035, 0.0, 1.0)
    return Image.fromarray((arr * 255).astype(np.uint8), "RGB")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    args = parser.parse_args()
    if not args.source.is_file():
        print(f"ERROR: source map not found: {args.source}", file=sys.stderr)
        print("Pass --source pointing at the game's Assets/Cartography/TerrainColor.jpg", file=sys.stderr)
        return 1

    IMG.mkdir(parents=True, exist_ok=True)
    with Image.open(args.source) as source:
        if source.width < SOURCE_CROP[2] or source.height < SOURCE_CROP[3]:
            print(f"ERROR: source is {source.size}, expected at least {SOURCE_CROP[2]}x{SOURCE_CROP[3]}", file=sys.stderr)
            return 1
        board = grade(source.crop(SOURCE_CROP).resize(LARGE, Image.Resampling.LANCZOS))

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
