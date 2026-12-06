import * as THREE from 'three';
import { GEO_BOUNDS } from '../shared/geo';
import { encodeSnowDepthNorm } from '../shared/snowScale';
import type { CloudType, ProvinceWeatherSummary } from '../shared/types';

export const WEATHER_GRID_W = 112;
export const WEATHER_GRID_H = 52;

export interface WeatherFieldTextures {
  // texA: R=tempNorm (-25..45C), G=cloudCover(0..1), B=rainNorm(0..12mm), A=snowNorm(0..4cm)
  texA: THREE.DataTexture;
  // texB: R=windU (-80..80kmh -> 0..1), G=windV (-80..80kmh -> 0..1), B=humidity(0..1), A=pressureNorm(985..1040hPa)
  texB: THREE.DataTexture;
  // texC: R=cloudTypeWeight, G=stormIntensity, B=snowDepthNorm (log-encoded 0..200 cm)
  texC: THREE.DataTexture;
  dispose: () => void;
}

const CLOUD_TYPE_CODE: Record<CloudType, number> = {
  clear: 0.0,
  cirrus: 0.2,
  cumulus: 0.4,
  stratus: 0.6,
  nimbostratus: 0.8,
  cumulonimbus: 1.0,
};

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function createWeatherFieldTextures(): WeatherFieldTextures {
  const mkTex = () => {
    const data = new Uint8Array(WEATHER_GRID_W * WEATHER_GRID_H * 4);
    const tex = new THREE.DataTexture(
      data,
      WEATHER_GRID_W,
      WEATHER_GRID_H,
      THREE.RGBAFormat
    );
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.flipY = false;
    return tex;
  };

  const texA = mkTex();
  const texB = mkTex();
  const texC = mkTex();

  return {
    texA,
    texB,
    texC,
    dispose: () => {
      texA.dispose();
      texB.dispose();
      texC.dispose();
    },
  };
}

export function updateWeatherFieldTextures(
  field: WeatherFieldTextures,
  provincesMap: Record<number, ProvinceWeatherSummary>
) {
  const stations = Object.values(provincesMap);
  if (stations.length === 0) return;

  const dataA = field.texA.image.data as Uint8Array;
  const dataB = field.texB.image.data as Uint8Array;
  const dataC = field.texC.image.data as Uint8Array;

  // Precompute station coordinates and wind vectors
  // Note: meteorological windDirection is "where wind blows FROM" (0° = from North, blowing South)
  // So wind vector (U=East, V=North) is:
  // u = -speed * sin(dirRad), v = -speed * cos(dirRad)
  const pre = stations.map((s) => {
    const dirRad = ((s.windDirection ?? 0) * Math.PI) / 180;
    const spd = s.windSpeed ?? 0;
    const windU = -spd * Math.sin(dirRad);
    const windV = -spd * Math.cos(dirRad);

    const rainVal =
      s.rain !== null
        ? s.rain
        : s.precipitation !== null && (s.temperature ?? 5) > 1.0
          ? s.precipitation
          : 0;
    const snowVal =
      s.snowfall !== null
        ? s.snowfall
        : s.precipitation !== null && (s.temperature ?? 5) <= 1.0 && s.precipitation > 0
          ? s.precipitation * 0.7
          : 0;
    const snowDepthCm =
      s.snowDepth !== null && s.snowDepth !== undefined
        ? s.snowDepth
        : snowVal > 0
          ? snowVal
          : 0;

    return {
      lon: s.lon,
      lat: s.lat,
      temp: s.temperature ?? 10,
      cloud: (s.cloudCover ?? 0) / 100,
      rain: rainVal,
      snow: snowVal,
      snowDepthCm,
      windU,
      windV,
      humidity: (s.humidity ?? 55) / 100,
      pressure: s.pressure ?? 1015,
      cloudTypeVal: CLOUD_TYPE_CODE[s.cloudType] ?? 0,
      storm: s.cloudType === 'cumulonimbus' ? 1.0 : 0.0,
    };
  });

  // Inverse-distance weighting (power 3, smooth radius) across 81 provinces
  for (let row = 0; row < WEATHER_GRID_H; row++) {
    // row 0 = South (latMin), row H-1 = North (latMax) to match UV.y
    const v = row / (WEATHER_GRID_H - 1);
    const lat = GEO_BOUNDS.latMin + v * (GEO_BOUNDS.latMax - GEO_BOUNDS.latMin);

    for (let col = 0; col < WEATHER_GRID_W; col++) {
      const u = col / (WEATHER_GRID_W - 1);
      const lon = GEO_BOUNDS.lonMin + u * (GEO_BOUNDS.lonMax - GEO_BOUNDS.lonMin);

      let wSum = 0;
      let tempSum = 0;
      let cloudSum = 0;
      let rainSum = 0;
      let snowSum = 0;
      let snowDepthSum = 0;
      let uSum = 0;
      let vSum = 0;
      let humSum = 0;
      let presSum = 0;
      let ctSum = 0;
      let stormSum = 0;

      for (let i = 0; i < pre.length; i++) {
        const st = pre[i];
        const dx = (lon - st.lon) * 0.78;
        const dy = lat - st.lat;
        const d2 = dx * dx + dy * dy + 0.08;
        const w = 1 / (d2 * Math.sqrt(d2));
        wSum += w;
        tempSum += st.temp * w;
        cloudSum += st.cloud * w;
        rainSum += st.rain * w;
        snowSum += st.snow * w;
        snowDepthSum += st.snowDepthCm * w;
        uSum += st.windU * w;
        vSum += st.windV * w;
        humSum += st.humidity * w;
        presSum += st.pressure * w;
        ctSum += st.cloudTypeVal * w;
        stormSum += st.storm * w;
      }

      const idx = (row * WEATHER_GRID_W + col) * 4;
      const temp = tempSum / wSum;
      const cloud = cloudSum / wSum;
      const rain = rainSum / wSum;
      const snow = snowSum / wSum;
      const snowDepthCm = snowDepthSum / wSum;
      const windU = uSum / wSum;
      const windV = vSum / wSum;
      const hum = humSum / wSum;
      const pres = presSum / wSum;
      const ct = ctSum / wSum;
      const storm = stormSum / wSum;

      dataA[idx] = Math.round(clamp01((temp + 25) / 70) * 255);
      dataA[idx + 1] = Math.round(clamp01(cloud) * 255);
      dataA[idx + 2] = Math.round(clamp01(rain / 10) * 255);
      dataA[idx + 3] = Math.round(clamp01(snow / 3.0) * 255);

      dataB[idx] = Math.round(clamp01((windU + 80) / 160) * 255);
      dataB[idx + 1] = Math.round(clamp01((windV + 80) / 160) * 255);
      dataB[idx + 2] = Math.round(clamp01(hum) * 255);
      dataB[idx + 3] = Math.round(clamp01((pres - 985) / 55) * 255);

      dataC[idx] = Math.round(clamp01(ct) * 255);
      dataC[idx + 1] = Math.round(clamp01(storm) * 255);
      dataC[idx + 2] = Math.round(clamp01(encodeSnowDepthNorm(snowDepthCm)) * 255);
      dataC[idx + 3] = 255;
    }
  }

  field.texA.needsUpdate = true;
  field.texB.needsUpdate = true;
  field.texC.needsUpdate = true;
}
