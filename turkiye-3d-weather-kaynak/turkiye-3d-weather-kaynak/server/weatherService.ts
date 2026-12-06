import fs from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import { GEO_BOUNDS } from '../src/shared/geo.js';
import type {
  DailyPoint,
  HourlyPoint,
  ProvinceDetailResponse,
  ProvinceGeo,
  PointDetailResponse,
  PointWeather,
  ProvinceWeatherSummary,
  RadarMetadataResponse,
  SatelliteMetadataResponse,
  TurkeyWeatherBatchResponse,
  TurkeyWeatherTimelineResponse,
  WeatherModelSample,
} from '../src/shared/types.js';
import { classifyCloudType } from '../src/shared/weatherCodes.js';

const MGM_HEADERS = {
  Origin: 'https://www.mgm.gov.tr',
  Referer: 'https://www.mgm.gov.tr/',
  'User-Agent': 'Turkiye3DMeteoroloji/1.0',
};

interface CacheEntry<T> {
  expiresAt: number;
  data: T;
}

class TtlCache<T> {
  private map = new Map<string, CacheEntry<T>>();
  get(key: string): T | null {
    const item = this.map.get(key);
    if (!item) return null;
    if (Date.now() > item.expiresAt) {
      this.map.delete(key);
      return null;
    }
    return item.data;
  }
  set(key: string, data: T, ttlMs: number) {
    this.map.set(key, { data, expiresAt: Date.now() + ttlMs });
  }
}

const batchCache = new TtlCache<TurkeyWeatherBatchResponse>();
const cityDetailCache = new TtlCache<ProvinceDetailResponse>();
const radarMetaCache = new TtlCache<RadarMetadataResponse>();
const radarPngCache = new TtlCache<Buffer>();
const satMetaCache = new TtlCache<SatelliteMetadataResponse>();
const satImgCache = new TtlCache<{ buffer: Buffer; contentType: string }>();
const pointWeatherCache = new TtlCache<PointWeather>();
const pointDetailCache = new TtlCache<PointDetailResponse>();
const timelineCache = new TtlCache<TurkeyWeatherTimelineResponse>();

let provincesCache: ProvinceGeo[] | null = null;

export async function loadProvinces(): Promise<ProvinceGeo[]> {
  if (provincesCache) return provincesCache;
  const filePath = path.join(process.cwd(), 'public', 'data', 'provinces.json');
  const raw = JSON.parse(await fs.readFile(filePath, 'utf8')) as {
    provinces: ProvinceGeo[];
  };
  provincesCache = raw.provinces;
  return provincesCache;
}

function validMgmNumber(val: unknown): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  if (val <= -900) return null; // MGM uses -9999 for unavailable sensors
  return val;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  options: RequestInit = {},
  timeoutMs = 7000
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${url}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let idx = 0;
  async function run() {
    while (idx < items.length) {
      const current = idx++;
      results[current] = await worker(items[current]);
    }
  }
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, () => run());
  await Promise.all(runners);
  return results;
}

interface MgmSondurum {
  aktuelBasinc?: number;
  denizeIndirgenmisBasinc?: number;
  gorus?: number;
  hadiseKodu?: string;
  kapalilik?: number;
  karYukseklik?: number;
  nem?: number;
  ruzgarHiz?: number;
  ruzgarYon?: number;
  sicaklik?: number;
  hissedilenSicaklik?: number;
  veriZamani?: string;
  yagis00Now?: number;
  yagis1Saat?: number;
}

interface OpenMeteoBatchItem {
  current?: {
    time: string;
    temperature_2m?: number;
    relative_humidity_2m?: number;
    apparent_temperature?: number;
    precipitation?: number;
    rain?: number;
    snowfall?: number;
    weather_code?: number;
    cloud_cover?: number;
    pressure_msl?: number;
    surface_pressure?: number;
    wind_speed_10m?: number;
    wind_direction_10m?: number;
    visibility?: number;
  };
  hourly?: {
    time?: string[];
    snow_depth?: Array<number | null>;
  };
  daily?: {
    sunrise?: string[];
    sunset?: string[];
  };
}

function extractCurrentSnowDepthCm(
  curTime: string | undefined,
  hourly?: { time?: string[]; snow_depth?: Array<number | null> }
): number | null {
  const times = hourly?.time;
  const depths = hourly?.snow_depth;
  if (!times?.length || !depths?.length) return null;
  const hourPrefix = curTime ? curTime.slice(0, 13) : '';
  let idx = hourPrefix ? times.findIndex((t) => t.startsWith(hourPrefix)) : -1;
  if (idx < 0) idx = 0;
  const meters = depths[idx];
  if (typeof meters !== 'number' || !Number.isFinite(meters) || meters < 0) return null;
  return Number((meters * 100).toFixed(1));
}

function avgNums(values: Array<number | null | undefined>): number | null {
  const valid = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (valid.length === 0) return null;
  return valid.reduce((a, b) => a + b, 0) / valid.length;
}

async function fetchOpenMeteoModelBatch(
  endpoint: string,
  provinces: ProvinceGeo[],
  currentVars: string,
  includeHourlySnowDepth: boolean
): Promise<Map<number, OpenMeteoBatchItem>> {
  const map = new Map<number, OpenMeteoBatchItem>();
  // Split 81 provinces into two clean chunks of 41 & 40
  const chunks = [provinces.slice(0, 41), provinces.slice(41)];

  await Promise.all(
    chunks.map(async (chunk) => {
      const lats = chunk.map((p) => p.lat.toFixed(4)).join(',');
      const lons = chunk.map((p) => p.lon.toFixed(4)).join(',');
      const url =
        `${endpoint}?latitude=${lats}&longitude=${lons}` +
        `&current=${currentVars}` +
        (includeHourlySnowDepth ? `&hourly=snow_depth` : '') +
        `&daily=sunrise,sunset&timezone=Europe%2FIstanbul&forecast_days=1`;

      try {
        const data = await fetchJsonWithTimeout<OpenMeteoBatchItem[] | OpenMeteoBatchItem>(
          url,
          {},
          9500
        );
        const arr = Array.isArray(data) ? data : [data];
        chunk.forEach((p, i) => {
          if (arr[i]) map.set(p.id, arr[i]);
        });
      } catch (err) {
        console.error(`Model batch error (${endpoint}):`, err);
      }
    })
  );
  return map;
}

async function fetchOpenMeteoBatch(provinces: ProvinceGeo[]): Promise<Map<number, OpenMeteoBatchItem>> {
  return fetchOpenMeteoModelBatch(
    'https://api.open-meteo.com/v1/forecast',
    provinces,
    'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,rain,snowfall,weather_code,cloud_cover,pressure_msl,surface_pressure,wind_speed_10m,wind_direction_10m,visibility',
    true
  );
}

async function fetchMgmSondurumBatch(
  provinces: ProvinceGeo[]
): Promise<Map<number, MgmSondurum>> {
  const map = new Map<number, MgmSondurum>();
  await mapPool(provinces, 14, async (p) => {
    try {
      const url = `https://servis.mgm.gov.tr/web/sondurumlar?merkezid=${p.mgmMerkezId}`;
      const rows = await fetchJsonWithTimeout<MgmSondurum[]>(
        url,
        { headers: MGM_HEADERS },
        4500
      );
      if (Array.isArray(rows) && rows[0]) {
        map.set(p.id, rows[0]);
      }
    } catch {
      // Individual MGM station timeout/failure is handled honestly by falling back to Open-Meteo
    }
  });
  return map;
}

export async function getTurkeyWeatherBatch(): Promise<TurkeyWeatherBatchResponse> {
  const cached = batchCache.get('all');
  if (cached) return cached;

  const provinces = await loadProvinces();
  const modelCurrentVars = 'temperature_2m,relative_humidity_2m,precipitation,snowfall,cloud_cover,wind_speed_10m,wind_direction_10m,pressure_msl';
  const [omMap, gfsMap, ecmwfMap, iconMap, mgmMap] = await Promise.all([
    fetchOpenMeteoBatch(provinces),
    fetchOpenMeteoModelBatch('https://api.open-meteo.com/v1/gfs', provinces, modelCurrentVars, true),
    fetchOpenMeteoModelBatch('https://api.open-meteo.com/v1/ecmwf', provinces, modelCurrentVars, false),
    fetchOpenMeteoModelBatch('https://api.open-meteo.com/v1/dwd-icon', provinces, modelCurrentVars, true),
    fetchMgmSondurumBatch(provinces),
  ]);

  const resultProvinces: Record<number, ProvinceWeatherSummary> = {};
  let mgmActiveCount = 0;
  let openMeteoActiveCount = 0;

  for (const p of provinces) {
    const mgm = mgmMap.get(p.id);
    const om = omMap.get(p.id);
    const gfs = gfsMap.get(p.id);
    const ecmwf = ecmwfMap.get(p.id);
    const icon = iconMap.get(p.id);
    const omCur = om?.current;
    const gfsCur = gfs?.current;
    const ecmwfCur = ecmwf?.current;
    const iconCur = icon?.current;

    const hasMgmObs = Boolean(mgm && validMgmNumber(mgm.sicaklik) !== null);
    if (hasMgmObs) mgmActiveCount++;
    if (omCur || gfsCur || ecmwfCur || iconCur) openMeteoActiveCount++;

    const mgmTemp = validMgmNumber(mgm?.sicaklik);
    const mgmApparent = validMgmNumber(mgm?.hissedilenSicaklik);
    const mgmHumidity = validMgmNumber(mgm?.nem);
    const mgmWindSpeed = validMgmNumber(mgm?.ruzgarHiz);
    const mgmWindDir = validMgmNumber(mgm?.ruzgarYon);
    const mgmMslPressure = validMgmNumber(mgm?.denizeIndirgenmisBasinc);
    const mgmStationPressure = validMgmNumber(mgm?.aktuelBasinc);
    const mgmPrecip1h = validMgmNumber(mgm?.yagis1Saat) ?? validMgmNumber(mgm?.yagis00Now);
    const mgmVisibility = validMgmNumber(mgm?.gorus);
    const mgmSnowDepth = validMgmNumber(mgm?.karYukseklik);
    const mgmCloudOktas = validMgmNumber(mgm?.kapalilik);
    const mgmCloudPct =
      mgmCloudOktas !== null && mgmCloudOktas >= 0 && mgmCloudOktas <= 8
        ? Math.round((mgmCloudOktas / 8) * 100)
        : null;
    const mgmEvent =
      mgm?.hadiseKodu && mgm.hadiseKodu !== '-9999' ? mgm.hadiseKodu : null;

    const omSnowDepthCm = extractCurrentSnowDepthCm(omCur?.time, om?.hourly);
    const gfsSnowDepthCm = extractCurrentSnowDepthCm(gfsCur?.time, gfs?.hourly);
    const iconSnowDepthCm = extractCurrentSnowDepthCm(iconCur?.time, icon?.hourly);

    const modelTemp = avgNums([ecmwfCur?.temperature_2m, iconCur?.temperature_2m, gfsCur?.temperature_2m, omCur?.temperature_2m]);
    const modelHumidity = avgNums([ecmwfCur?.relative_humidity_2m, iconCur?.relative_humidity_2m, gfsCur?.relative_humidity_2m, omCur?.relative_humidity_2m]);
    const modelWindSpeed = avgNums([ecmwfCur?.wind_speed_10m, iconCur?.wind_speed_10m, gfsCur?.wind_speed_10m, omCur?.wind_speed_10m]);
    const modelPrecip = avgNums([ecmwfCur?.precipitation, iconCur?.precipitation, gfsCur?.precipitation, omCur?.precipitation]);
    const modelSnowfall = avgNums([ecmwfCur?.snowfall, iconCur?.snowfall, gfsCur?.snowfall, omCur?.snowfall]);
    const modelSnowDepth = avgNums([gfsSnowDepthCm, iconSnowDepthCm, omSnowDepthCm]);
    const modelCloud = avgNums([ecmwfCur?.cloud_cover, iconCur?.cloud_cover, gfsCur?.cloud_cover, omCur?.cloud_cover]);
    const modelPressure = avgNums([ecmwfCur?.pressure_msl, iconCur?.pressure_msl, gfsCur?.pressure_msl, omCur?.pressure_msl]);

    const temperature = mgmTemp ?? (modelTemp !== null ? Number(modelTemp.toFixed(1)) : null);
    const apparentTemperature = mgmApparent ?? omCur?.apparent_temperature ?? temperature;
    const humidity = mgmHumidity ?? (modelHumidity !== null ? Math.round(modelHumidity) : null);
    const windSpeed = mgmWindSpeed ?? (modelWindSpeed !== null ? Number(modelWindSpeed.toFixed(1)) : null);
    const windDirection = mgmWindDir ?? ecmwfCur?.wind_direction_10m ?? omCur?.wind_direction_10m ?? gfsCur?.wind_direction_10m ?? null;
    const pressure = mgmMslPressure ?? (modelPressure !== null ? Number(modelPressure.toFixed(1)) : null);
    const stationPressure = mgmStationPressure ?? omCur?.surface_pressure ?? null;
    const precipitation =
      mgmPrecip1h !== null ? mgmPrecip1h : (modelPrecip !== null ? Number(modelPrecip.toFixed(2)) : null);
    const rain = omCur?.rain ?? (precipitation !== null && (temperature ?? 5) > 1 ? precipitation : null);
    const snowfall = modelSnowfall !== null ? Number(modelSnowfall.toFixed(2)) : null;
    const snowDepth =
      mgmSnowDepth !== null && mgmSnowDepth >= 0
        ? mgmSnowDepth
        : (modelSnowDepth !== null ? Number(modelSnowDepth.toFixed(1)) : null);
    const cloudCover = modelCloud !== null ? Math.round(modelCloud) : mgmCloudPct;
    const visibility = mgmVisibility ?? omCur?.visibility ?? null;
    const weatherCode = omCur?.weather_code ?? null;

    const modelBreakdown: WeatherModelSample[] = [];
    if (hasMgmObs) {
      modelBreakdown.push({
        model: 'MGM',
        temperature: mgmTemp,
        precipitation: mgmPrecip1h,
        snowfall: null,
        snowDepth: mgmSnowDepth,
        windSpeed: mgmWindSpeed,
      });
    }
    if (ecmwfCur) {
      modelBreakdown.push({
        model: 'ECMWF',
        temperature: ecmwfCur.temperature_2m ?? null,
        precipitation: ecmwfCur.precipitation ?? null,
        snowfall: ecmwfCur.snowfall ?? null,
        snowDepth: null,
        windSpeed: ecmwfCur.wind_speed_10m ?? null,
      });
    }
    if (gfsCur) {
      modelBreakdown.push({
        model: 'GFS',
        temperature: gfsCur.temperature_2m ?? null,
        precipitation: gfsCur.precipitation ?? null,
        snowfall: gfsCur.snowfall ?? null,
        snowDepth: gfsSnowDepthCm,
        windSpeed: gfsCur.wind_speed_10m ?? null,
      });
    }
    if (iconCur) {
      modelBreakdown.push({
        model: 'ICON',
        temperature: iconCur.temperature_2m ?? null,
        precipitation: iconCur.precipitation ?? null,
        snowfall: iconCur.snowfall ?? null,
        snowDepth: iconSnowDepthCm,
        windSpeed: iconCur.wind_speed_10m ?? null,
      });
    }

    const activeNames = modelBreakdown.filter((m) => m.model !== 'MGM').map((m) => m.model);
    const providerLabel = activeNames.length > 0 ? activeNames.join(' + ') : 'Open-Meteo';

    const cloudType = classifyCloudType({
      weatherCode,
      mgmEventCode: mgmEvent,
      cloudCover,
      precipitation,
      snowfall,
    });

    resultProvinces[p.id] = {
      provinceId: p.id,
      name: p.name,
      code: p.code,
      lat: p.lat,
      lon: p.lon,
      elevation: p.elevation,
      temperature,
      apparentTemperature,
      humidity,
      windSpeed,
      windDirection,
      pressure,
      stationPressure,
      precipitation,
      rain,
      snowfall,
      snowDepth,
      cloudCover,
      visibility,
      weatherCode,
      mgmEventCode: mgmEvent,
      cloudType,
      sunrise: om?.daily?.sunrise?.[0] ?? null,
      sunset: om?.daily?.sunset?.[0] ?? null,
      observationSource: hasMgmObs
        ? {
            provider: 'MGM',
            kind: 'observation',
            updatedAt: mgm?.veriZamani ?? new Date().toISOString(),
          }
        : null,
      modelSource:
        omCur || gfsCur || ecmwfCur || iconCur
          ? {
              provider: 'Open-Meteo',
              kind: 'forecast',
              updatedAt: (omCur?.time ?? gfsCur?.time ?? new Date().toISOString()) + ` (${providerLabel})`,
            }
          : null,
      modelBreakdown,
    };
  }

  const payload: TurkeyWeatherBatchResponse = {
    updatedAt: new Date().toISOString(),
    mgmActiveCount,
    openMeteoActiveCount,
    provinces: resultProvinces,
  };

  batchCache.set('all', payload, 8 * 60 * 1000);
  return payload;
}

export async function getTurkeyWeatherTimeline(): Promise<TurkeyWeatherTimelineResponse> {
  const cached = timelineCache.get('timeline');
  if (cached) return cached;

  const provinces = await loadProvinces();
  const lats = provinces.map((p) => p.lat.toFixed(3)).join(',');
  const lons = provinces.map((p) => p.lon.toFixed(3)).join(',');
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}` +
    '&hourly=temperature_2m,precipitation,rain,snowfall,snow_depth,cloud_cover,wind_speed_10m,wind_direction_10m,relative_humidity_2m,pressure_msl,weather_code' +
    '&timezone=Europe%2FIstanbul&forecast_days=7';

  const raw = await fetchJsonWithTimeout<
    Array<{ hourly?: Record<string, Array<number | string | null>> }>
  >(url, {}, 20000);

  const stepHours = 3;
  const firstHourly = raw[0]?.hourly ?? {};
  const allTimes = (firstHourly.time ?? []) as string[];
  const stepIdx: number[] = [];
  for (let i = 0; i < allTimes.length; i += stepHours) stepIdx.push(i);
  // Start near the current time so index 0 is "now" and the rest is the future.
  const cutoff = Date.now() - 90 * 60 * 1000;
  const firstIdx = stepIdx.findIndex((i) => new Date(allTimes[i]).getTime() >= cutoff);
  const start = firstIdx > 0 ? firstIdx : 0;
  stepIdx.splice(0, start);
  const times = stepIdx.map((i) => allTimes[i]);

  const num = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;

  const outProvinces: TurkeyWeatherTimelineResponse['provinces'] = {};
  provinces.forEach((p, idx) => {
    const h = raw[idx]?.hourly ?? {};
    const series = stepIdx.map((i, k) => ({
      time: times[k],
      temperature: num(h.temperature_2m?.[i]),
      precipitation: num(h.precipitation?.[i]),
      rain: num(h.rain?.[i]),
      snowfall: num(h.snowfall?.[i]),
      snowDepth: num(h.snow_depth?.[i]),
      cloudCover: num(h.cloud_cover?.[i]),
      windSpeed: num(h.wind_speed_10m?.[i]),
      windDirection: num(h.wind_direction_10m?.[i]),
      humidity: num(h.relative_humidity_2m?.[i]),
      pressure: num(h.pressure_msl?.[i]),
      weatherCode: num(h.weather_code?.[i]),
    }));
    outProvinces[p.id] = {
      provinceId: p.id,
      name: p.name,
      lat: p.lat,
      lon: p.lon,
      series,
    };
  });

  const result: TurkeyWeatherTimelineResponse = {
    updatedAt: new Date().toISOString(),
    provider: 'Open-Meteo',
    kind: 'forecast',
    stepHours,
    times,
    provinces: outProvinces,
  };
  timelineCache.set('timeline', result, 20 * 60 * 1000);
  return result;
}

export async function getProvinceDetail(provinceId: number): Promise<ProvinceDetailResponse> {
  const cacheKey = String(provinceId);
  const cached = cityDetailCache.get(cacheKey);
  if (cached) return cached;

  const provinces = await loadProvinces();
  const province = provinces.find((p) => p.id === provinceId);
  if (!province) {
    throw new Error(`Province ${provinceId} not found`);
  }

  const batch = await getTurkeyWeatherBatch();
  const summary = batch.provinces[provinceId];

  const omUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${province.lat}&longitude=${province.lon}` +
    `&hourly=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,rain,snowfall,wind_speed_10m,wind_direction_10m,pressure_msl,cloud_cover,weather_code,snow_depth` +
    `&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum,wind_speed_10m_max,wind_direction_10m_dominant,relative_humidity_2m_max,relative_humidity_2m_min,sunrise,sunset,weather_code` +
    `&timezone=Europe%2FIstanbul&forecast_days=7`;

  let omData: {
    hourly?: Record<string, (number | string | null)[]>;
    daily?: Record<string, (number | string | null)[]>;
  } | null = null;
  let openMeteoAvailable = false;
  let openMeteoUpdatedAt: string | null = summary?.modelSource?.updatedAt ?? null;

  try {
    omData = await fetchJsonWithTimeout(omUrl, {}, 8000);
    openMeteoAvailable = Boolean(omData?.hourly?.time);
  } catch (err) {
    console.error(`Open-Meteo detail error for ${province.name}:`, err);
  }

  let mgmHourly: ProvinceDetailResponse['mgmHourly'] = undefined;
  let mgmDaily: ProvinceDetailResponse['mgmDaily'] = undefined;
  let mgmAvailable = Boolean(summary?.observationSource);
  let mgmUpdatedAt = summary?.observationSource?.updatedAt ?? null;

  try {
    const [saatlikRes, gunlukRes] = await Promise.all([
      fetchJsonWithTimeout<{
        baslangicZamani?: string;
        tahmin?: Array<{
          tarih: string;
          hadise: string;
          sicaklik: number;
          hissedilenSicaklik: number;
          nem: number;
          ruzgarYonu: number;
          ruzgarHizi: number;
          maksimumRuzgarHizi: number;
        }>;
      }>(
        `https://servis.mgm.gov.tr/web/tahminler/saatlik?istno=${province.mgmSaatlikIstNo}`,
        { headers: MGM_HEADERS },
        5000
      ).catch(() => null),
      fetchJsonWithTimeout<Array<Record<string, unknown>>>(
        `https://servis.mgm.gov.tr/web/tahminler/gunluk?istno=${province.mgmGunlukIstNo}`,
        { headers: MGM_HEADERS },
        5000
      ).catch(() => null),
    ]);

    if (saatlikRes?.tahmin?.length) {
      mgmAvailable = true;
      mgmUpdatedAt = mgmUpdatedAt ?? saatlikRes.baslangicZamani ?? null;
      mgmHourly = saatlikRes.tahmin.map((t) => ({
        time: t.tarih,
        eventCode: t.hadise,
        temperature: t.sicaklik,
        apparentTemperature: t.hissedilenSicaklik,
        humidity: t.nem,
        windSpeed: t.ruzgarHizi,
        windDirection: t.ruzgarYonu,
        maxWindSpeed: t.maksimumRuzgarHizi,
      }));
    }

    if (Array.isArray(gunlukRes) && gunlukRes[0]) {
      const g = gunlukRes[0];
      const parsedDaily: NonNullable<ProvinceDetailResponse['mgmDaily']> = [];
      for (let d = 1; d <= 5; d++) {
        const date = g[`tarihGun${d}`] as string | undefined;
        if (!date) continue;
        parsedDaily.push({
          date,
          eventCode: String(g[`hadiseGun${d}`] ?? ''),
          tempMin: Number(g[`enDusukGun${d}`]),
          tempMax: Number(g[`enYuksekGun${d}`]),
          humidityMin: Number(g[`enDusukNemGun${d}`]),
          humidityMax: Number(g[`enYuksekNemGun${d}`]),
          windSpeed: Number(g[`ruzgarHizGun${d}`]),
          windDirection: Number(g[`ruzgarYonGun${d}`]),
        });
      }
      if (parsedDaily.length) {
        mgmAvailable = true;
        mgmDaily = parsedDaily;
      }
    }
  } catch {
    // Graceful fallback
  }

  // Extract next 24 hours starting from current Turkey local hour
  const hourly24h: HourlyPoint[] = [];
  if (omData?.hourly?.time) {
    const h = omData.hourly;
    const times = h.time as string[];
    const nowMs = Date.now() - 45 * 60 * 1000;
    let startIdx = times.findIndex((t) => new Date(t).getTime() >= nowMs);
    if (startIdx < 0) startIdx = 0;

    for (let i = startIdx; i < Math.min(times.length, startIdx + 24); i++) {
      hourly24h.push({
        time: times[i],
        temperature: (h.temperature_2m?.[i] as number | null) ?? null,
        apparentTemperature: (h.apparent_temperature?.[i] as number | null) ?? null,
        humidity: (h.relative_humidity_2m?.[i] as number | null) ?? null,
        precipitation: (h.precipitation?.[i] as number | null) ?? null,
        rain: (h.rain?.[i] as number | null) ?? null,
        snowfall: (h.snowfall?.[i] as number | null) ?? null,
        windSpeed: (h.wind_speed_10m?.[i] as number | null) ?? null,
        windDirection: (h.wind_direction_10m?.[i] as number | null) ?? null,
        pressure: (h.pressure_msl?.[i] as number | null) ?? null,
        cloudCover: (h.cloud_cover?.[i] as number | null) ?? null,
        weatherCode: (h.weather_code?.[i] as number | null) ?? null,
      });
    }
  }

  const daily7d: DailyPoint[] = [];
  if (omData?.daily?.time) {
    const d = omData.daily;
    const dates = d.time as string[];
    for (let i = 0; i < dates.length; i++) {
      daily7d.push({
        date: dates[i],
        tempMax: (d.temperature_2m_max?.[i] as number | null) ?? null,
        tempMin: (d.temperature_2m_min?.[i] as number | null) ?? null,
        precipitationSum: (d.precipitation_sum?.[i] as number | null) ?? null,
        snowfallSum: (d.snowfall_sum?.[i] as number | null) ?? null,
        windSpeedMax: (d.wind_speed_10m_max?.[i] as number | null) ?? null,
        windDirectionDominant: (d.wind_direction_10m_dominant?.[i] as number | null) ?? null,
        humidityMax: (d.relative_humidity_2m_max?.[i] as number | null) ?? null,
        humidityMin: (d.relative_humidity_2m_min?.[i] as number | null) ?? null,
        sunrise: (d.sunrise?.[i] as string | null) ?? null,
        sunset: (d.sunset?.[i] as string | null) ?? null,
        weatherCode: (d.weather_code?.[i] as number | null) ?? null,
      });
    }
  }

  const detail: ProvinceDetailResponse = {
    summary,
    hourly24h,
    daily7d,
    mgmHourly,
    mgmDaily,
    sources: {
      mgmAvailable,
      mgmUpdatedAt,
      openMeteoAvailable,
      openMeteoUpdatedAt,
    },
  };

  cityDetailCache.set(cacheKey, detail, 10 * 60 * 1000);
  return detail;
}

// ==========================================
// REAL RADAR (RainViewer API + Reprojection)
// ==========================================

interface RainViewerApi {
  host: string;
  generated: number;
  radar?: {
    past?: Array<{ time: number; path: string }>;
    nowcast?: Array<{ time: number; path: string }>;
  };
}

export async function getPointWeather(
  points: Array<{ lat: number; lon: number }>
): Promise<PointWeather[]> {
  const now = new Date().toISOString();
  const result: PointWeather[] = new Array(points.length);
  const missing: Array<{ index: number; lat: number; lon: number; key: string }> = [];

  points.forEach((p, index) => {
    const key = `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`;
    const cached = pointWeatherCache.get(key);
    if (cached) result[index] = cached;
    else missing.push({ index, lat: p.lat, lon: p.lon, key });
  });

  if (missing.length > 0) {
    const lats = missing.map((m) => m.lat.toFixed(4)).join(',');
    const lons = missing.map((m) => m.lon.toFixed(4)).join(',');
    const baseQuery =
      `?latitude=${lats}&longitude=${lons}` +
      '&current=temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,wind_direction_10m,pressure_msl,precipitation,rain,snowfall,cloud_cover,weather_code,visibility' +
      '&hourly=snow_depth&daily=sunrise,sunset&timezone=Europe%2FIstanbul&forecast_days=1';
    const gfsQuery =
      `?latitude=${lats}&longitude=${lons}` +
      '&current=temperature_2m,relative_humidity_2m,wind_speed_10m,wind_direction_10m,pressure_msl,precipitation,snowfall,cloud_cover' +
      '&hourly=snow_depth&timezone=Europe%2FIstanbul&forecast_days=1';

    const [omSettled, gfsSettled] = await Promise.allSettled([
      fetchJsonWithTimeout<Record<string, unknown> | Array<Record<string, unknown>>>(
        `https://api.open-meteo.com/v1/forecast${baseQuery}`,
        {},
        9000
      ),
      fetchJsonWithTimeout<Record<string, unknown> | Array<Record<string, unknown>>>(
        `https://api.open-meteo.com/v1/gfs${gfsQuery}`,
        {},
        8000
      ),
    ]);

    const raw = omSettled.status === 'fulfilled' ? omSettled.value : [];
    const rawGfs = gfsSettled.status === 'fulfilled' ? gfsSettled.value : [];
    const items = Array.isArray(raw) ? raw : [raw];
    const gfsItems = Array.isArray(rawGfs) ? rawGfs : [rawGfs];

    missing.forEach((m, i) => {
      const item = (items[i] ?? {}) as Record<string, unknown>;
      const gfsItem = (gfsItems[i] ?? {}) as Record<string, unknown>;
      const cur = (item.current ?? {}) as Record<string, number | string | null>;
      const gCur = (gfsItem.current ?? {}) as Record<string, number | string | null>;
      const hourly = (item.hourly ?? {}) as { time?: string[]; snow_depth?: Array<number | null> };
      const gHourly = (gfsItem.hourly ?? {}) as { time?: string[]; snow_depth?: Array<number | null> };
      const daily = (item.daily ?? {}) as Record<string, Array<string | null> | undefined>;
      const num = (v: unknown): number | null =>
        typeof v === 'number' && Number.isFinite(v) ? v : null;
      const omSnowDepthCm = extractCurrentSnowDepthCm(
        typeof cur.time === 'string' ? cur.time : undefined,
        hourly
      );
      const gfsSnowDepthCm = extractCurrentSnowDepthCm(
        typeof gCur.time === 'string' ? gCur.time : undefined,
        gHourly
      );
      const tempBlend = avgNums([num(cur.temperature_2m), num(gCur.temperature_2m)]);
      const precipBlend = avgNums([num(cur.precipitation), num(gCur.precipitation)]);
      const snowBlend = avgNums([num(cur.snowfall), num(gCur.snowfall)]);
      const snowDepthBlend = avgNums([omSnowDepthCm, gfsSnowDepthCm]);
      const entry: PointWeather = {
        lat: m.lat,
        lon: m.lon,
        temperature: tempBlend !== null ? Number(tempBlend.toFixed(1)) : null,
        apparentTemperature: num(cur.apparent_temperature),
        humidity: avgNums([num(cur.relative_humidity_2m), num(gCur.relative_humidity_2m)]),
        windSpeed: avgNums([num(cur.wind_speed_10m), num(gCur.wind_speed_10m)]),
        windDirection: num(cur.wind_direction_10m) ?? num(gCur.wind_direction_10m),
        pressure: avgNums([num(cur.pressure_msl), num(gCur.pressure_msl)]),
        precipitation: precipBlend !== null ? Number(precipBlend.toFixed(2)) : null,
        rain: num(cur.rain),
        snowfall: snowBlend !== null ? Number(snowBlend.toFixed(2)) : null,
        snowDepth: snowDepthBlend !== null ? Number(snowDepthBlend.toFixed(1)) : null,
        cloudCover: avgNums([num(cur.cloud_cover), num(gCur.cloud_cover)]),
        weatherCode: num(cur.weather_code),
        visibility: num(cur.visibility),
        sunrise: daily.sunrise?.[0] ?? null,
        sunset: daily.sunset?.[0] ?? null,
        provider: gfsItems.length > 0 ? 'GFS + Open-Meteo' : 'Open-Meteo',
        kind: 'forecast',
        updatedAt: now,
      };
      pointWeatherCache.set(m.key, entry, 10 * 60 * 1000);
      result[m.index] = entry;
    });
  }

  return result;
}

export async function getPointDetail(lat: number, lon: number): Promise<PointDetailResponse> {
  const key = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  const cached = pointDetailCache.get(key);
  if (cached) return cached;

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    '&hourly=temperature_2m,precipitation,snowfall,wind_speed_10m,weather_code' +
    '&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,snowfall_sum,weather_code' +
    '&timezone=Europe%2FIstanbul&forecast_days=7';

  const raw = await fetchJsonWithTimeout<{
    hourly?: Record<string, Array<number | string | null>>;
    daily?: Record<string, Array<number | string | null>>;
  }>(url, {}, 9000);

  const num = (v: unknown): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;
  const h = raw.hourly ?? {};
  const d = raw.daily ?? {};
  const hourlyTimes = (h.time ?? []) as string[];
  const nowIdx = Math.max(0, hourlyTimes.findIndex((t) => new Date(t).getTime() >= Date.now() - 3600_000));
  const hourly = [];
  for (let i = nowIdx; i < Math.min(hourlyTimes.length, nowIdx + 24); i++) {
    hourly.push({
      time: hourlyTimes[i],
      temperature: num(h.temperature_2m?.[i]),
      precipitation: num(h.precipitation?.[i]),
      snowfall: num(h.snowfall?.[i]),
      windSpeed: num(h.wind_speed_10m?.[i]),
      weatherCode: num(h.weather_code?.[i]),
    });
  }
  const dailyTimes = (d.time ?? []) as string[];
  const daily = dailyTimes.map((date, i) => ({
    date,
    tMax: num(d.temperature_2m_max?.[i]),
    tMin: num(d.temperature_2m_min?.[i]),
    precipitationSum: num(d.precipitation_sum?.[i]),
    snowfallSum: num(d.snowfall_sum?.[i]),
    weatherCode: num(d.weather_code?.[i]),
  }));

  const result: PointDetailResponse = {
    lat,
    lon,
    hourly,
    daily,
    provider: 'Open-Meteo',
    kind: 'forecast',
    updatedAt: new Date().toISOString(),
  };
  pointDetailCache.set(key, result, 10 * 60 * 1000);
  return result;
}

export async function getRadarMetadata(): Promise<RadarMetadataResponse> {
  const cached = radarMetaCache.get('meta');
  if (cached) return cached;

  try {
    const rv = await fetchJsonWithTimeout<RainViewerApi>(
      'https://api.rainviewer.com/public/weather-maps.json',
      {},
      7000
    );
    const past = rv.radar?.past ?? [];
    if (past.length === 0) {
      return {
        available: false,
        provider: 'RainViewer',
        generatedAt: null,
        frames: [],
        error: 'RainViewer şu anda aktif radar karesi döndürmedi.',
      };
    }

    const frames = past.map((f) => ({
      time: f.time,
      isoTime: new Date(f.time * 1000).toISOString(),
      path: f.path,
      imageUrl: `/api/radar/frame?time=${f.time}&path=${encodeURIComponent(f.path)}`,
    }));

    const payload: RadarMetadataResponse = {
      available: true,
      provider: 'RainViewer (Gerçek Kompozit Yağış Radarı)',
      generatedAt: new Date(rv.generated * 1000).toISOString(),
      frames,
    };
    radarMetaCache.set('meta', payload, 3 * 60 * 1000);
    return payload;
  } catch (err) {
    return {
      available: false,
      provider: 'RainViewer',
      generatedAt: null,
      frames: [],
      error: `Radar servisine erişilemedi: ${(err as Error).message}`,
    };
  }
}

function lonLatToMercatorTile(lon: number, lat: number, zoom: number) {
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

export async function getReprojectedRadarPng(radarPath: string): Promise<Buffer> {
  const cached = radarPngCache.get(radarPath);
  if (cached) return cached;

  // Validate path format to prevent SSRF
  if (!/^\/v2\/radar\/[a-zA-Z0-9_-]+$/.test(radarPath)) {
    throw new Error('Invalid radar path');
  }

  const zoom = 5;
  const tl = lonLatToMercatorTile(GEO_BOUNDS.lonMin, GEO_BOUNDS.latMax, zoom);
  const br = lonLatToMercatorTile(GEO_BOUNDS.lonMax, GEO_BOUNDS.latMin, zoom);

  const tiles = new Map<string, PNG>();
  const jobs: Promise<void>[] = [];
  for (let ty = tl.ty; ty <= br.ty; ty++) {
    for (let tx = tl.tx; tx <= br.tx; tx++) {
      // RainViewer color scheme 2 (Universal Blue) with smooth=1, snow=1
      const url = `https://tilecache.rainviewer.com${radarPath}/256/${zoom}/${tx}/${ty}/2/1_1.png`;
      jobs.push(
        fetch(url)
          .then(async (r) => {
            if (!r.ok) return;
            const buf = Buffer.from(await r.arrayBuffer());
            tiles.set(`${tx}/${ty}`, PNG.sync.read(buf));
          })
          .catch(() => {})
      );
    }
  }
  await Promise.all(jobs);

  const outW = 512;
  const outH = 230;
  const outPng = new PNG({ width: outW, height: outH });

  for (let row = 0; row < outH; row++) {
    const v = row / (outH - 1);
    const lat = GEO_BOUNDS.latMax - v * (GEO_BOUNDS.latMax - GEO_BOUNDS.latMin);
    for (let col = 0; col < outW; col++) {
      const u = col / (outW - 1);
      const lon = GEO_BOUNDS.lonMin + u * (GEO_BOUNDS.lonMax - GEO_BOUNDS.lonMin);
      const { tx, ty, px, py } = lonLatToMercatorTile(lon, lat, zoom);
      const tile = tiles.get(`${tx}/${ty}`);
      const outIdx = (row * outW + col) * 4;
      if (!tile) {
        outPng.data[outIdx + 3] = 0;
        continue;
      }
      const sx = Math.max(0, Math.min(255, Math.round(px)));
      const sy = Math.max(0, Math.min(255, Math.round(py)));
      const sIdx = (sy * 256 + sx) * 4;
      outPng.data[outIdx] = tile.data[sIdx];
      outPng.data[outIdx + 1] = tile.data[sIdx + 1];
      outPng.data[outIdx + 2] = tile.data[sIdx + 2];
      outPng.data[outIdx + 3] = tile.data[sIdx + 3];
    }
  }

  const outBuf = PNG.sync.write(outPng);
  radarPngCache.set(radarPath, outBuf, 10 * 60 * 1000);
  return outBuf;
}

// ==========================================
// REAL SATELLITE (EUMETSAT MTG / MSG WMS)
// ==========================================

const SATELLITE_LAYERS = [
  { id: 'mtg_fd:ir105_hrfi', label: 'MTG-I Kızılötesi IR 10.5 µm (7/24 Bulut)' },
  { id: 'msg_fes:clm', label: 'MSG Bulut Maskesi (CLM)' },
  { id: 'mtg_fd:rgb_cloudtype', label: 'MTG-I Bulut Türü RGB' },
  { id: 'mtg_fd:rgb_geocolour', label: 'MTG-I GeoColour RGB' },
];

async function getLatestEumetsatLayerTime(layerId: string): Promise<string | null> {
  try {
    const res = await fetch(
      'https://view.eumetsat.int/geoserver/ows?service=WMS&version=1.3.0&request=GetCapabilities',
      { signal: AbortSignal.timeout(10000) }
    );
    if (!res.ok) return null;
    const xml = await res.text();
    const layerIdx = xml.indexOf(`<Name>${layerId}</Name>`);
    if (layerIdx < 0) return null;
    const slice = xml.slice(layerIdx, layerIdx + 4500);
    const dimMatch = slice.match(/<Dimension[^>]*name="time"[^>]*>([^<]+)<\/Dimension>/);
    if (!dimMatch) return null;
    const raw = dimMatch[1].trim();
    // Can be comma-separated or start/end/period
    if (raw.includes('/')) {
      const parts = raw.split(',');
      const last = parts[parts.length - 1];
      const range = last.split('/');
      return range.length >= 2 ? range[1] : null;
    }
    const parts = raw.split(',');
    return parts[parts.length - 1] ?? null;
  } catch {
    return null;
  }
}

export async function getSatelliteMetadata(
  layerId = 'mtg_fd:ir105_hrfi'
): Promise<SatelliteMetadataResponse> {
  const validLayer =
    SATELLITE_LAYERS.find((l) => l.id === layerId) ?? SATELLITE_LAYERS[0];
  const cached = satMetaCache.get(validLayer.id);
  if (cached) return cached;

  const latestTime = await getLatestEumetsatLayerTime(validLayer.id);
  if (!latestTime) {
    return {
      available: false,
      provider: 'EUMETSAT Meteosat (MTG/MSG)',
      layer: validLayer.id,
      layerLabel: validLayer.label,
      timestamp: null,
      imageUrl: null,
      availableLayers: SATELLITE_LAYERS,
      error: 'EUMETSAT uydu katmanı zaman damgası şu anda alınamadı.',
    };
  }

  const payload: SatelliteMetadataResponse = {
    available: true,
    provider: 'EUMETSAT Meteosat (MTG/MSG)',
    layer: validLayer.id,
    layerLabel: validLayer.label,
    timestamp: latestTime,
    imageUrl: `/api/satellite/image?layer=${encodeURIComponent(validLayer.id)}&time=${encodeURIComponent(latestTime)}`,
    availableLayers: SATELLITE_LAYERS,
  };
  satMetaCache.set(validLayer.id, payload, 5 * 60 * 1000);
  return payload;
}

export async function getSatelliteImage(
  layerId: string,
  time?: string
): Promise<{ buffer: Buffer; contentType: string }> {
  const validLayer = SATELLITE_LAYERS.find((l) => l.id === layerId);
  if (!validLayer) throw new Error('Unsupported satellite layer');

  const cacheKey = `${validLayer.id}|${time ?? 'latest'}`;
  const cached = satImgCache.get(cacheKey);
  if (cached) return cached;

  // WMS 1.3.0 with CRS=EPSG:4326 requires BBOX=latMin,lonMin,latMax,lonMax
  const params = new URLSearchParams({
    SERVICE: 'WMS',
    VERSION: '1.3.0',
    REQUEST: 'GetMap',
    LAYERS: validLayer.id,
    STYLES: '',
    FORMAT: 'image/png',
    TRANSPARENT: 'true',
    WIDTH: '1024',
    HEIGHT: '460',
    CRS: 'EPSG:4326',
    BBOX: `${GEO_BOUNDS.latMin},${GEO_BOUNDS.lonMin},${GEO_BOUNDS.latMax},${GEO_BOUNDS.lonMax}`,
  });
  if (time) {
    params.set('TIME', time);
  }

  const url = `https://view.eumetsat.int/geoserver/ows?${params.toString()}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  const contentType = res.headers.get('content-type') ?? 'application/octet-stream';
  if (!res.ok || !contentType.startsWith('image/')) {
    throw new Error(`EUMETSAT WMS did not return image (${res.status}, ${contentType})`);
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  const out = { buffer, contentType };
  satImgCache.set(cacheKey, out, 10 * 60 * 1000);
  return out;
}
