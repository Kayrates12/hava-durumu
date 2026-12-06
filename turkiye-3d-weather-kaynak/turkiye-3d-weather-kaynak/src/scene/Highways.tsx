import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { elevationToWorldY, isInBosphorus, lonLatToWorld } from '../shared/geo';
import type { TurkeyDemData } from './demLoader';
import { sampleDemElevation } from './demLoader';

interface HighwaysProps {
  dem: TurkeyDemData;
  /** Real OSM motorway polylines as [lon, lat] pairs. */
  lines: number[][][];
  visible: boolean;
  is3D: boolean;
}

function buildRibbonGeometry(
  lines: number[][][],
  dem: TurkeyDemData,
  halfWidth: number,
  yBias: number
): THREE.BufferGeometry {
  const positions: number[] = [];
  const indices: number[] = [];
  let vertOffset = 0;

  for (const line of lines) {
    if (line.length < 2) continue;
    const pts: Array<[number, number, number]> = [];
    for (const [lon, lat] of line) {
      const [x, z] = lonLatToWorld(lon, lat);
      const { meters } = sampleDemElevation(dem, lon, lat);
      const inWater = isInBosphorus(lon, lat);
      const y = (inWater ? 0.01 : elevationToWorldY(Math.max(0, meters))) + yBias;
      pts.push([x, y, z]);
    }

    for (let i = 0; i < pts.length; i++) {
      const [x, y, z] = pts[i];
      const prev = pts[Math.max(0, i - 1)];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      let dx = next[0] - prev[0];
      let dz = next[2] - prev[2];
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;
      const nx = -dz * halfWidth;
      const nz = dx * halfWidth;
      positions.push(x - nx, y, z - nz, x + nx, y, z + nz);

      if (i > 0) {
        const a = vertOffset + (i - 1) * 2;
        const b = a + 1;
        const c = vertOffset + i * 2;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    vertOffset += pts.length * 2;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setIndex(indices);
  return geom;
}

/**
 * Real OpenStreetMap motorway network draped as asphalt ribbons over the 3D terrain.
 * Data: © OpenStreetMap contributors (ODbL).
 */
export function Highways({ dem, lines, visible, is3D }: HighwaysProps) {
  const groupRef = useRef<THREE.Group | null>(null);
  const exagRef = useRef(is3D ? 1 : 0.12);

  const asphaltGeom = useMemo(
    () => buildRibbonGeometry(lines, dem, 0.009, 0.0028),
    [dem, lines]
  );
  const laneGeom = useMemo(
    () => buildRibbonGeometry(lines, dem, 0.0015, 0.0038),
    [dem, lines]
  );

  useEffect(() => {
    return () => {
      asphaltGeom.dispose();
      laneGeom.dispose();
    };
  }, [asphaltGeom, laneGeom]);

  useFrame((_state, delta) => {
    const target = is3D ? 1 : 0.12;
    const next = THREE.MathUtils.lerp(exagRef.current, target, Math.min(1, delta * 6));
    exagRef.current = next;
    if (groupRef.current) groupRef.current.scale.y = next;
  });

  if (!visible) return null;

  return (
    <group ref={groupRef}>
      <mesh geometry={asphaltGeom} renderOrder={1}>
        <meshBasicMaterial
          color="#2c3545"
          transparent
          opacity={0.92}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <mesh geometry={laneGeom} renderOrder={2}>
        <meshBasicMaterial
          color="#d9a441"
          transparent
          opacity={0.5}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
    </group>
  );
}
