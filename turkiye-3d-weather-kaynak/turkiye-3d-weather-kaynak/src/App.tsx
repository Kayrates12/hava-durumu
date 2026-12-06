import { useCallback, useEffect, useMemo, useState } from 'react';
import { BottomForecastPanel } from './components/BottomForecastPanel';
import { LeftControlPanel } from './components/LeftControlPanel';
import { RightCityPanel } from './components/RightCityPanel';
import { SnowDepthLegend } from './components/SnowDepthLegend';
import { SourceCodePanel } from './components/SourceCodePanel';
import { TimelineBar } from './components/TimelineBar';
import { TopBar } from './components/TopBar';
import { TurkeyWeatherScene } from './scene/TurkeyWeatherScene';
import { TurkeyGeoAssets, loadTurkeyGeoAssets } from './scene/demLoader';
import {
  createWeatherFieldTextures,
  updateWeatherFieldTextures,
} from './scene/weatherFieldTexture';
import type {
  DistrictBoundary,
  DistrictGeo,
  MapLayerId,
  PointDetailResponse,
  PointWeather,
  ProvinceDetailResponse,
  ProvinceWeatherSummary,
  QualityPreset,
  RadarMetadataResponse,
  SatelliteMetadataResponse,
  TurkeyWeatherTimelineResponse,
} from './shared/types';

function getInitialQuality(): QualityPreset {
  if (typeof window === 'undefined') return 'high';
  const isSmall = window.innerWidth < 768;
  const cores = navigator.hardwareConcurrency ?? 4;
  if (isSmall || cores <= 2) return 'medium';
  return 'high';
}

export default function App() {
  const [assets, setAssets] = useState<TurkeyGeoAssets | null>(null);
  const [districts, setDistricts] = useState<DistrictGeo[]>([]);
  const [districtBoundaries, setDistrictBoundaries] = useState<DistrictBoundary[]>([]);
  const [districtWeather, setDistrictWeather] = useState<Record<number, PointWeather>>({});
  const [highways, setHighways] = useState<number[][][]>([]);
  const [districtDetail, setDistrictDetail] = useState<PointDetailResponse | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);

  const weatherField = useMemo(() => createWeatherFieldTextures(), []);
  useEffect(() => () => weatherField.dispose(), [weatherField]);

  const [weatherMap, setWeatherMap] = useState<Record<number, ProvinceWeatherSummary>>({});
  const [timeline, setTimeline] = useState<TurkeyWeatherTimelineResponse | null>(null);
  const [timelineIndex, setTimelineIndex] = useState(0);
  const [timelinePlaying, setTimelinePlaying] = useState(false);
  const [codePanelOpen, setCodePanelOpen] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [mgmActiveCount, setMgmActiveCount] = useState(0);
  const [openMeteoActiveCount, setOpenMeteoActiveCount] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Selected province (Ankara=6 default for right panel, camera flies only when user clicks/selects)
  const [panelProvinceId, setPanelProvinceId] = useState<number>(6);
  const [cameraFlyProvinceId, setCameraFlyProvinceId] = useState<number | null>(null);
  const [hoveredProvinceId, setHoveredProvinceId] = useState<number | null>(null);
  const [selectedDistrictId, setSelectedDistrictId] = useState<number | null>(null);
  const [cameraFocusPoint, setCameraFocusPoint] = useState<{ lon: number; lat: number; zoom?: number } | null>(null);
  const [resetCameraSignal, setResetCameraSignal] = useState(0);

  const [cityDetail, setCityDetail] = useState<ProvinceDetailResponse | null>(null);
  const [cityDetailLoading, setCityDetailLoading] = useState(false);

  const [quality, setQuality] = useState<QualityPreset>(getInitialQuality);
  const [leftOpen, setLeftOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 900 : true
  );
  const [rightOpen, setRightOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  const [activeLayers, setActiveLayers] = useState<Set<MapLayerId>>(
    () => new Set<MapLayerId>(['clouds3d', 'rain', 'snow', 'snowDepth', 'terrain3d', 'buildings', 'highways'])
  );
  const [snowPreview, setSnowPreview] = useState(false);

  // Radar state
  const [radarMeta, setRadarMeta] = useState<RadarMetadataResponse | null>(null);
  const [radarFrameIndex, setRadarFrameIndex] = useState(0);
  const [radarPlaying, setRadarPlaying] = useState(true);

  // Satellite state
  const [satelliteMeta, setSatelliteMeta] = useState<SatelliteMetadataResponse | null>(null);
  const [selectedSatelliteLayer, setSelectedSatelliteLayer] = useState('mtg_fd:ir105_hrfi');

  // 1. Load static GeoJSON + DEM + districts
  useEffect(() => {
    loadTurkeyGeoAssets()
      .then(setAssets)
      .catch((err) => setGeoError((err as Error).message));

    fetch('/data/districts.json', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data: { districts?: DistrictGeo[] } | DistrictGeo[]) => {
        const list = Array.isArray(data) ? data : (data.districts ?? []);
        setDistricts(list);
      })
      .catch((err) => {
        console.error('District data load error:', err);
        setDistricts([]);
      });

    fetch('/data/highways.json', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data: { lines?: number[][][]; motorway?: number[][][]; trunk?: number[][][] }) => {
        setHighways([...(data.motorway ?? data.lines ?? []), ...(data.trunk ?? [])]);
      })
      .catch((err) => {
        console.error('Highway data load error:', err);
        setHighways([]);
      });

    fetch('/data/district-boundaries.json', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data: { districts?: DistrictBoundary[] } | DistrictBoundary[]) => {
        const list = Array.isArray(data) ? data : (data.districts ?? []);
        setDistrictBoundaries(list);
      })
      .catch((err) => {
        console.error('District boundary load error:', err);
        setDistrictBoundaries([]);
      });
  }, []);

  // 1b. Fetch real point forecasts for every district of the focused province (batched, cached server-side)
  useEffect(() => {
    if (!districts.length) return;
    const list = districts.filter((d) => d.provinceId === panelProvinceId);
    if (!list.length) return;
    let cancelled = false;
    const chunks: DistrictGeo[][] = [];
    for (let i = 0; i < list.length; i += 50) chunks.push(list.slice(i, i + 50));

    (async () => {
      for (const chunk of chunks) {
        const coords = chunk.map((d) => `${d.lat},${d.lon}`).join(';');
        const res = await fetch(`/api/weather/points?coords=${encodeURIComponent(coords)}`);
        if (!res.ok) continue;
        const data = (await res.json()) as { points: PointWeather[] };
        if (cancelled) return;
        setDistrictWeather((prev) => {
          const next = { ...prev };
          chunk.forEach((d, i) => {
            const pt = data.points[i];
            if (pt) next[d.id] = pt;
          });
          return next;
        });
      }
    })().catch((err) => console.error('District point weather error:', err));

    return () => {
      cancelled = true;
    };
  }, [districts, panelProvinceId]);

  // 1c. Hourly + 7-day forecast for the selected district coordinate
  useEffect(() => {
    if (selectedDistrictId === null) {
      setDistrictDetail(null);
      return;
    }
    const d = districts.find((x) => x.id === selectedDistrictId);
    if (!d) return;
    let cancelled = false;
    fetch(`/api/weather/point-detail?lat=${d.lat}&lon=${d.lon}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data: PointDetailResponse) => {
        if (!cancelled) setDistrictDetail(data);
      })
      .catch((err) => {
        console.error('District detail error:', err);
        if (!cancelled) setDistrictDetail(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDistrictId, districts]);

  // 1d. Fetch the 7-day 3-hourly forecast timeline (all 81 provinces, real Open-Meteo data)
  useEffect(() => {
    let cancelled = false;
    fetch('/api/weather/timeline')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((data: TurkeyWeatherTimelineResponse) => {
        if (!cancelled) setTimeline(data);
      })
      .catch((err) => console.error('Weather timeline error:', err));
    return () => {
      cancelled = true;
    };
  }, []);

  // 2. Fetch live 81-province weather batch
  const fetchWeatherBatch = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const res = await fetch('/api/weather/turkey');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        updatedAt: string;
        mgmActiveCount: number;
        openMeteoActiveCount: number;
        provinces: Record<number, ProvinceWeatherSummary>;
      };
      setWeatherMap(data.provinces);
      setUpdatedAt(data.updatedAt);
      setMgmActiveCount(data.mgmActiveCount);
      setOpenMeteoActiveCount(data.openMeteoActiveCount);
    } catch (err) {
      console.error('Turkey batch weather error:', err);
    } finally {
      setIsRefreshing(false);
    }
  }, [weatherField]);

  useEffect(() => {
    fetchWeatherBatch();
    const id = setInterval(fetchWeatherBatch, 8 * 60 * 1000);
    return () => clearInterval(id);
  }, [fetchWeatherBatch]);

  // 2b. Weather map for the selected timeline step (0 = live), shared by labels, panel and shaders
  const displayWeatherMap = useMemo(() => {
    if (!timeline || timelineIndex <= 0 || timeline.times.length === 0) return weatherMap;
    const idx = Math.min(timelineIndex, timeline.times.length - 1);
    const out: Record<number, ProvinceWeatherSummary> = {};
    for (const key of Object.keys(weatherMap)) {
      const id = Number(key);
      const base = weatherMap[id];
      const step = timeline.provinces[id]?.series[idx];
      if (!step) {
        out[id] = base;
        continue;
      }
      out[id] = {
        ...base,
        temperature: step.temperature,
        cloudCover: step.cloudCover,
        windSpeed: step.windSpeed,
        windDirection: step.windDirection,
        precipitation: step.precipitation,
        rain: step.rain,
        snowfall: step.snowfall,
        snowDepth: step.snowDepth,
        humidity: step.humidity,
        pressure: step.pressure,
        weatherCode: step.weatherCode,
        observationSource: null,
        modelSource: {
          provider: 'Open-Meteo',
          kind: 'forecast',
          updatedAt: timeline.updatedAt,
        },
      };
    }
    return out;
  }, [timeline, timelineIndex, weatherMap]);

  const timelineActive = timelineIndex > 0;

  // Keep cloud/rain/snow/terrain shaders in sync with whichever time step is displayed
  useEffect(() => {
    if (Object.keys(displayWeatherMap).length === 0) return;
    updateWeatherFieldTextures(weatherField, displayWeatherMap);
  }, [displayWeatherMap, weatherField]);

  // Timeline playback
  useEffect(() => {
    if (!timelinePlaying || !timeline || timeline.times.length === 0) return;
    const id = setInterval(() => {
      setTimelineIndex((i) => (i + 1) % timeline.times.length);
    }, 900);
    return () => clearInterval(id);
  }, [timelinePlaying, timeline]);

  // 3. Fetch selected province hourly & 7-day forecast
  useEffect(() => {
    let cancelled = false;
    setCityDetailLoading(true);
    fetch(`/api/weather/city/${panelProvinceId}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d: ProvinceDetailResponse) => {
        if (!cancelled) setCityDetail(d);
      })
      .catch((err) => {
        console.error('City detail error:', err);
        if (!cancelled) setCityDetail(null);
      })
      .finally(() => {
        if (!cancelled) setCityDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [panelProvinceId]);

  // 4. Fetch Radar metadata when radar layer enabled
  useEffect(() => {
    if (!activeLayers.has('radar')) return;
    let cancelled = false;
    fetch('/api/radar')
      .then((r) => r.json())
      .then((meta: RadarMetadataResponse) => {
        if (cancelled) return;
        setRadarMeta(meta);
        if (meta.frames.length > 0) {
          setRadarFrameIndex(meta.frames.length - 1);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setRadarMeta({
            available: false,
            provider: 'RainViewer',
            generatedAt: null,
            frames: [],
            error: (err as Error).message,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeLayers]);

  // Animate radar timeline
  useEffect(() => {
    if (!activeLayers.has('radar') || !radarPlaying || !radarMeta?.frames?.length) return;
    const id = setInterval(() => {
      setRadarFrameIndex((prev) => (prev + 1) % radarMeta.frames.length);
    }, 950);
    return () => clearInterval(id);
  }, [activeLayers, radarPlaying, radarMeta]);

  // 5. Fetch Satellite metadata when satellite layer enabled
  useEffect(() => {
    if (!activeLayers.has('satellite')) return;
    let cancelled = false;
    fetch(`/api/satellite?layer=${encodeURIComponent(selectedSatelliteLayer)}`)
      .then((r) => r.json())
      .then((meta: SatelliteMetadataResponse) => {
        if (!cancelled) setSatelliteMeta(meta);
      })
      .catch((err) => {
        if (!cancelled) {
          setSatelliteMeta({
            available: false,
            provider: 'EUMETSAT',
            layer: selectedSatelliteLayer,
            layerLabel: selectedSatelliteLayer,
            timestamp: null,
            imageUrl: null,
            availableLayers: [],
            error: (err as Error).message,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeLayers, selectedSatelliteLayer]);

  const handleSelectProvince = useCallback((id: number) => {
    setPanelProvinceId(id);
    setCameraFlyProvinceId(id);
    setRightOpen(true);
    setSelectedDistrictId(null);
    setCameraFocusPoint(null);
  }, []);

  const handleSelectDistrict = useCallback((districtId: number) => {
    const d = districts.find((x) => x.id === districtId);
    if (!d) return;
    setPanelProvinceId(d.provinceId);
    setSelectedDistrictId(d.id);
    setCameraFlyProvinceId(null);
    setCameraFocusPoint({ lon: d.lon, lat: d.lat, zoom: 0.18 });
    setRightOpen(true);
  }, [districts]);

  const handleResetCamera = useCallback(() => {
    setCameraFlyProvinceId(null);
    setResetCameraSignal((s) => s + 1);
  }, []);

  const handleToggleLayer = useCallback((id: MapLayerId) => {
    setActiveLayers((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const selectedSummary = displayWeatherMap[panelProvinceId] ?? cityDetail?.summary ?? null;
  const hoveredSummary = hoveredProvinceId ? weatherMap[hoveredProvinceId] : null;
  const radarImageUrl =
    radarMeta?.available && radarMeta.frames[radarFrameIndex]
      ? radarMeta.frames[radarFrameIndex].imageUrl
      : null;
  const satelliteImageUrl =
    satelliteMeta?.available && satelliteMeta.imageUrl ? satelliteMeta.imageUrl : null;

  return (
    <div className="w-full max-w-[100vw] h-screen flex flex-col bg-[#030812] text-slate-100 overflow-hidden">
      <TopBar
        updatedAt={updatedAt}
        mgmActiveCount={mgmActiveCount}
        openMeteoActiveCount={openMeteoActiveCount}
        isRefreshing={isRefreshing}
        quality={quality}
        onChangeQuality={setQuality}
        onRefresh={fetchWeatherBatch}
        onResetCamera={handleResetCamera}
        onOpenSourceCode={() => setCodePanelOpen(true)}
      />

      {/* Main Middle Row: Left Panel | 3D Turkey Map | Right Panel */}
      <div className="flex-1 min-h-0 flex relative overflow-hidden">
        <div
          className={`${
            leftOpen ? 'absolute md:relative inset-y-0 left-0 z-30' : ''
          } h-full`}
        >
          <LeftControlPanel
            provinces={assets?.provinces ?? []}
            districts={districts}
            weatherMap={weatherMap}
            selectedProvinceId={panelProvinceId}
            selectedDistrictId={selectedDistrictId}
            activeLayers={activeLayers}
            quality={quality}
            radarMeta={radarMeta}
            radarFrameIndex={radarFrameIndex}
            radarPlaying={radarPlaying}
            satelliteMeta={satelliteMeta}
            selectedSatelliteLayer={selectedSatelliteLayer}
            isOpen={leftOpen}
            onToggleOpen={() => setLeftOpen((v) => !v)}
            onSelectProvince={handleSelectProvince}
            onSelectDistrict={handleSelectDistrict}
            onToggleLayer={handleToggleLayer}
            onChangeQuality={setQuality}
            onChangeRadarFrame={(idx) => {
              setRadarPlaying(false);
              setRadarFrameIndex(idx);
            }}
            onToggleRadarPlay={() => setRadarPlaying((v) => !v)}
            onChangeSatelliteLayer={setSelectedSatelliteLayer}
          />
        </div>

        {/* Center 3D Viewport */}
        <main className="flex-1 min-w-0 h-full relative overflow-hidden">
          {geoError ? (
            <div className="w-full h-full flex items-center justify-center p-6 text-center">
              <div className="max-w-md p-4 rounded-xl bg-red-950/50 border border-red-500/30 text-red-200 text-sm">
                Coğrafi veriler yüklenemedi: {geoError}
              </div>
            </div>
          ) : !assets ? (
            <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-sky-300">
              <div className="w-10 h-10 rounded-full border-2 border-sky-400 border-t-transparent animate-spin" />
              <div className="text-xs tracking-wider uppercase font-mono">
                Türkiye 3D DEM Arazisi ve 81 İl Sınırları Yükleniyor...
              </div>
            </div>
          ) : (
            <TurkeyWeatherScene
              dem={assets.dem}
              provinces={assets.provinces}
              districts={districts}
              districtBoundaries={districtBoundaries}
              districtWeather={districtWeather}
              highways={highways}
              weatherMap={displayWeatherMap}
              forecastMode={timelineActive}
              weatherField={weatherField}
              quality={quality}
              activeLayers={activeLayers}
              snowPreview={snowPreview}
              radarImageUrl={radarImageUrl}
              satelliteImageUrl={satelliteImageUrl}
              selectedProvinceId={panelProvinceId}
              flyToProvinceId={cameraFlyProvinceId}
              cameraFocusPoint={cameraFocusPoint}
              hoveredProvinceId={hoveredProvinceId}
              resetCameraSignal={resetCameraSignal}
              selectedDistrictId={selectedDistrictId}
              onSelectProvince={handleSelectProvince}
              onSelectDistrict={handleSelectDistrict}
              onHoverProvince={setHoveredProvinceId}
            />
          )}

          {/* Top Snow Depth Scale Legend Bar & Hover Tooltip */}
          {(activeLayers.has('snowDepth') || hoveredSummary) && (
            <div className="pointer-events-none absolute top-2.5 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1.5">
              {activeLayers.has('snowDepth') && (
                <SnowDepthLegend
                  snowPreview={snowPreview}
                  onToggleSnowPreview={() => setSnowPreview((v) => !v)}
                />
              )}
              {hoveredSummary && (
                <div className="px-3 py-1 rounded-full bg-slate-950/85 backdrop-blur-md border border-sky-400/35 shadow-xl flex items-center gap-3 text-xs">
                  <span className="font-semibold text-white">
                    {hoveredSummary.code} {hoveredSummary.name}
                  </span>
                  <span className="font-mono text-sky-300 font-bold">
                    {hoveredSummary.temperature !== null
                      ? `${hoveredSummary.temperature.toFixed(1)}°C`
                      : '—'}
                  </span>
                  <span className="text-slate-400 font-mono">
                    Nem: {hoveredSummary.humidity !== null ? `%${hoveredSummary.humidity}` : '—'}
                  </span>
                  <span className="text-slate-400 font-mono hidden sm:inline">
                    Rüzgâr:{' '}
                    {hoveredSummary.windSpeed !== null
                      ? `${Math.round(hoveredSummary.windSpeed)} km/s`
                      : '—'}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Mobile right-panel reopen button */}
          {!rightOpen && selectedSummary && (
            <button
              type="button"
              onClick={() => setRightOpen(true)}
              className="absolute top-3 right-3 z-20 px-3 py-2 rounded-xl bg-slate-950/85 backdrop-blur-xl border border-sky-400/30 text-xs font-medium text-white shadow-xl"
            >
              {selectedSummary.name}{' '}
              <span className="font-mono text-sky-300 ml-1">
                {selectedSummary.temperature !== null
                  ? `${selectedSummary.temperature.toFixed(1)}°C`
                  : ''}
              </span>
            </button>
          )}

          <TimelineBar
            times={timeline?.times ?? []}
            index={timelineIndex}
            playing={timelinePlaying}
            onChange={(i) => {
              setTimelinePlaying(false);
              setTimelineIndex(i);
            }}
            onTogglePlay={() => setTimelinePlaying((v) => !v)}
            onNow={() => {
              setTimelinePlaying(false);
              setTimelineIndex(0);
            }}
          />

          {/* Bottom-left subtle camera help */}
          <div className="pointer-events-none hidden md:flex absolute bottom-3 left-3 z-10 px-2.5 py-1 rounded-lg bg-slate-950/65 backdrop-blur border border-white/10 text-[10px] text-slate-400 gap-3">
            <span>Sol Tık + Sürükle: 360° Döndür</span>
            <span>Sağ Tık: Kaydır</span>
            <span>Tekerlek: Yakınlaştır / Uzaklaştır</span>
            <span className="text-slate-500">Yollar: © OpenStreetMap</span>
          </div>
        </main>

        {/* Right City Weather Panel */}
        {rightOpen && (
          <div className="absolute md:relative inset-y-0 right-0 z-30 h-full">
            <RightCityPanel
              summary={selectedSummary}
              detail={cityDetail}
              loading={cityDetailLoading}
              selectedDistrict={districts.find((d) => d.id === selectedDistrictId) ?? null}
              districtWeather={selectedDistrictId !== null ? (districtWeather[selectedDistrictId] ?? null) : null}
              districtDetail={districtDetail}
              onClose={() => setRightOpen(false)}
            />
          </div>
        )}
      </div>

      {/* Bottom Hourly & 7-Day Forecast Panel */}
      <BottomForecastPanel
        cityName={selectedSummary?.name ?? 'Ankara'}
        detail={cityDetail}
        loading={cityDetailLoading}
      />

      <SourceCodePanel open={codePanelOpen} onClose={() => setCodePanelOpen(false)} />
    </div>
  );
}
