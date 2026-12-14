import { useEffect, useRef } from "react";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

export type DitherArtworkVariant = "server-rack" | "network-grid";
export type DitherArtworkMask = "fade-left" | "fade-bottom" | "none";

interface DitherArtworkProps {
  variant?: DitherArtworkVariant;
  mask?: DitherArtworkMask;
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

  const tones = isDark ? DARK_TONES : LIGHT_TONES;
  const sampler = variant === "network-grid" ? sampleNetworkGrid : sampleServerRack;
  const cols = Math.ceil(cssW / PIXEL_CSS);
  const rows = Math.ceil(cssH / PIXEL_CSS);
  const minThreshold = isDark ? 0.06 : 0.16;

  for (let row = 0; row < rows; row += 1) {
    const bayerRow = BAYER_4X4[row & 3];
    const v = (row + 0.5) / rows;
    for (let col = 0; col < cols; col += 1) {
      const u = (col + 0.5) / cols;
      const raw = sampler(u, v, edgeFade);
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
  className,
}: DitherArtworkProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { resolvedTheme } = useTheme();
  const edgeFade = mask === "fade-left";

  useEffect(() => {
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
    mask === "fade-left"
      ? "linear-gradient(to left, rgba(0,0,0,0.94) 34%, rgba(0,0,0,0.45) 68%, transparent 100%)"
      : mask === "fade-bottom"
        ? "linear-gradient(to top, rgba(0,0,0,0.38) 0%, rgba(0,0,0,0.94) 48%, rgba(0,0,0,0.94) 100%)"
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
