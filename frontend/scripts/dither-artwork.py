#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow", "numpy"]
# ///

from __future__ import annotations

import argparse
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

RGB = tuple[int, int, int]

PALETTES: dict[str, dict[str, list[RGB]]] = {
    "auth": {
        "light": [
            (27, 86, 69),     # #1B5645
            (74, 138, 119),   # #4A8A77
            (160, 205, 192),  # #A0CDC0
            (240, 246, 244),  # #F0F6F4
        ],
        "dark": [
            (14, 20, 18),     # #0E1412
            (24, 48, 41),     # #183029
            (62, 125, 106),   # #3E7D6A
            (154, 229, 204),  # #9AE5CC
        ],
    },
    "card": {
        "light": [
            (59, 123, 104),   # #3B7B68
            (178, 212, 200),  # #B2D4C8
            (234, 243, 239),  # #EAF3EF
            (255, 255, 255),  # #FFFFFF
        ],
        "dark": [
            (17, 21, 20),     # #111514
            (24, 44, 38),     # #182C26
            (47, 99, 84),     # #2F6354
            (121, 206, 178),  # #79CEB2
        ],
    },
    "footer": {
        "light": [
            (98, 147, 130),   # #629382
            (149, 187, 176),  # #95BBB0
            (199, 219, 211),  # #C7DBD3
            (242, 244, 242),  # #F2F4F2
        ],
        "dark": [
            (14, 17, 16),     # #0E1110
            (20, 38, 32),     # #142620
            (32, 68, 56),     # #204438
            (54, 109, 91),    # #366D5B
        ],
    },
}

BAYER_4X4 = np.array(
    [
        [0, 8, 2, 10],
        [12, 4, 14, 6],
        [3, 11, 1, 9],
        [15, 7, 13, 5],
    ],
    dtype=np.float32,
)

BAYER_8X8 = np.array(
    [
        [0, 32, 8, 40, 2, 34, 10, 42],
        [48, 16, 56, 24, 50, 18, 58, 26],
        [12, 44, 4, 36, 14, 46, 6, 38],
        [60, 28, 52, 20, 62, 30, 54, 22],
        [3, 35, 11, 43, 1, 33, 9, 41],
        [51, 19, 59, 27, 49, 17, 57, 25],
        [15, 47, 7, 39, 13, 45, 5, 37],
        [63, 31, 55, 23, 61, 29, 53, 21],
    ],
    dtype=np.float32,
)


@dataclass(frozen=True)
class PresetConfig:
    width: int | None
    height: int | None
    palette: str
    pixel_size: int
    bayer: int
    contrast: float
    gamma: float
    invert_dark: bool | None
    black_point: float = 0.0
    white_point: float = 1.0
    contrast_dark: float | None = None
    gamma_dark: float | None = None


PRESETS: dict[str, PresetConfig] = {
    "landing-hero": PresetConfig(
        width=1100,
        height=1320,
        palette="auth",
        pixel_size=2,
        bayer=8,
        contrast=1.18,
        gamma=0.95,
        invert_dark=False,
    ),
    "landing-cta": PresetConfig(
        width=1440,
        height=680,
        palette="card",
        pixel_size=2,
        bayer=8,
        contrast=1.15,
        gamma=1.0,
        invert_dark=True,
    ),
    "auth-gateway": PresetConfig(
        width=1100,
        height=1466,
        palette="auth",
        pixel_size=2,
        bayer=8,
        contrast=1.22,
        gamma=1.05,
        invert_dark=False,
        contrast_dark=1.22,
        gamma_dark=1.12,
    ),
    "docs-banner": PresetConfig(
        width=1360,
        height=582,
        palette="auth",
        pixel_size=2,
        bayer=8,
        contrast=1.22,
        gamma=1.40,
        invert_dark=False,
        black_point=0.08,
        white_point=1.00,
        contrast_dark=1.12,
        gamma_dark=2.05,
    ),
    "footer-dither": PresetConfig(
        width=1920,
        height=822,
        palette="footer",
        pixel_size=2,
        bayer=8,
        contrast=1.22,
        gamma=1.15,
        invert_dark=False,
        black_point=0.36,
        white_point=0.97,
        contrast_dark=1.22,
        gamma_dark=1.32,
    ),
    "hero-overview": PresetConfig(
        width=1280,
        height=720,
        palette="card",
        pixel_size=2,
        bayer=8,
        contrast=1.22,
        gamma=1.12,
        invert_dark=True,
        contrast_dark=1.22,
        gamma_dark=0.78,
    ),
    "hero-support": PresetConfig(
        width=1280,
        height=720,
        palette="card",
        pixel_size=2,
        bayer=8,
        contrast=1.24,
        gamma=1.22,
        invert_dark=True,
        black_point=0.06,
        white_point=0.93,
        contrast_dark=1.24,
        gamma_dark=0.68,
    ),
    "custom": PresetConfig(
        width=None,
        height=None,
        palette="auth",
        pixel_size=2,
        bayer=8,
        contrast=1.15,
        gamma=1.0,
        invert_dark=None,
    ),
}


def resolve_dimensions(
    src_w: int,
    src_h: int,
    target_w: int | None,
    target_h: int | None,
) -> tuple[int, int]:
    if target_w is not None and target_h is not None:
        return target_w, target_h
    if target_w is not None:
        return target_w, max(1, round(src_h * (target_w / src_w)))
    if target_h is not None:
        return max(1, round(src_w * (target_h / src_h))), target_h

    max_edge = 1440
    if max(src_w, src_h) <= max_edge:
        return src_w, src_h
    scale = max_edge / max(src_w, src_h)
    return max(1, round(src_w * scale)), max(1, round(src_h * scale))


def apply_bayer_dither(
    lum: np.ndarray,
    palette: list[RGB],
    bayer_size: int,
    pixel_size: int,
    target_w: int,
    target_h: int,
) -> Image.Image:
    matrix = BAYER_4X4 if bayer_size == 4 else BAYER_8X8
    n = matrix.shape[0]
    gh, gw = lum.shape

    tile_y = (gh + n - 1) // n
    tile_x = (gw + n - 1) // n
    tiled = np.tile(matrix, (tile_y, tile_x))[:gh, :gw]
    threshold = (tiled + 0.5) / float(n * n)

    levels = len(palette)
    scaled = np.clip(lum, 0.0, 1.0) * float(levels - 1)
    low = np.floor(scaled).astype(np.int32)
    frac = scaled - low
    idx = np.clip(low + (frac > threshold).astype(np.int32), 0, levels - 1)

    lut = np.array(palette, dtype=np.uint8)
    rgb = lut[idx]

    small_img = Image.fromarray(rgb, mode="RGB")
    if pixel_size == 1 and (gw, gh) == (target_w, target_h):
        return small_img

    up_w = gw * pixel_size
    up_h = gh * pixel_size
    upscaled = small_img.resize((up_w, up_h), resample=Image.Resampling.NEAREST)
    if (up_w, up_h) == (target_w, target_h):
        return upscaled
    return upscaled.crop((0, 0, target_w, target_h))


def save_lossless_webp(img: Image.Image, out_path: Path) -> tuple[int, int, float]:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    img.save(out_path, format="WEBP", lossless=True, method=6, quality=100)
    size_kb = out_path.stat().st_size / 1024.0
    unique_colors = len(np.unique(np.array(img).reshape(-1, 3), axis=0))
    return img.width, img.height, size_kb if unique_colors > 0 else 0.0


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Generate HostPanel lossless 4-color Bayer-dithered Light & Dark WebP assets."
    )
    parser.add_argument("--input", required=True, help="Path to source raster image")
    parser.add_argument("--name", required=True, help="Base filename (produces <name>-light.webp and <name>-dark.webp)")
    parser.add_argument(
        "--preset",
        choices=sorted(PRESETS.keys()),
        default="custom",
        help="Preset geometry, palette, and tone profile",
    )
    parser.add_argument("--palette", choices=sorted(PALETTES.keys()), default=None, help="Override palette")
    parser.add_argument("--width", type=int, default=None, help="Override output width in px")
    parser.add_argument("--height", type=int, default=None, help="Override output height in px")
    parser.add_argument("--pixel-size", type=int, default=None, help="Dither block size in px (default: 2)")
    parser.add_argument("--bayer", type=int, choices=[4, 8], default=None, help="Bayer matrix size (4 or 8)")
    parser.add_argument("--contrast", type=float, default=None, help="Linear contrast multiplier around 0.5")
    parser.add_argument("--gamma", type=float, default=None, help="Gamma exponent before dithering")
    parser.add_argument("--contrast-dark", type=float, default=None, help="Optional linear contrast override for dark mode")
    parser.add_argument("--gamma-dark", type=float, default=None, help="Optional gamma override for dark mode")
    parser.add_argument("--black-point", type=float, default=None, help="Input black point [0.0..1.0)")
    parser.add_argument("--white-point", type=float, default=None, help="Input white point (black_point..1.0]")
    parser.add_argument(
        "--invert-dark",
        action=argparse.BooleanOptionalAction,
        default=None,
        help="Invert luminance for the dark variant (auto-detected for custom preset if omitted)",
    )
    parser.add_argument("--out-dir", default="frontend/public/assets", help="Output directory")
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    preset = PRESETS[args.preset]

    palette_name = args.palette or preset.palette
    pixel_size = args.pixel_size if args.pixel_size is not None else preset.pixel_size
    bayer_size = args.bayer if args.bayer is not None else preset.bayer
    contrast = args.contrast if args.contrast is not None else preset.contrast
    gamma = args.gamma if args.gamma is not None else preset.gamma
    contrast_dark = args.contrast_dark if args.contrast_dark is not None else preset.contrast_dark
    gamma_dark = args.gamma_dark if args.gamma_dark is not None else preset.gamma_dark
    black_point = args.black_point if args.black_point is not None else preset.black_point
    white_point = args.white_point if args.white_point is not None else preset.white_point

    if pixel_size < 1:
        raise ValueError("--pixel-size must be >= 1")
    if not (0.0 <= black_point < white_point <= 1.0):
        raise ValueError("Require 0.0 <= black_point < white_point <= 1.0")

    input_path = Path(args.input)
    if not input_path.is_file():
        raise FileNotFoundError(f"Input image not found: {input_path}")

    with Image.open(input_path) as raw_img:
        gray = ImageOps.exif_transpose(raw_img).convert("L")
        target_w, target_h = resolve_dimensions(
            gray.width,
            gray.height,
            args.width if args.width is not None else preset.width,
            args.height if args.height is not None else preset.height,
        )
        fitted = ImageOps.fit(
            gray,
            (target_w, target_h),
            method=Image.Resampling.LANCZOS,
            centering=(0.5, 0.5),
        )

    grid_w = max(1, (target_w + pixel_size - 1) // pixel_size)
    grid_h = max(1, (target_h + pixel_size - 1) // pixel_size)
    downsampled = fitted.resize((grid_w, grid_h), resample=Image.Resampling.LANCZOS)

    lum = np.asarray(downsampled, dtype=np.float32) / 255.0

    if args.invert_dark is not None:
        invert_dark = args.invert_dark
    elif preset.invert_dark is not None:
        invert_dark = preset.invert_dark
    else:
        border = np.concatenate([lum[0, :], lum[-1, :], lum[:, 0], lum[:, -1]])
        invert_dark = float(np.median(border)) > (160.0 / 255.0)

    if black_point > 0.0 or white_point < 1.0:
        lum = np.clip((lum - black_point) / max(1e-6, white_point - black_point), 0.0, 1.0)

    lum_adj = np.clip((lum - 0.5) * contrast + 0.5, 0.0, 1.0)
    if gamma != 1.0:
        lum_adj = np.power(lum_adj, gamma)

    c_dark = contrast if contrast_dark is None else contrast_dark
    lum_d_base = np.clip((lum - 0.5) * c_dark + 0.5, 0.0, 1.0)
    if invert_dark:
        if gamma_dark is None:
            lum_dark = 1.0 - (np.power(lum_d_base, gamma) if gamma != 1.0 else lum_d_base)
        else:
            lum_dark = np.power(1.0 - lum_d_base, gamma_dark)
    else:
        g_dark = gamma if gamma_dark is None else gamma_dark
        lum_dark = np.power(lum_d_base, g_dark) if g_dark != 1.0 else lum_d_base

    out_dir = Path(args.out_dir)
    light_img = apply_bayer_dither(
        lum_adj, PALETTES[palette_name]["light"], bayer_size, pixel_size, target_w, target_h
    )
    dark_img = apply_bayer_dither(
        lum_dark, PALETTES[palette_name]["dark"], bayer_size, pixel_size, target_w, target_h
    )

    light_path = out_dir / f"{args.name}-light.webp"
    dark_path = out_dir / f"{args.name}-dark.webp"

    lw, lh, lkb = save_lossless_webp(light_img, light_path)
    dw, dh, dkb = save_lossless_webp(dark_img, dark_path)

    print(f"{light_path}: {lw}x{lh}, {lkb:.2f} KB (palette={palette_name}, bayer={bayer_size}, px={pixel_size})")
    print(f"{dark_path}: {dw}x{dh}, {dkb:.2f} KB (palette={palette_name}, bayer={bayer_size}, px={pixel_size}, invert={invert_dark})")


if __name__ == "__main__":
    main()
