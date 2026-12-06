import fs from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import { GEO_BOUNDS } from '../src/shared/geo.js';

interface GeoFeature {
  type: 'Feature';
  properties: { name: string };
  geometry: {
    type: 'Polygon' | 'MultiPolygon';
    coordinates: number[][][] | number[][][][];
  };
}

interface MgmProvinceRaw {
  il: string;
  ilPlaka: number;
  enlem: number;
  boylam: number;
  yukseklik: number;
  merkezId: number;
  sondurumIstNo: number;
  saatlikTahminIstNo: number;
  gunlukTahminIstNo: number;
}

export interface ProvinceRecord {
  id: number; // plate code 1..81
  code: string; // "01".."81"
  name: string;
  lat: number;
  lon: number;
  elevation: number;
  mgmMerkezId: number;
  mgmSondurumIstNo: number;
  mgmSaatlikIstNo: number;
  mgmGunlukIstNo: number;
  polygons: number[][][][]; // array of polygons, each polygon = array of rings, ring = [lon, lat][]
  bbox: [number, number, number, number]; // [minLon, minLat, maxLon, maxLat]
}

export interface DistrictRecord {
  id: number; // merkezId
  provinceId: number;
  provinceName: string;
  name: string;
  lat: number;
  lon: number;
  elevation: number;
}

const DEM_WIDTH = 560;
const DEM_HEIGHT = 256;
const TERRARIUM_ZOOM = 7;

function normalizeTurkishName(name: string): string {
  const map: Record<string, string> = {
    afyon: 'afyonkarahisar',
    icel: 'mersin',
    içel: 'mersin',
    kahramanmaras: 'kahramanmaraş',
    kmaras: 'kahramanmaraş',
    sanliurfa: 'şanlıurfa',
    tekirdag: 'tekirdağ',
    mugla: 'muğla',
    nigde: 'niğde',
    nevsehir: 'nevşehir',
    kirikkale: 'kırıkkale',
    kirklareli: 'kırklareli',
    kirsehir: 'kırşehir',
    kutahya: 'kütahya',
    gumushane: 'gümüşhane',
    elazig: 'elazığ',
    eskisehir: 'eskişehir',
    diyarbakir: 'diyarbakır',
    corum: 'çorum',
    cankiri: 'çankırı',
    canakkale: 'çanakkale',
    bingol: 'bingöl',
    bartin: 'bartın',
    balikesir: 'balıkesir',
    aydin: 'aydın',
    agri: 'ağrı',
    adiyaman: 'adıyaman',
    sirnak: 'şırnak',
    usak: 'uşak',
    duzce: 'düzce',
    igdir: 'ığdır',
    karabuk: 'karabük',
  };
  const lower = name
    .trim()
    .replace(/İ/g, 'i')
    .replace(/I/g, 'ı')
    .toLowerCase();
  return map[lower] ?? lower;
}

function pointInRing(lon: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    const intersect =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function pointInPolygon(lon: number, lat: number, rings: number[][][]): boolean {
  if (rings.length === 0 || !pointInRing(lon, lat, rings[0])) return false;
  for (let i = 1; i < rings.length; i++) {
    if (pointInRing(lon, lat, rings[i])) return false;
  }
  return true;
}

function lonLatToTilePixel(lon: number, lat: number, zoom: number) {
  const n = Math.pow(2, zoom);
  const xFloat = ((lon + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const yFloat =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const tx = Math.floor(xFloat);
  const ty = Math.floor(yFloat);
  const px = (xFloat - tx) * 256;
  const py = (yFloat - ty) * 256;
  return { tx, ty, px, py };
}

async function fetchTerrariumTile(z: number, x: number, y: number): Promise<PNG> {
  const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed tile ${z}/${x}/${y}: ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  return PNG.sync.read(buf);
}

function sampleTileBilinear(png: PNG, px: number, py: number): number {
  const x0 = Math.max(0, Math.min(255, Math.floor(px)));
  const y0 = Math.max(0, Math.min(255, Math.floor(py)));
  const x1 = Math.min(255, x0 + 1);
  const y1 = Math.min(255, y0 + 1);
  const fx = px - x0;
  const fy = py - y0;

  const elev = (x: number, y: number) => {
    const idx = (y * 256 + x) * 4;
    const r = png.data[idx];
    const g = png.data[idx + 1];
    const b = png.data[idx + 2];
    return r * 256 + g + b / 256 - 32768;
  };

  const e00 = elev(x0, y0);
  const e10 = elev(x1, y0);
  const e01 = elev(x0, y1);
  const e11 = elev(x1, y1);

  const e0 = e00 * (1 - fx) + e10 * fx;
  const e1 = e01 * (1 - fx) + e11 * fx;
  return e0 * (1 - fy) + e1 * fy;
}

async function main() {
  const root = process.cwd();
  const rawGeo = JSON.parse(
    await fs.readFile(path.join(root, 'scripts', 'raw-tr-cities.json'), 'utf8')
  ) as { features: GeoFeature[] };

  console.log('Fetching official 81 province metadata from MGM...');
  const mgmRes = await fetch('https://servis.mgm.gov.tr/web/merkezler/iller', {
    headers: {
      Origin: 'https://www.mgm.gov.tr',
      Referer: 'https://www.mgm.gov.tr/',
    },
  });
  if (!mgmRes.ok) {
    throw new Error(`MGM iller failed: ${mgmRes.status}`);
  }
  const mgmProvinces = (await mgmRes.json()) as MgmProvinceRaw[];
  console.log(`MGM returned ${mgmProvinces.length} provinces.`);

  const mgmByNorm = new Map<string, MgmProvinceRaw>();
  for (const p of mgmProvinces) {
    mgmByNorm.set(normalizeTurkishName(p.il), p);
  }

  const provinces: ProvinceRecord[] = [];
  for (const feat of rawGeo.features) {
    const norm = normalizeTurkishName(feat.properties.name);
    const mgm = mgmByNorm.get(norm);
    if (!mgm) {
      throw new Error(`Could not match GeoJSON province "${feat.properties.name}" (${norm}) with MGM`);
    }

    const polygons: number[][][][] =
      feat.geometry.type === 'Polygon'
        ? [feat.geometry.coordinates as number[][][]]
        : (feat.geometry.coordinates as number[][][][]);

    let minLon = 999,
      minLat = 999,
      maxLon = -999,
      maxLat = -999;
    for (const poly of polygons) {
      for (const ring of poly) {
        for (const [lon, lat] of ring) {
          if (lon < minLon) minLon = lon;
          if (lat < minLat) minLat = lat;
          if (lon > maxLon) maxLon = lon;
          if (lat > maxLat) maxLat = lat;
        }
      }
    }

    provinces.push({
      id: mgm.ilPlaka,
      code: String(mgm.ilPlaka).padStart(2, '0'),
      name: mgm.il,
      lat: mgm.enlem,
      lon: mgm.boylam,
      elevation: mgm.yukseklik,
      mgmMerkezId: mgm.merkezId,
      mgmSondurumIstNo: mgm.sondurumIstNo,
      mgmSaatlikIstNo: mgm.saatlikTahminIstNo,
      mgmGunlukIstNo: mgm.gunlukTahminIstNo,
      polygons,
      bbox: [minLon, minLat, maxLon, maxLat],
    });
  }

  provinces.sort((a, b) => a.id - b.id);
  console.log(`Matched ${provinces.length} provinces cleanly.`);

  // Download Terrarium DEM tiles covering Turkey at z=7
  const tl = lonLatToTilePixel(GEO_BOUNDS.lonMin, GEO_BOUNDS.latMax, TERRARIUM_ZOOM);
  const br = lonLatToTilePixel(GEO_BOUNDS.lonMax, GEO_BOUNDS.latMin, TERRARIUM_ZOOM);
  const tileCache = new Map<string, PNG>();

  const tilePromises: Promise<void>[] = [];
  for (let ty = tl.ty; ty <= br.ty; ty++) {
    for (let tx = tl.tx; tx <= br.tx; tx++) {
      const key = `${tx}/${ty}`;
      tilePromises.push(
        fetchTerrariumTile(TERRARIUM_ZOOM, tx, ty).then((png) => {
          tileCache.set(key, png);
        })
      );
    }
  }
  console.log(`Downloading ${tilePromises.length} real SRTM/Terrarium DEM tiles (z=${TERRARIUM_ZOOM})...`);
  await Promise.all(tilePromises);
  console.log('DEM tiles downloaded. Sampling 560x256 elevation & Turkey province mask...');

  const elevFloat = new Float32Array(DEM_WIDTH * DEM_HEIGHT);
  const provinceMask = new Uint8Array(DEM_WIDTH * DEM_HEIGHT); // 0 = sea / outside Turkey, 1..81 = province plate id

  let maxMeters = -9999;
  let minMeters = 9999;

  for (let row = 0; row < DEM_HEIGHT; row++) {
    // row 0 = North (latMax), row DEM_HEIGHT-1 = South (latMin)
    const v = row / (DEM_HEIGHT - 1);
    const lat = GEO_BOUNDS.latMax - v * (GEO_BOUNDS.latMax - GEO_BOUNDS.latMin);

    for (let col = 0; col < DEM_WIDTH; col++) {
      const u = col / (DEM_WIDTH - 1);
      const lon = GEO_BOUNDS.lonMin + u * (GEO_BOUNDS.lonMax - GEO_BOUNDS.lonMin);

      const { tx, ty, px, py } = lonLatToTilePixel(lon, lat, TERRARIUM_ZOOM);
      const tile = tileCache.get(`${tx}/${ty}`);
      let meters = tile ? sampleTileBilinear(tile, px, py) : 0;

      // Check if point lies inside any of the 81 Turkish provinces
      let provId = 0;
      for (const p of provinces) {
        if (
          lon >= p.bbox[0] &&
          lon <= p.bbox[2] &&
          lat >= p.bbox[1] &&
          lat <= p.bbox[3]
        ) {
          for (const poly of p.polygons) {
            if (pointInPolygon(lon, lat, poly)) {
              provId = p.id;
              break;
            }
          }
          if (provId !== 0) break;
        }
      }

      // Note: Lake Van is inside Bitlis/Van polygon or excluded depending on polygon,
      // check if elevation is flat ~1648m on Lake Van or sea <= 0
      const idx = row * DEM_WIDTH + col;
      elevFloat[idx] = meters;
      provinceMask[idx] = provId;

      if (provId > 0) {
        if (meters > maxMeters) maxMeters = meters;
        if (meters < minMeters) minMeters = meters;
      }
    }
  }

  console.log(`Turkey land elevation range: ${minMeters.toFixed(1)}m .. ${maxMeters.toFixed(1)}m`);

  // Pack compact binary file:
  // Header (16 bytes): magic "TDEM", width (u32), height (u32), reserved (u32)
  // Body: Float32Array[width*height] elevations + Uint8Array[width*height] provinceMask
  const outDir = path.join(root, 'public', 'data');
  await fs.mkdir(outDir, { recursive: true });

  await fs.writeFile(
    path.join(outDir, 'provinces.json'),
    JSON.stringify({
      bounds: GEO_BOUNDS,
      generatedAt: new Date().toISOString(),
      source: 'GeoJSON TR-Cities + MGM Merkezler',
      provinces,
    })
  );

  const header = Buffer.alloc(16);
  header.write('TDEM', 0, 'ascii');
  header.writeUInt32LE(DEM_WIDTH, 4);
  header.writeUInt32LE(DEM_HEIGHT, 8);
  header.writeUInt32LE(1, 12);

  const elevBuf = Buffer.from(elevFloat.buffer);
  const maskBuf = Buffer.from(provinceMask.buffer);
  await fs.writeFile(path.join(outDir, 'turkey-dem.bin'), Buffer.concat([header, elevBuf, maskBuf]));

  console.log(
    `Saved public/data/provinces.json and public/data/turkey-dem.bin (${((16 + elevBuf.length + maskBuf.length) / 1024).toFixed(1)} KB)`
  );

  // Fetch all districts (ilçeler) of all 81 provinces from MGM
  console.log('Fetching all districts (ilçeler) for 81 provinces from MGM...');
  const districts: DistrictRecord[] = [];
  const seenIds = new Set<number>();

  for (const p of provinces) {
    try {
      const res = await fetch(
        `https://servis.mgm.gov.tr/web/merkezler/ililcesi?il=${encodeURIComponent(p.name)}`,
        {
          headers: {
            Origin: 'https://www.mgm.gov.tr',
            Referer: 'https://www.mgm.gov.tr/',
          },
        }
      );
      if (!res.ok) continue;
      const list = (await res.json()) as Array<{
        il: string;
        ilce: string;
        ilPlaka: number;
        enlem: number;
        boylam: number;
        yukseklik: number;
        merkezId: number;
      }>;
      for (const d of list) {
        if (!d.merkezId || seenIds.has(d.merkezId)) continue;
        // Skip duplicate entry that exactly matches province center name
        if (
          d.ilce.toLowerCase() === p.name.toLowerCase() ||
          d.ilce.toLowerCase() === 'merkez'
        ) {
          continue;
        }
        seenIds.add(d.merkezId);
        districts.push({
          id: d.merkezId,
          provinceId: p.id,
          provinceName: p.name,
          name: d.ilce,
          lat: d.enlem,
          lon: d.boylam,
          elevation: d.yukseklik ?? 0,
        });
      }
    } catch {
      // Ignore individual fetch blip
    }
  }

  await fs.writeFile(
    path.join(outDir, 'districts.json'),
    JSON.stringify({
      generatedAt: new Date().toISOString(),
      source: 'MGM Merkezler İl/İlçe',
      count: districts.length,
      districts,
    })
  );
  console.log(`Saved public/data/districts.json (${districts.length} districts).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
