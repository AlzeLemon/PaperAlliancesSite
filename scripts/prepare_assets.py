"""Build the small set of site assets from Paper Alliances' own files.

Art direction:
  * The background is the game's actual Europa 1901 board, cropped out of the
    clean board capture in Build/AtlasReview/Overview.png and gently graded
    towards the site's midnight/brass palette.
  * A single RGBA mist overlay hugs the viewport edges — dark teal smoke with
    soft, pale steam — so the board reads as a scene with foggy borders rather
    than a rectangular screenshot. It is static and pre-rendered: the browser
    only has to paint two images, with no runtime blurs or animation loops.
  * Type is the game's own: Cinzel Bold, Barlow Semi Condensed SemiBold and
    Barlow Regular.
"""
from __future__ import annotations

import shutil
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
SITE = ROOT / "website"
ASSETS = SITE / "assets"
FONTS = ASSETS / "fonts"
IMG = ASSETS / "img"

PROJECT_FONTS = ROOT / "Assets" / "Congress" / "Resources" / "Concert" / "Fonts"
BOARD_CAPTURE = ROOT / "Build" / "AtlasReview" / "Overview.png"

# The board capture includes a wooden outer frame. This crop is safely inside
# it; any last pixel of the brass inner edge is covered by the mist overlay.
BOARD_CROP = (133, 89, 1469, 841)  # 1336 x 752, 16:9
MAP_SIZE = (1920, 1080)
MIST_SIZE = (1920, 1080)  # soft alpha overlay; stretched to the viewport by CSS


def ensure_dirs() -> None:
    for folder in (FONTS, IMG):
        folder.mkdir(parents=True, exist_ok=True)


def copy_fonts() -> None:
    """Copy only the game fonts the page uses, with their licence texts."""
    for name in (
        "Cinzel-Bold.ttf",
        "Barlow-Regular.ttf",
        "BarlowSemiCondensed-SemiBold.ttf",
        "cinzel-OFL.txt",
        "barlow-OFL.txt",
        "barlowsemicondensed-OFL.txt",
    ):
        shutil.copyfile(PROJECT_FONTS / name, FONTS / name)
    print("Fonts ready (Cinzel, Barlow, Barlow Semi Condensed).")


# --------------------------------------------------------------------------
# Procedural helpers for the fog, central light and board grade
# --------------------------------------------------------------------------
def smooth(edge0: float, edge1: float, value: np.ndarray) -> np.ndarray:
    t = np.clip((value - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def cloud_noise(seed: int, grids: list[tuple[int, int, float]], w: int, h: int) -> np.ndarray:
    """Smooth, multi-octave cloud field in [0, 1] (bicubic-upsampled noise)."""
    rng = np.random.default_rng(seed)
    field = np.zeros((h, w), dtype=np.float32)
    total = 0.0
    for grid_w, grid_h, weight in grids:
        base = (rng.random((grid_h, grid_w)) * 255).astype(np.uint8)
        layer = Image.fromarray(base, "L").resize((w, h), Image.Resampling.BICUBIC)
        field += (np.asarray(layer, dtype=np.float32) / 255.0) * weight
        total += weight
    return field / total


def board_crop_cover(source: Image.Image, w: int, h: int) -> Image.Image:
    """Crop the board capture and cover a w x h frame without distortion."""
    inner = source.crop(BOARD_CROP)
    scale = max(w / inner.width, h / inner.height)
    resized = inner.resize((round(inner.width * scale), round(inner.height * scale)), Image.Resampling.LANCZOS)
    left = (resized.width - w) // 2
    top = (resized.height - h) // 2
    return resized.crop((left, top, left + w, top + h))


def grade_board(im: Image.Image) -> Image.Image:
    """Bring the bright, saturated board into the site's candle-lit palette."""
    arr = np.asarray(im.convert("RGB"), dtype=np.float32) / 255.0
    lum = (arr[..., 0] * 0.2126 + arr[..., 1] * 0.7152 + arr[..., 2] * 0.0722)[..., None]
    arr = lum + (arr - lum) * 0.88  # slightly calmer colour
    arr = arr * np.array([0.86, 0.90, 0.94], dtype=np.float32)  # cooler shadows
    arr = np.clip((arr - 0.03) * 1.06, 0.0, 1.0)  # a little more depth
    return Image.fromarray((arr * 255).astype(np.uint8), "RGB")


def build_mist(w: int, h: int) -> Image.Image:
    """Dark smouldering vignette + pale wisps of steam, transparent in the middle."""
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    x /= w - 1
    y /= h - 1
    nx = (x - 0.5) * 2.0
    ny = (y - 0.5) * 2.0
    radius = (np.abs(nx) ** 2.6 + np.abs(ny) ** 2.6) ** (1.0 / 2.6)

    # Broad billows, horizontal smoke bands and finer texture.
    n_broad = cloud_noise(
        11,
        [(5, 4, 0.42), (10, 7, 0.27), (20, 13, 0.17), (40, 26, 0.09), (80, 50, 0.05)],
        w,
        h,
    )
    n_bands = cloud_noise(23, [(6, 2, 0.45), (12, 4, 0.30), (25, 8, 0.17), (50, 15, 0.08)], w, h)
    n_fine = cloud_noise(37, [(14, 14, 0.40), (28, 28, 0.30), (56, 56, 0.20), (112, 112, 0.10)], w, h)
    cloud = smooth(0.0, 1.0, np.clip((n_broad * 0.55 + n_bands * 0.30 + n_fine * 0.15 - 0.32) / 0.45, 0.0, 1.0))

    edge = smooth(0.62, 1.04, radius)
    dark_alpha = np.clip(edge ** 1.45 * 0.98, 0.0, 0.975)
    dark_color = np.array([4, 13, 17], dtype=np.float32) / 255.0

    # Pale steam, brightest where the cloud field is thickest.
    mist_alpha = np.clip((0.10 + 0.90 * cloud ** 1.15) * (edge ** 1.35) * 0.70, 0.0, 0.70)
    cool = np.array([162, 182, 181], dtype=np.float32) / 255.0
    warm = np.array([201, 187, 161], dtype=np.float32) / 255.0
    warmth = smooth(0.25, 0.80, np.clip(n_bands * 0.55 + n_fine * 0.45, 0.0, 1.0)) * 0.55
    warmth = warmth + smooth(0.20, 1.0, ny) * 0.18  # lower corners hold a candle-warm haze
    mist_color = cool[None, None, :] * (1.0 - warmth[..., None]) + warm[None, None, :] * warmth[..., None]

    total_alpha = mist_alpha + dark_alpha * (1.0 - mist_alpha)
    total_alpha = np.clip(total_alpha, 0.0, 0.98)
    safe_alpha = np.maximum(total_alpha[..., None], 1e-4)
    color = (mist_color * mist_alpha[..., None] + dark_color[None, None, :] * dark_alpha[..., None] * (1.0 - mist_alpha[..., None])) / safe_alpha
    rgba = np.dstack(
        [
            np.clip(color * 255.0, 0, 255).astype(np.uint8),
            np.clip(total_alpha * 255.0, 0, 255).astype(np.uint8),
        ]
    )
    return Image.fromarray(rgba, "RGBA")


def central_veil(w: int, h: int) -> Image.Image:
    """A soft dark pool behind the centred title and menu, for legibility."""
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    nx = (x / (w - 1) - 0.5) * 2.0
    ny = (y / (h - 1) - 0.5) * 2.0
    radius = np.sqrt((nx / 0.78) ** 2 + (ny / 0.56) ** 2)
    strength = smooth(0.0, 0.75, np.clip(1.0 - radius, 0.0, 1.0)) * 0.44
    veil = np.zeros((h, w, 4), dtype=np.uint8)
    veil[..., 0:3] = np.array([4, 14, 18])
    veil[..., 3] = np.clip(strength * 255.0, 0, 255).astype(np.uint8)
    return Image.fromarray(veil, "RGBA")


# --------------------------------------------------------------------------
# Asset builders
# --------------------------------------------------------------------------
def build_background() -> None:
    """The game's Europa 1901 board, colour-graded for the site."""
    source = Image.open(BOARD_CAPTURE).convert("RGB")
    board = grade_board(board_crop_cover(source, *MAP_SIZE))
    dst = IMG / "map-1901.webp"
    board.save(dst, "WEBP", quality=84, method=6)
    print(f"Board: {dst.name}  {MAP_SIZE[0]}x{MAP_SIZE[1]}  {dst.stat().st_size / 1024:.0f} KB")

    mist = build_mist(*MIST_SIZE)
    mist_dst = IMG / "mist-border.webp"
    mist.save(mist_dst, "WEBP", quality=82, method=6)
    print(f"Mist overlay: {mist_dst.name}  {MIST_SIZE[0]}x{MIST_SIZE[1]}  {mist_dst.stat().st_size / 1024:.0f} KB")


def build_icons() -> None:
    """Draw the red envelope seal that also appears in the game UI."""
    size = 512
    im = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((0, 0, size, size), radius=112, fill=(8, 27, 33, 255))
    d.ellipse((84, 84, 428, 428), fill=(162, 48, 42, 255))
    d.ellipse((108, 108, 404, 404), fill=(178, 56, 48, 255), outline=(224, 172, 104, 255), width=8)
    cream = (244, 233, 207, 255)
    d.rounded_rectangle((164, 200, 348, 316), radius=12, fill=cream)
    d.line([(172, 210), (256, 268), (340, 210)], fill=(112, 35, 31, 255), width=11, joint="curve")
    d.line([(176, 308), (226, 264)], fill=(177, 136, 86, 255), width=6)
    d.line([(336, 308), (286, 264)], fill=(177, 136, 86, 255), width=6)
    im.resize((180, 180), Image.Resampling.LANCZOS).save(SITE / "apple-touch-icon.png")
    im.resize((64, 64), Image.Resampling.LANCZOS).save(IMG / "icon-64.png")
    im.resize((32, 32), Image.Resampling.LANCZOS).save(SITE / "favicon-32.png")
    print("Icons ready.")


def build_og_image() -> None:
    """1200x630 sharing card: the same misty board and centred game title."""
    w, h = 1200, 630
    board = grade_board(board_crop_cover(Image.open(BOARD_CAPTURE).convert("RGB"), w, h)).convert("RGBA")
    card = Image.alpha_composite(board, build_mist(w, h))
    card = Image.alpha_composite(card, central_veil(w, h)).convert("RGB")
    d = ImageDraw.Draw(card)

    cinzel = FONTS / "Cinzel-Bold.ttf"
    barlow = FONTS / "Barlow-Regular.ttf"
    barlow_sc = FONTS / "BarlowSemiCondensed-SemiBold.ttf"
    f_title = ImageFont.truetype(str(cinzel), 76)
    f_kicker = ImageFont.truetype(str(barlow_sc), 17)
    f_btn = ImageFont.truetype(str(barlow_sc), 17)

    cream = (247, 239, 223)
    gold = (215, 173, 110)
    gold_dim = (215, 173, 110)

    # Eyebrow: hairline — seal — EUROPE / 1901 — hairline, all centred.
    icon = Image.open(SITE / "apple-touch-icon.png").convert("RGBA").resize((36, 36), Image.Resampling.LANCZOS)
    kicker = "EUROPE / 1901"
    kw = d.textlength(kicker, font=f_kicker) + 14
    gap, rule = 15, 42
    total_w = rule + gap + 36 + 10 + kw + gap + rule
    start_x = (w - total_w) / 2
    y_eye = 188
    card.paste(icon, (round(start_x + rule + gap), y_eye - 2), icon)
    d.line((round(start_x), y_eye + 16, round(start_x + rule), y_eye + 16), fill=gold_dim, width=1)
    d.text((round(start_x + rule + gap + 36 + 10), y_eye + 5), kicker, font=f_kicker, fill=gold)
    x_right = start_x + rule + gap + 36 + 10 + kw + gap
    d.line((round(x_right), y_eye + 16, round(x_right + rule), y_eye + 16), fill=gold_dim, width=1)

    # One-line title.
    title = "PAPER ALLIANCES"
    tw = d.textlength(title, font=f_title)
    ty = 250
    d.text(((w - tw) / 2 + 2, ty + 4), title, font=f_title, fill=(0, 0, 0))
    d.text(((w - tw) / 2, ty), title, font=f_title, fill=cream)

    # The red Download bar.
    bw, bh = 300, 50
    bx, by = (w - bw) // 2, 392
    d.rounded_rectangle((bx, by, bx + bw, by + bh), radius=3, fill=(173, 57, 49), outline=(247, 207, 163, 120), width=1)
    label = "DOWNLOAD"
    lw = d.textlength(label, font=f_btn)
    d.text(((w - lw) / 2 - 6, by + 16), label, font=f_btn, fill=cream)
    # small right arrow
    ax, ay = bx + bw - 36, by + 25
    d.line((ax - 10, ay, ax + 10, ay), fill=cream, width=2)
    d.line((ax + 4, ay - 6, ax + 10, ay, ax + 4, ay + 6), fill=cream, width=2)

    out = SITE / "og-image.jpg"
    card.save(out, "JPEG", quality=88, optimize=True, progressive=True)
    print(f"Social card: {out.name}  {out.stat().st_size / 1024:.0f} KB")


def main() -> None:
    ensure_dirs()
    copy_fonts()
    build_background()
    build_icons()
    build_og_image()
    print("All website assets built.")


if __name__ == "__main__":
    main()
