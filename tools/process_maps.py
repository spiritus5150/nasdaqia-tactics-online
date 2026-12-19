#!/usr/bin/env python3
"""Post-process generated 16:9 diorama backdrops and synthesize seamless tile textures.

Produces WebP assets under public/assets/maps/ for Nasdaqia Tactics Online v1:
- 9 day backdrops (<map_id>_day.webp, 1280x720) with soft center desaturation (<=20%)
- 9 Forecast of War night backdrops (<map_id>_night.webp, 1280x720) with highlight
  preservation, gentle indigo twilight balance, soft dark perimeter vignette, and
  center desaturation/dimming for rimless standee pop
- 1 title hero backdrop (title_exchange_hero.webp, 1280x720)
- 5 seamless procedural surface texture tiles (256x256):
    tex_plain_dark.webp, tex_plain_light.webp, tex_road.webp,
    tex_marble.webp, tex_foundry.webp

Pure Python + Pillow only (no numpy/scipy/apt dependencies).
"""

from __future__ import annotations

import argparse
import glob
import math
import os
import random
from pathlib import Path
from typing import Dict, Tuple

from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter, ImageOps

REPO_ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = REPO_ROOT / "public" / "assets" / "maps"
DEFAULT_SRC_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/13ac844db5ef38399d36d74527a7d58f"
)

TARGET_SIZE = (1280, 720)
TEX_SIZE = 256
BACKDROP_QUALITY = 80
TEX_QUALITY = 84

# Map ID -> (raw_day_glob_prefix, raw_night_glob_prefix)
MAP_SOURCES: Dict[str, Tuple[str, str]] = {
    "small_silicon_strip": ("map_silicon_strip_day_", "map_silicon_strip_night_"),
    "small_data_center_bridges": ("map_data_center_day_", "map_data_center_night_"),
    "small_garage_startup": ("map_garage_startup_day_", "map_garage_startup_night_"),
    "medium_ipo_trading_floor": ("map_ipo_floor_day_", "map_ipo_floor_night_"),
    "medium_antitrust_canyon": ("map_antitrust_canyon_day_", "map_antitrust_canyon_night_"),
    "medium_cloud_campus": ("map_cloud_campus_day_", "map_cloud_campus_night_"),
    "large_wall_street_corridor": ("map_wall_street_day_", "map_wall_street_night_"),
    "large_fab_foundry": ("map_fab_foundry_day_", "map_fab_foundry_night_"),
    "large_metaverse_plaza": ("map_metaverse_plaza_day_", "map_metaverse_plaza_night_"),
}

TITLE_SOURCE_PREFIX = "title_exchange_hero_"


def find_latest_image(src_dir: Path, prefix: str) -> Path:
    matches = sorted(glob.glob(str(src_dir / f"{prefix}*.jpg"))) + sorted(
        glob.glob(str(src_dir / f"{prefix}*.png"))
    )
    if not matches:
        raise FileNotFoundError(f"No generated image matching '{prefix}*' in {src_dir}")
    return Path(matches[-1])


def make_ellipse_mask(
    size: Tuple[int, int],
    cx_frac: float,
    cy_frac: float,
    rx_frac: float,
    ry_frac: float,
    blur_radius: float,
    peak: int = 255,
    invert: bool = False,
) -> Image.Image:
    """Create a smooth feathered grayscale elliptical mask at C speed."""
    w, h = size
    # Draw at quarter resolution and bicubic-upscale + blur for fast silky feathering
    sw, sh = max(1, w // 4), max(1, h // 4)
    bg = peak if invert else 0
    fg = 0 if invert else peak
    mask = Image.new("L", (sw, sh), bg)
    draw = ImageDraw.Draw(mask)
    x0 = (cx_frac - rx_frac) * sw
    y0 = (cy_frac - ry_frac) * sh
    x1 = (cx_frac + rx_frac) * sw
    y1 = (cy_frac + ry_frac) * sh
    draw.ellipse((x0, y0, x1, y1), fill=fg)
    mask = mask.resize((w, h), Image.Resampling.BICUBIC)
    return mask.filter(ImageFilter.GaussianBlur(radius=blur_radius))


def make_bottom_scrim_mask(
    size: Tuple[int, int], start_y_frac: float = 0.50, max_alpha: float = 0.28
) -> Image.Image:
    """Smooth vertical gradient mask strengthening toward bottom edge."""
    w, h = size
    strip = Image.new("L", (1, h), 0)
    px = strip.load()
    start_y = int(h * start_y_frac)
    span = max(1, h - 1 - start_y)
    for y in range(start_y, h):
        t = (y - start_y) / span
        # Smoothstep curve for gentle atmospheric falloff
        smooth = t * t * (3.0 - 2.0 * t)
        px[0, y] = int(round(smooth * max_alpha * 255.0))
    return strip.resize((w, h), Image.Resampling.NEAREST)


def grade_day_backdrop(img: Image.Image) -> Image.Image:
    """Preserve crisp perimeter art; apply soft <=20% center desaturation under board."""
    base = ImageOps.fit(img.convert("RGB"), TARGET_SIZE, method=Image.Resampling.LANCZOS)

    # Gentle center-calm variant: 18% desaturation (factor 0.82) + subtle contrast calm
    calm = ImageEnhance.Color(base).enhance(0.82)
    calm = ImageEnhance.Contrast(calm).enhance(0.94)
    # Very slight cool slate bias keeps daylight bright yet subordinate to rimless standees
    slate_tint = Image.new("RGB", TARGET_SIZE, (206, 214, 226))
    calm = Image.blend(calm, slate_tint, 0.05)

    center_mask = make_ellipse_mask(
        TARGET_SIZE,
        cx_frac=0.50,
        cy_frac=0.60,
        rx_frac=0.39,
        ry_frac=0.30,
        blur_radius=72,
        peak=255,
    )
    out = Image.composite(calm, base, center_mask)

    # Tiny perimeter crispness boost (keeps buildings/horizons lively)
    edge_mask = make_ellipse_mask(
        TARGET_SIZE,
        cx_frac=0.50,
        cy_frac=0.56,
        rx_frac=0.45,
        ry_frac=0.38,
        blur_radius=80,
        peak=90,
        invert=True,
    )
    crisp = ImageEnhance.Color(out).enhance(1.06)
    crisp = ImageEnhance.Contrast(crisp).enhance(1.04)
    return Image.composite(crisp, out, edge_mask)


def grade_night_backdrop(img: Image.Image) -> Image.Image:
    """Forecast of War night grade preserving glowing windows/tickers/lamps."""
    base = ImageOps.fit(img.convert("RGB"), TARGET_SIZE, method=Image.Resampling.LANCZOS)

    # Compute luminance mask so bright windows, streetlights, tickers & holograms stay vivid
    luma = base.convert("L")
    # Highlights > 135 ramp smoothly to 255
    highlight_lut = [
        0 if v < 110 else int(min(255, ((v - 110) / 110.0) ** 1.25 * 255))
        for v in range(256)
    ]
    highlight_mask = luma.point(highlight_lut).filter(ImageFilter.GaussianBlur(radius=1.5))

    # Moody indigo-twilight shadow grade (never crushing blacks; floor matches #080d18 family)
    twilight = ImageEnhance.Brightness(base).enhance(0.86)
    twilight = ImageEnhance.Color(twilight).enhance(0.88)
    indigo = Image.new("RGB", TARGET_SIZE, (14, 24, 48))
    twilight = Image.blend(twilight, indigo, 0.16)

    # Subtle lift in absolute blacks so Eye-Level horizons never collapse to pure #000000
    lift_lut = [int(8 + v * (247 / 255.0)) for v in range(256)]
    twilight = twilight.point(lift_lut * 3)

    # Restore glowing practical lights (lamps, tickers, holograms, server LEDs) crisply
    bright_lights = ImageEnhance.Color(base).enhance(1.08)
    graded = Image.composite(bright_lights, twilight, highlight_mask)

    # Center desaturation (18%) + mild dimming strictly under tabletop play area
    center_calm = ImageEnhance.Color(graded).enhance(0.82)
    center_calm = ImageEnhance.Brightness(center_calm).enhance(0.90)
    center_calm = ImageEnhance.Contrast(center_calm).enhance(0.95)
    center_mask = make_ellipse_mask(
        TARGET_SIZE,
        cx_frac=0.50,
        cy_frac=0.60,
        rx_frac=0.38,
        ry_frac=0.29,
        blur_radius=72,
        peak=235,
    )
    graded = Image.composite(center_calm, graded, center_mask)

    # Soft dark perimeter vignette (keeps upper horizon rich, max ~24% corner darkening)
    vignette_mask = make_ellipse_mask(
        TARGET_SIZE,
        cx_frac=0.50,
        cy_frac=0.46,
        rx_frac=0.54,
        ry_frac=0.52,
        blur_radius=92,
        peak=165,
        invert=True,
    )
    vignette_target = Image.blend(graded, Image.new("RGB", TARGET_SIZE, (6, 11, 22)), 0.36)
    return Image.composite(vignette_target, graded, vignette_mask)


def grade_title_hero(img: Image.Image) -> Image.Image:
    """Keep Exchange Spire & golden Opening Bell luminous; add subtle bottom scrim."""
    base = ImageOps.fit(img.convert("RGB"), TARGET_SIZE, method=Image.Resampling.LANCZOS)
    base = ImageEnhance.Contrast(base).enhance(1.04)
    base = ImageEnhance.Color(base).enhance(1.03)

    scrim_mask = make_bottom_scrim_mask(TARGET_SIZE, start_y_frac=0.54, max_alpha=0.28)
    dark = Image.new("RGB", TARGET_SIZE, (7, 12, 24))
    out = Image.composite(dark, base, scrim_mask)

    # Extra gentle left-edge scrim for desktop title lockup contrast
    left_strip = Image.new("L", (TARGET_SIZE[0], 1), 0)
    px = left_strip.load()
    fade_end = int(TARGET_SIZE[0] * 0.42)
    for x in range(fade_end):
        t = 1.0 - (x / fade_end)
        smooth = t * t * (3.0 - 2.0 * t)
        px[x, 0] = int(round(smooth * 0.16 * 255.0))
    left_mask = left_strip.resize(TARGET_SIZE, Image.Resampling.NEAREST)
    return Image.composite(dark, out, left_mask)


# ---------------------------------------------------------------------------
# Seamless toroidal procedural texture generators (256x256 pure PIL)
# ---------------------------------------------------------------------------


def _periodic_octave(
    size: int, grid: int, rng: random.Random, stretch_x: int = 1
) -> Image.Image:
    """Generate a perfectly tileable grayscale noise octave via wrapped 3x3 tiling."""
    gw = max(2, grid // stretch_x)
    gh = max(2, grid)
    base = Image.new("L", (gw, gh))
    base.putdata([rng.randint(0, 255) for _ in range(gw * gh)])
    # Tile 3x3 before bicubic upsample, then crop center so edges match periodically
    tiled = Image.new("L", (gw * 3, gh * 3))
    for ty in range(3):
        for tx in range(3):
            tiled.paste(base, (tx * gw, ty * gh))
    up = tiled.resize((size * 3, size * 3), Image.Resampling.BICUBIC)
    return up.crop((size, size, size * 2, size * 2))


def _periodic_fbm(
    size: int,
    seed: int,
    octaves: Tuple[Tuple[int, float, int], ...],
) -> Image.Image:
    """Blend multiple periodic octaves: (grid_freq, weight, stretch_x)."""
    rng = random.Random(seed)
    acc = [0.0] * (size * size)
    total_w = sum(w for _, w, _ in octaves)
    for freq, weight, sx in octaves:
        layer = list(_periodic_octave(size, freq, rng, stretch_x=sx).get_flattened_data())
        norm_w = weight / total_w
        for i, v in enumerate(layer):
            acc[i] += v * norm_w
    out = Image.new("L", (size, size))
    out.putdata([max(0, min(255, int(round(v)))) for v in acc])
    return out


def _apply_tile_seam(
    img: Image.Image, seam_color: Tuple[int, int, int], highlight: Tuple[int, int, int], strength: float = 0.28
) -> Image.Image:
    """Add subtle chamfered architectural tile border strictly symmetric for wrapping."""
    s = img.width
    overlay = img.copy()
    draw = ImageDraw.Draw(overlay)
    # Recessed outer hairline
    draw.rectangle((0, 0, s - 1, s - 1), outline=seam_color, width=1)
    # Subtle top-left bevel catchlight inside seam
    draw.line((1, 1, s - 2, 1), fill=highlight, width=1)
    draw.line((1, 1, 1, s - 2), fill=highlight, width=1)
    return Image.blend(img, overlay, strength)


def _colorize_from_noise(
    noise: Image.Image,
    base_rgb: Tuple[int, int, int],
    delta_rgb: Tuple[int, int, int],
) -> Image.Image:
    """Map grayscale 0..255 noise around base_rgb +/- delta_rgb."""
    r0, g0, b0 = base_rgb
    dr, dg, db = delta_rgb
    r_lut = [max(0, min(255, int(round(r0 + ((v / 255.0) - 0.5) * 2 * dr)))) for v in range(256)]
    g_lut = [max(0, min(255, int(round(g0 + ((v / 255.0) - 0.5) * 2 * dg)))) for v in range(256)]
    b_lut = [max(0, min(255, int(round(b0 + ((v / 255.0) - 0.5) * 2 * db)))) for v in range(256)]
    return Image.merge(
        "RGB",
        (noise.point(r_lut), noise.point(g_lut), noise.point(b_lut)),
    )


def gen_tex_plain_dark() -> Image.Image:
    """Deep cool-slate matte playmat/stone tile (#1a2436 base, <=18% sat)."""
    fbm = _periodic_fbm(
        TEX_SIZE,
        seed=101,
        octaves=((6, 0.35, 1), (16, 0.30, 1), (32, 0.20, 1), (96, 0.15, 1)),
    )
    img = _colorize_from_noise(fbm, base_rgb=(24, 34, 52), delta_rgb=(7, 8, 10))
    # Subtle matte inner panel cross-joints (tile of 2x2 sub-slabs)
    draw = ImageDraw.Draw(img)
    half = TEX_SIZE // 2
    seam = (16, 23, 36)
    hi = (34, 46, 68)
    for pos in (0, half):
        draw.line((pos, 0, pos, TEX_SIZE - 1), fill=seam, width=1)
        draw.line((0, pos, TEX_SIZE - 1, pos), fill=seam, width=1)
        draw.line((pos + 1, 0, pos + 1, TEX_SIZE - 1), fill=hi, width=1)
        draw.line((0, pos + 1, TEX_SIZE - 1, pos + 1), fill=hi, width=1)
    return img


def gen_tex_plain_light() -> Image.Image:
    """Daylight desaturated warm-cool stone (#c8d0dc, clears Executive #cbd5e1)."""
    fbm = _periodic_fbm(
        TEX_SIZE,
        seed=202,
        octaves=((6, 0.38, 1), (14, 0.30, 1), (32, 0.20, 1), (96, 0.12, 1)),
    )
    img = _colorize_from_noise(fbm, base_rgb=(199, 206, 217), delta_rgb=(9, 9, 10))
    img = _apply_tile_seam(img, seam_color=(166, 174, 186), highlight=(215, 221, 230), strength=0.32)
    return img


def gen_tex_road() -> Image.Image:
    """Muted blue-slate asphalt (#1d3247 base) with fine aggregate grain, zero bright stripes."""
    agg = _periodic_fbm(
        TEX_SIZE,
        seed=303,
        octaves=((12, 0.22, 1), (32, 0.25, 1), (64, 0.28, 1), (128, 0.25, 1)),
    )
    # Subtle longitudinal tire wear bands (wrap-safe vertical streaks)
    streaks = _periodic_fbm(
        TEX_SIZE,
        seed=304,
        octaves=((8, 0.65, 2), (16, 0.35, 2)),
    )
    # Rotate streaks so variance runs nicely along vertical travel lane
    streaks = streaks.resize((TEX_SIZE, TEX_SIZE))
    blended = Image.blend(agg, streaks, 0.24)
    img = _colorize_from_noise(blended, base_rgb=(30, 48, 68), delta_rgb=(10, 12, 13))
    # Faint periodic worn double-grain micro-specks
    rng = random.Random(305)
    px = img.load()
    for _ in range(900):
        x = rng.randrange(TEX_SIZE)
        y = rng.randrange(TEX_SIZE)
        d = rng.choice((-6, -4, 5, 7))
        r, g, b = px[x, y]
        px[x, y] = (
            max(0, min(255, r + d)),
            max(0, min(255, g + d)),
            max(0, min(255, b + d)),
        )
    return img


def gen_tex_marble() -> Image.Image:
    """Refined periodic veined marble (#c9d0da base) for Exchange & Courthouse floors."""
    warp = list(
        _periodic_fbm(
            TEX_SIZE,
            seed=404,
            octaves=((4, 0.50, 1), (8, 0.30, 1), (16, 0.20, 1)),
        ).get_flattened_data()
    )
    detail = list(
        _periodic_fbm(
            TEX_SIZE,
            seed=405,
            octaves=((24, 0.55, 1), (64, 0.45, 1)),
        ).get_flattened_data()
    )
    out = Image.new("L", (TEX_SIZE, TEX_SIZE))
    data = []
    tau = math.tau
    for y in range(TEX_SIZE):
        ny = y / TEX_SIZE
        for x in range(TEX_SIZE):
            nx = x / TEX_SIZE
            idx = y * TEX_SIZE + x
            w = (warp[idx] / 255.0) - 0.5
            # Integer frequencies ensure exact wrap at x=1.0, y=1.0
            phase = tau * (nx * 2.0 + ny * 1.0) + w * 4.4
            vein = abs(math.sin(phase))
            # Soft slender veins rather than harsh stripes
            vein_mask = vein ** 0.35
            fine = (detail[idx] / 255.0) * 0.14
            val = int(max(0, min(255, (vein_mask * 0.86 + fine) * 255.0)))
            data.append(val)
    out.putdata(data)
    img = _colorize_from_noise(out, base_rgb=(194, 200, 209), delta_rgb=(16, 16, 15))
    img = _apply_tile_seam(img, seam_color=(158, 164, 174), highlight=(216, 220, 227), strength=0.35)
    return img


def gen_tex_foundry() -> Image.Image:
    """Brushed basalt-steel cleanroom deck (#262e3a) with expansion joints & corner rivets."""
    brushed = _periodic_fbm(
        TEX_SIZE,
        seed=505,
        octaves=((8, 0.25, 1), (32, 0.35, 8), (64, 0.40, 16)),
    )
    img = _colorize_from_noise(brushed, base_rgb=(38, 46, 58), delta_rgb=(9, 10, 11))
    draw = ImageDraw.Draw(img)
    s = TEX_SIZE
    half = s // 2
    seam = (22, 27, 36)
    hi = (55, 65, 80)
    for pos in (0, half):
        draw.line((pos, 0, pos, s - 1), fill=seam, width=2)
        draw.line((0, pos, s - 1, pos), fill=seam, width=2)
        draw.line((pos + 2, 0, pos + 2, s - 1), fill=hi, width=1)
        draw.line((0, pos + 2, s - 1, pos + 2), fill=hi, width=1)
    # Recessed muted corner bolts on each 128x128 panel
    bolt_offsets = (8, half - 9, half + 8, s - 9)
    for bx in bolt_offsets:
        for by in bolt_offsets:
            draw.ellipse((bx - 1, by - 1, bx + 1, by + 1), fill=(26, 32, 42))
            draw.point((bx - 1, by - 1), fill=(68, 78, 94))
    return img


def check_seamless(img: Image.Image) -> float:
    """Return average absolute RGB difference across opposite wrapping edges."""
    px = img.load()
    s = img.width
    total = 0.0
    for i in range(s):
        l, r = px[0, i], px[s - 1, i]
        t, b = px[i, 0], px[i, s - 1]
        total += sum(abs(l[c] - r[c]) + abs(t[c] - b[c]) for c in range(3))
    return total / (s * 6.0)


def mean_luma(img: Image.Image) -> float:
    l = img.convert("L")
    data = list(l.get_flattened_data())
    return sum(data) / len(data)


def save_webp(img: Image.Image, path: Path, quality: int) -> int:
    img.save(path, format="WEBP", quality=quality, method=6)
    return path.stat().st_size


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--src-dir",
        type=Path,
        default=DEFAULT_SRC_DIR,
        help="Directory holding generated raw JPG/PNG backdrops.",
    )
    parser.add_argument(
        "--out-dir",
        type=Path,
        default=OUT_DIR,
        help="Output directory for optimized WebP backdrops & textures.",
    )
    args = parser.parse_args()

    args.out_dir.mkdir(parents=True, exist_ok=True)
    total_bytes = 0

    print("=== Processing 9 Canonical Map Backdrops (Day + Night) ===")
    for map_id, (day_prefix, night_prefix) in MAP_SOURCES.items():
        day_src = find_latest_image(args.src_dir, day_prefix)
        night_src = find_latest_image(args.src_dir, night_prefix)

        with Image.open(day_src) as d_img:
            d_out = grade_day_backdrop(d_img)
        with Image.open(night_src) as n_img:
            n_out = grade_night_backdrop(n_img)

        d_path = args.out_dir / f"{map_id}_day.webp"
        n_path = args.out_dir / f"{map_id}_night.webp"
        d_sz = save_webp(d_out, d_path, BACKDROP_QUALITY)
        n_sz = save_webp(n_out, n_path, BACKDROP_QUALITY)
        total_bytes += d_sz + n_sz

        print(
            f"  {map_id:28s} | day {d_sz/1024:6.1f} KB (luma {mean_luma(d_out):5.1f})"
            f" | night {n_sz/1024:6.1f} KB (luma {mean_luma(n_out):5.1f})"
        )

    print("\n=== Processing Title Screen Hero Backdrop ===")
    hero_src = find_latest_image(args.src_dir, TITLE_SOURCE_PREFIX)
    with Image.open(hero_src) as h_img:
        h_out = grade_title_hero(h_img)
    h_path = args.out_dir / "title_exchange_hero.webp"
    h_sz = save_webp(h_out, h_path, BACKDROP_QUALITY)
    total_bytes += h_sz
    print(f"  title_exchange_hero.webp     | {h_sz/1024:6.1f} KB (luma {mean_luma(h_out):5.1f})")

    print("\n=== Generating Seamless 256x256 Surface Textures ===")
    generators = {
        "tex_plain_dark.webp": gen_tex_plain_dark,
        "tex_plain_light.webp": gen_tex_plain_light,
        "tex_road.webp": gen_tex_road,
        "tex_marble.webp": gen_tex_marble,
        "tex_foundry.webp": gen_tex_foundry,
    }
    for fname, fn in generators.items():
        tex = fn()
        out_path = args.out_dir / fname
        sz = save_webp(tex, out_path, TEX_QUALITY)
        total_bytes += sz
        seam_err = check_seamless(tex)
        print(
            f"  {fname:28s} | {sz/1024:6.1f} KB | luma {mean_luma(tex):5.1f} | wrap_diff {seam_err:4.2f}"
        )

    print(f"\nDONE: {len(MAP_SOURCES)*2 + 1 + len(generators)} WebP files written to {args.out_dir}")
    print(f"TOTAL SIZE: {total_bytes / (1024 * 1024):.2f} MB")


if __name__ == "__main__":
    main()
