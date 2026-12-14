import { useEffect, useRef } from "react";
import { useTheme } from "@/lib/theme";
import { cn } from "@/lib/utils";

export type DitherArtworkVariant = "server-rack" | "network-grid";

interface DitherArtworkProps {
  variant?: DitherArtworkVariant;
  className?: string;
}

const BAYER_4X4: readonly (readonly number[])[] = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

const DARK_PALETTE = ["#151918", "#1C342D", "#29584A", "#74E3BE"] as const;
const LIGHT_PALETTE = ["#FFFFFF", "#E3EFEA", "#9AD2BF", "#0F766E"] as const;

const GRID_W = 196;
const GRID_H = 120;
const PIXEL_SCALE = 2;

function sampleServerRack(x: number, y: number): number {
  const nx = x / GRID_W;
  const ny = y / GRID_H;
  let value = 0.04 + (1 - ny) * 0.06;

  // Ambient soft falloff around the right-side rack cluster
  const glowDx = (nx - 0.72) * 1.4;
  const glowDy = (ny - 0.48) * 1.25;
  const glow = Math.max(0, 1 - Math.hypot(glowDx, glowDy) * 1.3);
  value += glow * 0.22;

  // Horizontal data-stream tracks flowing into the racks
  const streamRows = [18, 34, 52, 68, 86, 102];
  for (let i = 0; i < streamRows.length; i += 1) {
    const rowY = streamRows[i];
    if (Math.abs(y - rowY) <= 0.6 && x > 14 && x < 188) {
      const pulse = Math.sin(x * 0.14 + i * 1.7) * 0.5 + 0.5;
      const fadeIn = Math.min(1, x / 95);
      value = Math.max(value, 0.14 + pulse * 0.42 * fadeIn);
    }
  }

  // Three perspective server rack columns
  const racks = [
    { x0: 66, x1: 98, y0: 26, y1: 112, depth: 0.65 },
    { x0: 106, x1: 146, y0: 14, y1: 114, depth: 1.0 },
    { x0: 154, x1: 188, y0: 24, y1: 112, depth: 0.78 },
  ];

  for (let r = 0; r < racks.length; r += 1) {
    const rack = racks[r];
    if (x < rack.x0 || x > rack.x1 || y < rack.y0 || y > rack.y1) {
      continue;
    }

    const innerX = x - rack.x0;
    const width = rack.x1 - rack.x0;
    const isSideEdge = innerX <= 1 || innerX >= width - 1;
    const isTopEdge = y === rack.y0;

    if (isSideEdge || isTopEdge) {
      value = Math.max(value, 0.55 * rack.depth);
      continue;
    }

    // Blade unit chassis horizontal slots
    const localY = y - rack.y0 - 3;
    const slotPeriod = 10;
    const slotY = localY % slotPeriod;
    const slotIdx = Math.floor(localY / slotPeriod);

    if (slotY === 0 || slotY === 9) {
      value = 0.08;
      continue;
    }

    // Slight horizontal shading across blade face
    const shade = 0.24 + (innerX / width) * 0.26;
    value = Math.max(value, shade * rack.depth);

    // Ventilation perforations on right half of each blade
    if (slotY >= 3 && slotY <= 6 && innerX >= width * 0.48 && innerX <= width - 4) {
      if (innerX % 3 === 0) {
        value = Math.max(value, 0.14);
      } else {
        value = Math.max(value, 0.52 * rack.depth);
      }
    }

    // Status LED indicators on left side of each blade
    if (slotY === 4 && (innerX === 5 || innerX === 8)) {
      const lit = (slotIdx + r) % 3 !== 0 || innerX === 5;
      if (lit) {
        value = 0.96;
      }
    }
  }

  return Math.min(1, Math.max(0, value));
}

function sampleNetworkGrid(x: number, y: number): number {
  const nx = x / GRID_W;
  const ny = y / GRID_H;
  let value = 0.04;

  // Radial signal waves originating near right center
  const dist = Math.hypot((nx - 0.72) * 1.5, ny - 0.52);
  const wave = Math.sin(dist * 24) * 0.5 + 0.5;
  value += Math.max(0, 1 - dist * 1.35) * (0.14 + wave * 0.26);

  // Subtle isometric grid lines
  const isoA = (x + y * 1.6) % 24;
  const isoB = (x - y * 1.6 + 240) % 24;
  if (isoA < 1.2 || isoB < 1.2) {
    value = Math.max(value, 0.34 * Math.min(1, nx * 1.25));
  }

  // Highlighted server nodes on grid intersections
  const nodes = [
    [136, 32],
    [164, 52],
    [116, 60],
    [146, 76],
    [94, 44],
    [176, 84],
    [126, 94],
  ];
  for (const [cx, cy] of nodes) {
    const nd = Math.hypot(x - cx, y - cy);
    if (nd < 2.6) {
      value = 0.98;
    } else if (nd < 8) {
      value = Math.max(value, (1 - nd / 8) * 0.62);
    }
  }

  return Math.min(1, Math.max(0, value));
}

function renderDithered(canvas: HTMLCanvasElement, variant: DitherArtworkVariant, isDark: boolean) {
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return;
  }

  canvas.width = GRID_W * PIXEL_SCALE;
  canvas.height = GRID_H * PIXEL_SCALE;
  const palette = isDark ? DARK_PALETTE : LIGHT_PALETTE;
  const sampler = variant === "network-grid" ? sampleNetworkGrid : sampleServerRack;
  const levels = palette.length - 1;

  for (let y = 0; y < GRID_H; y += 1) {
    const row = BAYER_4X4[y & 3];
    for (let x = 0; x < GRID_W; x += 1) {
      const intensity = sampler(x, y);
      const threshold = (row[x & 3] / 16 - 0.5) * 0.32;
      const quantized = Math.round(Math.min(1, Math.max(0, intensity + threshold)) * levels);
      ctx.fillStyle = palette[quantized];
      ctx.fillRect(x * PIXEL_SCALE, y * PIXEL_SCALE, PIXEL_SCALE, PIXEL_SCALE);
    }
  }
}

export function DitherArtwork({ variant = "server-rack", className }: DitherArtworkProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { resolvedTheme } = useTheme();

  useEffect(() => {
    if (!canvasRef.current) {
      return;
    }
    renderDithered(canvasRef.current, variant, resolvedTheme === "dark");
  }, [variant, resolvedTheme]);

  return (
    <div
      aria-hidden="true"
      className={cn("pointer-events-none select-none overflow-hidden", className)}
      style={{
        maskImage:
          "linear-gradient(to left, rgba(0,0,0,0.95) 35%, rgba(0,0,0,0.45) 68%, transparent 100%)",
        WebkitMaskImage:
          "linear-gradient(to left, rgba(0,0,0,0.95) 35%, rgba(0,0,0,0.45) 68%, transparent 100%)",
      }}
    >
      <canvas
        ref={canvasRef}
        className="h-full w-full object-cover"
        style={{ imageRendering: "pixelated" }}
      />
    </div>
  );
}
