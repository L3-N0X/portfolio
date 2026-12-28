import { COMMITS } from "../content.ts";

/** Record geometry, in world units. */
export const R = { edge: 6, outer: 5.74, inner: 2.62, label: 1.92, hole: 0.09 };
export const TEX_W = 2048;
export const TEX_H = 1024;

export type Band = { id: string; r0: number; r1: number; mid: number; width: number; peak: number };
export type Side = { bands: Band[]; heights: Float32Array };

const TAU = Math.PI * 2;
const GAP = 0.075;
/** Share of a lap that stays flat at the start and end of a track. */
const SEAM = 0.025;

/**
 * Turns commit counts into a height map of the record surface.
 * x: one lap, first commit to latest. y: radius. Each track is a GitHub
 * contribution graph bent into a ring, with one ridge per weekday.
 */
export function bakeSide(ids: string[]): Side {
  const totals = ids.map((id) => Math.pow(COMMITS[id].total, 0.55));
  const sum = totals.reduce((a, b) => a + b, 0);
  const usable = R.outer - R.inner - GAP * (ids.length - 1);
  const heights = new Float32Array(TEX_W * TEX_H);
  const bands: Band[] = [];
  let r1 = R.outer;

  ids.forEach((id, b) => {
    const width = (usable * totals[b]) / sum;
    const r0 = r1 - width;
    const { start, days } = COMMITS[id];
    const busiest = Math.max(...days);
    const firstDay = (new Date(start).getUTCDay() + 6) % 7;
    const weeks = Math.ceil((firstDay + days.length) / 7);

    // One smooth profile around the lap for each weekday.
    const rows = Array.from({ length: 7 }, () => new Float32Array(TEX_W));
    const step = (TEX_W * (1 - 2 * SEAM)) / weeks;
    const sigma = Math.max(step * 0.42, TEX_W * 0.0032);
    const reach = Math.ceil(sigma * 5);
    days.forEach((n, i) => {
      if (!n) return;
      const slot = firstDay + i;
      const at = TEX_W * SEAM + (Math.floor(slot / 7) + 0.5) * step;
      const amp = Math.sqrt(n / busiest);
      const row = rows[slot % 7];
      for (let x = Math.floor(at - reach); x <= at + reach; x++) {
        const d = (x - at) / sigma;
        const xi = (x + TEX_W) % TEX_W;
        row[xi] = Math.max(row[xi], 0) + amp * Math.exp(-0.5 * d * d);
      }
    });
    for (const row of rows) for (let x = 0; x < TEX_W; x++) row[x] = 1 - Math.exp(-row[x] * 1.25);

    const peak = width * 0.5;
    const y0 = Math.floor(((r0 - R.inner) / (R.outer - R.inner)) * (TEX_H - 1));
    const y1 = Math.ceil(((r1 - R.inner) / (R.outer - R.inner)) * (TEX_H - 1));
    for (let y = Math.max(0, y0); y <= Math.min(TEX_H - 1, y1); y++) {
      const r = R.inner + (y / (TEX_H - 1)) * (R.outer - R.inner);
      const v = 1 - (r - r0) / width; // Monday on the outside
      if (v < 0 || v > 1) continue;
      const fade = Math.min(1, Math.min(v, 1 - v) * 14);
      for (let d = 0; d < 7; d++) {
        const k = v * 7 - d - 0.5;
        const bump = Math.exp(-(k * k) / (2 * 0.32 * 0.32)) * fade * peak;
        if (bump < peak * 0.0001) continue;
        const row = rows[d];
        const o = y * TEX_W;
        for (let x = 0; x < TEX_W; x++) heights[o + x] += row[x] * bump;
      }
    }

    bands.push({ id, r0, r1, mid: r0 + width * (4 / 7), width, peak });
    r1 = r0 - GAP;
  });
  return { bands, heights };
}

/** Height, both slopes and the average height next door, as half floats for the GPU. */
export function bakeRelief(h: Float32Array, half: (v: number) => number) {
  const out = new Uint16Array(TEX_W * TEX_H * 4);
  const dy = (R.outer - R.inner) / (TEX_H - 1);
  const side = Math.round(0.05 / dy);
  for (let y = 0; y < TEX_H; y++) {
    const r = R.inner + y * dy, arc = (TAU * r) / TEX_W;
    const up = Math.min(TEX_H - 1, y + 1) * TEX_W, down = Math.max(0, y - 1) * TEX_W;
    const far = Math.min(TEX_H - 1, y + side) * TEX_W, near = Math.max(0, y - side) * TEX_W;
    for (let x = 0; x < TEX_W; x++) {
      const i = y * TEX_W + x;
      const n = (h[far + x] + h[near + x]) / 2;
      const l = h[y * TEX_W + ((x + TEX_W - 1) % TEX_W)], q = h[y * TEX_W + ((x + 1) % TEX_W)];
      if (!h[i] && !n && !l && !q && !h[up + x] && !h[down + x]) continue;
      out[i * 4] = half(h[i]);
      out[i * 4 + 1] = half((h[up + x] - h[down + x]) / (2 * dy));
      // The angle runs against the texture direction, so this slope flips.
      out[i * 4 + 2] = half((l - q) / (2 * arc));
      out[i * 4 + 3] = half(n);
    }
  }
  return out;
}

export function sampleHeight(h: Float32Array, u: number, r: number) {
  const y = ((r - R.inner) / (R.outer - R.inner)) * (TEX_H - 1);
  if (y < 0 || y >= TEX_H - 1) return 0;
  const x = (((u % 1) + 1) % 1) * TEX_W;
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const at = (a: number, b: number) => h[b * TEX_W + (a % TEX_W)];
  return (at(xi, yi) * (1 - fx) + at(xi + 1, yi) * fx) * (1 - fy) + (at(xi, yi + 1) * (1 - fx) + at(xi + 1, yi + 1) * fx) * fy;
}

/** What the needle is touching: the day and the number of commits on it. */
export function dayAt(id: string, u: number) {
  const { start, days } = COMMITS[id];
  const f = (((u % 1) + 1) % 1 - SEAM) / (1 - 2 * SEAM);
  const i = Math.max(0, Math.min(days.length - 1, Math.floor(f * days.length)));
  return { date: new Date(Date.parse(start) + i * 864e5), count: days[i], f: Math.max(0, Math.min(1, f)) };
}
export const lapFromTime = (f: number) => SEAM + f * (1 - 2 * SEAM);
