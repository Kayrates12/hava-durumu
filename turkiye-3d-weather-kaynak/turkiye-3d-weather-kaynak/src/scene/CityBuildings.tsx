import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { elevationToWorldY, isInBosphorus, lonLatToWorld } from '../shared/geo';
import type { DistrictBoundary, DistrictGeo, ProvinceGeo, QualityPreset } from '../shared/types';
import type { TurkeyDemData } from './demLoader';
import { sampleDemElevation } from './demLoader';

interface CityBuildingsProps {
  dem: TurkeyDemData;
  provinces: ProvinceGeo[];
  districts: DistrictGeo[];
  districtBoundaries?: DistrictBoundary[];
  selectedDistrictId: number | null;
  selectedProvinceId: number | null;
  quality: QualityPreset;
  visible: boolean;
  is3D: boolean;
}

type B = { x: number; y: number; z: number; sx: number; sy: number; sz: number; ry: number; color: THREE.Color };

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rnd(seed: number): [number, number] {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return [seed / 4294967296, seed];
}
function weightForProvince(name: string): number {
  const big = ['İstanbul', 'Ankara', 'İzmir', 'Bursa', 'Antalya', 'Kocaeli', 'Konya', 'Adana', 'Gaziantep', 'Eskişehir', 'Samsun', 'Trabzon', 'Mersin', 'Kayseri', 'Erzurum', 'Diyarbakır'];
  if (big.includes(name)) return 1.0;
  if (['Şanlıurfa', 'Hatay', 'Manisa', 'Aydın', 'Denizli', 'Tekirdağ', 'Muğla', 'Balıkesir', 'Sakarya', 'Kahramanmaraş', 'Van'].includes(name)) return 0.7;
  return 0.42;
}
function normName(v: string): string {
  return v
    .toLocaleLowerCase('tr-TR')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i').replace(/ğ/g, 'g').replace(/ü/g, 'u')
    .replace(/ş/g, 's').replace(/ö/g, 'o').replace(/ç/g, 'c')
    .replace(/[^a-z0-9]/g, '');
}

const MAX_BUILDINGS = 3400;
const MAX_ROOFS = 3400;
const MAX_HOUSE_ROOFS = 1800;
const MAX_ROADS = 900;
const MAX_PARKS = 140;
const MAX_TREES = 1000;

export function CityBuildings({
  dem,
  provinces,
  districts,
  districtBoundaries = [],
  selectedDistrictId,
  selectedProvinceId,
  quality,
  visible,
  is3D,
}: CityBuildingsProps) {
  const { camera } = useThree();
  const meshRef = useRef<THREE.InstancedMesh | null>(null);
  const roofRef = useRef<THREE.InstancedMesh | null>(null);
  const houseRoofRef = useRef<THREE.InstancedMesh | null>(null);
  const roadsRef = useRef<THREE.InstancedMesh | null>(null);
  const parkRef = useRef<THREE.InstancedMesh | null>(null);
  const treesRef = useRef<THREE.InstancedMesh | null>(null);
  const groupRef = useRef<THREE.Group | null>(null);
  const exagRef = useRef(is3D ? 1 : 0.12);
  const dummy = useMemo(() => new THREE.Object3D(), []);

  // Auto-focus nearby districts under the camera when zoomed in (continuous multi-district cityscape).
  const [autoDistrictIds, setAutoDistrictIds] = useState<number[]>([]);
  const autoKeyRef = useRef<string>('');
  const autoProvinceRef = useRef<number | null>(null);
  const lastCheck = useRef(0);
  const lastCamPos = useRef(new THREE.Vector3(999, 999, 999));
  const districtWorld = useMemo(
    () => districts.map((d) => { const [x, z] = lonLatToWorld(d.lon, d.lat); return { id: d.id, x, z, provinceId: d.provinceId }; }),
    [districts]
  );

  const selectedDistrict = useMemo(
    () => districts.find((d) => d.id === selectedDistrictId) ?? null,
    [districts, selectedDistrictId]
  );
  const activeDistricts = useMemo(() => {
    const map = new Map<number, DistrictGeo>();
    if (selectedDistrict) map.set(selectedDistrict.id, selectedDistrict);
    for (const id of autoDistrictIds) {
      const found = districts.find((d) => d.id === id);
      if (found) map.set(found.id, found);
    }
    return Array.from(map.values()).slice(0, 22);
  }, [districts, selectedDistrict, autoDistrictIds]);
  const primaryDistrict = activeDistricts[0] ?? null;

  const boundaryByKey = useMemo(() => {
    const m = new Map<string, DistrictBoundary>();
    for (const b of districtBoundaries) {
      m.set(`${b.provinceId}:${normName(b.name)}`, b);
    }
    return m;
  }, [districtBoundaries]);

  const { buildings, roofs, houseRoofs, roads, parks, trees } = useMemo(() => {
    const buildings: B[] = [];
    const roofs: B[] = [];
    const houseRoofs: B[] = [];
    const roads: B[] = [];
    const parks: B[] = [];
    const trees: B[] = [];
    // Warm sandstone / beige / tan city palette matching the 3D cityscape style
    const palette = ['#d6c4ae', '#cbb69d', '#e2d4c2', '#beaa92', '#d0bfa9', '#c4af97', '#dccdb9', '#b8a289', '#e5d8c7'].map((c) => new THREE.Color(c));
    const towerPalette = ['#dfd2c0', '#d2c2ae', '#e7dccb', '#c6b49e'].map((c) => new THREE.Color(c));
    const green = new THREE.Color('#356a44');
    const parkGreen = new THREE.Color('#2d5a37');
    const roadColor = new THREE.Color('#5a6475');
    const avenueColor = new THREE.Color('#475161');
    const flatRoofColor = new THREE.Color('#9e8d7c');
    const redRoofPalette = ['#d84a32', '#e35a3d', '#c43b26', '#cc4d34', '#b33522'].map((c) => new THREE.Color(c));
    const sidewalkColor = new THREE.Color('#8c95a3');

    const addBuilding = (
      lon: number,
      lat: number,
      seed: number,
      scale = 1,
      allowTower = false,
      streetScale = false
    ) => {
      if (buildings.length >= MAX_BUILDINGS) return;
      if (isInBosphorus(lon, lat)) return;
      const [x, z] = lonLatToWorld(lon, lat);
      const { meters, provinceId } = sampleDemElevation(dem, lon, lat);
      if (provinceId <= 0) return;
      const baseY = elevationToWorldY(Math.max(0, meters));
      let r1, r2, r3, r4, r5;
      [r1, seed] = rnd(seed); [r2, seed] = rnd(seed); [r3, seed] = rnd(seed); [r4, seed] = rnd(seed); [r5, seed] = rnd(seed);
      const isTower = allowTower && r5 > 0.968;
      const wBase = streetScale ? 0.0042 : 0.017;
      const wRand = streetScale ? 0.0068 : 0.026;
      const footprint = isTower ? wBase * 1.9 * scale : (wBase + r3 * wRand) * scale;
      const depth = isTower ? wBase * 1.9 * scale : (wBase + r4 * wRand * 1.05) * scale;
      const floors = isTower ? 22 + Math.floor(r1 * 18) : 2 + Math.floor(r5 * 7);
      const hUnit = streetScale ? 0.0022 : 0.011;
      const hBase = streetScale ? 0.0042 : 0.018;
      const h = (hBase + floors * hUnit) * scale;
      const srcPal = isTower ? towerPalette : palette;
      const color = srcPal[Math.floor(r1 * srcPal.length) % srcPal.length].clone();
      color.offsetHSL(0, 0, (r2 - 0.5) * 0.06);
      const groundY = baseY - 0.0008;
      buildings.push({ x, y: groundY, z, sx: footprint, sy: h, sz: depth, ry: r3 * Math.PI * 2, color });
      const useRedRoof = !isTower && r1 > 0.18;
      const rc = useRedRoof
        ? redRoofPalette[Math.floor(r2 * redRoofPalette.length) % redRoofPalette.length].clone().offsetHSL(0, 0, (r3 - 0.5) * 0.06)
        : flatRoofColor.clone().offsetHSL(0, 0, (r2 - 0.5) * 0.06);
      if (roofs.length < MAX_ROOFS) {
        roofs.push({
          x,
          y: groundY + h,
          z,
          sx: footprint * 1.1,
          sy: Math.max(0.0014, isTower ? 0.0025 : h * 0.14),
          sz: depth * 1.1,
          ry: r3 * Math.PI * 2,
          color: rc,
        });
      }
      if (!isTower && r4 > 0.45 && floors <= 6 && houseRoofs.length < MAX_HOUSE_ROOFS) {
        const tc = redRoofPalette[Math.floor(r4 * redRoofPalette.length) % redRoofPalette.length].clone().offsetHSL(0, 0, (r2 - 0.5) * 0.07);
        houseRoofs.push({ x, y: groundY + h, z, sx: footprint * 1.25, sy: h * 0.42, sz: depth * 1.25, ry: r3 * Math.PI * 2, color: tc });
      }
    };

    const addRoad = (lon: number, lat: number, len: number, wid: number, ry: number, main = false) => {
      if (roads.length >= MAX_ROADS || isInBosphorus(lon, lat)) return;
      const [x, z] = lonLatToWorld(lon, lat);
      const { meters, provinceId } = sampleDemElevation(dem, lon, lat);
      if (provinceId <= 0) return;
      const baseY = elevationToWorldY(Math.max(0, meters));
      roads.push({ x, y: baseY + (main ? 0.0014 : 0.001), z, sx: wid, sy: main ? 0.0015 : 0.001, sz: len, ry, color: main ? avenueColor : roadColor });
    };

    const addMark = (lon: number, lat: number, len: number, wid: number, ry: number) => {
      if (roads.length >= MAX_ROADS || isInBosphorus(lon, lat)) return;
      const [x, z] = lonLatToWorld(lon, lat);
      const { meters, provinceId } = sampleDemElevation(dem, lon, lat);
      if (provinceId <= 0) return;
      const baseY = elevationToWorldY(Math.max(0, meters));
      roads.push({ x, y: baseY + 0.0016, z, sx: wid, sy: 0.0006, sz: len, ry, color: new THREE.Color('#c9d2dd') });
    };

    const addTree = (lon: number, lat: number, seed: number, scale = 1) => {
      if (trees.length >= MAX_TREES || isInBosphorus(lon, lat)) return;
      const [x, z] = lonLatToWorld(lon, lat);
      const { meters, provinceId } = sampleDemElevation(dem, lon, lat);
      if (provinceId <= 0) return;
      const baseY = elevationToWorldY(Math.max(0, meters));
      let r1; [r1, seed] = rnd(seed);
      const s = (0.011 + r1 * 0.009) * scale;
      trees.push({ x, y: baseY, z, sx: s, sy: s * 2.2, sz: s, ry: r1 * Math.PI * 2, color: green.clone().offsetHSL(0, 0, (r1 - 0.5) * 0.1) });
    };

    const addPark = (lon: number, lat: number, size: number, seed: number) => {
      if (parks.length >= MAX_PARKS || isInBosphorus(lon, lat)) return;
      const [x, z] = lonLatToWorld(lon, lat);
      const { meters, provinceId } = sampleDemElevation(dem, lon, lat);
      if (provinceId <= 0) return;
      const baseY = elevationToWorldY(Math.max(0, meters));
      parks.push({ x, y: baseY + 0.001, z, sx: size, sy: 0.0012, sz: size * 0.8, ry: 0, color: parkGreen.clone() });
      let s2 = seed;
      for (let i = 0; i < 6; i++) {
        let a, b;
        [a, s2] = rnd(s2); [b, s2] = rnd(s2);
        addTree(lon + (a - 0.5) * size * 0.9, lat + (b - 0.5) * size * 0.7, s2 + i, 0.7);
      }
    };

    // Focused multi-district city view (dense street-scale cityscape across all visible districts)
    if (primaryDistrict) {
      const totalBudget = quality === 'low' ? 650 : quality === 'medium' ? 1200 : quality === 'high' ? 2000 : 2800;
      const populateDistrict = (distObj: DistrictGeo, count: number, isPrimary: boolean) => {
        let seed = hashStr('district:' + distObj.id);
        const bound = boundaryByKey.get(`${distObj.provinceId}:${normName(distObj.name)}`);
        const b = bound?.bbox;
        const lonSpan = b ? Math.max(0.032, (b[2] - b[0]) * 0.68) : 0.09;
        const latSpan = b ? Math.max(0.024, (b[3] - b[1]) * 0.68) : 0.075;
        const clon = bound?.lon ?? distObj.lon;
        const clat = bound?.lat ?? distObj.lat;

        const roadStepX = lonSpan / 4;
        const roadStepY = latSpan / 4;
        const mainW = Math.max(0.004, roadStepX * 0.1);
        addRoad(clon, clat, lonSpan * 1.6, mainW, 0, true);
        addRoad(clon, clat, latSpan * 1.6, mainW, Math.PI / 2, true);

        if (isPrimary) {
          for (let i = -3; i <= 3; i++) {
            if (i === 0) continue;
            addRoad(clon + i * roadStepX * 0.34, clat, latSpan * 1.4, Math.max(0.0018, roadStepX * 0.035), 0);
            addRoad(clon, clat + i * roadStepY * 0.34, lonSpan * 1.5, Math.max(0.0018, roadStepY * 0.035), Math.PI / 2);
          }
          // diagonal boulevard (organic, not a perfect grid)
          for (let i = -4; i <= 4; i++) {
            addRoad(clon + i * roadStepX * 0.3, clat + i * roadStepY * 0.3, lonSpan * 1.15, Math.max(0.0016, roadStepX * 0.028), Math.PI / 4);
          }
          // roundabout with a small green center
          const rr = Math.max(0.006, lonSpan * 0.075);
          for (let k = 0; k < 12; k++) {
            const ang = (k / 12) * Math.PI * 2;
            addRoad(clon + Math.cos(ang) * rr, clat + Math.sin(ang) * rr * 0.8, rr * 0.55, 0.0016, ang + Math.PI / 2);
          }
          addPark(clon, clat, rr * 1.15, seed);
          // white lane dashes on the main avenues
          for (let i = -7; i <= 7; i++) {
            addMark(clon, clat + i * roadStepY * 0.22, Math.max(0.0015, roadStepY * 0.05), 0.0007, Math.PI / 2);
            addMark(clon + i * roadStepX * 0.22, clat, Math.max(0.0015, roadStepX * 0.05), 0.0007, 0);
          }
        }

        for (let i = 0; i < count; i++) {
          let r1, r2, r3;
          [r1, seed] = rnd(seed); [r2, seed] = rnd(seed); [r3, seed] = rnd(seed);
          const dx = (r1 - 0.5) * lonSpan;
          const dy = (r2 - 0.5) * latSpan;
          if (Math.abs((dx / (roadStepX * 0.34 || 1)) % 1) < 0.08 || Math.abs((dy / (roadStepY * 0.34 || 1)) % 1) < 0.08) continue;
          const edge = Math.min(1, Math.hypot(dx / (lonSpan * 0.5), dy / (latSpan * 0.5)));
          if (edge > 0.92 && r3 > 0.35) continue;
          addBuilding(clon + dx, clat + dy, seed + i, 1.0 - edge * 0.2, edge < 0.55, true);
        }

        if (isPrimary) {
          for (let i = 0; i < 2; i++) {
            let a, b2;
            [a, seed] = rnd(seed); [b2, seed] = rnd(seed);
            addPark(clon + (a - 0.5) * lonSpan * 0.65, clat + (b2 - 0.5) * latSpan * 0.65, Math.max(0.01, lonSpan * 0.14), seed + i);
          }
        }
        const treeCount = Math.round(count * 0.12);
        for (let i = 0; i < treeCount; i++) {
          let r1, r2;
          [r1, seed] = rnd(seed); [r2, seed] = rnd(seed);
          addTree(clon + (r1 - 0.5) * lonSpan * 1.0, clat + (r2 - 0.5) * latSpan * 1.0, seed + i * 7, 0.55);
        }
      };

      const nDist = activeDistricts.length;
      const primaryCount = nDist === 1 ? totalBudget : Math.round(totalBudget * 0.18);
      const secCount = nDist > 1 ? Math.round((totalBudget * 0.82) / (nDist - 1)) : 0;
      activeDistricts.forEach((dObj, idx) => {
        populateDistrict(dObj, idx === 0 ? primaryCount : secCount, idx < 3);
      });
      return { buildings, roofs, houseRoofs, roads, parks, trees };
    }

    // Province-level overview buildings + a light road network (so flat areas are not empty)
    const perProvinceBase = quality === 'low' ? 12 : quality === 'medium' ? 20 : quality === 'high' ? 30 : 42;
    for (const p of provinces) {
      const w = weightForProvince(p.name);
      const isSel = selectedProvinceId === p.id;
      const count = Math.max(6, Math.round(perProvinceBase * w * (isSel ? 2.4 : 1)));
      let seed = hashStr(p.name + '|' + p.id);
      for (let i = 0; i < count; i++) {
        let r1, r2;
        [r1, seed] = rnd(seed); [r2, seed] = rnd(seed);
        const radius = (0.03 + r1 * 0.16) * (0.7 + w * 0.6);
        const ang = r2 * Math.PI * 2;
        addBuilding(p.lon + Math.cos(ang) * radius, p.lat + Math.sin(ang) * radius * 0.75, seed + i, isSel ? 1 : 0.85, false, false);
      }
      // light cross of roads through the settlement
      const rl = 0.32 * (0.7 + w * 0.6) * (isSel ? 1.4 : 1);
      addRoad(p.lon, p.lat, rl, isSel ? 0.012 : 0.008, 0, isSel);
      addRoad(p.lon, p.lat, rl, isSel ? 0.012 : 0.008, Math.PI / 2, isSel);
      if (isSel) addPark(p.lon + 0.045, p.lat - 0.02, 0.05, hashStr('park' + p.id));
    }
    return { buildings, roofs, houseRoofs, roads, parks, trees };
  }, [dem, provinces, districts, quality, activeDistricts, primaryDistrict, boundaryByKey, selectedProvinceId]);

  const syncMesh = (mesh: THREE.InstancedMesh | null, items: B[], yOffset = 0) => {
    if (!mesh) return;
    for (let i = 0; i < items.length; i++) {
      const b = items[i];
      dummy.position.set(b.x, b.y + b.sy / 2 + yOffset, b.z);
      dummy.rotation.set(0, b.ry, 0);
      dummy.scale.set(b.sx, b.sy, b.sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, b.color);
    }
    mesh.count = items.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  };

  // Re-sync whenever the layer is toggled back on (the meshes remount, so refs are new)
  useEffect(() => { if (visible) syncMesh(meshRef.current, buildings, 0); }, [buildings, visible]);
  useEffect(() => { if (visible) syncMesh(roofRef.current, roofs, 0); }, [roofs, visible]);
  useEffect(() => { if (visible) syncMesh(houseRoofRef.current, houseRoofs, 0); }, [houseRoofs, visible]);
  useEffect(() => { if (visible) syncMesh(roadsRef.current, roads, 0.0005); }, [roads, visible]);
  useEffect(() => { if (visible) syncMesh(parkRef.current, parks, 0.0004); }, [parks, visible]);
  useEffect(() => { if (visible) syncMesh(treesRef.current, trees, 0); }, [trees, visible]);

  useFrame((state, delta) => {
    // Smooth 2D/3D transition by scaling the group on Y (no per-frame matrix rebuilds).
    const target = is3D ? 1 : 0.12;
    const next = THREE.MathUtils.lerp(exagRef.current, target, Math.min(1, delta * 6));
    exagRef.current = next;
    if (groupRef.current) groupRef.current.scale.y = next;

    if (!visible) return;

    // Throttled auto-focus: when zoomed in, render buildings across all visible nearby districts.
    const now = state.clock.elapsedTime;
    if (now - lastCheck.current < 0.45) return;
    lastCheck.current = now;

    const pos = camera.position;
    // Wait until the camera settles: no regeneration (and no flicker) while panning/zooming.
    if (pos.distanceToSquared(lastCamPos.current) > 1.5) {
      lastCamPos.current.copy(pos);
      return;
    }
    lastCamPos.current.copy(pos);

    const dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    if (Math.abs(dir.y) < 0.02) return;
    const rawT = -pos.y / dir.y;
    if (rawT <= 0) return;
    const t = Math.min(rawT, Math.max(4, pos.y * 12));
    const gx = pos.x + dir.x * t;
    const gz = pos.z + dir.z * t;
    const dist = Math.sqrt(t * t + pos.y * pos.y);
    if (dist > 17) {
      // Keep the last cityscape visible instead of popping it out.
      return;
    }

    const nearby = districtWorld
      .map((d) => {
        const dx = d.x - gx;
        const dz = d.z - gz;
        return { id: d.id, provinceId: d.provinceId, d2: dx * dx + dz * dz };
      })
      .filter((item) => item.d2 < 8.5)
      .sort((a, b) => a.d2 - b.d2)
      .slice(0, 22);

    if (nearby.length === 0) return;
    const nearestProvince = nearby[0].provinceId;
    const prev = autoKeyRef.current ? autoKeyRef.current.split(',').map(Number) : [];
    // New province under the camera: start fresh. Same province: merge (sticky, no popping).
    const merged =
      autoProvinceRef.current === nearestProvince
        ? Array.from(new Set([...nearby.map((x) => x.id), ...prev])).slice(0, 22)
        : nearby.map((x) => x.id);
    autoProvinceRef.current = nearestProvince;

    const nextKey = merged.join(',');
    if (nextKey !== autoKeyRef.current) {
      autoKeyRef.current = nextKey;
      setAutoDistrictIds(merged);
    }
  });

  if (!visible) return null;

  return (
    <group ref={groupRef}>
      <instancedMesh ref={parkRef} args={[undefined, undefined, MAX_PARKS]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial roughness={0.95} metalness={0} />
      </instancedMesh>
      <instancedMesh ref={roadsRef} args={[undefined, undefined, MAX_ROADS]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial roughness={0.92} metalness={0.02} />
      </instancedMesh>
      <instancedMesh ref={meshRef} args={[undefined, undefined, MAX_BUILDINGS]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial roughness={0.76} metalness={0.02} />
      </instancedMesh>
      <instancedMesh ref={roofRef} args={[undefined, undefined, MAX_ROOFS]} frustumCulled={false}>
        <boxGeometry args={[1, 1, 1]} />
        <meshStandardMaterial roughness={0.68} metalness={0.02} />
      </instancedMesh>
      <instancedMesh ref={houseRoofRef} args={[undefined, undefined, MAX_HOUSE_ROOFS]} frustumCulled={false}>
        <coneGeometry args={[0.72, 1, 4]} />
        <meshStandardMaterial roughness={0.68} metalness={0.0} />
      </instancedMesh>
      <instancedMesh ref={treesRef} args={[undefined, undefined, MAX_TREES]} frustumCulled={false}>
        <coneGeometry args={[0.7, 1, 6]} />
        <meshStandardMaterial roughness={0.88} metalness={0.0} />
      </instancedMesh>
    </group>
  );
}
