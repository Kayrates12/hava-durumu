import {
  Cloud,
  Droplets,
  Eye,
  Gauge,
  Navigation,
  Snowflake,
  Sunrise,
  Sunset,
  Thermometer,
  Umbrella,
  Wind,
  X,
} from 'lucide-react';
import type { DistrictGeo, PointDetailResponse, PointWeather, ProvinceDetailResponse, ProvinceWeatherSummary } from '../shared/types';
import {
  MGM_EVENT_LABELS,
  degreesToCompassTR,
  describeCloudType,
  describeWmoCode,
} from '../shared/weatherCodes';

interface RightCityPanelProps {
  summary: ProvinceWeatherSummary | null;
  detail: ProvinceDetailResponse | null;
  loading: boolean;
  selectedDistrict?: DistrictGeo | null;
  districtWeather?: PointWeather | null;
  districtDetail?: PointDetailResponse | null;
  onClose?: () => void;
}

function fmt(val: number | null | undefined, digits = 1, unit = ''): string {
  if (val === null || val === undefined || Number.isNaN(val)) return 'Veri yok';
  return `${val.toFixed(digits)}${unit}`;
}

function fmtTime(iso: string | null | undefined): string {
  if (!iso) return 'Veri yok';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Veri yok';
  return d.toLocaleTimeString('tr-TR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Istanbul',
  });
}

export function RightCityPanel({
  summary,
  detail,
  loading,
  selectedDistrict,
  districtWeather,
  districtDetail,
  onClose,
}: RightCityPanelProps) {
  if (!summary) return null;

  const conditionText =
    (summary.mgmEventCode && MGM_EVENT_LABELS[summary.mgmEventCode]) ||
    describeWmoCode(summary.weatherCode);

  const windCompass = degreesToCompassTR(summary.windDirection);

  const visibilityText =
    summary.visibility !== null && summary.visibility !== undefined
      ? summary.visibility >= 1000
        ? `${(summary.visibility / 1000).toFixed(1)} km`
        : `${Math.round(summary.visibility)} m`
      : 'Veri yok';

  const snowDepthText =
    summary.snowDepth !== null && summary.snowDepth !== undefined
      ? `${summary.snowDepth.toFixed(1)} cm`
      : 'Kar örtüsü yok';

  return (
    <aside className="w-64 sm:w-[290px] h-full bg-slate-950/78 backdrop-blur-xl border-l border-sky-400/15 flex flex-col z-20 shrink-0 overflow-hidden">
      {/* Header */}
      <div className="p-3.5 border-b border-white/10 flex items-start justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-1.5 py-0.5 rounded bg-sky-500/20 border border-sky-400/30 font-mono text-[11px] font-semibold text-sky-300">
              {summary.code}
            </span>
            <h2 className="text-base font-bold text-white">{summary.name}</h2>
          </div>
          <div className="text-[11px] text-slate-400 font-mono mt-0.5">
            {summary.lat.toFixed(3)}°K, {summary.lon.toFixed(3)}°D • Rakım: {summary.elevation} m
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-white"
            title="Kapat"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto custom-scrollbar p-3.5 space-y-3.5">
        {selectedDistrict && (
          <div className="p-2.5 rounded-xl bg-emerald-950/35 border border-emerald-400/25 space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-emerald-200">
                İlçe nokta tahmini: {selectedDistrict.name}
              </span>
              <span className="text-[9px] text-emerald-300/70 font-mono">Open-Meteo</span>
            </div>
            {districtWeather ? (
              <>
                <div className="flex items-center gap-2 text-[11px] text-slate-100 font-mono">
                  <span className="text-base font-semibold text-white">
                    {districtWeather.temperature !== null ? `${districtWeather.temperature.toFixed(1)}°C` : 'Veri yok'}
                  </span>
                  {districtWeather.apparentTemperature !== null && (
                    <span className="text-slate-400">hissedilen {districtWeather.apparentTemperature.toFixed(1)}°C</span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] text-slate-300">
                  <span>Nem: {districtWeather.humidity !== null ? `%${Math.round(districtWeather.humidity)}` : 'Veri yok'}</span>
                  <span>Rüzgâr: {districtWeather.windSpeed !== null ? `${districtWeather.windSpeed.toFixed(0)} km/s` : 'Veri yok'}</span>
                  <span>Yağış: {districtWeather.precipitation !== null ? `${districtWeather.precipitation.toFixed(1)} mm` : 'Veri yok'}</span>
                  <span>Kar: {districtWeather.snowfall !== null ? `${districtWeather.snowfall.toFixed(1)} cm` : 'Yok'}</span>
                  <span>Basınç: {districtWeather.pressure !== null ? `${districtWeather.pressure.toFixed(0)} hPa` : 'Veri yok'}</span>
                  <span>Bulut: {districtWeather.cloudCover !== null ? `%${Math.round(districtWeather.cloudCover)}` : 'Veri yok'}</span>
                </div>
                <div className="text-[9px] text-slate-500">
                  Model tahmini (gözlem değil) • {new Date(districtWeather.updatedAt).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Istanbul' })}
                </div>
                {districtDetail && (
                  <div className="space-y-1.5 pt-1.5 border-t border-emerald-400/15">
                    <div className="flex gap-1 overflow-x-auto custom-scrollbar pb-1">
                      {districtDetail.hourly.slice(0, 12).map((h) => (
                        <div key={h.time} className="min-w-[42px] text-center rounded bg-slate-900/70 border border-white/5 px-1 py-0.5">
                          <div className="text-[9px] text-slate-400">
                            {new Date(h.time).toLocaleTimeString('tr-TR', { hour: '2-digit', timeZone: 'Europe/Istanbul' })}
                          </div>
                          <div className="text-[10px] font-mono text-white">
                            {h.temperature !== null ? `${Math.round(h.temperature)}°` : '-'}
                          </div>
                          <div className="text-[8px] font-mono text-sky-300">
                            {h.snowfall ? `${h.snowfall.toFixed(1)}cm` : h.precipitation ? `${h.precipitation.toFixed(1)}mm` : '·'}
                          </div>
                        </div>
                      ))}
                    </div>
                    <div className="grid grid-cols-2 gap-x-2 gap-y-0.5">
                      {districtDetail.daily.slice(0, 4).map((day) => (
                        <div key={day.date} className="flex items-center justify-between text-[9px] text-slate-300">
                          <span>{new Date(day.date + 'T12:00:00').toLocaleDateString('tr-TR', { weekday: 'short' })}</span>
                          <span className="font-mono">
                            {day.tMin !== null ? Math.round(day.tMin) : '-'} / {day.tMax !== null ? Math.round(day.tMax) : '-'}°
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="text-[10px] text-slate-400">İlçe tahmini yükleniyor...</div>
            )}
          </div>
        )}
        {/* Hero Temperature + Condition */}
        <div className="p-3.5 rounded-xl bg-gradient-to-br from-slate-900/95 to-blue-950/50 border border-sky-400/20">
          <div className="flex items-center justify-between">
            <div>
              <div className="text-3xl font-bold font-mono text-white">
                {summary.temperature !== null ? `${summary.temperature.toFixed(1)}°C` : 'Veri yok'}
              </div>
              <div className="text-xs font-medium text-sky-300 mt-0.5">
                {conditionText}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[11px] text-slate-400">Hissedilen</div>
              <div className="text-base font-mono font-semibold text-slate-100">
                {summary.apparentTemperature !== null
                  ? `${summary.apparentTemperature.toFixed(1)}°C`
                  : 'Veri yok'}
              </div>
            </div>
          </div>

          <div className="mt-2.5 pt-2.5 border-t border-white/10 flex items-center justify-between text-[11px]">
            <span className="text-slate-400">Bulut Türü:</span>
            <span className="text-sky-200 font-medium">
              {describeCloudType(summary.cloudType)}
            </span>
          </div>
        </div>

        {/* Provenance: Observation vs Forecast separation */}
        <div className="p-2.5 rounded-lg bg-slate-900/70 border border-white/10 text-[10px] space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-emerald-300 font-semibold uppercase tracking-wider">
              Gözlem Kaynağı
            </span>
            <span className="font-mono text-slate-300">
              {summary.observationSource
                ? `${summary.observationSource.provider} (${fmtTime(summary.observationSource.updatedAt)})`
                : 'MGM istasyon verisi alınamadı'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-sky-300 font-semibold uppercase tracking-wider">
              Model / Tahmin
            </span>
            <span className="font-mono text-slate-300 truncate ml-2">
              {summary.modelSource
                ? `${summary.modelSource.provider} (${fmtTime(summary.modelSource.updatedAt.split(' ')[0])})`
                : 'Alınamadı'}
            </span>
          </div>
          {summary.modelBreakdown && summary.modelBreakdown.length > 0 && (
            <div className="pt-1.5 mt-1 border-t border-white/10 grid grid-cols-2 gap-1">
              {summary.modelBreakdown.map((m) => (
                <div
                  key={m.model}
                  className="px-1.5 py-1 rounded bg-slate-950/60 border border-white/5 flex items-center justify-between text-[9.5px]"
                >
                  <span className="font-semibold text-sky-200">{m.model}</span>
                  <span className="font-mono text-slate-200">
                    {m.temperature !== null ? `${m.temperature.toFixed(1)}°` : '—'}
                    {m.snowDepth !== null && m.snowDepth > 0 ? ` · ${m.snowDepth.toFixed(1)}cm` : ''}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 12 Meteorological Metrics Grid */}
        <div className="grid grid-cols-2 gap-2">
          <MetricCard
            icon={Thermometer}
            label="Sıcaklık"
            value={fmt(summary.temperature, 1, ' °C')}
          />
          <MetricCard
            icon={Thermometer}
            label="Hissedilen"
            value={fmt(summary.apparentTemperature, 1, ' °C')}
          />
          <MetricCard
            icon={Droplets}
            label="Bağıl Nem"
            value={fmt(summary.humidity, 0, ' %')}
          />
          <MetricCard
            icon={Wind}
            label="Rüzgâr Hızı"
            value={fmt(summary.windSpeed, 1, ' km/sa')}
          />
          <div className="p-2.5 rounded-lg bg-slate-900/70 border border-white/10">
            <div className="flex items-center gap-1.5 text-[10px] text-slate-400 uppercase tracking-wider">
              <Navigation
                className="w-3 h-3 text-sky-400"
                style={{
                  transform:
                    summary.windDirection !== null
                      ? `rotate(${summary.windDirection + 180}deg)`
                      : undefined,
                }}
              />
              <span>Rüzgâr Yönü</span>
            </div>
            <div className="mt-1 font-mono text-xs font-semibold text-white">
              {summary.windDirection !== null
                ? `${Math.round(summary.windDirection)}° (${windCompass})`
                : 'Veri yok'}
            </div>
          </div>
          <MetricCard
            icon={Gauge}
            label="Basınç (Deniz)"
            value={fmt(summary.pressure, 1, ' hPa')}
            sub={
              summary.stationPressure !== null
                ? `İstasyon: ${summary.stationPressure.toFixed(1)} hPa`
                : undefined
            }
          />
          <MetricCard
            icon={Umbrella}
            label="Yağış Miktarı"
            value={fmt(summary.precipitation, 2, ' mm')}
          />
          <MetricCard
            icon={Cloud}
            label="Bulutluluk"
            value={fmt(summary.cloudCover, 0, ' %')}
          />
          <MetricCard icon={Eye} label="Görüş Mesafesi" value={visibilityText} />
          <MetricCard
            icon={Snowflake}
            label="Kar Kalınlığı"
            value={snowDepthText}
          />
          <MetricCard
            icon={Sunrise}
            label="Gün Doğumu"
            value={fmtTime(summary.sunrise)}
          />
          <MetricCard
            icon={Sunset}
            label="Gün Batımı"
            value={fmtTime(summary.sunset)}
          />
        </div>

        {/* MGM Official Hourly Forecast Snippet if available */}
        {loading && (
          <div className="text-center py-2 text-xs text-sky-300/80 animate-pulse">
            Saatlik ve 7 günlük tahmin verileri yükleniyor...
          </div>
        )}

        {detail?.mgmHourly && detail.mgmHourly.length > 0 && (
          <div className="p-2.5 rounded-xl bg-slate-900/75 border border-emerald-400/20 space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
              MGM Resmi Saatlik Tahmin (3 Saatlik Periyotlar)
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {detail.mgmHourly.slice(0, 6).map((h) => (
                <div
                  key={h.time}
                  className="p-1.5 rounded bg-slate-950/70 border border-white/5 text-center"
                >
                  <div className="font-mono text-[10px] text-slate-400">
                    {fmtTime(h.time)}
                  </div>
                  <div className="font-mono text-xs font-bold text-white">
                    {h.temperature}°C
                  </div>
                  <div className="text-[9px] text-sky-300 truncate">
                    {MGM_EVENT_LABELS[h.eventCode] ?? h.eventCode}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}

function MetricCard({
  icon: Icon,
  label,
  value,
  sub,
}: {
  icon: typeof Thermometer;
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="p-2.5 rounded-lg bg-slate-900/70 border border-white/10">
      <div className="flex items-center gap-1.5 text-[10px] text-slate-400 uppercase tracking-wider">
        <Icon className="w-3 h-3 text-sky-400 shrink-0" />
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-1 font-mono text-xs font-semibold text-white truncate">
        {value}
      </div>
      {sub && <div className="text-[9px] text-slate-400 font-mono truncate">{sub}</div>}
    </div>
  );
}
