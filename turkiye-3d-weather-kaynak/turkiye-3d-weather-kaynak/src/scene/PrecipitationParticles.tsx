import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import {
  ELEVATION_MAX_METERS,
  ELEVATION_WORLD_SCALE,
  WORLD_DEPTH,
  WORLD_WIDTH,
} from '../shared/geo';
import type { QualityPreset } from '../shared/types';
import type { TurkeyDemData } from './demLoader';
import type { WeatherFieldTextures } from './weatherFieldTexture';

interface PrecipitationParticlesProps {
  showRain: boolean;
  showSnow: boolean;
  dem: TurkeyDemData;
  weatherField: WeatherFieldTextures;
  quality: QualityPreset;
  is3D: boolean;
}

const ELEV_EXPR = `${ELEVATION_MAX_METERS.toFixed(1)} * ${ELEVATION_WORLD_SCALE.toFixed(5)}`;

const RAIN_VERT = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uWeatherA;
  uniform sampler2D uWeatherB;
  uniform sampler2D uDemTex;
  uniform float uExaggeration;

  attribute float aPhase;
  attribute float aDensityGate; // 0..1 threshold for light vs heavy rain density
  attribute float aTip;         // 0 = head (bottom), 1 = tail (top)

  varying float vAlpha;
  varying float vTip;

  void main() {
    vec2 uv = position.xz;
    vec4 wA = texture2D(uWeatherA, uv);
    vec4 wB = texture2D(uWeatherB, uv);

    float tempC = wA.r * 70.0 - 25.0;
    // Liquid rain only where it is not freezing (snow takes over below ~1C)
    float rain = wA.b * smoothstep(-1.5, 2.0, tempC);
    if (rain < 0.015 || aDensityGate > clamp(rain * 3.8 + 0.12, 0.0, 1.0)) {
      vAlpha = 0.0;
      vTip = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    float demH = texture2D(uDemTex, uv).r * ${ELEV_EXPR} * uExaggeration;
    float baseTerrain = max(0.02, demH);
    float cloudBase = max(baseTerrain + 0.45, 2.35);

    float fallSpeed = 0.95 + rain * 0.9 + aDensityGate * 0.25;
    float fallProgress = fract(aPhase + uTime * fallSpeed);
    float y = mix(cloudBase, baseTerrain, fallProgress);

    // Wind slant
    vec2 windKmH = (wB.rg - 0.5) * 160.0;
    vec2 windShift = vec2(windKmH.x, -windKmH.y) * 0.0045;

    float streakLen = 0.14 + rain * 0.5;
    float x = (uv.x - 0.5) * ${WORLD_WIDTH.toFixed(2)} + windShift.x * fallProgress;
    float z = (0.5 - uv.y) * ${WORLD_DEPTH.toFixed(2)} + windShift.y * fallProgress;

    vec3 worldPos = vec3(x, y, z) - vec3(windShift.x * 0.16, streakLen, windShift.y * 0.16) * aTip;

    vTip = aTip;
    vAlpha = (0.25 + 0.7 * clamp(rain * 2.4, 0.0, 1.0))
           * sin(fallProgress * 3.14159)
           * (1.0 - aTip * 0.7);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(worldPos, 1.0);
  }
`;

const RAIN_FRAG = /* glsl */ `
  precision mediump float;
  varying float vAlpha;
  varying float vTip;
  void main() {
    if (vAlpha < 0.02) discard;
    vec3 head = vec3(0.86, 0.95, 1.0);
    vec3 tail = vec3(0.45, 0.65, 0.88);
    gl_FragColor = vec4(mix(head, tail, vTip), vAlpha);
  }
`;

const SNOW_VERT = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uWeatherA;
  uniform sampler2D uWeatherB;
  uniform sampler2D uDemTex;
  uniform float uExaggeration;
  uniform float uPixelRatio;

  attribute float aPhase;
  attribute float aDensityGate;
  attribute float aSize;

  varying float vAlpha;
  varying float vTint;

  void main() {
    vec2 uv = position.xz;
    vec4 wA = texture2D(uWeatherA, uv);
    vec4 wB = texture2D(uWeatherB, uv);

    float tempC = wA.r * 70.0 - 25.0;
    // Snow only in cold air; fades out above ~4C
    float snowPhase = 1.0 - smoothstep(0.5, 4.5, tempC);
    float snow = wA.a * snowPhase;
    if (snow < 0.012 || aDensityGate > clamp(snow * 3.6 + 0.15, 0.0, 1.0)) {
      vAlpha = 0.0;
      vTint = 0.0;
      gl_PointSize = 0.0;
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    float demH = texture2D(uDemTex, uv).r * ${ELEV_EXPR} * uExaggeration;
    float baseTerrain = max(0.02, demH);
    float cloudBase = max(baseTerrain + 0.45, 2.35);

    // Slow, size-dependent descent (big flakes fall a bit faster)
    float fallSpeed = 0.14 + snow * 0.14 + aDensityGate * 0.05 + aSize * 0.015;
    float fallProgress = fract(aPhase + uTime * fallSpeed);
    float y = mix(cloudBase, baseTerrain, fallProgress);

    // Wind drift + natural sinusoidal flutter
    vec2 windKmH = (wB.rg - 0.5) * 160.0;
    vec2 windDrift = vec2(windKmH.x, -windKmH.y) * 0.008 * fallProgress;

    float swayX = sin(uTime * 1.9 + aPhase * 31.4) * 0.18 + cos(uTime * 1.1 + aDensityGate * 17.0) * 0.09;
    float swayZ = cos(uTime * 1.6 + aPhase * 23.1) * 0.16;

    float x = (uv.x - 0.5) * ${WORLD_WIDTH.toFixed(2)} + windDrift.x + swayX;
    float z = (0.5 - uv.y) * ${WORLD_DEPTH.toFixed(2)} + windDrift.y + swayZ;

    vec4 mvPos = modelViewMatrix * vec4(x, y, z, 1.0);
    gl_Position = projectionMatrix * mvPos;
    gl_PointSize = clamp((aSize * uPixelRatio * 24.0) / max(1.0, -mvPos.z), 1.2, 10.0)
                 * (0.75 + snow * 0.7);

    vTint = clamp(snow * 2.5, 0.0, 1.0);
    vAlpha = (0.5 + 0.45 * vTint) * sin(fallProgress * 3.14159);
  }
`;

const SNOW_FRAG = /* glsl */ `
  precision mediump float;
  varying float vAlpha;
  varying float vTint;
  void main() {
    if (vAlpha < 0.02) discard;
    vec2 c = gl_PointCoord - 0.5;
    float ang = atan(c.y, c.x);
    // soft hexagonal flake silhouette
    float hexR = 0.34 + 0.05 * cos(ang * 6.0);
    float d = length(c);
    if (d > hexR) discard;
    float soft = 1.0 - smoothstep(hexR * 0.35, hexR, d);
    float core = 1.0 - smoothstep(0.0, 0.13, d);
    vec3 icy = mix(vec3(0.82, 0.90, 1.0), vec3(0.98, 0.99, 1.0), vTint);
    gl_FragColor = vec4(mix(icy, vec3(1.0), core), vAlpha * soft);
  }
`;

export function PrecipitationParticles({
  showRain,
  showSnow,
  dem,
  weatherField,
  quality,
  is3D,
}: PrecipitationParticlesProps) {
  const rainMatRef = useRef<THREE.ShaderMaterial | null>(null);
  const snowMatRef = useRef<THREE.ShaderMaterial | null>(null);

  const count =
    quality === 'low'
      ? 2400
      : quality === 'medium'
        ? 5000
        : quality === 'high'
          ? 8000
          : 12000;

  // Build Rain LineSegments geometry (2 vertices per drop)
  const rainGeom = useMemo(() => {
    const pos = new Float32Array(count * 2 * 3);
    const phase = new Float32Array(count * 2);
    const gate = new Float32Array(count * 2);
    const tip = new Float32Array(count * 2);

    for (let i = 0; i < count; i++) {
      const u = ((Math.sin(i * 12.9898 + 1.2) * 43758.5453) % 1 + 1) % 1;
      const v = ((Math.sin(i * 78.233 + 3.4) * 29384.123) % 1 + 1) % 1;
      const ph = ((Math.sin(i * 45.164 + 5.6) * 19283.74) % 1 + 1) % 1;
      const gt = ((Math.sin(i * 91.732 + 7.8) * 31942.51) % 1 + 1) % 1;

      const idx = i * 2;
      pos[idx * 3] = u;
      pos[idx * 3 + 2] = v;
      phase[idx] = ph;
      gate[idx] = gt;
      tip[idx] = 0.0;

      pos[(idx + 1) * 3] = u;
      pos[(idx + 1) * 3 + 2] = v;
      phase[idx + 1] = ph;
      gate[idx + 1] = gt;
      tip[idx + 1] = 1.0;
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    g.setAttribute('aDensityGate', new THREE.BufferAttribute(gate, 1));
    g.setAttribute('aTip', new THREE.BufferAttribute(tip, 1));
    return g;
  }, [count]);

  // Build Snow Points geometry
  const snowGeom = useMemo(() => {
    const pos = new Float32Array(count * 3);
    const phase = new Float32Array(count);
    const gate = new Float32Array(count);
    const size = new Float32Array(count);

    for (let i = 0; i < count; i++) {
      const u = ((Math.sin(i * 19.123 + 2.1) * 41234.56) % 1 + 1) % 1;
      const v = ((Math.sin(i * 63.456 + 4.3) * 27319.84) % 1 + 1) % 1;
      const ph = ((Math.sin(i * 37.891 + 6.5) * 18421.37) % 1 + 1) % 1;
      const gt = ((Math.sin(i * 83.214 + 8.7) * 35812.92) % 1 + 1) % 1;
      const sz = 1.2 + (((Math.sin(i * 53.77) * 12345.67) % 1 + 1) % 1) * 1.8;

      pos[i * 3] = u;
      pos[i * 3 + 2] = v;
      phase[i] = ph;
      gate[i] = gt;
      size[i] = sz;
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    g.setAttribute('aDensityGate', new THREE.BufferAttribute(gate, 1));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    return g;
  }, [count]);

  useEffect(() => {
    return () => {
      rainGeom.dispose();
      snowGeom.dispose();
    };
  }, [rainGeom, snowGeom]);

  const sharedUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uWeatherA: { value: weatherField.texA },
      uWeatherB: { value: weatherField.texB },
      uDemTex: { value: dem.demTexture },
      uExaggeration: { value: 1.0 },
      uPixelRatio: {
        value: typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1,
      },
    }),
    [weatherField, dem.demTexture]
  );

  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const ex = is3D ? 1.0 : 0.12;
    if (rainMatRef.current) {
      rainMatRef.current.uniforms.uTime.value = t;
      rainMatRef.current.uniforms.uExaggeration.value = ex;
    }
    if (snowMatRef.current) {
      snowMatRef.current.uniforms.uTime.value = t;
      snowMatRef.current.uniforms.uExaggeration.value = ex;
    }
  });

  return (
    <group>
      {showRain && (
        <lineSegments geometry={rainGeom} frustumCulled={false} renderOrder={5}>
          <shaderMaterial
            ref={rainMatRef}
            vertexShader={RAIN_VERT}
            fragmentShader={RAIN_FRAG}
            uniforms={sharedUniforms}
            transparent
            depthWrite={false}
          />
        </lineSegments>
      )}

      {showSnow && (
        <points geometry={snowGeom} frustumCulled={false} renderOrder={6}>
          <shaderMaterial
            ref={snowMatRef}
            vertexShader={SNOW_VERT}
            fragmentShader={SNOW_FRAG}
            uniforms={sharedUniforms}
            transparent
            depthWrite={false}
          />
        </points>
      )}
    </group>
  );
}
