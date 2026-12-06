import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { Canvas } from '@react-three/fiber';
import { Html, Stars } from '@react-three/drei';
import { elevationToWorldY, lonLatToWorld } from '../shared/geo';
import type {
  DistrictBoundary,
  DistrictGeo,
  MapLayerId,
  PointWeather,
  ProvinceGeo,
  ProvinceWeatherSummary,
  QualityPreset,
} from '../shared/types';
import { CameraRig } from './CameraRig';
import { TurkeyDemData, sampleDemElevation } from './demLoader';
import { PrecipitationParticles } from './PrecipitationParticles';
import { ProvinceBordersAndMarkers } from './ProvinceBordersAndMarkers';
import { TurkeyTerrainMesh } from './TurkeyTerrainMesh';
import { VolumetricClouds3D } from './VolumetricClouds3D';
import { CityBuildings } from './CityBuildings';
import { Highways } from './Highways';
import type { WeatherFieldTextures } from './weatherFieldTexture';

interface TurkeyWeatherSceneProps {
  dem: TurkeyDemData;
  provinces: ProvinceGeo[];
  districts: DistrictGeo[];
  districtBoundaries: DistrictBoundary[];
  districtWeather: Record<number, PointWeather>;
  forecastMode: boolean;
  highways: number[][][];
  weatherMap: Record<number, ProvinceWeatherSummary>;
  weatherField: WeatherFieldTextures;
  quality: QualityPreset;
  activeLayers: Set<MapLayerId>;
  snowPreview: boolean;
  radarImageUrl: string | null;
  satelliteImageUrl: string | null;
  selectedProvinceId: number | null;
  flyToProvinceId: number | null;
  cameraFocusPoint: { lon: number; lat: number; zoom?: number } | null;
  hoveredProvinceId: number | null;
  resetCameraSignal: number;
  selectedDistrictId: number | null;
  onSelectProvince: (id: number) => void;
  onSelectDistrict: (id: number) => void;
  onHoverProvince: (id: number | null) => void;
}

const GEO_LANDMARKS = [
  { name: 'Karadeniz', lon: 36.2, lat: 42.15, kind: 'sea' },
  { name: 'Akdeniz', lon: 31.8, lat: 35.85, kind: 'sea' },
  { name: 'Ege Denizi', lon: 25.95, lat: 38.8, kind: 'sea' },
  { name: 'Marmara Denizi', lon: 28.25, lat: 40.72, kind: 'sea' },
  { name: 'Ağrı Dağı', lon: 44.298, lat: 39.702, kind: 'peak' },
  { name: 'Toroslar', lon: 33.2, lat: 36.95, kind: 'peak' },
];

function useLoadedTexture(url: string | null): THREE.Texture | null {
  const [texture, setTexture] = useState<THREE.Texture | null>(null);

  useEffect(() => {
    if (!url) {
      setTexture(null);
      return;
    }
    let cancelled = false;
    const loader = new THREE.TextureLoader();
    loader.load(
      url,
      (tex) => {
        if (cancelled) {
          tex.dispose();
          return;
        }
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.needsUpdate = true;
        setTexture((prev) => {
          prev?.dispose();
          return tex;
        });
      },
      undefined,
      () => {
        if (!cancelled) setTexture(null);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [url]);

  return texture;
}

export function TurkeyWeatherScene({
  dem,
  provinces,
  districts,
  districtBoundaries,
  districtWeather,
  forecastMode,
  highways,
  weatherMap,
  weatherField,
  quality,
  activeLayers,
  snowPreview,
  radarImageUrl,
  satelliteImageUrl,
  selectedProvinceId,
  flyToProvinceId,
  cameraFocusPoint,
  hoveredProvinceId,
  resetCameraSignal,
  selectedDistrictId,
  onSelectProvince,
  onSelectDistrict,
  onHoverProvince,
}: TurkeyWeatherSceneProps) {
  const [isTabVisible, setIsTabVisible] = useState(
    typeof document !== 'undefined' ? document.visibilityState === 'visible' : true
  );

  useEffect(() => {
    const onVis = () => setIsTabVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  const radarTexture = useLoadedTexture(
    activeLayers.has('radar') ? radarImageUrl : null
  );
  const satelliteTexture = useLoadedTexture(
    activeLayers.has('satellite') ? satelliteImageUrl : null
  );

  const flyToProvince = useMemo(
    () => provinces.find((p) => p.id === flyToProvinceId) ?? null,
    [provinces, flyToProvinceId]
  );

  const is3D = activeLayers.has('terrain3d');
  const dpr: [number, number] =
    quality === 'low'
      ? [0.6, 0.85]
      : quality === 'medium'
        ? [0.85, 1.1]
        : quality === 'high'
          ? [1, 1.25]
          : [1, 1.5];

  const landmarkNodes = useMemo(() => {
    return GEO_LANDMARKS.map((lm) => {
      const [x, z] = lonLatToWorld(lm.lon, lm.lat);
      const { meters } = sampleDemElevation(dem, lm.lon, lm.lat);
      const y =
        lm.kind === 'sea'
          ? 0.08
          : elevationToWorldY(Math.max(0, meters)) * (is3D ? 1.0 : 0.12) + 0.18;
      return { ...lm, x, y, z };
    });
  }, [dem, is3D]);

  const isMobile = typeof window !== 'undefined' && window.innerWidth < 640;

  return (
    <div className="w-full h-full relative select-none">
      <Canvas
        dpr={dpr}
        frameloop={isTabVisible ? 'always' : 'demand'}
        camera={{
          position: isMobile ? [0, 19, 23] : [0, 14.8, 17.5],
          fov: isMobile ? 48 : 43,
          near: 0.004,
          far: 160,
        }}
        gl={{
          antialias: quality !== 'low',
          powerPreference: 'high-performance',
          alpha: false,
        }}
      >
        <color attach="background" args={['#04081a']} />
        <fog attach="fog" args={['#04081a', 46, 110]} />
        <Stars radius={68} depth={28} count={1500} factor={2.5} saturation={0.15} fade speed={0.35} />

        <ambientLight intensity={0.65} />
        <hemisphereLight args={['#c7d2fe', '#1e293b', 0.45]} />
        <directionalLight position={[18, 28, 22]} intensity={1.35} />
        <directionalLight position={[-16, 14, -18]} intensity={0.45} color="#93c5fd" />

        <TurkeyTerrainMesh
          dem={dem}
          weatherField={weatherField}
          quality={quality}
          activeLayers={activeLayers}
          snowPreview={snowPreview}
          radarTexture={radarTexture}
          satelliteTexture={satelliteTexture}
          selectedProvinceId={selectedProvinceId}
          hoveredProvinceId={hoveredProvinceId}
          onSelectProvince={onSelectProvince}
          onHoverProvince={onHoverProvince}
        />

        <ProvinceBordersAndMarkers
          dem={dem}
          provinces={provinces}
          districts={districts}
          districtBoundaries={districtBoundaries}
          districtWeather={districtWeather}
          forecastMode={forecastMode}
          weatherMap={weatherMap}
          weatherField={weatherField}
          activeLayers={activeLayers}
          snowPreview={snowPreview}
          quality={quality}
          selectedProvinceId={selectedProvinceId}
          hoveredProvinceId={hoveredProvinceId}
          selectedDistrictId={selectedDistrictId}
          onSelectProvince={onSelectProvince}
          onSelectDistrict={onSelectDistrict}
          onHoverProvince={onHoverProvince}
        />

        <VolumetricClouds3D
          visible={activeLayers.has('clouds3d')}
          dem={dem}
          weatherField={weatherField}
          quality={quality}
          is3D={is3D}
        />

        <PrecipitationParticles
          showRain={activeLayers.has('rain')}
          showSnow={activeLayers.has('snow')}
          dem={dem}
          weatherField={weatherField}
          quality={quality}
          is3D={is3D}
        />

        <Highways
          dem={dem}
          lines={highways}
          visible={activeLayers.has('highways')}
          is3D={is3D}
        />

        <CityBuildings
          dem={dem}
          provinces={provinces}
          districts={districts}
          districtBoundaries={districtBoundaries}
          selectedDistrictId={selectedDistrictId}
          selectedProvinceId={selectedProvinceId}
          quality={quality}
          visible={activeLayers.has('buildings')}
          is3D={is3D}
        />

        {/* Subtle geographic sea & peak annotations */}
        {landmarkNodes.map((lm) => (
          <Html
            key={lm.name}
            position={[lm.x, lm.y, lm.z]}
            center
            zIndexRange={[2, 0]}
            style={{ pointerEvents: 'none' }}
          >
            <div
              className={`whitespace-nowrap select-none ${lm.kind === 'sea' ? 'text-[10px] font-medium text-sky-300/35 tracking-[0.18em]' : 'text-[9px] font-medium text-amber-100/55 bg-slate-950/25 px-1.5 py-0.5 rounded-md border border-amber-200/10'}`}
            >
              {lm.name}
            </div>
          </Html>
        ))}

        <CameraRig
          dem={dem}
          selectedProvince={flyToProvince}
          focusPoint={cameraFocusPoint}
          resetSignal={resetCameraSignal}
          is3D={is3D}
        />
      </Canvas>
    </div>
  );
}
