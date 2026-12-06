export interface SnowScaleStop {
  cm: number;
  label: string;
  color: string;
}

export const SNOW_SCALE_STOPS: SnowScaleStop[] = [
  { cm: 0.2, label: '0,2', color: '#f8fafc' },
  { cm: 0.5, label: '0,5', color: '#e2edff' },
  { cm: 1, label: '1', color: '#c4dcff' },
  { cm: 2, label: '2', color: '#9bc2ff' },
  { cm: 3, label: '3', color: '#6ea5fc' },
  { cm: 5, label: '5', color: '#4583f7' },
  { cm: 10, label: '10', color: '#335ef0' },
  { cm: 15, label: '15', color: '#583ae8' },
  { cm: 20, label: '20', color: '#782ae6' },
  { cm: 30, label: '30', color: '#9c25df' },
  { cm: 40, label: '40', color: '#c41fce' },
  { cm: 60, label: '60', color: '#df1c9b' },
  { cm: 80, label: '80', color: '#ef1f5d' },
  { cm: 100, label: '100', color: '#f2382c' },
  { cm: 150, label: '150', color: '#d41616' },
  { cm: 200, label: '200', color: '#8f0a0a' },
];

export function encodeSnowDepthNorm(cm: number): number {
  const clamped = Math.max(0, Math.min(200, cm));
  return Math.log1p(clamped) / Math.log1p(200);
}

export function formatSnowCm(cm: number): string {
  const rounded = cm < 10 ? cm.toFixed(1) : cm < 50 ? cm.toFixed(1) : Math.round(cm).toString();
  return `${rounded.replace('.', ',')} cm`;
}

/**
 * Returns the badge pill background color matching the top snow depth color scale.
 */
export function snowDepthBadgeColor(cm: number): string {
  if (cm < 0.5) return '#3b82f6';
  if (cm < 1.5) return '#3b6ef5';
  if (cm < 3.0) return '#4b4ae8';
  if (cm < 10) return '#5639e6';
  if (cm < 20) return '#6f2ce3';
  if (cm < 40) return '#9c23dc';
  if (cm < 80) return '#d61d8e';
  if (cm < 120) return '#eb2742';
  return '#c81818';
}

/**
 * Elevation- and geography-aware snow depth scenario (cm) for Snow Preview mode.
 * Produces ~1.3–2.0 cm along Bosphorus coasts, ~3–5 cm on Istanbul hills (Ümraniye/Çekmeköy),
 * and deeper snowpacks (20–130+ cm) across Anatolian highlands and peaks.
 */
export function computePreviewSnowCm(lon: number, lat: number, elevMeters: number): number {
  const e = Math.max(0, elevMeters);
  const wave =
    Math.sin(lon * 4.3 + lat * 2.7) * 0.25 +
    Math.cos(lon * 7.1 - lat * 5.2) * 0.18;
  const latFactor = Math.max(0.75, 1 + (lat - 39.0) * 0.08);
  const eastFactor = Math.max(0.85, 1 + (lon - 31.0) * 0.025);
  const base = 0.85 + Math.pow(e / 75, 0.94) * 1.18;
  const val = Math.max(0.4, base * latFactor * eastFactor + wave);
  return Math.min(185, Number(val.toFixed(1)));
}
