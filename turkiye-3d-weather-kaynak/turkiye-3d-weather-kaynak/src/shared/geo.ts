export const GEO_BOUNDS = {
  lonMin: 25.4,
  lonMax: 45.2,
  latMin: 35.5,
  latMax: 42.4,
} as const;

// True aspect ratio at 39°N: (19.8 * cos(39°)) / 6.9 = 2.2305
export const WORLD_WIDTH = 44.6;
export const WORLD_DEPTH = 20.0;

// Elevation scale: 5137m (Ağrı Dağı) -> ~3.1 world units so relief is dramatic yet realistic
export const ELEVATION_MAX_METERS = 5200;
// Very smooth, low-profile relief so mountains are gentle and cities sit naturally. 5200m -> ~0.73 world units.
export const ELEVATION_WORLD_SCALE = 0.00014;

export function lonLatToWorld(lon: number, lat: number): [number, number] {
  const u = (lon - GEO_BOUNDS.lonMin) / (GEO_BOUNDS.lonMax - GEO_BOUNDS.lonMin);
  const v = (lat - GEO_BOUNDS.latMin) / (GEO_BOUNDS.latMax - GEO_BOUNDS.latMin);
  const x = (u - 0.5) * WORLD_WIDTH;
  // North (latMax) maps to -WORLD_DEPTH/2, South (latMin) maps to +WORLD_DEPTH/2
  const z = (0.5 - v) * WORLD_DEPTH;
  return [x, z];
}

export function lonLatToUV(lon: number, lat: number): [number, number] {
  const u = (lon - GEO_BOUNDS.lonMin) / (GEO_BOUNDS.lonMax - GEO_BOUNDS.lonMin);
  const v = (lat - GEO_BOUNDS.latMin) / (GEO_BOUNDS.latMax - GEO_BOUNDS.latMin);
  return [u, v];
}

export function worldToLonLat(x: number, z: number): [number, number] {
  const u = x / WORLD_WIDTH + 0.5;
  const v = 0.5 - z / WORLD_DEPTH;
  const lon = GEO_BOUNDS.lonMin + u * (GEO_BOUNDS.lonMax - GEO_BOUNDS.lonMin);
  const lat = GEO_BOUNDS.latMin + v * (GEO_BOUNDS.latMax - GEO_BOUNDS.latMin);
  return [lon, lat];
}

export function elevationToWorldY(meters: number): number {
  if (meters <= 0) return meters * 0.00012; // subtle bathymetry
  // Gentle non-linear boost for mid-elevations while keeping peaks prominent
  return meters * ELEVATION_WORLD_SCALE;
}

const BOSPHORUS_SEGMENTS: Array<[[number, number], [number, number]]> = [
  [[28.994, 40.995], [29.006, 41.028]],
  [[29.006, 41.028], [29.035, 41.047]],
  [[29.035, 41.047], [29.052, 41.076]],
  [[29.052, 41.076], [29.062, 41.108]],
  [[29.062, 41.108], [29.069, 41.135]],
  [[29.069, 41.135], [29.082, 41.178]],
  [[29.082, 41.178], [29.118, 41.228]],
];

function pointSegDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

export function isInBosphorus(lon: number, lat: number): boolean {
  if (lon < 28.94 || lon > 29.18 || lat < 40.98 || lat > 41.26) return false;
  const px = lon * 0.754;
  for (const [[ax, ay], [bx, by]] of BOSPHORUS_SEGMENTS) {
    if (pointSegDist(px, lat, ax * 0.754, ay, bx * 0.754, by) < 0.011) return true;
  }
  return false;
}
