import { useLayoutEffect, useRef } from "react";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

export type DitherArtworkVariant =
  | "server-rack"
  | "network-grid"
  | "docs-hero"
  | "footer-texture"
  | "support-beacon";
export type DitherArtworkMask = "fade-left" | "fade-bottom" | "fade-top" | "none";
export type DitherArtworkFadeMode = "left" | "top" | "none";

interface DitherArtworkProps {
  variant?: DitherArtworkVariant;
  mask?: DitherArtworkMask;
  fadeMode?: DitherArtworkFadeMode;
  className?: string;
}

const BAYER_4X4: readonly (readonly number[])[] = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

// Index 0 is intentionally omitted (transparent via clearRect).
const DARK_TONES = ["#1C342D", "#29584A", "#74E3BE"] as const;
const LIGHT_TONES = ["#DCECE5", "#8AC5B0", "#0F766E"] as const;

const SERVER_RACK_LIGHT = ["#1D4E42", "#2E6F5E", "#6AB39E", "#C9F7E8"] as const;
const SUPPORT_BEACON_DARK = ["#1C3D34", "#367A68", "#74E3BE"] as const;
const SUPPORT_BEACON_LIGHT = ["#1D5647", "#4C9984", "#B9EFE0"] as const;

const DOCS_HERO_DARK = ["#0B1210", "#183830", "#38836E", "#74E3BE"] as const;
const DOCS_HERO_LIGHT = ["#F2F4F2", "#C7E3DA", "#4C9984", "#236B58"] as const;

const FOOTER_DARK = ["#14231F", "#1D3831", "#284E44", "#376B5D"] as const;
const FOOTER_LIGHT = ["#DCE8E3", "#C1D7CD", "#93B8A9", "#659686"] as const;

const PIXEL_CSS = 2;

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

interface RackSpec {
  x0: number;
  x1: number;
  sideW: number;
  yTopLeft: number;
  yTopRight: number;
  yBottom: number;
  units: number;
  depth: number;
  ledSeed: number;
}

const RACKS: readonly RackSpec[] = [
  { x0: 0.24, x1: 0.42, sideW: 0.055, yTopLeft: 0.28, yTopRight: 0.24, yBottom: 0.96, units: 7, depth: 0.42, ledSeed: 1 },
  { x0: 0.46, x1: 0.69, sideW: 0.07, yTopLeft: 0.16, yTopRight: 0.11, yBottom: 0.98, units: 9, depth: 0.72, ledSeed: 4 },
  { x0: 0.72, x1: 0.98, sideW: 0.085, yTopLeft: 0.07, yTopRight: 0.02, yBottom: 1.0, units: 11, depth: 1.0, ledSeed: 7 },
];

function sampleServerRack(u: number, v: number, edgeFade: boolean): number {
  let intensity = 0;

  // Soft diagonal light beam sweeping from upper-right across the rack silhouettes
  const beamDist = Math.abs((u - 0.78) * 0.75 + (v - 0.25) * 0.55);
  intensity += Math.max(0, 1 - beamDist * 2.1) * 0.2;

  // Focal radial highlight on lower-right foreground rack core
  const focalDist = Math.hypot((u - 0.8) * 1.35, (v - 0.62) * 1.25);
  intensity += Math.max(0, 1 - focalDist * 2.2) * 0.26;

  // Perspective floor conduit lines converging toward right center
  if (v > 0.82) {
    const floorPhase = ((u - 0.2) * 14 + (v - 0.82) * 6) % 1;
    if (floorPhase > 0.82) {
      intensity = Math.max(intensity, 0.22 * smoothstep(0.22, 0.7, u));
    }
  }

  for (const rack of RACKS) {
    const frontLeft = rack.x0 + rack.sideW;
    const frontRight = rack.x1;

    // Angled left side wall (3D perspective)
    if (u >= rack.x0 && u < frontLeft) {
      const sideT = (u - rack.x0) / rack.sideW;
      const topEdge = rack.yTopLeft + (rack.yTopRight - rack.yTopLeft) * sideT * 0.35;
      if (v >= topEdge && v <= rack.yBottom) {
        const edgeBoost = sideT > 0.84 ? 0.18 : 0;
        const sideShade = (0.12 + sideT * 0.18 + edgeBoost) * rack.depth;
        intensity = Math.max(intensity, sideShade);
      }
      continue;
    }

    // Front blade bay face
    if (u >= frontLeft && u <= frontRight) {
      const faceT = (u - frontLeft) / (frontRight - frontLeft);
      const topEdge = rack.yTopRight + (1 - faceT) * (rack.yTopLeft - rack.yTopRight) * 0.65;
      if (v < topEdge || v > rack.yBottom) {
        continue;
      }

      const bezelEdge = faceT < 0.045 || faceT > 0.955 || Math.abs(v - topEdge) < 0.015;
      if (bezelEdge) {
        intensity = Math.max(intensity, 0.62 * rack.depth);
        continue;
      }

      const bodyV = (v - topEdge) / (rack.yBottom - topEdge);
      const unitFloat = bodyV * rack.units;
      const unitIdx = Math.floor(unitFloat);
      const unitLocal = unitFloat - unitIdx;

      // Chassis groove between 1U/2U blades
      if (unitLocal < 0.1 || unitLocal > 0.92) {
        intensity = Math.max(intensity, 0.04 * rack.depth);
        continue;
      }

      // Smooth front panel shading weighted toward right light source
      let bladeVal = (0.2 + faceT * 0.24 + (1 - bodyV) * 0.08) * rack.depth;

      // Fine vertical ventilation grille on right section
      if (unitLocal > 0.3 && unitLocal < 0.72 && faceT > 0.42 && faceT < 0.9) {
        const vent = Math.sin(faceT * 95) * 0.5 + 0.5;
        if (vent > 0.55) {
          bladeVal = Math.max(bladeVal, (0.36 + faceT * 0.24) * rack.depth);
        } else {
          bladeVal *= 0.65;
        }
      }

      // Subtle handle recess stripe
      if (unitLocal > 0.42 && unitLocal < 0.58 && faceT > 0.16 && faceT < 0.36) {
        bladeVal = Math.max(bladeVal, 0.48 * rack.depth);
      }

      // Crisp thin LED indicator dots on left side of each blade
      const ledRow = unitLocal > 0.42 && unitLocal < 0.56;
      if (ledRow && faceT > 0.075 && faceT < 0.125) {
        const isOn = (unitIdx + rack.ledSeed) % 3 !== 0;
        if (isOn) {
          bladeVal = 0.98 * rack.depth + 0.06;
        }
      }

      intensity = Math.max(intensity, bladeVal);
    }
  }

  if (!edgeFade) {
    return clamp01(intensity);
  }
  const leftFade = smoothstep(0.06, 0.46, u);
  const topFade = smoothstep(0.0, 0.09, v);
  const bottomFade = smoothstep(1.0, 0.9, v);
  return clamp01(intensity * leftFade * topFade * bottomFade);
}

function sampleNetworkGrid(u: number, v: number, edgeFade: boolean): number {
  let intensity = 0;
  const dist = Math.hypot((u - 0.76) * 1.45, v - 0.5);
  const wave = Math.sin(dist * 26) * 0.5 + 0.5;
  intensity += Math.max(0, 1 - dist * 1.4) * (0.1 + wave * 0.26);

  // Focal radial core highlight
  const coreDist = Math.hypot((u - 0.76) * 1.6, (v - 0.56) * 1.3);
  intensity += Math.max(0, 1 - coreDist * 2.4) * 0.24;

  const isoA = ((u * 12 + v * 7) % 1 + 1) % 1;
  const isoB = ((u * 12 - v * 7) % 1 + 1) % 1;
  if (isoA < 0.06 || isoB < 0.06) {
    intensity = Math.max(intensity, 0.36 * smoothstep(0.1, 0.65, u));
  }

  const nodes: readonly [number, number][] = [
    [0.68, 0.28],
    [0.84, 0.44],
    [0.58, 0.52],
    [0.74, 0.64],
    [0.48, 0.38],
    [0.9, 0.72],
  ];
  for (const [cx, cy] of nodes) {
    const nd = Math.hypot((u - cx) * 1.4, v - cy);
    if (nd < 0.03) {
      intensity = 0.98;
    } else if (nd < 0.09) {
      intensity = Math.max(intensity, (1 - nd / 0.09) * 0.6);
    }
  }

  if (!edgeFade) {
    return clamp01(intensity);
  }
  const leftFade = smoothstep(0.06, 0.42, u);
  const topFade = smoothstep(0.0, 0.08, v);
  const bottomFade = smoothstep(1.0, 0.92, v);
  return clamp01(intensity * leftFade * topFade * bottomFade);
}

function sampleDocsHero(u: number, v: number): number {
  // Rich base architectural matrix so every quadrant carries subtle texture.
  const gridX = ((u * 28) % 1 + 1) % 1;
  const gridY = ((v * 14) % 1 + 1) % 1;
  const fineLattice = gridX < 0.08 || gridY < 0.1 ? 0.16 : 0;
  let intensity = 0.09 + fineLattice;

  // Isometric diagonal topology arcs sweeping across the banner.
  const isoA = ((u * 10 + v * 6.5) % 1 + 1) % 1;
  const isoB = ((u * 10 - v * 6.5) % 1 + 1) % 1;
  if (isoA < 0.055 || isoB < 0.055) {
    intensity = Math.max(intensity, 0.34);
  }

  // Dual concentric signal waves anchored left-center and right-center.
  const d1 = Math.hypot((u - 0.28) * 1.9, v - 0.54);
  const d2 = Math.hypot((u - 0.78) * 1.75, v - 0.42);
  const w1 = Math.sin(d1 * 28) * 0.5 + 0.5;
  const w2 = Math.sin(d2 * 24) * 0.5 + 0.5;
  intensity += Math.max(0, 1 - d1 * 1.35) * (0.12 + w1 * 0.28);
  intensity += Math.max(0, 1 - d2 * 1.25) * (0.14 + w2 * 0.3);

  // Full-width isometric server rack bays across left, center, and right.
  const bays: readonly { x0: number; x1: number; sideW: number; yTop: number; units: number; depth: number; seed: number }[] = [
    { x0: 0.04, x1: 0.17, sideW: 0.032, yTop: 0.18, units: 7, depth: 0.62, seed: 2 },
    { x0: 0.19, x1: 0.33, sideW: 0.036, yTop: 0.09, units: 9, depth: 0.82, seed: 5 },
    { x0: 0.42, x1: 0.58, sideW: 0.04, yTop: 0.13, units: 8, depth: 0.74, seed: 3 },
    { x0: 0.63, x1: 0.79, sideW: 0.042, yTop: 0.06, units: 10, depth: 0.96, seed: 6 },
    { x0: 0.81, x1: 0.96, sideW: 0.038, yTop: 0.15, units: 8, depth: 0.86, seed: 1 },
  ];

  for (const bay of bays) {
    const frontLeft = bay.x0 + bay.sideW;
    if (u >= bay.x0 && u < frontLeft) {
      const sideT = (u - bay.x0) / bay.sideW;
      const top = bay.yTop + (1 - sideT) * 0.06;
      if (v >= top && v <= 0.98) {
        const edgeBoost = sideT > 0.8 ? 0.18 : 0;
        intensity = Math.max(intensity, (0.18 + sideT * 0.2 + edgeBoost) * bay.depth);
      }
      continue;
    }

    if (u >= frontLeft && u <= bay.x1) {
      const faceT = (u - frontLeft) / (bay.x1 - frontLeft);
      if (v < bay.yTop || v > 0.98) continue;

      if (faceT < 0.05 || faceT > 0.95 || v - bay.yTop < 0.022) {
        intensity = Math.max(intensity, 0.72 * bay.depth);
        continue;
      }

      const bodyV = (v - bay.yTop) / (0.98 - bay.yTop);
      const unitFloat = bodyV * bay.units;
      const unitIdx = Math.floor(unitFloat);
      const unitLocal = unitFloat - unitIdx;

      if (unitLocal < 0.1 || unitLocal > 0.9) {
        intensity = Math.max(intensity, 0.12 * bay.depth);
        continue;
      }

      let blade = (0.28 + faceT * 0.22 + (1 - bodyV) * 0.1) * bay.depth;
      if (unitLocal > 0.3 && unitLocal < 0.7 && faceT > 0.36 && faceT < 0.88) {
        const vent = Math.sin(faceT * 92) * 0.5 + 0.5;
        blade = vent > 0.5 ? Math.max(blade, (0.48 + faceT * 0.2) * bay.depth) : blade * 0.62;
      }
      if (unitLocal > 0.4 && unitLocal < 0.6 && faceT > 0.1 && faceT < 0.19) {
        if ((unitIdx + bay.seed) % 3 !== 0) {
          blade = 0.98;
        }
      }
      intensity = Math.max(intensity, blade);
    }
  }

  // Subtle horizontal bus links connecting rack bays.
  for (const busV of [0.34, 0.62, 0.84]) {
    if (Math.abs(v - busV) < 0.012) {
      const pulse = Math.sin(u * 38 + busV * 17) * 0.5 + 0.5;
      if (pulse > 0.45) {
        intensity = Math.max(intensity, 0.52);
      }
    }
  }

  return clamp01(intensity);
}

function sampleSupportBeacon(u: number, v: number): number {
  const cx = 0.76;
  const cy = 0.5;
  const dx = (u - cx) * 1.48;
  const dy = v - cy;
  const dist = Math.hypot(dx, dy);

  let intensity = 0.06;

  // Concentric radar / signal portal rings radiating from right focal core
  const ringFreq = Math.sin(dist * 34) * 0.5 + 0.5;
  const ringEnvelope = Math.max(0, 1 - dist * 1.15);
  intensity += ringEnvelope * (0.14 + Math.pow(ringFreq, 1.8) * 0.42);

  // Subtle optical reticle grid on the right half
  const gridX = ((u * 20) % 1 + 1) % 1;
  const gridY = ((v * 12) % 1 + 1) % 1;
  if (gridX < 0.055 || gridY < 0.075) {
    intensity = Math.max(intensity, 0.24 * smoothstep(0.18, 0.72, u));
  }

  // Three angled uplink telemetry beams with moving-style pulse dashes
  const angles = [-0.48, 0.0, 0.48];
  const angle = Math.atan2(dy, dx);
  for (const targetAngle of angles) {
    const delta = Math.abs(Math.sin(angle - targetAngle));
    if (dx < 0.06 && dist > 0.08 && dist < 0.92 && delta < 0.065) {
      const pulse = Math.sin(dist * 40) * 0.5 + 0.5;
      if (pulse > 0.35) {
        intensity = Math.max(intensity, 0.62 * (1 - dist * 0.65));
      }
    }
  }

  // Bright central beacon core
  if (dist < 0.07) {
    intensity = 0.98;
  } else if (dist < 0.16) {
    intensity = Math.max(intensity, (1 - (dist - 0.07) / 0.09) * 0.78);
  }

  return clamp01(intensity);
}

function sampleFooterTexture(u: number, v: number): number {
  // Domain-warped organic elevation field for layered topographic engraving.
  const warpX =
    u + Math.sin(v * 5.2 + u * 2.1) * 0.08 + Math.cos(v * 11.4 - u * 4.3) * 0.025;
  const warpY =
    v + Math.cos(u * 6.4 - v * 2.7) * 0.09 + Math.sin(u * 13.1 + v * 3.9) * 0.03;

  const ridgeA = Math.sin(warpX * 12.6 + warpY * 7.8) * 0.5 + 0.5;
  const ridgeB = Math.cos(warpX * 21.3 - warpY * 14.5 + 0.8) * 0.5 + 0.5;
  const ridgeC = Math.sin(Math.hypot(warpX - 0.5, warpY - 0.86) * 19.0) * 0.5 + 0.5;

  const elevation = ridgeA * 0.48 + ridgeB * 0.3 + ridgeC * 0.22;
  const terraced = Math.floor(elevation * 5) / 5;
  const contourFrac = (elevation * 7.5) % 1;
  const contourLine = contourFrac < 0.14 || contourFrac > 0.9 ? 0.36 : 0;

  let intensity = terraced * 0.42 + contourLine;

  // Fine architectural engraving: staggered server column ticks & horizontal bus traces.
  if (v > 0.34) {
    const colPhase = ((u * 26) % 1 + 1) % 1;
    const colIdx = Math.floor(u * 26);
    const colHeight = 0.42 + ((Math.sin(colIdx * 3.7) * 0.5 + 0.5) * 0.34);
    const inColumn = v > colHeight && (colPhase < 0.1 || (colPhase > 0.46 && colPhase < 0.51));
    if (inColumn) {
      const bayTick = ((v * 22 + (colIdx % 3) * 0.33) % 1 + 1) % 1;
      const archBoost = bayTick < 0.2 ? 0.34 : 0.18;
      intensity = Math.max(intensity, archBoost + terraced * 0.32);
    }

    const busFreq = Math.sin(v * 34 + Math.cos(u * 4.5) * 0.6) * 0.5 + 0.5;
    if (busFreq > 0.94 && ((u * 18) % 1) > 0.15) {
      intensity = Math.max(intensity, 0.46 * smoothstep(0.36, 0.86, v));
    }
  }

  // Top 40% fades seamlessly from 0 to full density in the bottom 60%.
  const topFade = smoothstep(0.02, 0.42, v);
  const lowerDepth = 0.58 + smoothstep(0.42, 0.98, v) * 0.42;
  return clamp01(intensity * topFade * lowerDepth);
}

function renderDithered(
  canvas: HTMLCanvasElement,
  variant: DitherArtworkVariant,
  isDark: boolean,
  edgeFade: boolean,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return;
  }

  const rect = canvas.getBoundingClientRect();
  const cssW = Math.max(1, Math.round(rect.width));
  const cssH = Math.max(1, Math.round(rect.height));
  const dpr = Math.min(2, window.devicePixelRatio || 1);

  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const cols = Math.ceil(cssW / PIXEL_CSS);
  const rows = Math.ceil(cssH / PIXEL_CSS);

  if (variant === "docs-hero") {
    const palette = isDark ? DOCS_HERO_DARK : DOCS_HERO_LIGHT;
    ctx.fillStyle = palette[0];
    ctx.fillRect(0, 0, cssW, cssH);

    for (let row = 0; row < rows; row += 1) {
      const bayerRow = BAYER_4X4[row & 3];
      const v = (row + 0.5) / rows;
      for (let col = 0; col < cols; col += 1) {
        const u = (col + 0.5) / cols;
        const raw = sampleDocsHero(u, v);
        const dither = (bayerRow[col & 3] / 16 - 0.5) * 0.26;
        const adjusted = clamp01(raw + dither);
        const level = Math.min(3, Math.floor(adjusted * 4));
        if (level <= 0) {
          continue;
        }
        ctx.fillStyle = palette[level];
        ctx.fillRect(col * PIXEL_CSS, row * PIXEL_CSS, PIXEL_CSS, PIXEL_CSS);
      }
    }
    return;
  }

  if (variant === "server-rack" && !isDark) {
    ctx.fillStyle = SERVER_RACK_LIGHT[0];
    ctx.fillRect(0, 0, cssW, cssH);

    for (let row = 0; row < rows; row += 1) {
      const bayerRow = BAYER_4X4[row & 3];
      const v = (row + 0.5) / rows;
      for (let col = 0; col < cols; col += 1) {
        const u = (col + 0.5) / cols;
        const raw = sampleServerRack(u, v, false);
        const dither = (bayerRow[col & 3] / 16 - 0.5) * 0.26;
        const adjusted = clamp01(raw + dither);
        const level = Math.min(3, Math.floor(adjusted * 4));
        if (level <= 0) {
          continue;
        }
        ctx.fillStyle = SERVER_RACK_LIGHT[level];
        ctx.fillRect(col * PIXEL_CSS, row * PIXEL_CSS, PIXEL_CSS, PIXEL_CSS);
      }
    }
    return;
  }

  if (variant === "support-beacon") {
    if (!isDark) {
      ctx.fillStyle = SUPPORT_BEACON_LIGHT[0];
      ctx.fillRect(0, 0, cssW, cssH);
      for (let row = 0; row < rows; row += 1) {
        const bayerRow = BAYER_4X4[row & 3];
        const v = (row + 0.5) / rows;
        for (let col = 0; col < cols; col += 1) {
          const u = (col + 0.5) / cols;
          const raw = sampleSupportBeacon(u, v);
          const dither = (bayerRow[col & 3] / 16 - 0.5) * 0.26;
          const adjusted = clamp01(raw + dither);
          const level = Math.min(2, Math.floor(adjusted * 3));
          if (level <= 0) {
            continue;
          }
          ctx.fillStyle = SUPPORT_BEACON_LIGHT[level];
          ctx.fillRect(col * PIXEL_CSS, row * PIXEL_CSS, PIXEL_CSS, PIXEL_CSS);
        }
      }
      return;
    }

    for (let row = 0; row < rows; row += 1) {
      const bayerRow = BAYER_4X4[row & 3];
      const v = (row + 0.5) / rows;
      for (let col = 0; col < cols; col += 1) {
        const u = (col + 0.5) / cols;
        const raw = sampleSupportBeacon(u, v);
        if (raw <= 0.08) {
          continue;
        }
        const dither = (bayerRow[col & 3] / 16 - 0.5) * 0.28;
        const adjusted = clamp01(raw + dither);
        const level = Math.floor(adjusted * 4);
        if (level <= 0) {
          continue;
        }
        ctx.fillStyle = SUPPORT_BEACON_DARK[Math.min(2, level - 1)];
        ctx.fillRect(col * PIXEL_CSS, row * PIXEL_CSS, PIXEL_CSS, PIXEL_CSS);
      }
    }
    return;
  }

  if (variant === "footer-texture") {
    const palette = isDark ? FOOTER_DARK : FOOTER_LIGHT;
    for (let row = 0; row < rows; row += 1) {
      const bayerRow = BAYER_4X4[row & 3];
      const v = (row + 0.5) / rows;
      for (let col = 0; col < cols; col += 1) {
        const u = (col + 0.5) / cols;
        const raw = sampleFooterTexture(u, v);
        if (raw <= 0.04) {
          continue;
        }
        const dither = (bayerRow[col & 3] / 16 - 0.5) * 0.22;
        const adjusted = clamp01(raw + dither);
        const level = Math.floor(adjusted * 5);
        if (level <= 0) {
          continue;
        }
        ctx.fillStyle = palette[Math.min(3, level - 1)];
        ctx.fillRect(col * PIXEL_CSS, row * PIXEL_CSS, PIXEL_CSS, PIXEL_CSS);
      }
    }
    return;
  }

  const tones = isDark ? DARK_TONES : LIGHT_TONES;
  const sampler =
    variant === "network-grid"
      ? (u: number, v: number) => sampleNetworkGrid(u, v, edgeFade)
      : (u: number, v: number) => sampleServerRack(u, v, edgeFade);
  const minThreshold = isDark ? 0.06 : 0.16;

  for (let row = 0; row < rows; row += 1) {
    const bayerRow = BAYER_4X4[row & 3];
    const v = (row + 0.5) / rows;
    for (let col = 0; col < cols; col += 1) {
      const u = (col + 0.5) / cols;
      const raw = sampler(u, v);
      if (raw <= minThreshold) {
        continue;
      }

      const dither = (bayerRow[col & 3] / 16 - 0.5) * 0.28;
      const adjusted = clamp01(raw + dither);

      // Quantize into 0 (transparent) .. 3 (brightest tone)
      const level = Math.floor(adjusted * 4);
      if (level <= 0) {
        continue;
      }

      ctx.fillStyle = tones[Math.min(2, level - 1)];
      ctx.fillRect(col * PIXEL_CSS, row * PIXEL_CSS, PIXEL_CSS, PIXEL_CSS);
    }
  }
}

export function DitherArtwork({
  variant = "server-rack",
  mask = "fade-left",
  fadeMode,
  className,
}: DitherArtworkProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { resolvedTheme } = useTheme();
  const effectiveMask: DitherArtworkMask = fadeMode
    ? fadeMode === "left"
      ? "fade-left"
      : fadeMode === "top"
        ? "fade-top"
        : "none"
    : mask;
  const edgeFade = effectiveMask === "fade-left";

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const draw = () => {
      renderDithered(canvas, variant, resolvedTheme === "dark", edgeFade);
    };

    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [variant, resolvedTheme, edgeFade]);

  const maskValue =
    effectiveMask === "fade-left"
      ? "linear-gradient(to left, rgba(0,0,0,0.96) 32%, rgba(0,0,0,0.56) 62%, transparent 98%)"
      : effectiveMask === "fade-bottom"
        ? "linear-gradient(to top, rgba(0,0,0,0.38) 0%, rgba(0,0,0,0.94) 48%, rgba(0,0,0,0.94) 100%)"
        : effectiveMask === "fade-top"
          ? "linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.03) 10%, rgba(0,0,0,0.18) 24%, rgba(0,0,0,0.52) 40%, rgba(0,0,0,0.88) 62%, rgba(0,0,0,1) 85%)"
          : undefined;

  return (
    <div
      aria-hidden="true"
      className={cn("pointer-events-none select-none overflow-hidden", className)}
      style={
        maskValue
          ? {
              maskImage: maskValue,
              WebkitMaskImage: maskValue,
            }
          : undefined
      }
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  );
}
