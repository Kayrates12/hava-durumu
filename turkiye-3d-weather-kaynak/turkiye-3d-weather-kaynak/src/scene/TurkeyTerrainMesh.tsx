import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, ThreeEvent } from '@react-three/fiber';
import {
  ELEVATION_MAX_METERS,
  WORLD_DEPTH,
  WORLD_WIDTH,
  elevationToWorldY,
  worldToLonLat,
} from '../shared/geo';
import type { MapLayerId, QualityPreset } from '../shared/types';
import type { TurkeyDemData } from './demLoader';
import { sampleDemElevation } from './demLoader';
import type { WeatherFieldTextures } from './weatherFieldTexture';

interface TurkeyTerrainMeshProps {
  dem: TurkeyDemData;
  weatherField: WeatherFieldTextures;
  quality: QualityPreset;
  activeLayers: Set<MapLayerId>;
  snowPreview: boolean;
  radarTexture: THREE.Texture | null;
  satelliteTexture: THREE.Texture | null;
  selectedProvinceId: number | null;
  hoveredProvinceId: number | null;
  onSelectProvince: (id: number) => void;
  onHoverProvince: (id: number | null) => void;
}

const BOSPHORUS_GLSL = /* glsl */ `
  float segDist(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a;
    vec2 ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h);
  }

  float bosphorusWaterMask(vec2 uv) {
    float lon = 25.4 + uv.x * 19.8;
    float lat = 35.5 + uv.y * 6.9;
    // Fast bounding box reject outside Istanbul Bosphorus
    if (lon < 28.94 || lon > 29.18 || lat < 40.98 || lat > 41.26) return 0.0;
    // Scale lon by cos(41deg) ~ 0.754 so distance is isotropic in degrees
    vec2 p = vec2(lon * 0.754, lat);
    float d = 999.0;
    d = min(d, segDist(p, vec2(28.994 * 0.754, 40.995), vec2(29.006 * 0.754, 41.028)));
    d = min(d, segDist(p, vec2(29.006 * 0.754, 41.028), vec2(29.035 * 0.754, 41.047)));
    d = min(d, segDist(p, vec2(29.035 * 0.754, 41.047), vec2(29.052 * 0.754, 41.076)));
    d = min(d, segDist(p, vec2(29.052 * 0.754, 41.076), vec2(29.062 * 0.754, 41.108)));
    d = min(d, segDist(p, vec2(29.062 * 0.754, 41.108), vec2(29.069 * 0.754, 41.135)));
    d = min(d, segDist(p, vec2(29.069 * 0.754, 41.135), vec2(29.082 * 0.754, 41.178)));
    d = min(d, segDist(p, vec2(29.082 * 0.754, 41.178), vec2(29.118 * 0.754, 41.228)));
    return 1.0 - smoothstep(0.0065, 0.0115, d);
  }
`;

const TERRAIN_VERT = /* glsl */ `
  uniform float uExaggeration;
  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vNormalDir;
  varying float vElevMeters;
  varying float vIsTurkey;

  attribute float aElevMeters;
  attribute float aIsTurkey;

  ${BOSPHORUS_GLSL}

  void main() {
    vUv = uv;
    float bMask = bosphorusWaterMask(uv);
    vElevMeters = mix(aElevMeters, 0.0, bMask);
    vIsTurkey = aIsTurkey;

    vec3 pos = position;
    pos.y *= uExaggeration * (1.0 - bMask * 0.92);

    // Scale normal Y inversely when vertical exaggeration changes
    vec3 n = normal;
    n.y /= max(0.25, uExaggeration);
    vNormalDir = normalize((modelMatrix * vec4(n, 0.0)).xyz);

    vec4 worldPos = modelMatrix * vec4(pos, 1.0);
    vWorldPos = worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const TERRAIN_FRAG = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform sampler2D uDemTex;
  uniform sampler2D uWeatherA;
  uniform sampler2D uWeatherB;
  uniform sampler2D uWeatherC;
  uniform sampler2D uRadarTex;
  uniform sampler2D uSatelliteTex;

  uniform float uHasRadar;
  uniform float uHasSatellite;
  uniform float uShowTemp;
  uniform float uShowHumidity;
  uniform float uShowPressure;
  uniform float uShowPrecip;
  uniform float uShowCloudCover;
  uniform float uShowClouds3D;
  uniform float uShowSnowDepth;
  uniform float uSnowPreview;
  uniform float uSelectedProv;
  uniform float uHoveredProv;
  uniform float uExaggeration;
  uniform float uShadowsEnabled;

  varying vec2 vUv;
  varying vec3 vWorldPos;
  varying vec3 vNormalDir;
  varying float vElevMeters;
  varying float vIsTurkey;

  ${BOSPHORUS_GLSL}

  // Snow depth color ramp matching the cm (0,2 .. 200) legend bar
  vec3 snowDepthRamp(float cm) {
    vec3 c02  = vec3(0.86, 0.93, 1.00);
    vec3 c1   = vec3(0.64, 0.83, 1.00);
    vec3 c2   = vec3(0.46, 0.70, 0.99);
    vec3 c3_5 = vec3(0.45, 0.48, 0.97);
    vec3 c7   = vec3(0.55, 0.38, 0.96);
    vec3 c15  = vec3(0.66, 0.30, 0.94);
    vec3 c30  = vec3(0.80, 0.18, 0.84);
    vec3 c60  = vec3(0.92, 0.16, 0.50);
    vec3 c120 = vec3(0.88, 0.12, 0.14);
    if (cm < 1.0)  return mix(c02, c1, clamp((cm - 0.2) / 0.8, 0.0, 1.0));
    if (cm < 2.2)  return mix(c1, c2, (cm - 1.0) / 1.2);
    if (cm < 3.6)  return mix(c2, c3_5, (cm - 2.2) / 1.4);
    if (cm < 7.0)  return mix(c3_5, c7, (cm - 3.6) / 3.4);
    if (cm < 15.0) return mix(c7, c15, (cm - 7.0) / 8.0);
    if (cm < 30.0) return mix(c15, c30, (cm - 15.0) / 15.0);
    if (cm < 60.0) return mix(c30, c60, (cm - 30.0) / 30.0);
    return mix(c60, c120, clamp((cm - 60.0) / 60.0, 0.0, 1.0));
  }

  // Color ramp helpers
  vec3 tempRamp(float tNorm) {
    // tNorm 0=-25C .. 1=+45C
    float tC = tNorm * 70.0 - 25.0;
    vec3 cCold = vec3(0.18, 0.38, 0.92);   // -10C
    vec3 cCool = vec3(0.14, 0.72, 0.90);   // 2C
    vec3 cMild = vec3(0.24, 0.80, 0.48);   // 14C
    vec3 cWarm = vec3(0.95, 0.74, 0.16);   // 25C
    vec3 cHot  = vec3(0.92, 0.22, 0.18);   // 38C
    if (tC < 2.0) return mix(cCold, cCool, clamp((tC + 10.0) / 12.0, 0.0, 1.0));
    if (tC < 14.0) return mix(cCool, cMild, (tC - 2.0) / 12.0);
    if (tC < 25.0) return mix(cMild, cWarm, (tC - 14.0) / 11.0);
    return mix(cWarm, cHot, clamp((tC - 25.0) / 13.0, 0.0, 1.0));
  }

  vec3 humidityRamp(float h) {
    vec3 dry = vec3(0.76, 0.53, 0.22);
    vec3 mid = vec3(0.20, 0.65, 0.56);
    vec3 wet = vec3(0.11, 0.45, 0.94);
    if (h < 0.5) return mix(dry, mid, h * 2.0);
    return mix(mid, wet, (h - 0.5) * 2.0);
  }

  vec3 pressureRamp(float p) {
    vec3 low = vec3(0.78, 0.22, 0.64);
    vec3 mid = vec3(0.18, 0.56, 0.88);
    vec3 high = vec3(0.16, 0.82, 0.66);
    if (p < 0.5) return mix(low, mid, p * 2.0);
    return mix(mid, high, (p - 0.5) * 2.0);
  }

  vec3 precipRamp(float r) {
    vec3 light = vec3(0.15, 0.58, 0.95);
    vec3 modR  = vec3(0.12, 0.84, 0.78);
    vec3 heavy = vec3(0.88, 0.28, 0.86);
    if (r < 0.4) return mix(light, modR, r / 0.4);
    return mix(modR, heavy, clamp((r - 0.4) / 0.6, 0.0, 1.0));
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  void main() {
    vec4 demSample = texture2D(uDemTex, vUv);
    vec4 wA = texture2D(uWeatherA, vUv);
    vec4 wB = texture2D(uWeatherB, vUv);
    vec4 wC = texture2D(uWeatherC, vUv);

    float bosphorus = bosphorusWaterMask(vUv);
    float provAlphaId = floor(demSample.a * 255.0 + 0.5);
    bool isTurkey = (vIsTurkey > 0.5 || demSample.g > 0.5) && bosphorus < 0.45;
    bool isSea = (vElevMeters <= 1.2 && !isTurkey) || bosphorus >= 0.45;
    // Also detect inland lakes (Van Gölü / Tuz Gölü where DEM is flat & near lake level or sea pixels inside TR)
    bool isCoastWater = vElevMeters <= 0.8 || bosphorus >= 0.45;

    vec3 sunDir = normalize(vec3(0.58, 0.72, 0.38));
    vec3 viewDir = normalize(cameraPosition - vWorldPos);

    vec3 baseColor;

    if (isSea || isCoastWater) {
      // Deep realistic sea shader (Black Sea, Marmara, Aegean, Mediterranean)
      float wave1 = noise2(vWorldPos.xz * 2.2 + vec2(uTime * 0.25, uTime * 0.16));
      float wave2 = noise2(vWorldPos.xz * 5.1 - vec2(uTime * 0.18, uTime * 0.31));
      vec3 seaN = normalize(vec3((wave1 - 0.5) * 0.12, 1.0, (wave2 - 0.5) * 0.12));

      float ndotl = max(dot(seaN, sunDir), 0.0);
      vec3 halfDir = normalize(sunDir + viewDir);
      float spec = pow(max(dot(seaN, halfDir), 0.0), 48.0) * 0.25;
      float fresnel = pow(1.0 - max(dot(seaN, viewDir), 0.0), 3.0);

      vec3 deepSea = vec3(0.035, 0.095, 0.21);
      vec3 shallowSea = vec3(0.14, 0.34, 0.58);
      float shoreProx = clamp(1.0 + vElevMeters / 160.0, 0.0, 1.0);
      baseColor = mix(deepSea, shallowSea, max(shoreProx * 0.65, bosphorus * 0.88));
      baseColor += vec3(0.06, 0.15, 0.28) * fresnel + vec3(0.35, 0.52, 0.75) * spec;
      baseColor *= (0.82 + 0.25 * ndotl);

      // Subtle coastal rim glow where land meets sea
      float foam = smoothstep(-22.0, 0.5, vElevMeters) * (0.25 + 0.15 * wave1);
      baseColor += vec3(0.10, 0.28, 0.42) * foam;
    } else {
      // Hypsometric physical geography shading
      float e = max(0.0, vElevMeters);
      float slope = 1.0 - clamp(vNormalDir.y, 0.0, 1.0);
      float microTex = noise2(vWorldPos.xz * 3.8) * 0.06 - 0.03;

      vec3 cLow   = vec3(0.15, 0.30, 0.21); // coastal green valleys (Ege, Çukurova, Karadeniz kıyı)
      vec3 cPlain = vec3(0.28, 0.36, 0.24); // Konya Ovası / Trakya / Mezopotamya
      vec3 cPlat  = vec3(0.42, 0.40, 0.29); // İç Anadolu platosu
      vec3 cMtn   = vec3(0.40, 0.38, 0.36); // Toros & Kuzey Anadolu dağları
      vec3 cHigh  = vec3(0.53, 0.51, 0.50); // Doğu Anadolu yüksek sırtları
      vec3 cPeak  = vec3(0.84, 0.88, 0.93); // Ağrı, Kaçkar, Erciyes karlı zirveleri

      vec3 land;
      if (e < 320.0) {
        land = mix(cLow, cPlain, e / 320.0);
      } else if (e < 1050.0) {
        land = mix(cPlain, cPlat, (e - 320.0) / 730.0);
      } else if (e < 2050.0) {
        land = mix(cPlat, cMtn, (e - 1050.0) / 1000.0);
      } else if (e < 2900.0) {
        land = mix(cMtn, cHigh, (e - 2050.0) / 850.0);
      } else {
        land = mix(cHigh, cPeak, clamp((e - 2900.0) / 950.0, 0.0, 1.0));
      }

      // Steep mountain rock face tint
      land = mix(land, vec3(0.32, 0.31, 0.32), smoothstep(0.18, 0.52, slope) * 0.6);
      land += microTex;

      // Flatland richness: agricultural patchwork + micro-relief so plains don't look empty
      float flatness = 1.0 - smoothstep(0.04, 0.26, slope);
      float lowland = 1.0 - smoothstep(150.0, 900.0, e);
      float patchA = noise2(vWorldPos.xz * 11.0);
      float patchB = noise2(vWorldPos.xz * 27.0 + 13.7);
      float fieldMask = smoothstep(0.42, 0.62, patchA) * smoothstep(0.34, 0.58, patchB);
      vec3 fieldCol = mix(vec3(0.30, 0.35, 0.20), vec3(0.24, 0.31, 0.17), patchB);
      land = mix(land, fieldCol, flatness * lowland * fieldMask * 0.42);
      float microShade = (noise2(vWorldPos.xz * 17.0) - 0.5) * 0.07
                       + (noise2(vWorldPos.xz * 41.0) - 0.5) * 0.035;
      land += microShade * (0.35 + flatness * 0.65);

      // Analytical hillshade + terrain horizon self-shadowing
      float diff = max(dot(vNormalDir, sunDir), 0.0);
      float horizonShadow = 1.0;
      if (uShadowsEnabled > 0.5 && uExaggeration > 0.35) {
        vec2 sunStepUv = vec2(sunDir.x / 44.6, -sunDir.z / 20.0) * 0.012;
        float curH = e / 5200.0;
        for (int s = 1; s <= 5; s++) {
          vec2 sampleUv = vUv + sunStepUv * float(s);
          float hSample = texture2D(uDemTex, sampleUv).r;
          float rayH = curH + float(s) * 0.014;
          if (hSample > rayH) {
            horizonShadow -= 0.11;
          }
        }
        horizonShadow = max(0.45, horizonShadow);
      }

      vec3 ambient = vec3(0.22, 0.27, 0.36);
      vec3 sunLight = vec3(1.05, 0.99, 0.90) * diff * horizonShadow;
      baseColor = land * (ambient + sunLight * 0.92);

      // Snow cover & Snow Depth (cm) layer
      float liveSnowCm = exp(wC.b * log(201.0)) - 1.0;
      // Snow preview now follows the real (or 7-day timeline) snow field - no synthetic scenario.
      float effectiveSnowCm = max(liveSnowCm, wA.a * 3.0);
      if (uSnowPreview > 0.5) effectiveSnowCm *= 1.12;

      float coldFactor = 1.0 - smoothstep(-1.0, 6.0, (wA.r * 70.0 - 25.0));
      float elevBoost = smoothstep(200.0, 1500.0, e);
      float snowShadeLight = 0.8 + 0.28 * diff * horizonShadow;

      if (uShowSnowDepth > 0.5 && effectiveSnowCm > 0.15) {
        // cm-driven aesthetic white cover (soft blue-white, relief preserved)
        float amount = smoothstep(0.15, 10.0, effectiveSnowCm);
        vec3 snowCol = mix(vec3(0.80, 0.87, 0.96), vec3(0.98, 0.99, 1.0), amount);
        float blendAmt = isTurkey
          ? clamp(amount * (0.55 + 0.32 * elevBoost + 0.18 * coldFactor), 0.0, 0.92)
          : clamp(amount * 0.5, 0.0, 0.55);
        baseColor = mix(baseColor, snowCol * snowShadeLight, blendAmt);
      } else if (wA.a > 0.01 || liveSnowCm > 0.1) {
        float snowCm = max(liveSnowCm, wA.a * 3.0);
        float amount = smoothstep(0.1, 4.5, snowCm);
        float snowMask = clamp(amount * (0.5 + 0.3 * elevBoost + 0.25 * coldFactor), 0.0, 0.88);
        vec3 snowCol = mix(vec3(0.84, 0.90, 0.97), vec3(0.98, 0.99, 1.0), 0.35 + 0.65 * amount);
        baseColor = mix(baseColor, snowCol * snowShadeLight, snowMask);
      }

      // Neighboring countries desaturated & darkened so Turkey stands out cleanly
      if (!isTurkey) {
        float lum = dot(baseColor, vec3(0.299, 0.587, 0.114));
        baseColor = mix(vec3(lum * 0.42, lum * 0.46, lum * 0.54), baseColor, 0.28);
      }
    }

    // Cloud shadow projection onto terrain when 3D clouds are active
    if (uShowClouds3D > 0.5) {
      vec2 shadowUv = vUv + vec2(0.014, 0.010);
      float shadowCloud = texture2D(uWeatherA, shadowUv).g;
      baseColor *= (1.0 - shadowCloud * 0.24);
    }

    // =========================================
    // DATA LAYER OVERLAYS (Turkey-focused)
    // =========================================
    float trWeight = isTurkey ? 0.62 : 0.20;

    if (uShowTemp > 0.5) {
      vec3 tc = tempRamp(wA.r);
      baseColor = mix(baseColor, tc, isTurkey ? 0.58 : 0.24);
    }

    if (uShowHumidity > 0.5) {
      vec3 hc = humidityRamp(wB.b);
      baseColor = mix(baseColor, hc, trWeight);
    }

    if (uShowPressure > 0.5) {
      vec3 pc = pressureRamp(wB.a);
      // Isobar contour lines every 2 hPa
      float pHpa = wB.a * 55.0 + 985.0;
      float iso = abs(fract(pHpa * 0.5) - 0.5);
      float line = 1.0 - smoothstep(0.0, 0.045, iso);
      baseColor = mix(baseColor, pc, isTurkey ? 0.52 : 0.30);
      baseColor = mix(baseColor, vec3(0.85, 0.95, 1.0), line * 0.45);
    }

    if (uShowPrecip > 0.5) {
      float pAmt = max(wA.b, wA.a * 1.4);
      if (pAmt > 0.015) {
        vec3 prc = precipRamp(clamp(pAmt * 1.3, 0.0, 1.0));
        baseColor = mix(baseColor, prc, clamp(pAmt * 2.2, 0.15, 0.75));
      }
    }

    if (uShowCloudCover > 0.5) {
      vec3 cc = mix(vec3(0.12, 0.22, 0.38), vec3(0.88, 0.93, 0.98), wA.g);
      baseColor = mix(baseColor, cc, wA.g * 0.58);
    }

    // Real EUMETSAT Satellite Imagery draped accurately over geographic bounds
    if (uHasSatellite > 0.5) {
      vec4 sat = texture2D(uSatelliteTex, vUv);
      float satLuma = dot(sat.rgb, vec3(0.299, 0.587, 0.114));
      float satAlpha = sat.a * smoothstep(0.08, 0.45, satLuma);
      baseColor = mix(baseColor, sat.rgb * 1.15, clamp(satAlpha * 0.85, 0.0, 0.88));
    }

    // Real RainViewer Radar Imagery draped accurately over geographic bounds
    if (uHasRadar > 0.5) {
      vec4 rad = texture2D(uRadarTex, vUv);
      if (rad.a > 0.05) {
        baseColor = mix(baseColor, rad.rgb, rad.a * 0.88);
      }
    }

    // Highlight selected or hovered province subtly on terrain
    if (isTurkey && uSelectedProv > 0.5 && abs(provAlphaId - uSelectedProv) < 0.4) {
      baseColor = mix(baseColor, vec3(0.22, 0.65, 1.0), 0.22);
    } else if (isTurkey && uHoveredProv > 0.5 && abs(provAlphaId - uHoveredProv) < 0.4) {
      baseColor = mix(baseColor, vec3(0.45, 0.82, 1.0), 0.15);
    }

    // Subtle aerial perspective rim at far horizon
    float dist = length(cameraPosition - vWorldPos);
    float fogFactor = smoothstep(42.0, 92.0, dist);
    baseColor = mix(baseColor, vec3(0.02, 0.05, 0.11), fogFactor * 0.55);

    gl_FragColor = vec4(baseColor, 1.0);
  }
`;

export function TurkeyTerrainMesh({
  dem,
  weatherField,
  quality,
  activeLayers,
  snowPreview,
  radarTexture,
  satelliteTexture,
  selectedProvinceId,
  hoveredProvinceId,
  onSelectProvince,
  onHoverProvince,
}: TurkeyTerrainMeshProps) {
  const matRef = useRef<THREE.ShaderMaterial | null>(null);
  const targetExag = activeLayers.has('terrain3d') ? 1.0 : 0.12;

  const geometry = useMemo(() => {
    const stride = quality === 'low' ? 4 : quality === 'medium' ? 2 : 1;
    const cols = Math.floor((dem.width - 1) / stride) + 1;
    const rows = Math.floor((dem.height - 1) / stride) + 1;

    const vertexCount = cols * rows;
    const positions = new Float32Array(vertexCount * 3);
    const uvs = new Float32Array(vertexCount * 2);
    const elevMetersAttr = new Float32Array(vertexCount);
    const isTurkeyAttr = new Float32Array(vertexCount);

    for (let r = 0; r < rows; r++) {
      const srcRow = Math.min(dem.height - 1, r * stride);
      // srcRow 0 is North (latMax) -> z = -WORLD_DEPTH/2, uv.y = 1.0
      const vNorth = srcRow / (dem.height - 1);
      const z = (vNorth - 0.5) * WORLD_DEPTH;
      const uvY = 1.0 - vNorth;

      for (let c = 0; c < cols; c++) {
        const srcCol = Math.min(dem.width - 1, c * stride);
        const u = srcCol / (dem.width - 1);
        const x = (u - 0.5) * WORLD_WIDTH;

        const srcIdx = srcRow * dem.width + srcCol;
        const provId = dem.provinceMask[srcIdx];
        const rawMeters = dem.elevations[srcIdx];
        const meters = provId > 0 ? Math.max(0.5, rawMeters) : rawMeters;
        const y = elevationToWorldY(meters);

        const vIdx = r * cols + c;
        positions[vIdx * 3] = x;
        positions[vIdx * 3 + 1] = y;
        positions[vIdx * 3 + 2] = z;

        uvs[vIdx * 2] = u;
        uvs[vIdx * 2 + 1] = uvY;

        elevMetersAttr[vIdx] = meters;
        isTurkeyAttr[vIdx] = provId > 0 ? 1.0 : 0.0;
      }
    }

    const indices: number[] = [];
    for (let r = 0; r < rows - 1; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const a = r * cols + c;
        const b = a + 1;
        const d = (r + 1) * cols + c;
        const e = d + 1;
        indices.push(a, d, b);
        indices.push(b, d, e);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    geom.setAttribute('aElevMeters', new THREE.BufferAttribute(elevMetersAttr, 1));
    geom.setAttribute('aIsTurkey', new THREE.BufferAttribute(isTurkeyAttr, 1));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
  }, [dem, quality]);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  const fallbackBlackTex = useMemo(() => {
    const tex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
    tex.needsUpdate = true;
    return tex;
  }, []);

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uDemTex: { value: dem.demTexture },
      uWeatherA: { value: weatherField.texA },
      uWeatherB: { value: weatherField.texB },
      uWeatherC: { value: weatherField.texC },
      uRadarTex: { value: fallbackBlackTex },
      uSatelliteTex: { value: fallbackBlackTex },
      uHasRadar: { value: 0 },
      uHasSatellite: { value: 0 },
      uShowTemp: { value: 0 },
      uShowHumidity: { value: 0 },
      uShowPressure: { value: 0 },
      uShowPrecip: { value: 0 },
      uShowCloudCover: { value: 0 },
      uShowClouds3D: { value: 1 },
      uShowSnowDepth: { value: 1 },
      uSnowPreview: { value: 0 },
      uSelectedProv: { value: 0 },
      uHoveredProv: { value: 0 },
      uExaggeration: { value: 1.0 },
      uShadowsEnabled: { value: 1.0 },
    }),
    [dem.demTexture, weatherField, fallbackBlackTex]
  );

  useFrame((state, delta) => {
    const mat = matRef.current;
    if (!mat) return;
    mat.uniforms.uTime.value = state.clock.elapsedTime;
    mat.uniforms.uExaggeration.value = THREE.MathUtils.lerp(
      mat.uniforms.uExaggeration.value,
      targetExag,
      Math.min(1, delta * 6)
    );
    mat.uniforms.uShowTemp.value = activeLayers.has('temperature') ? 1 : 0;
    mat.uniforms.uShowHumidity.value = activeLayers.has('humidity') ? 1 : 0;
    mat.uniforms.uShowPressure.value = activeLayers.has('pressure') ? 1 : 0;
    mat.uniforms.uShowPrecip.value = activeLayers.has('precipitation') ? 1 : 0;
    mat.uniforms.uShowCloudCover.value = activeLayers.has('cloudCover') ? 1 : 0;
    mat.uniforms.uShowClouds3D.value = activeLayers.has('clouds3d') ? 1 : 0;
    mat.uniforms.uShowSnowDepth.value = activeLayers.has('snowDepth') ? 1 : 0;
    mat.uniforms.uSnowPreview.value = snowPreview ? 1 : 0;
    mat.uniforms.uHasRadar.value = activeLayers.has('radar') && radarTexture ? 1 : 0;
    mat.uniforms.uRadarTex.value = radarTexture ?? fallbackBlackTex;
    mat.uniforms.uHasSatellite.value =
      activeLayers.has('satellite') && satelliteTexture ? 1 : 0;
    mat.uniforms.uSatelliteTex.value = satelliteTexture ?? fallbackBlackTex;
    mat.uniforms.uSelectedProv.value = selectedProvinceId ?? 0;
    mat.uniforms.uHoveredProv.value = hoveredProvinceId ?? 0;
    mat.uniforms.uShadowsEnabled.value = quality === 'high' || quality === 'ultra' ? 1 : 0;
  });

  const handlePointerMove = (e: ThreeEvent<PointerEvent>) => {
    const [lon, lat] = worldToLonLat(e.point.x, e.point.z);
    const { provinceId } = sampleDemElevation(dem, lon, lat);
    onHoverProvince(provinceId > 0 ? provinceId : null);
  };

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 6) return; // ignore orbit drag
    const [lon, lat] = worldToLonLat(e.point.x, e.point.z);
    const { provinceId } = sampleDemElevation(dem, lon, lat);
    if (provinceId > 0) {
      e.stopPropagation();
      onSelectProvince(provinceId);
    }
  };

  return (
    <mesh
      geometry={geometry}
      onPointerMove={handlePointerMove}
      onPointerOut={() => onHoverProvince(null)}
      onClick={handleClick}
    >
      <shaderMaterial
        ref={matRef}
        vertexShader={TERRAIN_VERT}
        fragmentShader={TERRAIN_FRAG}
        uniforms={uniforms}
      />
    </mesh>
  );
}
