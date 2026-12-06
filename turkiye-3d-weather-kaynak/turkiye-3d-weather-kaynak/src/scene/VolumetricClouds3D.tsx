import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { WORLD_DEPTH, WORLD_WIDTH } from '../shared/geo';
import type { QualityPreset } from '../shared/types';
import type { TurkeyDemData } from './demLoader';
import type { WeatherFieldTextures } from './weatherFieldTexture';

interface VolumetricClouds3DProps {
  visible: boolean;
  dem: TurkeyDemData;
  weatherField: WeatherFieldTextures;
  quality: QualityPreset;
  is3D: boolean;
}

const CLOUD_BOX_BASE_Y = 1.9;
const CLOUD_BOX_TOP_Y = 3.7;

const CLOUD_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const CLOUD_FRAG = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform vec3 uBoxMin;
  uniform vec3 uBoxMax;
  uniform sampler2D uWeatherA;
  uniform sampler2D uWeatherB;
  uniform sampler2D uWeatherC;
  uniform sampler2D uDemTex;
  uniform float uExaggeration;
  uniform int uSteps;

  varying vec3 vWorldPos;

  float hash31(vec3 p) {
    p = fract(p * vec3(443.897, 441.423, 437.195));
    p += dot(p, p.yzx + 19.19);
    return fract((p.x + p.y) * p.z);
  }

  float hash21(vec2 p) {
    p = fract(p * vec2(234.34, 435.345));
    p += dot(p, p + 34.23);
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

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);

    float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));

    float nx00 = mix(n000, n100, f.x);
    float nx10 = mix(n010, n110, f.x);
    float nx01 = mix(n001, n101, f.x);
    float nx11 = mix(n011, n111, f.x);

    float nxy0 = mix(nx00, nx10, f.y);
    float nxy1 = mix(nx01, nx11, f.y);

    return mix(nxy0, nxy1, f.z);
  }

  float fbm3(vec3 p) {
    float v = 0.0;
    float a = 0.58;
    for (int i = 0; i < 3; i++) {
      v += a * noise3(p);
      p = p * 2.03 + vec3(13.1, 7.7, 5.3);
      a *= 0.50;
    }
    return v;
  }

  vec2 intersectAABB(vec3 ro, vec3 rd, vec3 bmin, vec3 bmax) {
    vec3 invR = 1.0 / rd;
    vec3 tbot = invR * (bmin - ro);
    vec3 ttop = invR * (bmax - ro);
    vec3 tmin = min(ttop, tbot);
    vec3 tmax = max(ttop, tbot);
    float t0 = max(max(tmin.x, tmin.y), tmin.z);
    float t1 = min(min(tmax.x, tmax.y), tmax.z);
    return vec2(max(t0, 0.0), t1);
  }

  // Evaluate organic domain-warped volumetric cloud density at world point p
  vec4 sampleCloud(vec3 p, out float outRain, out float outSnow, out float outStorm, out float outType) {
    vec2 uv = vec2(
      (p.x / ${WORLD_WIDTH.toFixed(2)}) + 0.5,
      0.5 - (p.z / ${WORLD_DEPTH.toFixed(2)})
    );
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
      outRain = 0.0; outSnow = 0.0; outStorm = 0.0; outType = 0.0;
      return vec4(0.0);
    }

    vec4 wA = texture2D(uWeatherA, uv);
    vec4 wB = texture2D(uWeatherB, uv);
    vec4 wC = texture2D(uWeatherC, uv);

    float cover = wA.g;
    outRain = wA.b;
    outSnow = wA.a;
    outType = wC.r;
    outStorm = wC.g;

    if (cover < 0.08) return vec4(0.0);

    // Keep cloud floor cleanly above terrain elevation
    float terrainH = texture2D(uDemTex, uv).r * 5200.0 * 0.00014 * uExaggeration;
    if (p.y < terrainH + 0.25) return vec4(0.0);

    float hNorm = clamp((p.y - uBoxMin.y) / (uBoxMax.y - uBoxMin.y), 0.0, 1.0);

    // Smooth wind advection
    vec2 windKmH = (wB.rg - 0.5) * 160.0;
    vec2 windWorld = vec2(windKmH.x, -windKmH.y) * 0.011;
    vec3 advectP = p - vec3(windWorld.x * uTime, 0.0, windWorld.y * uTime);

    // Modulate top & bottom altitude organically per horizontal location (prevents flat box cutoffs!)
    float domeNoise = noise2(advectP.xz * 0.42 + vec2(3.1, 8.7));
    float baseH = 0.14 + 0.08 * domeNoise;
    float topH  = 0.46 + 0.24 * domeNoise;

    if (outType < 0.30) {
      // Cirrus: high wispy layer
      baseH = 0.62 + 0.06 * domeNoise;
      topH  = 0.92;
    } else if (outType > 0.88) {
      // Cumulonimbus: tall storm towers
      baseH = 0.08;
      topH  = 0.72 + 0.24 * domeNoise;
    } else if (outType > 0.68) {
      // Nimbostratus: deep rain/snow deck
      baseH = 0.10 + 0.05 * domeNoise;
      topH  = 0.56 + 0.22 * domeNoise;
    } else if (outType > 0.50) {
      // Stratus: wide low deck
      baseH = 0.12;
      topH  = 0.38 + 0.12 * domeNoise;
    }

    float heightMask =
      smoothstep(baseH, baseH + 0.14, hNorm) *
      (1.0 - smoothstep(topH - 0.22, topH, hNorm));
    if (heightMask < 0.01) return vec4(0.0);

    // Domain-warped 3D FBM for genuine sweeping meteorological cloud structures (no cylinder blobs!)
    float baseFreq = (outType < 0.30) ? 0.52 : (outType > 0.50 && outType < 0.70) ? 0.44 : 0.56;
    vec3 q = advectP * vec3(baseFreq, baseFreq * 1.65, baseFreq);

    vec3 warp = vec3(
      noise3(q * 0.65 + vec3(0.0, 2.3, 4.1)) - 0.5,
      (noise3(q * 0.65 + vec3(5.2, 1.3, 2.8)) - 0.5) * 0.35,
      noise3(q * 0.65 + vec3(9.1, 4.7, 1.9)) - 0.5
    );
    q += warp * 1.35;

    float baseFbm = fbm3(q);
    float fineErosion = noise3(q * 2.6 + vec3(1.7, 3.4, 6.2));

    float shape;
    if (outType < 0.30) {
      // Wispy Cirrus streaks
      float cirrus = fbm3(q * vec3(0.7, 2.0, 1.8));
      shape = smoothstep(0.54, 0.78, cirrus) * 0.45;
    } else {
      // Coverage threshold controlled by real local cloud_cover %
      float thresh = mix(0.78, 0.48, clamp(cover, 0.0, 1.0));
      float macro = smoothstep(thresh - 0.12, thresh + 0.24, baseFbm);
      shape = max(0.0, macro - (1.0 - fineErosion) * 0.22);
    }

    // Smooth geographic bounds fade so clouds taper gently over surrounding seas
    float edgeX = smoothstep(0.0, 0.09, uv.x) * smoothstep(1.0, 0.91, uv.x);
    float edgeY = smoothstep(0.0, 0.10, uv.y) * smoothstep(1.0, 0.90, uv.y);

    // Slight anvil/column bias for storm types
    float stormBoost = (outType > 0.72) ? (1.0 + 0.25 * smoothstep(0.45, 0.9, hNorm)) : 1.0;
    float density = shape * heightMask * edgeX * edgeY * (0.38 + 0.78 * cover) * stormBoost;
    return vec4(density, hNorm, baseH, topH);
  }

  void main() {
    vec3 ro = cameraPosition;
    vec3 rd = normalize(vWorldPos - cameraPosition);

    vec2 hit = intersectAABB(ro, rd, uBoxMin, uBoxMax);
    if (hit.y <= hit.x) discard;

    float rayLen = hit.y - hit.x;
    float stepSize = rayLen / float(uSteps);

    float dither = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
    float t = hit.x + stepSize * dither;

    vec3 sunDir = normalize(vec3(0.58, 0.72, 0.38));
    float cosTheta = dot(rd, sunDir);
    float hg = 0.68 + 0.32 * pow(max(0.0, cosTheta), 4.0);

    vec3 accumColor = vec3(0.0);
    float transmittance = 1.0;

    for (int i = 0; i < 48; i++) {
      if (i >= uSteps || transmittance < 0.06) break;

      vec3 p = ro + rd * t;
      float rain, snow, storm, cType;
      vec4 cSample = sampleCloud(p, rain, snow, storm, cType);
      float dens = cSample.x;

      if (dens > 0.006) {
        // Single directional shadow sample toward the sun (good shading at half the cost)
        float r2, s2, st2, ct2;
        float dSun1 = sampleCloud(p + sunDir * 0.55, r2, s2, st2, ct2).x;
        float lightEnergy = exp(-dSun1 * 3.2);
        // Powder effect: thin edges scatter more, dense cores stay darker
        float powder = 1.0 - exp(-dens * 7.0);
        lightEnergy *= mix(0.62, 1.0, powder);

        float hRatio = clamp((cSample.y - cSample.z) / max(0.08, cSample.w - cSample.z), 0.0, 1.0);
        float verticalShade = mix(0.42, 1.08, smoothstep(0.0, 0.85, hRatio));

        vec3 litTop = vec3(0.98, 0.99, 1.00);
        vec3 shadowBase = vec3(0.52, 0.60, 0.72);

        if (snow > 0.03) {
          // Snow clouds: clearly purple
          float sn = clamp(snow * 2.6, 0.4, 1.0);
          litTop = mix(vec3(0.84, 0.78, 1.0), vec3(0.70, 0.60, 0.96), sn);
          shadowBase = mix(vec3(0.40, 0.30, 0.62), vec3(0.26, 0.18, 0.46), sn);
        } else if (rain > 0.02 || cType > 0.72) {
          // Rain clouds: neutral gray, darker with intensity
          float heavy = clamp(rain * 1.6 + storm * 0.65, 0.0, 1.0);
          litTop = mix(vec3(0.78, 0.80, 0.84), vec3(0.52, 0.55, 0.60), heavy);
          shadowBase = mix(vec3(0.38, 0.41, 0.46), vec3(0.16, 0.18, 0.22), heavy);
        } else if (cType > 0.52 && cType < 0.70) {
          // Stratus: soft light gray
          litTop = vec3(0.90, 0.92, 0.95);
          shadowBase = vec3(0.48, 0.53, 0.62);
        }

        vec3 cloudCol = mix(shadowBase, litTop, clamp(lightEnergy * verticalShade * hg, 0.0, 1.0));
        // Sky ambient fill + subtle silver lining on thin sunlit edges
        cloudCol += vec3(0.10, 0.14, 0.20) * (1.0 - lightEnergy) * (0.35 + 0.65 * hRatio);
        cloudCol += vec3(0.10, 0.12, 0.15) * pow(1.0 - hRatio, 2.0) * lightEnergy;

        if (storm > 0.4) {
          float pulse = pow(max(0.0, sin(uTime * 3.7 + p.x * 1.3 + p.z)), 18.0);
          cloudCol += vec3(0.65, 0.78, 1.0) * pulse * storm * 0.8;
        }

        float stepAlpha = 1.0 - exp(-dens * stepSize * 2.1);
        // gentle forward scattering lift (makes clouds less "smoky")
        vec3 scatterCol = cloudCol + vec3(0.06, 0.07, 0.09) * hg * (0.35 + 0.65 * lightEnergy);
        accumColor += transmittance * scatterCol * stepAlpha;
        transmittance *= (1.0 - stepAlpha);
      }

      t += stepSize;
    }

    float finalAlpha = 1.0 - transmittance;
    if (finalAlpha < 0.01) discard;
    // soften edges slightly
    float alpha = smoothstep(0.02, 0.18, finalAlpha) * finalAlpha;
    gl_FragColor = vec4(accumColor, clamp(alpha, 0.0, 0.94));
  }
`;

export function VolumetricClouds3D({
  visible,
  dem,
  weatherField,
  quality,
  is3D,
}: VolumetricClouds3DProps) {
  const matRef = useRef<THREE.ShaderMaterial | null>(null);

  const steps =
    quality === 'low' ? 12 : quality === 'medium' ? 16 : quality === 'high' ? 22 : 30;

  const boxHeight = CLOUD_BOX_TOP_Y - CLOUD_BOX_BASE_Y;
  const centerY = (CLOUD_BOX_BASE_Y + CLOUD_BOX_TOP_Y) * 0.5;

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uBoxMin: {
        value: new THREE.Vector3(-WORLD_WIDTH / 2, CLOUD_BOX_BASE_Y, -WORLD_DEPTH / 2),
      },
      uBoxMax: {
        value: new THREE.Vector3(WORLD_WIDTH / 2, CLOUD_BOX_TOP_Y, WORLD_DEPTH / 2),
      },
      uWeatherA: { value: weatherField.texA },
      uWeatherB: { value: weatherField.texB },
      uWeatherC: { value: weatherField.texC },
      uDemTex: { value: dem.demTexture },
      uExaggeration: { value: 1.0 },
      uSteps: { value: steps },
    }),
    [weatherField, dem.demTexture]
  );

  useFrame((state) => {
    const mat = matRef.current;
    if (!mat) return;
    mat.uniforms.uTime.value = state.clock.elapsedTime;
    mat.uniforms.uSteps.value = steps;
    mat.uniforms.uExaggeration.value = is3D ? 1.0 : 0.12;
  });

  if (!visible) return null;

  return (
    <mesh position={[0, centerY, 0]} renderOrder={4} frustumCulled={false}>
      <boxGeometry args={[WORLD_WIDTH, boxHeight, WORLD_DEPTH]} />
      <shaderMaterial
        ref={matRef}
        vertexShader={CLOUD_VERT}
        fragmentShader={CLOUD_FRAG}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        side={THREE.BackSide}
      />
    </mesh>
  );
}
