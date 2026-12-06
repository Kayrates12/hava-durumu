import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { Snowflake } from 'lucide-react';
import {
  WORLD_DEPTH,
  WORLD_WIDTH,
  elevationToWorldY,
  lonLatToWorld,
} from '../shared/geo';
import {
  computePreviewSnowCm,
  formatSnowCm,
  snowDepthBadgeColor,
} from '../shared/snowScale';
import type { DistrictBoundary, DistrictGeo, MapLayerId, PointWeather, ProvinceGeo, ProvinceWeatherSummary, QualityPreset } from '../shared/types';
import type { TurkeyDemData } from './demLoader';
import { sampleDemElevation } from './demLoader';
import type { WeatherFieldTextures } from './weatherFieldTexture';

interface ProvinceBordersAndMarkersProps {
  dem: TurkeyDemData;
  provinces: ProvinceGeo[];
  districts: DistrictGeo[];
  districtBoundaries: DistrictBoundary[];
  districtWeather: Record<number, PointWeather>;
  forecastMode: boolean;
  weatherMap: Record<number, ProvinceWeatherSummary>;
  weatherField: WeatherFieldTextures;
  activeLayers: Set<MapLayerId>;
  snowPreview: boolean;
  quality: QualityPreset;
  selectedProvinceId: number | null;
  hoveredProvinceId: number | null;
  selectedDistrictId: number | null;
  onSelectProvince: (id: number) => void;
  onSelectDistrict: (id: number) => void;
  onHoverProvince: (id: number | null) => void;
}

const MAJOR_PROVINCE_IDS = new Set([
  34, // İstanbul
  6,  // Ankara
  35, // İzmir
  7,  // Antalya
  16, // Bursa
  1,  // Adana
  42, // Konya
  27, // Gaziantep
  61, // Trabzon
  25, // Erzurum
  65, // Van
  21, // Diyarbakır
  55, // Samsun
  38, // Kayseri
  26, // Eskişehir
  48, // Muğla
  17, // Çanakkale
  53, // Rize
  36, // Kars
]);

function buildBorderGeometry(
  provinces: ProvinceGeo[],
  dem: TurkeyDemData,
  exaggeration: number
): THREE.BufferGeometry {
  const verts: number[] = [];
  for (const p of provinces) {
    for (const poly of p.polygons) {
      for (const ring of poly) {
        for (let i = 0; i < ring.length - 1; i++) {
          const [lon1, lat1] = ring[i];
          const [lon2, lat2] = ring[i + 1];
          const [x1, z1] = lonLatToWorld(lon1, lat1);
          const [x2, z2] = lonLatToWorld(lon2, lat2);
          const e1 = Math.max(0, sampleDemElevation(dem, lon1, lat1).meters);
          const e2 = Math.max(0, sampleDemElevation(dem, lon2, lat2).meters);
          const y1 = elevationToWorldY(e1) * exaggeration + 0.028;
          const y2 = elevationToWorldY(e2) * exaggeration + 0.028;
          verts.push(x1, y1, z1, x2, y2, z2);
        }
      }
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  return geom;
}

const WIND_VERT = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uWeatherB;
  uniform sampler2D uDemTex;
  uniform float uExaggeration;

  attribute float aPhase;
  attribute float aTrailOffset; // 0 = head, 1 = tail

  varying float vAlpha;
  varying float vSpeedNorm;

  void main() {
    // Seed position in UV [0..1]
    vec2 seedUv = position.xz;

    // Sample wind at seed area
    vec4 wB = texture2D(uWeatherB, seedUv);
    vec2 windVec = (wB.rg - 0.5) * 160.0; // km/h
    float speed = length(windVec);
    vSpeedNorm = clamp(speed / 55.0, 0.0, 1.0);

    vec2 dir = speed > 0.2 ? normalize(windVec) : vec2(1.0, 0.0);
    // Move smoothly along wind direction
    float travel = fract(aPhase + uTime * (0.04 + speed * 0.0022));
    vec2 uv = fract(seedUv + dir * (travel - 0.5) * 0.14 - dir * aTrailOffset * (0.012 + speed * 0.0006));

    // Only show inside/around Turkey
    float trMask = texture2D(uDemTex, uv).g;
    float demH = texture2D(uDemTex, uv).r * 5200.0 * 0.00014 * uExaggeration;

    float x = (uv.x - 0.5) * ${WORLD_WIDTH.toFixed(2)};
    float z = (0.5 - uv.y) * ${WORLD_DEPTH.toFixed(2)};
    float y = max(0.08, demH) + 0.32;

    float edgeFade = sin(travel * 3.14159);
    vAlpha = edgeFade * (1.0 - aTrailOffset * 0.85) * mix(0.28, 0.95, trMask);

    gl_Position = projectionMatrix * modelViewMatrix * vec4(x, y, z, 1.0);
  }
`;

const WIND_FRAG = /* glsl */ `
  precision mediump float;
  varying float vAlpha;
  varying float vSpeedNorm;

  void main() {
    vec3 slow = vec3(0.32, 0.78, 0.96);
    vec3 fast = vec3(0.95, 0.86, 0.35);
    vec3 col = mix(slow, fast, vSpeedNorm);
    gl_FragColor = vec4(col, vAlpha * 0.78);
  }
`;

export function ProvinceBordersAndMarkers({
  dem,
  provinces,
  districts,
  districtBoundaries,
  districtWeather,
  forecastMode,
  weatherMap,
  weatherField,
  activeLayers,
  snowPreview,
  quality,
  selectedProvinceId,
  hoveredProvinceId,
  selectedDistrictId,
  onSelectProvince,
  onSelectDistrict,
  onHoverProvince,
}: ProvinceBordersAndMarkersProps) {
  const is3D = activeLayers.has('terrain3d');
  const exaggeration = is3D ? 1.0 : 0.12;
  const showWind = activeLayers.has('wind');

  const [camDistance, setCamDistance] = useState(28);
  const [camTarget, setCamTarget] = useState<[number, number]>([0, 0]);
  const lastCamUpdate = useRef(0);
  const windMatRef = useRef<THREE.ShaderMaterial | null>(null);
  const instRef = useRef<THREE.InstancedMesh | null>(null);

  const allBordersGeom = useMemo(
    () => buildBorderGeometry(provinces, dem, exaggeration),
    [provinces, dem, exaggeration]
  );

  const highlightProvs = useMemo(() => {
    const list: ProvinceGeo[] = [];
    if (selectedProvinceId) {
      const p = provinces.find((x) => x.id === selectedProvinceId);
      if (p) list.push(p);
    }
    if (hoveredProvinceId && hoveredProvinceId !== selectedProvinceId) {
      const p = provinces.find((x) => x.id === hoveredProvinceId);
      if (p) list.push(p);
    }
    return list;
  }, [provinces, selectedProvinceId, hoveredProvinceId]);

  const highlightBorderGeom = useMemo(
    () => buildBorderGeometry(highlightProvs, dem, exaggeration + 0.015),
    [highlightProvs, dem, exaggeration]
  );

  useEffect(() => {
    return () => {
      allBordersGeom.dispose();
    };
  }, [allBordersGeom]);

  useEffect(() => {
    return () => {
      highlightBorderGeom.dispose();
    };
  }, [highlightBorderGeom]);

  // Precompute 3D positions of all 81 province centers
  const provinceNodes = useMemo(() => {
    return provinces.map((p) => {
      const [x, z] = lonLatToWorld(p.lon, p.lat);
      const { meters } = sampleDemElevation(dem, p.lon, p.lat);
      const y = elevationToWorldY(Math.max(0, meters)) * exaggeration + 0.08;
      return { p, x, y, z };
    });
  }, [provinces, dem, exaggeration]);

  // District labels: shown when zoomed in (requested: "yaklaşınca ilçe isimlerini göster")
  const districtNodes = useMemo(() => {
    const base = districts.map((d) => {
      const [x, z] = lonLatToWorld(d.lon, d.lat);
      const { meters } = sampleDemElevation(dem, d.lon, d.lat);
      const y = elevationToWorldY(Math.max(0, meters)) * exaggeration + 0.002;
      return { d, x, y, z, elevMeters: Math.max(0, meters), isSubLandmark: false };
    });
    // Iconic Bosphorus neighborhoods for close-up urban orientation (click selects parent district)
    const subSeeds = [
      { key: 'yildiz', name: 'Yıldız', parentName: 'Beşiktaş', provinceId: 34, lon: 29.011, lat: 41.049 },
      { key: 'cengelkoy', name: 'Çengelköy', parentName: 'Üsküdar', provinceId: 34, lon: 29.056, lat: 41.051 },
    ];
    for (const sub of subSeeds) {
      const parent = districts.find((x) => x.provinceId === sub.provinceId && x.name === sub.parentName);
      if (!parent) continue;
      const [x, z] = lonLatToWorld(sub.lon, sub.lat);
      const { meters } = sampleDemElevation(dem, sub.lon, sub.lat);
      const y = elevationToWorldY(Math.max(0, meters)) * exaggeration + 0.002;
      base.push({
        d: { ...parent, name: sub.name, lon: sub.lon, lat: sub.lat },
        x,
        y,
        z,
        elevMeters: Math.max(0, meters),
        isSubLandmark: true,
      });
    }
    return base;
  }, [districts, dem, exaggeration]);

  // District boundaries for selected/focused province (real GADM boundaries)
  const districtBorderGeom = useMemo(() => {
    if (!activeLayers.has('districtBorders')) return null;
    // Only draw district borders for the selected province (hover changes would recompute too often)
    const focusId = selectedProvinceId;
    if (!focusId) return null;
    const pts: number[] = [];
    for (const d of districtBoundaries) {
      if (d.provinceId !== focusId) continue;
      for (const poly of d.polygons) {
        for (const ring of poly) {
          for (let i = 0; i < ring.length - 1; i++) {
            const a = ring[i];
            const b = ring[i + 1];
            const [x0, z0] = lonLatToWorld(a[0], a[1]);
            const [x1, z1] = lonLatToWorld(b[0], b[1]);
            const e0 = sampleDemElevation(dem, a[0], a[1]).meters;
            const e1 = sampleDemElevation(dem, b[0], b[1]).meters;
            if (e0 <= 1.2 && e1 <= 1.2) continue;
            const y0 = elevationToWorldY(Math.max(0, e0)) + 0.008;
            const y1 = elevationToWorldY(Math.max(0, e1)) + 0.008;
            pts.push(x0, y0, z0, x1, y1, z1);
          }
        }
      }
    }
    if (pts.length === 0) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, [districtBoundaries, dem, selectedProvinceId, activeLayers]);

  const selectedDistrictGeom = useMemo(() => {
    if (!selectedDistrictId) return null;
    const sel = districts.find((x) => x.id === selectedDistrictId);
    if (!sel) return null;
    const norm = (v:string) => v.toLocaleLowerCase('tr-TR').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/ı/g,'i').replace(/ğ/g,'g').replace(/ü/g,'u').replace(/ş/g,'s').replace(/ö/g,'o').replace(/ç/g,'c').replace(/[^a-z0-9]/g,'');
    const d = districtBoundaries.find((x) => x.provinceId === sel.provinceId && norm(x.name) === norm(sel.name));
    if (!d) return null;
    const pts: number[] = [];
    for (const poly of d.polygons) {
      for (const ring of poly) {
        for (let i = 0; i < ring.length - 1; i++) {
          const a = ring[i]; const b = ring[i+1];
          const [x0,z0]=lonLatToWorld(a[0],a[1]); const [x1,z1]=lonLatToWorld(b[0],b[1]);
          const e0 = sampleDemElevation(dem, a[0], a[1]).meters;
          const e1 = sampleDemElevation(dem, b[0], b[1]).meters;
          pts.push(x0, elevationToWorldY(Math.max(0,e0))+0.035, z0, x1, elevationToWorldY(Math.max(0,e1))+0.035, z1);
        }
      }
    }
    if (!pts.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    return g;
  }, [districtBoundaries, districts, dem, selectedDistrictId]);

  // Update instanced pin transforms & colors
  useEffect(() => {
    const mesh = instRef.current;
    if (!mesh) return;
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    provinceNodes.forEach(({ p, x, y, z }, idx) => {
      const isSelected = p.id === selectedProvinceId;
      const isHovered = p.id === hoveredProvinceId;
      const scale = isSelected ? 1.35 : isHovered ? 1.2 : 0.85;

      dummy.position.set(x, y, z);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(idx, dummy.matrix);

      if (isSelected) {
        color.set('#38bdf8');
      } else if (isHovered) {
        color.set('#bae6fd');
      } else {
        const w = weatherMap[p.id];
        const t = w?.temperature;
        if (t !== null && t !== undefined) {
          if (t <= 0) color.set('#60a5fa');
          else if (t <= 10) color.set('#38bdf8');
          else if (t <= 20) color.set('#34d399');
          else color.set('#fbbf24');
        } else {
          color.set('#94a3b8');
        }
      }
      mesh.setColorAt(idx, color);
    });

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }, [provinceNodes, selectedProvinceId, hoveredProvinceId, weatherMap]);

  // Wind streamlines geometry (pairs of head/tail vertices)
  const windGeom = useMemo(() => {
    const count = quality === 'low' ? 280 : quality === 'medium' ? 520 : 880;
    const pos = new Float32Array(count * 2 * 3);
    const phase = new Float32Array(count * 2);
    const trail = new Float32Array(count * 2);

    for (let i = 0; i < count; i++) {
      // Deterministic pseudo-random spread across Turkey UV
      const u = ((Math.sin(i * 12.9898) * 43758.5453) % 1 + 1) % 1;
      const v = ((Math.sin(i * 78.233) * 29384.123) % 1 + 1) % 1;
      const ph = ((Math.sin(i * 45.164) * 19283.74) % 1 + 1) % 1;

      const i2 = i * 2;
      pos[i2 * 3] = u;
      pos[i2 * 3 + 2] = v;
      phase[i2] = ph;
      trail[i2] = 0.0;

      pos[(i2 + 1) * 3] = u;
      pos[(i2 + 1) * 3 + 2] = v;
      phase[i2 + 1] = ph;
      trail[i2 + 1] = 1.0;
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    g.setAttribute('aTrailOffset', new THREE.BufferAttribute(trail, 1));
    return g;
  }, [quality]);

  useEffect(() => {
    return () => windGeom.dispose();
  }, [windGeom]);

  const windUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uWeatherB: { value: weatherField.texB },
      uDemTex: { value: dem.demTexture },
      uExaggeration: { value: 1.0 },
    }),
    [weatherField.texB, dem.demTexture]
  );

  useFrame((state) => {
    if (windMatRef.current) {
      windMatRef.current.uniforms.uTime.value = state.clock.elapsedTime;
      windMatRef.current.uniforms.uExaggeration.value = exaggeration;
    }

    // Throttle LOD label calculation (~4 Hz) with proportional delta thresholds for smooth close-up zooming
    const now = state.clock.elapsedTime;
    if (now - lastCamUpdate.current > 0.24) {
      lastCamUpdate.current = now;
      const camY = state.camera.position.y;
      let dist = state.camera.position.length();
      const dir = new THREE.Vector3();
      state.camera.getWorldDirection(dir);
      if (Math.abs(dir.y) > 0.02) {
        const rawT = -camY / dir.y;
        const maxT = Math.max(4, camY * 14);
        const t = Math.min(Math.max(0.02, rawT), maxT);
        if (rawT > 0) {
          const nx = state.camera.position.x + dir.x * t;
          const nz = state.camera.position.z + dir.z * t;
          dist = Math.sqrt(t * t + camY * camY);
          const posThresh = Math.max(0.04, dist * 0.08);
          setCamTarget((prev) =>
            Math.abs(prev[0] - nx) + Math.abs(prev[1] - nz) > posThresh ? [nx, nz] : prev
          );
        }
      }
      const distThresh = Math.max(0.03, dist * 0.06);
      setCamDistance((prev) => (Math.abs(prev - dist) > distThresh ? dist : prev));
    }
  });

  // Decide which of the 81 province labels to show based on zoom LOD
  const visibleLabels = useMemo(() => {
    return provinceNodes.filter(({ p, x, z }) => {
      // Hide province labels when zoomed into district/city scale (unless hovered)
      if (camDistance < 12) return p.id === hoveredProvinceId;
      if (p.id === selectedProvinceId || p.id === hoveredProvinceId) return true;
      const dx = x - camTarget[0];
      const dz = z - camTarget[1];
      const dist2 = dx * dx + dz * dz;
      if (selectedProvinceId && camDistance < 22) return false;
      if (camDistance < 14) return dist2 < 90;
      if (camDistance < 24) return MAJOR_PROVINCE_IDS.has(p.id) && dist2 < 160;
      if (camDistance < 36) return MAJOR_PROVINCE_IDS.has(p.id) || dist2 < 50;
      return MAJOR_PROVINCE_IDS.has(p.id);
    });
  }, [provinceNodes, selectedProvinceId, hoveredProvinceId, camDistance, camTarget]);

  const visibleDistrictLabels = useMemo(() => {
    // District names only appear when genuinely close to the ground.
    if (camDistance > 16) return [];

    // Focus the province under the camera (not the panel selection, which may be far away).
    let focusProvinceId: number | null = hoveredProvinceId ?? null;
    let nearestId: number | null = null;
    let nearestD2 = Infinity;
    for (const pn of provinceNodes) {
      const dx = pn.x - camTarget[0];
      const dz = pn.z - camTarget[1];
      const d2 = dx * dx + dz * dz;
      if (d2 < nearestD2) { nearestD2 = d2; nearestId = pn.p.id; }
    }
    if (nearestId !== null && nearestD2 < 80) focusProvinceId = nearestId;

    const maxDist2 = camDistance < 6 ? 80 : camDistance < 10 ? 40 : 18;
    const budget =
      camDistance > 10 ? 10 :
      camDistance > 6 ? 16 :
      camDistance > 3 ? 20 : 24;

    const scored: Array<{ n: (typeof districtNodes)[number]; d2: number; focused: boolean }> = [];
    for (const n of districtNodes) {
      if (n.isSubLandmark && camDistance > 10.5) continue;
      const focused = focusProvinceId !== null && n.d.provinceId === focusProvinceId;
      const dx = n.x - camTarget[0];
      const dz = n.z - camTarget[1];
      const d2 = dx * dx + dz * dz;
      if (focused ? camDistance < 15 : d2 <= maxDist2) scored.push({ n, d2, focused });
    }

    scored.sort((a, b) => {
      if (a.focused !== b.focused) return a.focused ? -1 : 1;
      return a.d2 - b.d2;
    });

    // Greedy collision filter preventing label pile-ups at all zoom levels
    const sepX = Math.max(0.032, camDistance * 0.085);
    const sepZ = Math.max(0.018, camDistance * 0.045);
    const picked: typeof scored = [];
    for (const cand of scored) {
      if (picked.length >= budget) break;
      let ok = true;
      for (const kept of picked) {
        if (Math.abs(cand.n.x - kept.n.x) < sepX && Math.abs(cand.n.z - kept.n.z) < sepZ) {
          ok = false;
          break;
        }
      }
      if (ok) picked.push(cand);
    }
    return picked.map((s) => s.n);
  }, [districtNodes, provinceNodes, camDistance, camTarget, selectedProvinceId, hoveredProvinceId]);

  return (
    <group>
      {/* District borders (focused province, subtle and faded when zoomed close) */}
      {districtBorderGeom && (
        <lineSegments geometry={districtBorderGeom}>
          <lineBasicMaterial color="#7dd3fc" transparent opacity={camDistance < 8 ? 0.12 : 0.24} depthWrite={false} />
        </lineSegments>
      )}
      {selectedDistrictGeom && (
        <lineSegments geometry={selectedDistrictGeom}>
          <lineBasicMaterial color="#34d399" transparent opacity={0.45} depthWrite={false} />
        </lineSegments>
      )}
      {/* All 81 province GeoJSON borders */}
      <lineSegments geometry={allBordersGeom}>
        <lineBasicMaterial color="#60a5fa" transparent opacity={camDistance < 12 ? 0.1 : 0.25} depthWrite={false} />
      </lineSegments>

      {/* Highlighted selected/hovered province borders */}
      {highlightProvs.length > 0 && camDistance >= 10 && (
        <lineSegments geometry={highlightBorderGeom}>
          <lineBasicMaterial color="#7dd3fc" transparent opacity={0.75} depthWrite={false} />
        </lineSegments>
      )}

      {/* Instanced interactive 81 province nodes (hidden when zoomed into city level so they never cover districts) */}
      <instancedMesh
        ref={instRef}
        frustumCulled={false}
        visible={camDistance >= 13}
        args={[undefined, undefined, provinceNodes.length]}
        onClick={(e) => {
          if (e.delta > 6 || camDistance < 13) return;
          e.stopPropagation();
          if (typeof e.instanceId === 'number' && provinceNodes[e.instanceId]) {
            onSelectProvince(provinceNodes[e.instanceId].p.id);
          }
        }}
        onPointerMove={(e) => {
          if (camDistance < 13) return;
          e.stopPropagation();
          if (typeof e.instanceId === 'number' && provinceNodes[e.instanceId]) {
            onHoverProvince(provinceNodes[e.instanceId].p.id);
            document.body.style.cursor = 'pointer';
          }
        }}
        onPointerOut={() => {
          onHoverProvince(null);
          document.body.style.cursor = 'auto';
        }}
      >
        <sphereGeometry args={[0.048, 10, 10]} />
        <meshBasicMaterial />
      </instancedMesh>

      {/* Smart LOD province labels */}
      {visibleLabels.map(({ p, x, y, z }) => {
        const w = weatherMap[p.id];
        const isSelected = p.id === selectedProvinceId;
        const isHovered = p.id === hoveredProvinceId;
        const tempStr =
          w?.temperature !== null && w?.temperature !== undefined
            ? `${Math.round(w.temperature)}°C`
            : '';
        const snowCm =
          (w?.snowDepth ?? 0) > 0
            ? w?.snowDepth
            : (w?.snowfall ?? 0) > 0.05
              ? w?.snowfall
              : null;
        const rainMm = w?.precipitation;
        const precipStr =
          snowCm !== null && snowCm !== undefined
            ? `${snowCm.toFixed(1)}cm`
            : rainMm !== null && rainMm !== undefined && rainMm > 0
              ? `${rainMm.toFixed(1)}mm`
              : '';

        return (
          <Html
            key={p.id}
            position={[x, y + 0.16, z]}
            center
            distanceFactor={Math.max(2, camDistance)}
            zIndexRange={[10, 0]}
            style={{ pointerEvents: 'none' }}
          >
            <div
              className={`px-1 py-[1px] rounded whitespace-nowrap transition-all border backdrop-blur-sm select-none ${
                isSelected
                  ? 'text-[5.5px] font-semibold bg-sky-500/90 text-white border-sky-300/80 shadow-lg shadow-sky-500/20'
                  : isHovered
                    ? 'text-[5px] font-medium bg-slate-900/80 text-sky-100 border-sky-400/50'
                    : (camDistance < 14
                        ? 'text-[5px] font-medium bg-slate-950/15 text-slate-200/65 border-white/5 shadow-none'
                        : 'text-[7px] font-medium bg-slate-950/45 text-slate-100/90 border-white/10')
              }`}
            >
              <span>{p.name}</span>
              {tempStr && !(camDistance < 14 && !isSelected && !isHovered) && (
                <span className={`ml-1 font-mono font-semibold ${camDistance < 16 ? 'text-sky-300/65' : 'text-sky-300'}`}>
                  {tempStr}
                </span>
              )}
              {precipStr && !(camDistance < 14 && !isSelected && !isHovered) && (
                <span className={`ml-1 font-mono ${snowCm !== null ? 'text-cyan-200/85' : 'text-sky-300/80'}`}>
                  {precipStr}
                </span>
              )}
            </div>
          </Html>
        );
      })}

      {/* Zoomed-in District Pin Callouts (name + snow/weather pill + vertical stem + ground dot) */}
      {visibleDistrictLabels.map(({ d, x, y, z, elevMeters, isSubLandmark }) => {
        const selected = selectedDistrictId === d.id && !isSubLandmark;
        const w = weatherMap[d.provinceId];
        const dw = districtWeather[d.id];
        const temp = dw?.temperature ?? w?.temperature;
        const liveSnowDepth = dw?.snowDepth ?? w?.snowDepth ?? null;
        const liveSnowFall = dw?.snowfall ?? w?.snowfall ?? null;
        const liveSnowCm =
          liveSnowDepth !== null && liveSnowDepth > 0.05
            ? liveSnowDepth
            : liveSnowFall !== null && liveSnowFall > 0.05
              ? liveSnowFall
              : null;
        const showSnowMode = activeLayers.has('snowDepth') && (snowPreview || liveSnowCm !== null);
        const snowCm = snowPreview
          ? computePreviewSnowCm(d.lon, d.lat, elevMeters)
          : liveSnowCm;
        const rainMm = dw?.precipitation ?? w?.precipitation;
        const tempStr = temp !== null && temp !== undefined ? `${Math.round(temp)}°` : '';
        const rainStr =
          rainMm !== null && rainMm !== undefined && rainMm > 0.05
            ? `${rainMm.toFixed(1)}mm`
            : '';

        return (
          <Html
            key={isSubLandmark ? `sub-${d.name}` : `d-${d.id}`}
            position={[x, y, z]}
            zIndexRange={[12, 0]}
            style={{ pointerEvents: 'none' }}
          >
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelectDistrict(d.id);
              }}
              style={{ transform: 'translate(-50%, calc(-100% + 4px))', pointerEvents: 'auto' }}
              className="group flex flex-col items-center cursor-pointer select-none focus:outline-none"
            >
              <div className="flex items-center gap-1.5 whitespace-nowrap">
                <span
                  className={`text-[11px] sm:text-xs font-bold tracking-tight drop-shadow-[0_1.5px_3px_rgba(0,0,0,0.95)] ${
                    selected ? 'text-sky-200' : 'text-white group-hover:text-sky-200'
                  }`}
                >
                  {d.name}
                </span>

                {showSnowMode && snowCm !== null ? (
                  <span
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] sm:text-[11px] font-bold text-white shadow-lg border border-white/25"
                    style={{ backgroundColor: snowDepthBadgeColor(snowCm) }}
                  >
                    <Snowflake className="w-3 h-3 shrink-0" />
                    <span className="font-mono leading-none">{formatSnowCm(snowCm)}</span>
                  </span>
                ) : (tempStr || rainStr) ? (
                  <span
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold border shadow-md backdrop-blur-sm ${
                      selected
                        ? 'bg-sky-600/90 text-white border-sky-200/70'
                        : 'bg-slate-900/85 text-slate-100 border-white/20 group-hover:border-sky-300/60'
                    }`}
                  >
                    {tempStr && <span className="font-mono">{tempStr}</span>}
                    {rainStr && <span className="font-mono text-sky-300">{rainStr}</span>}
                  </span>
                ) : null}
              </div>

              {/* Pin stem + ground anchor dot */}
              <div className="w-[1.5px] h-5 sm:h-6 bg-slate-900/90 shadow-[0_0_2px_rgba(255,255,255,0.45)]" />
              <div className="w-2 h-2 rounded-full bg-white border-[1.5px] border-slate-950 shadow-md" />
            </button>
          </Html>
        );
      })}

      {/* Animated Wind Streamlines Layer */}
      {showWind && (
        <lineSegments geometry={windGeom} frustumCulled={false}>
          <shaderMaterial
            ref={windMatRef}
            vertexShader={WIND_VERT}
            fragmentShader={WIND_FRAG}
            uniforms={windUniforms}
            transparent
            depthWrite={false}
          />
        </lineSegments>
      )}
    </group>
  );
}
