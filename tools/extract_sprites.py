#!/usr/bin/env python3
"""
Nasdaqia Tactics Online v1 — Canonical Sprite Extraction & Optimization Pipeline

1. Extracts all 179 pre-cleaned WebPs from `proto_sig_2x2.zip` into `public/assets/sprites/`.
2. Downloads any missing raw sprite JPEGs from Google Drive (via `gdrive readonly download`)
   listed in `public/data/asset_manifest.json`, respecting `duplicate_drive_files` and
   `filename_casing_discrepancies` and excluding `superseded_files`. Raw files stay in scratch.
3. Removes near-white studio backgrounds from downloaded JPEGs using border-connected
   flood fill (preserving interior white armor/hair/eyes/badges), anti-aliased fringe
   feathering + white color decontamination, and tight alpha-bbox cropping with small padding.
4. Splits each 2x4 Goddess Idle & Attack sheet at minimum-ink projection valleys and extracts
   the top-right dynamic attack pose (facing right) as `goddess_<id>_human_atk.webp` and
   `goddess_<id>_hyper_atk.webp`.
5. Encodes processed cutouts to WebP (`quality=80, method=6`) capped at:
     - 384px max dimension for 1x1 unit/exec/token atk & rct cutouts
     - 448px max dimension for 2x2 Signature atk/rct cutouts and Goddess atk cutouts
     - 960px max width for any newly processed Cut-Ins (existing zip cut-ins kept verbatim)
6. Emits `public/data/sprite_index.json` conforming strictly to `SpriteIndex` in `src/core/types.ts`.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image
from scipy import ndimage

DEFAULT_REPO = Path("/home/antigravity/spiritus5150/nasdaqia-tactics-online")
DEFAULT_ZIP = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/data/proto_sig_2x2.zip"
)
DEFAULT_RAW_DIR = Path(
    "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/"
    "efc506d7-0625-4408-9c8e-e9a3efa83bd6/scratch/raw_sprites"
)

GODDESS_IDS = ["appla", "micro", "alpha", "metty", "nivi"]


def load_manifest(repo: Path) -> dict[str, Any]:
    with open(repo / "public/data/asset_manifest.json", "r", encoding="utf-8") as f:
        return json.load(f)


def extract_zip_assets(zip_path: Path, out_dir: Path) -> set[str]:
    out_dir.mkdir(parents=True, exist_ok=True)
    extracted: set[str] = set()
    with zipfile.ZipFile(zip_path, "r") as z:
        for info in z.infolist():
            if info.filename.startswith("assets/") and info.filename.endswith(".webp"):
                base = os.path.basename(info.filename)
                (out_dir / base).write_bytes(z.read(info.filename))
                extracted.add(base)
    return extracted


def build_download_plan(
    manifest: dict[str, Any], zip_names: set[str]
) -> list[dict[str, str]]:
    superseded_ids = {s["file_id"] for s in manifest.get("superseded_files", [])}
    dup_ids = {d["duplicate_file_id"] for d in manifest.get("duplicate_drive_files", [])}

    plan: list[dict[str, str]] = []
    for eid, entry in manifest["entities"].items():
        cat = entry["category"]
        if cat == "goddess":
            gid = entry["faction"].lower()
            for field, raw_name, out_name in [
                ("attack_sprite", f"goddess_{gid}_human_sheet.jpg", f"goddess_{gid}_human_atk.webp"),
                ("hyperscale_attack_sprite", f"goddess_{gid}_hyper_sheet.jpg", f"goddess_{gid}_hyper_atk.webp"),
            ]:
                ref = entry.get(field)
                if not ref:
                    continue
                fid = ref["file_id"]
                if fid in superseded_ids:
                    raise ValueError(f"Refusing superseded file {fid} for {eid}.{field}")
                if fid in dup_ids:
                    raise ValueError(f"Refusing duplicate file {fid} for {eid}.{field}")
                plan.append(
                    {
                        "entity_id": eid,
                        "category": cat,
                        "field": field,
                        "file_id": fid,
                        "drive_filename": ref["filename"],
                        "raw_name": raw_name,
                        "out_name": out_name,
                    }
                )
        else:
            for field, out_name in [
                ("idle_cutout", f"{eid}.webp"),
                ("attack_sprite", f"atk_{eid}.webp"),
                ("reaction_sprite", f"rct_{eid}.webp"),
            ]:
                ref = entry.get(field)
                if not ref or out_name in zip_names:
                    continue
                fid = ref["file_id"]
                if fid in superseded_ids:
                    raise ValueError(f"Refusing superseded file {fid} for {eid}.{field}")
                if fid in dup_ids:
                    raise ValueError(f"Refusing duplicate file {fid} for {eid}.{field}")
                plan.append(
                    {
                        "entity_id": eid,
                        "category": cat,
                        "field": field,
                        "file_id": fid,
                        "drive_filename": ref["filename"],
                        "raw_name": out_name.replace(".webp", ".jpg"),
                        "out_name": out_name,
                    }
                )
    return plan


def download_missing_raw(
    plan: list[dict[str, str]], raw_dir: Path, max_workers: int = 6
) -> tuple[int, int, list[dict[str, str]]]:
    raw_dir.mkdir(parents=True, exist_ok=True)

    def _fetch(item: dict[str, str]) -> tuple[str, dict[str, str], str]:
        dest = raw_dir / item["raw_name"]
        if dest.exists() and dest.stat().st_size > 10_000:
            return ("cached", item, "")
        last_err = ""
        for attempt in range(4):
            try:
                proc = subprocess.run(
                    ["gdrive", "readonly", "download", item["file_id"], "-o", str(dest)],
                    capture_output=True,
                    text=True,
                    timeout=60,
                )
                if proc.returncode == 0 and dest.exists() and dest.stat().st_size > 1_000:
                    return ("ok", item, "")
                last_err = (proc.stderr or proc.stdout or "").strip()[:200]
                if "429" in last_err or "rate" in last_err.lower() or "quota" in last_err.lower():
                    time.sleep(2.5 * (2**attempt))
                else:
                    time.sleep(1.0 * (attempt + 1))
            except Exception as exc:  # pragma: no cover - network guard
                last_err = str(exc)[:200]
                time.sleep(1.5 * (attempt + 1))
        return ("fail", item, last_err)

    ok = 0
    cached = 0
    failures: list[dict[str, str]] = []
    with ThreadPoolExecutor(max_workers=max_workers) as pool:
        futs = [pool.submit(_fetch, item) for item in plan]
        for fut in as_completed(futs):
            status, item, err = fut.result()
            if status == "ok":
                ok += 1
            elif status == "cached":
                cached += 1
            else:
                failures.append({**item, "error": err})
    return ok, cached, failures


def estimate_background_rgb(rgb: np.ndarray) -> np.ndarray:
    """Estimate studio background color from border near-white pixels."""
    border = np.concatenate([rgb[0, :], rgb[-1, :], rgb[:, 0], rgb[:, -1]], axis=0)
    near_white = border[np.all(border >= 220, axis=1)]
    if len(near_white) >= 16:
        return np.median(near_white, axis=0).astype(np.float32)
    return np.array([255.0, 255.0, 255.0], dtype=np.float32)


def remove_white_bg_floodfill(
    img: Image.Image,
    bg_tol: float = 20.0,
    sat_tol: float = 16.0,
    lum_min: float = 232.0,
    fringe_iters: int = 2,
    halo_hard_cut: float = 8.0,
    halo_full_opaque: float = 68.0,
    strip_edge_specks: bool = True,
) -> Image.Image:
    """
    Border-connected flood-fill white background removal with white-halo defringing.

    - Strictly flood-fills from the outer image border so interior white armor, hair,
      eyes, teeth, lab coats, and paper props enclosed by lineart remain 100% opaque.
    - Softly feathers and color-decontaminates the 1-2px anti-aliased fringe (including
      translucent cyan/gold attack glow edges) against the estimated background RGB.
    """
    # Pre-downsample huge studio canvases (e.g. 2048x2048) to <=1024px before flood fill:
    # still ~2.7x supersampled over 384px/448px output while cutting RAM & runtime by >6x.
    src_rgb = img.convert("RGB")
    sw, sh = src_rgb.size
    if max(sw, sh) > 1024:
        sc = 1024.0 / float(max(sw, sh))
        src_rgb = src_rgb.resize(
            (max(1, int(round(sw * sc))), max(1, int(round(sh * sc)))),
            Image.Resampling.LANCZOS,
        )
    arr = np.asarray(src_rgb, dtype=np.float32)
    h, w, _ = arr.shape
    bg = estimate_background_rgb(arr)

    diff = np.max(np.abs(arr - bg[None, None, :]), axis=2)
    c_max = np.max(arr, axis=2)
    c_min = np.min(arr, axis=2)
    sat = c_max - c_min
    lum = 0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2]

    # Candidate background pixels: very close to white studio background with low chroma
    bg_candidate = (diff <= bg_tol) & (sat <= sat_tol) & (lum >= lum_min)

    # Flood fill strictly from border pixels using 4-connectivity to prevent diagonal leaks
    # across thin 1px dark outlines.
    struct4 = np.array([[0, 1, 0], [1, 1, 1], [0, 1, 0]], dtype=bool)
    labels, _ = ndimage.label(bg_candidate, structure=struct4)
    border_labels = np.unique(
        np.concatenate([labels[0, :], labels[-1, :], labels[:, 0], labels[:, -1]])
    )
    border_labels = border_labels[border_labels != 0]
    bg_mask = np.isin(labels, border_labels)

    fg_mask = ~bg_mask

    # Optionally remove minuscule JPEG artifact specks far from the subject (<= 6px & faint)
    if strip_edge_specks:
        fg_labels, n_fg = ndimage.label(fg_mask, structure=np.ones((3, 3), dtype=bool))
        if n_fg > 1:
            sizes = np.bincount(fg_labels.ravel())
            tiny_ids = np.where((sizes > 0) & (sizes <= 6))[0]
            tiny_ids = tiny_ids[tiny_ids != 0]
            if len(tiny_ids) > 0:
                max_drop = np.max(np.maximum(0.0, bg[None, None, :] - arr), axis=2)
                for tid in tiny_ids:
                    pts = fg_labels == tid
                    if float(np.max(max_drop[pts])) < 70.0:
                        fg_mask[pts] = False
                        bg_mask[pts] = True

    alpha = np.where(fg_mask, 1.0, 0.0).astype(np.float32)

    # Smooth anti-aliased fringe feathering + white un-premultiplication on outer 2px shell
    # (and extended softly for bright glow transitions touching removed background)
    struct8 = np.ones((3, 3), dtype=bool)
    fringe = ndimage.binary_dilation(bg_mask, structure=struct8, iterations=fringe_iters) & fg_mask
    darkness = np.max(np.maximum(0.0, bg[None, None, :] - arr), axis=2)
    glow_candidates = fringe | (
        ndimage.binary_dilation(bg_mask, structure=struct8, iterations=4)
        & fg_mask
        & (darkness < halo_full_opaque)
        & (lum >= 205.0)
    )
    # Flood from fringe through contiguous soft_glow pixels
    glow_labels, _ = ndimage.label(glow_candidates & (darkness < halo_full_opaque), structure=struct4)
    touch_labels = np.unique(glow_labels[fringe])
    touch_labels = touch_labels[touch_labels != 0]
    aa_zone = fringe | np.isin(glow_labels, touch_labels)

    # Linear alpha ramp in the AA/glow fringe based on distance from background color
    fringe_alpha = np.clip(
        (darkness - halo_hard_cut) / max(1.0, halo_full_opaque - halo_hard_cut),
        0.0,
        1.0,
    )
    # Apply only where the fringe pixel is actually bright (don't fade dark outlines!)
    # A dark outline pixel has darkness > halo_full_opaque so fringe_alpha is already 1.0.
    alpha[aa_zone] = np.minimum(alpha[aa_zone], fringe_alpha[aa_zone])

    # Softly remove faint leftover neutral halo specks where alpha is ultra-low (< 0.06)
    alpha[alpha < 0.06] = 0.0

    # Color decontamination: un-premultiply estimated white background from semi-transparent edge pixels
    out_rgb = arr.copy()
    semi = (alpha > 0.0) & (alpha < 0.995)
    if np.any(semi):
        a_exp = alpha[semi, None]
        bg_exp = bg[None, :]
        # Gently limit aggressive division for very low alphas to avoid JPEG noise amplification
        denom = np.maximum(a_exp, 0.22)
        decontam = (out_rgb[semi] - (1.0 - a_exp) * bg_exp) / denom
        # Wait: when alpha < 0.22, keep clean un-premultiplied tint without blowing out noise
        low_a = alpha[semi] < 0.22
        if np.any(low_a):
            blend = (out_rgb[semi][low_a] - (1.0 - alpha[semi][low_a, None]) * bg_exp) / np.maximum(
                alpha[semi][low_a, None], 0.12
            )
            decontam[low_a] = 0.65 * blend + 0.35 * out_rgb[semi][low_a]
        out_rgb[semi] = np.clip(decontam, 0.0, 255.0)

    # Zero RGB on fully transparent pixels for better WebP compression & zero bleed during mipmap/resize
    out_rgb[alpha == 0.0] = 0.0

    rgba = np.dstack([
        np.clip(np.round(out_rgb), 0, 255).astype(np.uint8),
        np.clip(np.round(alpha * 255.0), 0, 255).astype(np.uint8),
    ])
    return Image.fromarray(rgba, mode="RGBA")


def crop_and_resize_rgba(
    rgba: Image.Image,
    max_dim: int,
    pad_frac: float = 0.03,
    min_pad: int = 6,
    webp_quality: int = 80,
    webp_method: int = 6,
) -> tuple[Image.Image, dict[str, Any]]:
    """Tight alpha-bbox crop with small padding, aspect-preserving resize to max_dim."""
    alpha_arr = np.asarray(rgba.getchannel("A"))
    ys, xs = np.where(alpha_arr > 8)
    if len(xs) == 0:
        raise ValueError("Image became completely transparent after background removal")
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    bw, bh = x1 - x0, y1 - y0
    pad = max(min_pad, int(round(max(bw, bh) * pad_frac)))

    cx0 = max(0, x0 - pad)
    cy0 = max(0, y0 - pad)
    cx1 = min(rgba.width, x1 + pad)
    cy1 = min(rgba.height, y1 + pad)
    cropped = rgba.crop((cx0, cy0, cx1, cy1))

    # Premultiplied-alpha safe resize via Pillow RGBA LANCZOS (Pillow handles premultiply cleanly)
    cw, ch = cropped.size
    if max(cw, ch) > max_dim:
        scale = max_dim / float(max(cw, ch))
        nw = max(1, int(round(cw * scale)))
        nh = max(1, int(round(ch * scale)))
        # Ensure clean RGB under zero alpha after resampling
        cropped = resize_rgba_premultiplied(cropped, (nw, nh))
    info = {
        "bbox": [x0, y0, x1, y1],
        "crop_size": [cw, ch],
        "final_size": list(cropped.size),
    }
    return cropped, info


def resize_rgba_premultiplied(im: Image.Image, size: tuple[int, int]) -> Image.Image:
    """Premultiplied alpha Lanczos resize to guarantee zero dark/white ringing fringes."""
    arr = np.asarray(im, dtype=np.float32) / 255.0
    rgb = arr[:, :, :3]
    a = arr[:, :, 3:4]
    premult = np.dstack([rgb * a, a])
    resized = np.empty((size[1], size[0], 4), dtype=np.float32)
    for ch in range(4):
        band = Image.fromarray(premult[:, :, ch], mode="F")
        resized[:, :, ch] = np.asarray(band.resize(size, Image.Resampling.LANCZOS), dtype=np.float32)
    ra = np.clip(resized[:, :, 3], 0.0, 1.0)
    out_rgb = np.zeros_like(resized[:, :, :3])
    nz = ra > 1e-4
    out_rgb[nz] = np.clip(resized[:, :, :3][nz] / ra[nz, None], 0.0, 1.0)
    rgba_u8 = np.dstack([
        np.round(out_rgb * 255.0).astype(np.uint8),
        np.round(ra * 255.0).astype(np.uint8),
    ])
    return Image.fromarray(rgba_u8, mode="RGBA")


def find_min_ink_split(ink_profile: np.ndarray, lo: int, hi: int) -> int:
    """Return index of minimum ink (centered in any flat zero-ink gap) within [lo, hi]."""
    seg = ink_profile[lo:hi]
    min_val = float(seg.min())
    if min_val <= 1e-6:
        zeros = np.where(seg <= 1e-6)[0]
        # Find the longest contiguous zero-ink gap in [lo, hi]
        splits = np.where(np.diff(zeros) > 1)[0] + 1
        runs = np.split(zeros, splits)
        longest = max(runs, key=len)
        return lo + int(round((longest[0] + longest[-1]) / 2.0))
    # Fallback: smooth slightly and take midpoint of minimum valley
    win = np.convolve(seg, np.ones(7) / 7.0, mode="same")
    return lo + int(np.argmin(win))


def extract_goddess_attack_pose(sheet_img: Image.Image) -> tuple[Image.Image, dict[str, int]]:
    """
    Extract the dynamic Attack Impact pose from a 2x4 Goddess Idle & Attack sheet:
      Row 0 (top): facing RIGHT -> [Idle, Move, Windup, Attack Slash]
      Row 1 (bot): facing LEFT  -> [Idle, Move, Windup, Attack Slash]
    Splits strictly along minimum-ink projection valleys (row gap, then col 2/3 gap in row 0).
    """
    rgb = np.asarray(sheet_img.convert("RGB"), dtype=np.float32)
    h, w, _ = rgb.shape
    bg = estimate_background_rgb(rgb)
    ink = (np.max(np.abs(rgb - bg[None, None, :]), axis=2) > 22.0).astype(np.float32)

    # Split row 0 vs row 1 near vertical middle (40%..60%)
    row_sum = ink.sum(axis=1)
    y_split = find_min_ink_split(row_sum, int(h * 0.40), int(h * 0.60))

    # Within top row (facing right), split col 2 vs col 3 near 67%..80% of width
    top_ink = ink[:y_split, :]
    col_sum = top_ink.sum(axis=0)
    x_split = find_min_ink_split(col_sum, int(w * 0.67), int(w * 0.80))

    cell = sheet_img.crop((x_split, 0, w, y_split))
    return cell, {"x_split": x_split, "y_split": y_split, "cell_w": w - x_split, "cell_h": y_split}


def save_webp(rgba: Image.Image, out_path: Path, quality: int = 80, method: int = 6) -> int:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = out_path.with_suffix(".webp.tmp")
    rgba.save(tmp_path, format="WEBP", quality=quality, method=method)
    os.replace(tmp_path, out_path)
    return out_path.stat().st_size


def process_one_job(args: tuple[dict[str, str], Path, Path, int, int]) -> dict[str, Any]:
    item, raw_dir, out_dir, quality, method = args
    raw_path = raw_dir / item["raw_name"]
    out_path = out_dir / item["out_name"]
    im = Image.open(raw_path)

    if item["category"] == "goddess":
        cell, split_info = extract_goddess_attack_pose(im)
        rgba = remove_white_bg_floodfill(cell)
        max_dim = 448
        final_im, crop_info = crop_and_resize_rgba(rgba, max_dim=max_dim, pad_frac=0.03, min_pad=6)
        extra = {"split": split_info}
    else:
        rgba = remove_white_bg_floodfill(im)
        max_dim = 448 if item["category"] == "signature_unit" else 384
        final_im, crop_info = crop_and_resize_rgba(rgba, max_dim=max_dim, pad_frac=0.03, min_pad=6)
        extra = {}

    fsize = save_webp(final_im, out_path, quality=quality, method=method)
    # Border transparency sanity check
    a_arr = np.asarray(final_im.getchannel("A"))
    border_a = np.concatenate([a_arr[0, :], a_arr[-1, :], a_arr[:, 0], a_arr[:, -1]])
    opaque_border_pct = float(np.mean(border_a > 128) * 100.0)
    opaque_total_pct = float(np.mean(a_arr > 128) * 100.0)
    return {
        "out_name": item["out_name"],
        "entity_id": item["entity_id"],
        "category": item["category"],
        "bytes": fsize,
        "final_size": crop_info["final_size"],
        "opaque_total_pct": round(opaque_total_pct, 1),
        "opaque_border_pct": round(opaque_border_pct, 1),
        **extra,
    }


def generate_sprite_index(manifest: dict[str, Any], out_dir: Path, repo: Path) -> dict[str, Any]:
    """Generate `public/data/sprite_index.json` matching `SpriteIndex` in `src/core/types.ts`."""
    sprites: dict[str, dict[str, Any]] = {}
    missing: list[str] = []

    def _rel(fname: str) -> str:
        full = out_dir / fname
        if not full.exists():
            missing.append(fname)
            raise FileNotFoundError(f"Missing expected sprite: {full}")
        return f"assets/sprites/{fname}"

    for eid, entry in manifest["entities"].items():
        if entry["category"] == "goddess":
            gid = entry["faction"].lower()
            idle_fn = f"goddess_{gid}_human.webp"
            atk_fn = f"goddess_{gid}_human_atk.webp"
            hyper_idle_fn = f"goddess_{gid}_hyper.webp"
            hyper_atk_fn = f"goddess_{gid}_hyper_atk.webp"
            cutin_fn = f"cutin_{gid}.webp"
            with Image.open(out_dir / idle_fn) as im:
                iw, ih = im.size
            sprites[eid] = {
                "idle": _rel(idle_fn),
                "attack": _rel(atk_fn),
                "reaction": None,
                "hyperscaleIdle": _rel(hyper_idle_fn),
                "hyperscaleAttack": _rel(hyper_atk_fn),
                "hyperscaleCutin": _rel(cutin_fn),
                "width": iw,
                "height": ih,
            }
        else:
            idle_fn = f"{eid}.webp"
            atk_fn = f"atk_{eid}.webp"
            rct_fn = f"rct_{eid}.webp"
            with Image.open(out_dir / idle_fn) as im:
                iw, ih = im.size
            sprites[eid] = {
                "idle": _rel(idle_fn),
                "attack": _rel(atk_fn),
                "reaction": _rel(rct_fn),
                "width": iw,
                "height": ih,
            }

    index = {
        "schema_version": "1.0.0",
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "sprites": sprites,
    }
    out_json = repo / "public/data/sprite_index.json"
    out_json.write_text(json.dumps(index, indent=2) + "\n", encoding="utf-8")
    return index


def main() -> int:
    ap = argparse.ArgumentParser(description="Extract and optimize Nasdaqia Tactics sprites.")
    ap.add_argument("--repo", type=Path, default=DEFAULT_REPO)
    ap.add_argument("--zip", dest="zip_path", type=Path, default=DEFAULT_ZIP)
    ap.add_argument("--raw-dir", type=Path, default=DEFAULT_RAW_DIR)
    ap.add_argument("--quality", type=int, default=80)
    ap.add_argument("--method", type=int, default=6)
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--skip-download", action="store_true")
    ap.add_argument("--resume", action="store_true")
    ap.add_argument("--verify-only", action="store_true")
    ap.add_argument("--report", type=Path, default=None)
    args = ap.parse_args()

    out_dir = args.repo / "public/assets/sprites"
    manifest = load_manifest(args.repo)

    if args.verify_only:
        idx_path = args.repo / "public/data/sprite_index.json"
        idx = json.loads(idx_path.read_text(encoding="utf-8"))
        assert len(idx["sprites"]) == len(manifest["entities"]) == 141
        total_bytes = sum(p.stat().st_size for p in out_dir.glob("*.webp"))
        print(f"Verified 141/141 entities, {len(list(out_dir.glob('*.webp')))} WebPs, {total_bytes / (1024*1024):.2f} MB")
        return 0

    t0 = time.time()
    print(f"[1/4] Extracting pre-cleaned WebPs from {args.zip_path.name}...")
    zip_names = extract_zip_assets(args.zip_path, out_dir)
    print(f"      Extracted {len(zip_names)} WebPs into {out_dir}")

    plan = build_download_plan(manifest, zip_names)
    print(f"[2/4] Remaining manifest assets to download/process: {len(plan)}")
    if not args.skip_download:
        ok, cached, failures = download_missing_raw(plan, args.raw_dir, max_workers=args.workers)
        print(f"      Downloads: ok={ok}, cached={cached}, fail={len(failures)}")
        if failures:
            for fl in failures[:10]:
                print("      FAIL:", fl, file=sys.stderr)
            return 1
    else:
        missing_raw = [p["raw_name"] for p in plan if not (args.raw_dir / p["raw_name"]).exists()]
        if missing_raw:
            print(f"Missing {len(missing_raw)} raw files in {args.raw_dir}: {missing_raw[:10]}", file=sys.stderr)
            return 1

    to_process: list[dict[str, str]] = []
    skipped_results: list[dict[str, Any]] = []
    if args.resume:
        for item in plan:
            p = out_dir / item["out_name"]
            if p.exists() and p.stat().st_size > 1000:
                try:
                    with Image.open(p) as im:
                        im.load()
                        a_arr = np.asarray(im.convert("RGBA").getchannel("A"))
                        border_a = np.concatenate([a_arr[0, :], a_arr[-1, :], a_arr[:, 0], a_arr[:, -1]])
                        skipped_results.append({
                            "out_name": item["out_name"],
                            "entity_id": item["entity_id"],
                            "category": item["category"],
                            "bytes": p.stat().st_size,
                            "final_size": list(im.size),
                            "opaque_total_pct": round(float(np.mean(a_arr > 128) * 100.0), 1),
                            "opaque_border_pct": round(float(np.mean(border_a > 128) * 100.0), 1),
                        })
                        continue
                except Exception:
                    pass
            to_process.append(item)
    else:
        to_process = plan

    print(f"[3/4] Cleaning & encoding {len(to_process)} raw JPEGs to WebP (resumed {len(skipped_results)}, q={args.quality}, m={args.method})...")
    job_args = [(item, args.raw_dir, out_dir, args.quality, args.method) for item in to_process]
    results: list[dict[str, Any]] = list(skipped_results)
    done = 0
    with ThreadPoolExecutor(max_workers=min(args.workers, os.cpu_count() or 4)) as pool:
        for res in pool.map(process_one_job, job_args):
            results.append(res)
            done += 1
            if done % 20 == 0 or done == len(job_args):
                print(f"      Processed {done}/{len(job_args)} ({time.time() - t0:.1f}s)", flush=True)

    suspects = [
        r for r in results
        if r["opaque_total_pct"] > 82.0 or r["opaque_total_pct"] < 12.0 or r["opaque_border_pct"] > 25.0
    ]
    print(f"      Quality scan: {len(suspects)} suspects (opaque >82%, <12%, or border >25%)")
    for s in suspects[:20]:
        print("       ", s["out_name"], f"size={s['final_size']}", f"opaque={s['opaque_total_pct']}%", f"border={s['opaque_border_pct']}%")

    print("[4/4] Generating public/data/sprite_index.json...")
    index = generate_sprite_index(manifest, out_dir, args.repo)
    all_webps = sorted(out_dir.glob("*.webp"))
    total_bytes = sum(p.stat().st_size for p in all_webps)
    mb = total_bytes / (1024 * 1024)
    print(
        f"DONE in {time.time() - t0:.1f}s | entities={len(index['sprites'])}/141 | "
        f"files={len(all_webps)} WebPs | total={mb:.2f} MB"
    )
    if args.report:
        args.report.parent.mkdir(parents=True, exist_ok=True)
        args.report.write_text(
            json.dumps(
                {
                    "total_entities": len(index["sprites"]),
                    "total_files": len(all_webps),
                    "total_bytes": total_bytes,
                    "total_mb": round(mb, 3),
                    "zip_extracted": len(zip_names),
                    "processed_count": len(results),
                    "suspects": suspects,
                    "goddess_results": [r for r in results if r["category"] == "goddess"],
                },
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
