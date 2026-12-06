import { useMemo, useState } from 'react';
import {
  Cloud,
  CloudRain,
  Droplets,
  Gauge,
  Layers,
  MapPin,
  Mountain,
  Navigation,
  Pause,
  Play,
  Radar,
  Satellite,
  Search,
  Snowflake,
  Thermometer,
  Umbrella,
  Wind,
  X,
} from 'lucide-react';
import type {
  DistrictGeo,
  MapLayerId,
  ProvinceGeo,
  ProvinceWeatherSummary,
  QualityPreset,
  RadarMetadataResponse,
  SatelliteMetadataResponse,
} from '../shared/types';

interface LeftControlPanelProps {
  provinces: ProvinceGeo[];
  districts: DistrictGeo[];
  weatherMap: Record<number, ProvinceWeatherSummary>;
  selectedProvinceId: number | null;
  selectedDistrictId: number | null;
  activeLayers: Set<MapLayerId>;
  quality: QualityPreset;
  radarMeta: RadarMetadataResponse | null;
  radarFrameIndex: number;
  radarPlaying: boolean;
  satelliteMeta: SatelliteMetadataResponse | null;
  selectedSatelliteLayer: string;
  isOpen: boolean;
  onToggleOpen: () => void;
  onSelectProvince: (id: number) => void;
  onSelectDistrict?: (id: number) => void;
  onToggleLayer: (id: MapLayerId) => void;
  onChangeQuality: (q: QualityPreset) => void;
  onChangeRadarFrame: (idx: number) => void;
  onToggleRadarPlay: () => void;
  onChangeSatelliteLayer: (layerId: string) => void;
}

const LAYER_ITEMS: Array<{
  id: MapLayerId;
  label: string;
  icon: typeof Cloud;
}> = [
  { id: 'terrain3d', label: '3D Arazi', icon: Mountain },
  { id: 'clouds3d', label: '3D Bulutlar', icon: Cloud },
  { id: 'rain', label: 'Yağmur', icon: CloudRain },
  { id: 'snow', label: 'Kar', icon: Snowflake },
  { id: 'snowDepth', label: 'Kar Kalınlığı', icon: Snowflake },
  { id: 'wind', label: 'Rüzgâr', icon: Wind },
  { id: 'temperature', label: 'Sıcaklık', icon: Thermometer },
  { id: 'humidity', label: 'Nem', icon: Droplets },
  { id: 'pressure', label: 'Basınç', icon: Gauge },
  { id: 'precipitation', label: 'Yağış', icon: Umbrella },
  { id: 'cloudCover', label: 'Bulutluluk', icon: Cloud },
  { id: 'radar', label: 'Radar', icon: Radar },
  { id: 'satellite', label: 'Uydu', icon: Satellite },
  { id: 'buildings', label: 'Şehir & Binalar', icon: Layers },
  { id: 'districtBorders', label: 'İlçe Sınırları', icon: MapPin },
];

function normalizeSearch(s: string): string {
  return s
    .toLocaleLowerCase('tr-TR')
    .replaceAll('ı', 'i')
    .replaceAll('ğ', 'g')
    .replaceAll('ü', 'u')
    .replaceAll('ş', 's')
    .replaceAll('ö', 'o')
    .replaceAll('ç', 'c')
    .trim();
}

export function LeftControlPanel({
  provinces,
  districts,
  weatherMap,
  selectedProvinceId,
  selectedDistrictId,
  activeLayers,
  quality,
  radarMeta,
  radarFrameIndex,
  radarPlaying,
  satelliteMeta,
  selectedSatelliteLayer,
  isOpen,
  onToggleOpen,
  onSelectProvince,
  onSelectDistrict,
  onToggleLayer,
  onChangeQuality,
  onChangeRadarFrame,
  onToggleRadarPlay,
  onChangeSatelliteLayer,
}: LeftControlPanelProps) {
  const [query, setQuery] = useState('');

  const filteredProvinces = useMemo(() => {
    const q = normalizeSearch(query.trim());
    if (!q) return provinces;
    return provinces.filter((p) => normalizeSearch(p.name).includes(q) || p.code.includes(q));
  }, [provinces, query]);

  const filteredDistricts = useMemo(() => {
    const q = normalizeSearch(query.trim());
    if (!q) {
      return districts
        .filter((d) => d.provinceId === selectedProvinceId)
        .sort((a, b) => a.name.localeCompare(b.name, 'tr-TR'));
    }
    return districts
      .filter((d) => normalizeSearch(d.name).includes(q) || normalizeSearch(d.province).includes(q))
      .sort((a, b) => {
        const ap = a.provinceId === selectedProvinceId ? 0 : 1;
        const bp = b.provinceId === selectedProvinceId ? 0 : 1;
        if (ap !== bp) return ap - bp;
        return a.name.localeCompare(b.name, 'tr-TR');
      })
      .slice(0, 120);
  }, [districts, query, selectedProvinceId]);

  const selectedProvince = useMemo(
    () => provinces.find((p) => p.id === selectedProvinceId) ?? null,
    [provinces, selectedProvinceId]
  );

  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={onToggleOpen}
        className="absolute top-3 left-3 z-20 px-3 py-2 rounded-xl bg-slate-950/80 backdrop-blur-xl border border-sky-400/25 text-xs font-medium text-sky-200 flex items-center gap-2 shadow-xl hover:bg-slate-900 transition"
      >
        <Layers className="w-4 h-4 text-sky-400" />
        <span>Katmanlar &amp; İller/İlçeler</span>
      </button>
    );
  }

  const currentRadarFrame =
    radarMeta?.frames && radarMeta.frames[radarFrameIndex] ? radarMeta.frames[radarFrameIndex] : null;

  return (
    <aside className="w-60 sm:w-64 h-full bg-slate-950/78 backdrop-blur-xl border-r border-sky-400/15 flex flex-col z-20 shrink-0 overflow-hidden">
      <div className="px-3.5 py-2.5 border-b border-white/10 flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs font-semibold tracking-wide text-sky-200 uppercase">
          <Layers className="w-4 h-4 text-sky-400" />
          <span>Kontrol Merkezi</span>
        </div>
        <button
          type="button"
          onClick={onToggleOpen}
          className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-white"
          title="Paneli Gizle"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto custom-scrollbar p-3 space-y-4">
        <div>
          <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 block mb-1.5 flex items-center justify-between">
            <span>İl / İlçe Ara</span>
            <span className="text-[9px] normal-case tracking-normal text-sky-300/70">{provinces.length} il · {districts.length} ilçe</span>
          </label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="İl veya ilçe yaz (örn. Çekmeköy, İstanbul, 34)..."
              className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-slate-900/90 border border-white/10 focus:border-sky-400/60 focus:outline-none text-xs text-white placeholder:text-slate-500"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="mt-2 text-[10px] text-slate-400 mb-1">İller ({filteredProvinces.length})</div>
          <div className="max-h-36 overflow-y-auto custom-scrollbar rounded-lg border border-white/10 bg-slate-900/50 divide-y divide-white/5">
            {filteredProvinces.map((p) => {
              const w = weatherMap[p.id];
              const isSelected = p.id === selectedProvinceId;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectProvince(p.id)}
                  className={`w-full px-2.5 py-1.5 flex items-center justify-between text-left text-xs transition ${
                    isSelected ? 'bg-sky-500/25 text-white' : 'text-slate-300 hover:bg-white/5'
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    <span className="font-mono text-[10px] text-sky-400/80 w-4">{p.code}</span>
                    <MapPin className="w-3 h-3 text-sky-400/70 shrink-0" />
                    <span className="truncate">{p.name}</span>
                  </span>
                  <span className="font-mono text-xs text-sky-300 ml-2 shrink-0">
                    {w?.temperature !== null && w?.temperature !== undefined ? `${w.temperature.toFixed(1)}°` : '-'}
                  </span>
                </button>
              );
            })}
            {filteredProvinces.length === 0 && (
              <div className="p-3 text-center text-xs text-slate-500">Eşleşen il bulunamadı.</div>
            )}
          </div>

          <div className="mt-3 text-[10px] text-slate-400 mb-1 flex items-center justify-between">
            <span>
              İlçeler {query.trim() ? '(arama sonucu)' : selectedProvince ? `(${selectedProvince.name})` : ''}
            </span>
            <span className="text-sky-300/80">{filteredDistricts.length}</span>
          </div>
          <div className="max-h-44 overflow-y-auto custom-scrollbar rounded-lg border border-white/10 bg-slate-900/50 divide-y divide-white/5">
            {filteredDistricts.map((d) => {
              const isSelected = d.id === selectedDistrictId;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => onSelectDistrict?.(d.id)}
                  className={`w-full px-2.5 py-1.5 flex items-center justify-between text-left text-xs transition ${
                    isSelected ? 'bg-emerald-500/20 text-white' : 'text-slate-300 hover:bg-white/5'
                  }`}
                >
                  <span className="truncate">{d.name}</span>
                  <span className="text-[10px] text-slate-400 ml-2 shrink-0">{d.province}</span>
                </button>
              );
            })}
            {filteredDistricts.length === 0 && (
              <div className="p-3 text-center text-xs text-slate-500">
                İlçe bulunamadı. Bir il seçin veya arama yapın.
              </div>
            )}
          </div>
          <div className="mt-1 text-[10px] text-slate-500">
            İlçe seçince kamera o ilçeye yaklaşır ve 3D şehir görünümü odaklanır.
          </div>
        </div>

        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
            Harita Katmanları
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {LAYER_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeLayers.has(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onToggleLayer(item.id)}
                  className={`px-2.5 py-2 rounded-lg border text-left flex items-center gap-2 text-xs transition ${
                    active
                      ? 'bg-sky-500/20 border-sky-400/60 text-white shadow-sm shadow-sky-500/15'
                      : 'bg-slate-900/60 border-white/10 text-slate-400 hover:text-slate-200 hover:border-white/20'
                  }`}
                >
                  <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? 'text-sky-300' : 'text-slate-500'}`} />
                  <span className="truncate font-medium">{item.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {activeLayers.has('radar') && (
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-sky-400/25 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-sky-200 flex items-center gap-1.5">
                <Radar className="w-3.5 h-3.5 text-sky-400" />
                Gerçek Yağış Radarı
              </span>
              {currentRadarFrame && (
                <span className="font-mono text-[10px] text-sky-300">
                  {new Date(currentRadarFrame.isoTime).toLocaleTimeString('tr-TR', {
                    hour: '2-digit',
                    minute: '2-digit',
                    timeZone: 'Europe/Istanbul',
                  })}
                </span>
              )}
            </div>

            {radarMeta?.available ? (
              <>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onToggleRadarPlay}
                    className="p-1.5 rounded-lg bg-sky-500/25 hover:bg-sky-500/40 border border-sky-400/40 text-sky-200"
                    title={radarPlaying ? 'Duraklat' : 'Zaman çizelgesini oynat'}
                  >
                    {radarPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, radarMeta.frames.length - 1)}
                    value={radarFrameIndex}
                    onChange={(e) => onChangeRadarFrame(Number(e.target.value))}
                    className="flex-1 accent-sky-400"
                  />
                </div>
                <div className="text-[10px] text-slate-400">Kaynak: {radarMeta.provider} ({radarMeta.frames.length} kare)</div>
              </>
            ) : (
              <div className="text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-400/20 rounded p-2">
                {radarMeta?.error ?? 'Gerçek radar verisi şu anda erişilemiyor.'}
              </div>
            )}
          </div>
        )}

        {activeLayers.has('satellite') && (
          <div className="p-2.5 rounded-xl bg-slate-900/80 border border-sky-400/25 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-sky-200 flex items-center gap-1.5">
                <Satellite className="w-3.5 h-3.5 text-sky-400" />
                Gerçek Uydu Görüntüsü
              </span>
            </div>
            {satelliteMeta?.available ? (
              <>
                <select
                  value={selectedSatelliteLayer}
                  onChange={(e) => onChangeSatelliteLayer(e.target.value)}
                  className="w-full px-2 py-1.5 rounded-lg bg-slate-950 border border-white/15 text-[11px] text-slate-200 focus:outline-none focus:border-sky-400"
                >
                  {satelliteMeta.availableLayers.map((l) => (
                    <option key={l.id} value={l.id}>{l.label}</option>
                  ))}
                </select>
                <div className="text-[10px] text-slate-400 space-y-0.5">
                  <div>Kaynak: {satelliteMeta.provider}</div>
                  <div>
                    Gözlem Zamanı:{' '}
                    <span className="font-mono text-sky-300">
                      {satelliteMeta.timestamp
                        ? new Date(satelliteMeta.timestamp).toLocaleString('tr-TR', {
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                            timeZone: 'Europe/Istanbul',
                          })
                        : 'Bilinmiyor'}
                    </span>
                  </div>

                </div>
              </>
            ) : (
              <div className="text-[11px] text-amber-300/90 bg-amber-500/10 border border-amber-400/20 rounded p-2">
                {satelliteMeta?.error ?? 'Gerçek uydu verisi şu anda erişilemiyor.'}
              </div>
            )}
          </div>
        )}

        <div className="space-y-2">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Görsel Kalite</div>
          <div className="grid grid-cols-4 gap-1">
            {(['low', 'medium', 'high', 'ultra'] as QualityPreset[]).map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => onChangeQuality(q)}
                className={`px-1 py-1.5 rounded border text-[10px] uppercase tracking-wide font-semibold ${
                  quality === q
                    ? 'bg-sky-500/25 border-sky-400/60 text-white'
                    : 'bg-slate-900/60 border-white/10 text-slate-400 hover:text-white'
                }`}
              >
                {q === 'low' ? 'Düşük' : q === 'medium' ? 'Orta' : q === 'high' ? 'Yüksek' : 'Ultra'}
              </button>
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}
