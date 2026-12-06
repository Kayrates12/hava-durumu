import * as THREE from 'three';
import {
  ELEVATION_MAX_METERS,
  GEO_BOUNDS,
  WORLD_DEPTH,
  WORLD_WIDTH,
  elevationToWorldY,
} from '../shared/geo';
import type { ProvinceGeo } from '../shared/types';

export interface TurkeyDemData {
  width: number;
  height: number;
  elevations: Float32Array; // meters, row 0 = North (latMax)
  provinceMask: Uint8Array; // 0 = sea/outside TR, 1..81 = province plate id
  demTexture: THREE.DataTexture; // R = normalized height [0..1], G = landMask (1=TR, 0=outside), B = waterMask
}

export interface TurkeyGeoAssets {
  dem: TurkeyDemData;
  provinces: ProvinceGeo[];
  provinceById: Map<number, ProvinceGeo>;
}

let cachedAssets: Promise<TurkeyGeoAssets> | null = null;

export function loadTurkeyGeoAssets(): Promise<TurkeyGeoAssets> {
  if (cachedAssets) return cachedAssets;

  cachedAssets = (async () => {
    const [binRes, provRes] = await Promise.all([
      fetch('/data/turkey-dem.bin'),
      fetch('/data/provinces.json'),
    ]);
    if (!binRes.ok) throw new Error('turkey-dem.bin yüklenemedi');
    if (!provRes.ok) throw new Error('provinces.json yüklenemedi');

    const buf = await binRes.arrayBuffer();
    const view = new DataView(buf);
    const width = view.getUint32(4, true);
    const height = view.getUint32(8, true);

    const count = width * height;
    const elevations = new Float32Array(buf, 16, count);
    const provinceMask = new Uint8Array(buf, 16 + count * 4, count);

    const provJson = (await provRes.json()) as { provinces: ProvinceGeo[] };
    const provinceById = new Map<number, ProvinceGeo>();
    for (const p of provJson.provinces) {
      provinceById.set(p.id, p);
    }

    // Build GPU RGBA texture (row 0 = South when flipY=false? Let's keep flipY=false with row 0 = North matching UV.y=0 at North if plane is rotated,
    // OR let's flip rows here so UV.y = 0 is South (latMin) and UV.y = 1 is North (latMax), matching lonLatToUV!)
    const texData = new Uint8Array(width * height * 4);
    for (let row = 0; row < height; row++) {
      // Source row 0 = North; target texture row 0 = South (so UV.v=0 is South, UV.v=1 is North with flipY=false)
      const srcRow = height - 1 - row;
      for (let col = 0; col < width; col++) {
        const srcIdx = srcRow * width + col;
        const dstIdx = (row * width + col) * 4;
        const elev = elevations[srcIdx];
        const provId = provinceMask[srcIdx];

        const normElev = Math.max(0, Math.min(1, elev / ELEVATION_MAX_METERS));
        const isTurkey = provId > 0 ? 255 : 0;
        const isSea = elev <= 1.2 ? 255 : 0;

        texData[dstIdx] = Math.round(normElev * 255);
        texData[dstIdx + 1] = isTurkey;
        texData[dstIdx + 2] = isSea;
        texData[dstIdx + 3] = provId;
      }
    }

    const demTexture = new THREE.DataTexture(texData, width, height, THREE.RGBAFormat);
    demTexture.minFilter = THREE.LinearFilter;
    demTexture.magFilter = THREE.LinearFilter;
    demTexture.wrapS = THREE.ClampToEdgeWrapping;
    demTexture.wrapT = THREE.ClampToEdgeWrapping;
    demTexture.flipY = false;
    demTexture.needsUpdate = true;

    return {
      dem: {
        width,
        height,
        elevations,
        provinceMask,
        demTexture,
      },
      provinces: provJson.provinces,
      provinceById,
    };
  })();

  return cachedAssets;
}

export function sampleDemElevation(
  dem: TurkeyDemData,
  lon: number,
  lat: number
): { meters: number; provinceId: number } {
  const u = Math.max(
    0,
    Math.min(1, (lon - GEO_BOUNDS.lonMin) / (GEO_BOUNDS.lonMax - GEO_BOUNDS.lonMin))
  );
  const vFromNorth = Math.max(
    0,
    Math.min(1, (GEO_BOUNDS.latMax - lat) / (GEO_BOUNDS.latMax - GEO_BOUNDS.latMin))
  );

  const fx = u * (dem.width - 1);
  const fy = vFromNorth * (dem.height - 1);
  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const x1 = Math.min(dem.width - 1, x0 + 1);
  const y1 = Math.min(dem.height - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;

  const e00 = dem.elevations[y0 * dem.width + x0];
  const e10 = dem.elevations[y0 * dem.width + x1];
  const e01 = dem.elevations[y1 * dem.width + x0];
  const e11 = dem.elevations[y1 * dem.width + x1];

  const meters = (e00 * (1 - tx) + e10 * tx) * (1 - ty) + (e01 * (1 - tx) + e11 * tx) * ty;
  const provinceId = dem.provinceMask[Math.round(fy) * dem.width + Math.round(fx)];
  return { meters, provinceId };
}

export function sampleDemWorldY(
  dem: TurkeyDemData,
  x: number,
  z: number,
  exaggeration = 1
): number {
  const u = x / WORLD_WIDTH + 0.5;
  const v = 0.5 - z / WORLD_DEPTH;
  const lon = GEO_BOUNDS.lonMin + u * (GEO_BOUNDS.lonMax - GEO_BOUNDS.lonMin);
  const lat = GEO_BOUNDS.latMin + v * (GEO_BOUNDS.latMax - GEO_BOUNDS.latMin);
  const { meters, provinceId } = sampleDemElevation(dem, lon, lat);
  const clamped = provinceId > 0 ? Math.max(0, meters) : meters;
  return elevationToWorldY(clamped) * exaggeration;
}
