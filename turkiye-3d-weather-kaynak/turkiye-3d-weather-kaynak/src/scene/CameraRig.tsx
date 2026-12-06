import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib';
import { elevationToWorldY, lonLatToWorld } from '../shared/geo';
import type { ProvinceGeo } from '../shared/types';
import type { TurkeyDemData } from './demLoader';
import { sampleDemElevation } from './demLoader';

interface CameraRigProps {
  dem: TurkeyDemData;
  selectedProvince: ProvinceGeo | null;
  focusPoint: { lon: number; lat: number; zoom?: number } | null;
  resetSignal: number;
  is3D: boolean;
}

const DEFAULT_POS = new THREE.Vector3(0, 14.8, 17.5);
const DEFAULT_TARGET = new THREE.Vector3(0, 0.2, 0);

export function CameraRig({
  dem,
  selectedProvince,
  focusPoint,
  resetSignal,
  is3D,
}: CameraRigProps) {
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const { camera } = useThree();

  const animState = useRef<{
    active: boolean;
    progress: number;
    startPos: THREE.Vector3;
    endPos: THREE.Vector3;
    startTarget: THREE.Vector3;
    endTarget: THREE.Vector3;
  }>({
    active: false,
    progress: 1,
    startPos: new THREE.Vector3(),
    endPos: new THREE.Vector3(),
    startTarget: new THREE.Vector3(),
    endTarget: new THREE.Vector3(),
  });

  // Trigger smooth fly-to when a province or explicit focus point is selected
  useEffect(() => {
    const ctrl = controlsRef.current;
    if (!ctrl || (!selectedProvince && !focusPoint)) return;
    const lon = focusPoint?.lon ?? selectedProvince!.lon;
    const lat = focusPoint?.lat ?? selectedProvince!.lat;
    const [wx, wz] = lonLatToWorld(lon, lat);
    const { meters } = sampleDemElevation(dem, lon, lat);
    const wy = elevationToWorldY(Math.max(0, meters)) * (is3D ? 1.0 : 0.12);

    const endTarget = new THREE.Vector3(wx, wy + 0.01, wz);
    // District focus: fly right down into neighborhood skyline level. Province focus stays wider.
    const zoom = focusPoint?.zoom ?? 4.8;
    const z = focusPoint ? zoom * 0.34 : 5.2;
    const y = focusPoint ? Math.max(0.055, zoom * 0.16) : 4.6;
    const xOff = focusPoint ? Math.max(0.02, zoom * 0.1) : 1.4;
    const endPos = new THREE.Vector3(wx + xOff, wy + y, wz + z);

    animState.current = {
      active: true,
      progress: 0,
      startPos: camera.position.clone(),
      endPos,
      startTarget: ctrl.target.clone(),
      endTarget,
    };
  }, [selectedProvince, focusPoint, dem, camera, is3D]);

  // Trigger smooth reset to full Turkey view
  useEffect(() => {
    if (resetSignal === 0) return;
    const ctrl = controlsRef.current;
    if (!ctrl) return;
    animState.current = {
      active: true,
      progress: 0,
      startPos: camera.position.clone(),
      endPos: DEFAULT_POS.clone(),
      startTarget: ctrl.target.clone(),
      endTarget: DEFAULT_TARGET.clone(),
    };
  }, [resetSignal, camera]);

  useFrame((_state, delta) => {
    const ctrl = controlsRef.current;
    if (!ctrl) return;

    if (animState.current.active) {
      animState.current.progress = Math.min(
        1,
        animState.current.progress + delta * 1.9
      );
      const t = animState.current.progress;
      // Smooth cubic ease-in-out
      const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

      camera.position.lerpVectors(
        animState.current.startPos,
        animState.current.endPos,
        ease
      );
      ctrl.target.lerpVectors(
        animState.current.startTarget,
        animState.current.endTarget,
        ease
      );
      ctrl.update();

      if (t >= 1) {
        animState.current.active = false;
      }
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.12}
      rotateSpeed={0.85}
      zoomSpeed={3.2}
      panSpeed={1.45}
      minDistance={0.02}
      maxDistance={46}
      minPolarAngle={0.14}
      maxPolarAngle={Math.PI / 2 - 0.015}
      onStart={() => {
        // Yield immediately if user grabs camera mid-flight
        animState.current.active = false;
      }}
    />
  );
}
