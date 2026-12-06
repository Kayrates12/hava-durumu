import { useState } from 'react';
import {
  Calendar,
  ChevronDown,
  ChevronUp,
  Clock,
  Droplets,
  Thermometer,
  Umbrella,
  Wind,
} from 'lucide-react';
import type { HourlyPoint, ProvinceDetailResponse } from '../shared/types';
import {
  MGM_EVENT_LABELS,
  degreesToCompassTR,
  describeWmoCode,
} from '../shared/weatherCodes';

interface BottomForecastPanelProps {
  cityName: string;
  detail: ProvinceDetailResponse | null;
  loading: boolean;
}

type ForecastTab = 'hourly' | 'daily';
type ChartKind = 'temperature' | 'precipitation' | 'wind' | 'humidity';

export function BottomForecastPanel({
  cityName,
  detail,
  loading,
}: BottomForecastPanelProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [tab, setTab] = useState<ForecastTab>('hourly');
  const [chartKind, setChartKind] = useState<ChartKind>('temperature');

  const hourly = detail?.hourly24h ?? [];
  const daily = detail?.daily7d ?? [];

  return (
    <section className="w-full max-w-full min-w-0 overflow-hidden bg-slate-950/82 backdrop-blur-xl border-t border-sky-400/15 z-20 shrink-0 transition-all">
      {/* Header Bar */}
      <div className="px-3 md:px-5 h-10 flex items-center justify-between gap-3 border-b border-white/5">
        <div className="flex items-center gap-2 sm:gap-4 min-w-0">
          <span className="text-xs font-semibold text-white truncate">
            {cityName} — Tahmin &amp; Grafikler
          </span>

          <div className="flex items-center gap-1 bg-slate-900/90 p-0.5 rounded-lg border border-white/10">
            <button
              type="button"
              onClick={() => {
                setTab('hourly');
                setCollapsed(false);
              }}
              className={`px-2.5 py-0.5 rounded text-[11px] font-medium flex items-center gap-1 transition ${
                tab === 'hourly'
                  ? 'bg-sky-500 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Clock className="w-3 h-3" />
              <span>24 Saat</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('daily');
                setCollapsed(false);
              }}
              className={`px-2.5 py-0.5 rounded text-[11px] font-medium flex items-center gap-1 transition ${
                tab === 'daily'
                  ? 'bg-sky-500 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Calendar className="w-3 h-3" />
              <span>7 Gün</span>
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!collapsed && tab === 'hourly' && (
            <div className="hidden sm:flex items-center gap-1">
              {(
                [
                  { id: 'temperature', label: 'Sıcaklık', icon: Thermometer },
                  { id: 'precipitation', label: 'Yağış', icon: Umbrella },
                  { id: 'wind', label: 'Rüzgâr', icon: Wind },
                  { id: 'humidity', label: 'Nem', icon: Droplets },
                ] as const
              ).map((c) => {
                const Icon = c.icon;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setChartKind(c.id)}
                    className={`px-2 py-0.5 rounded text-[11px] flex items-center gap-1 border transition ${
                      chartKind === c.id
                        ? 'bg-sky-500/20 border-sky-400/50 text-sky-200'
                        : 'bg-slate-900/60 border-white/10 text-slate-400 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3 h-3" />
                    <span>{c.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="p-1 rounded hover:bg-white/10 text-slate-400 hover:text-white"
            title={collapsed ? 'Tahmin Panelini Aç' : 'Tahmin Panelini Küçült'}
          >
            {collapsed ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {/* Body */}
      {!collapsed && (
        <div className="w-full max-w-full min-w-0 p-3 md:px-5 h-44 overflow-y-auto overflow-x-hidden custom-scrollbar">
          {loading && !detail ? (
            <div className="h-full flex items-center justify-center text-xs text-sky-300">
              Gerçek saatlik ve 7 günlük tahmin verileri getiriliyor...
            </div>
          ) : tab === 'hourly' ? (
            <div className="h-full flex flex-col gap-2">
              {/* Mobile chart selector */}
              <div className="flex sm:hidden items-center gap-1">
                {(
                  [
                    { id: 'temperature', label: 'Sıcaklık' },
                    { id: 'precipitation', label: 'Yağış' },
                    { id: 'wind', label: 'Rüzgâr' },
                    { id: 'humidity', label: 'Nem' },
                  ] as const
                ).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setChartKind(c.id)}
                    className={`px-2 py-0.5 rounded text-[10px] border ${
                      chartKind === c.id
                        ? 'bg-sky-500/25 border-sky-400/50 text-white'
                        : 'bg-slate-900 border-white/10 text-slate-400'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              <HourlySvgChart data={hourly} kind={chartKind} />
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 h-full">
              {daily.map((d, i) => {
                const mgmDay = detail?.mgmDaily?.[i];
                const cond =
                  (mgmDay?.eventCode && MGM_EVENT_LABELS[mgmDay.eventCode]) ||
                  describeWmoCode(d.weatherCode);
                const dateObj = new Date(d.date);
                const dayLabel =
                  i === 0
                    ? 'Bugün'
                    : dateObj.toLocaleDateString('tr-TR', {
                        weekday: 'short',
                        day: '2-digit',
                        month: 'short',
                      });
                return (
                  <div
                    key={d.date}
                    className="p-2.5 rounded-xl bg-slate-900/75 border border-white/10 flex flex-col justify-between"
                  >
                    <div>
                      <div className="text-[11px] font-semibold text-sky-200">
                        {dayLabel}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate mt-0.5">
                        {cond}
                      </div>
                    </div>

                    <div className="my-1.5 flex items-baseline gap-2 font-mono">
                      <span className="text-sm font-bold text-white">
                        {d.tempMax !== null ? `${Math.round(d.tempMax)}°` : '—'}
                      </span>
                      <span className="text-xs text-slate-400">
                        {d.tempMin !== null ? `${Math.round(d.tempMin)}°` : '—'}
                      </span>
                    </div>

                    <div className="text-[10px] font-mono text-slate-400 space-y-0.5 border-t border-white/5 pt-1">
                      <div className="flex justify-between">
                        <span>Yağış:</span>
                        <span className="text-sky-300">
                          {d.precipitationSum !== null
                            ? `${d.precipitationSum.toFixed(1)} mm`
                            : '—'}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span>Rüzgâr:</span>
                        <span className="text-slate-200">
                          {d.windSpeedMax !== null
                            ? `${Math.round(d.windSpeedMax)} km/s ${degreesToCompassTR(d.windDirectionDominant)}`
                            : '—'}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
              {daily.length === 0 && (
                <div className="col-span-full flex items-center justify-center text-xs text-slate-500">
                  7 günlük tahmin verisi alınamadı.
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function HourlySvgChart({
  data,
  kind,
}: {
  data: HourlyPoint[];
  kind: ChartKind;
}) {
  if (data.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-xs text-slate-500">
        Saatlik tahmin verisi alınamadı.
      </div>
    );
  }

  const w = 960;
  const h = 118;
  const padL = 36;
  const padR = 16;
  const padT = 14;
  const padB = 24;
  const innerW = w - padL - padR;
  const innerH = h - padT - padB;

  const vals = data.map((pt) => {
    if (kind === 'temperature') return pt.temperature ?? 0;
    if (kind === 'precipitation') return pt.precipitation ?? 0;
    if (kind === 'wind') return pt.windSpeed ?? 0;
    return pt.humidity ?? 0;
  });

  const minVal =
    kind === 'temperature'
      ? Math.floor(Math.min(...vals) - 2)
      : 0;
  const maxVal =
    kind === 'humidity'
      ? 100
      : kind === 'precipitation'
        ? Math.max(2, Math.ceil(Math.max(...vals) * 1.25))
        : Math.ceil(Math.max(...vals) + 2);
  const span = Math.max(1, maxVal - minVal);

  const xOf = (i: number) =>
    padL + (data.length > 1 ? (i / (data.length - 1)) * innerW : 0);
  const yOf = (v: number) => padT + innerH - ((v - minVal) / span) * innerH;

  const strokeColor =
    kind === 'temperature'
      ? '#38bdf8'
      : kind === 'precipitation'
        ? '#22d3ee'
        : kind === 'wind'
          ? '#fbbf24'
          : '#34d399';

  const unit =
    kind === 'temperature'
      ? '°'
      : kind === 'precipitation'
        ? 'mm'
        : kind === 'wind'
          ? 'km/s'
          : '%';

  const linePath = data
    .map((_, i) => `${i === 0 ? 'M' : 'L'} ${xOf(i).toFixed(1)} ${yOf(vals[i]).toFixed(1)}`)
    .join(' ');

  const areaPath = `${linePath} L ${xOf(data.length - 1).toFixed(1)} ${(padT + innerH).toFixed(1)} L ${xOf(0).toFixed(1)} ${(padT + innerH).toFixed(1)} Z`;

  return (
    <div className="flex-1 w-full max-w-full min-w-0 overflow-x-auto custom-scrollbar">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="w-full h-full min-w-[640px]"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id={`grad-${kind}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeColor} stopOpacity="0.35" />
            <stop offset="100%" stopColor={strokeColor} stopOpacity="0.02" />
          </linearGradient>
        </defs>

        {/* Horizontal grid */}
        {[0, 0.5, 1].map((r) => {
          const y = padT + innerH * (1 - r);
          const lbl = Math.round(minVal + span * r);
          return (
            <g key={r}>
              <line
                x1={padL}
                y1={y}
                x2={w - padR}
                y2={y}
                stroke="rgba(148,163,184,0.14)"
                strokeDasharray="3 3"
              />
              <text
                x={padL - 6}
                y={y + 3}
                textAnchor="end"
                fill="#94a3b8"
                fontSize="10"
                fontFamily="JetBrains Mono, monospace"
              >
                {lbl}
              </text>
            </g>
          );
        })}

        {kind === 'precipitation' ? (
          data.map((pt, i) => {
            const val = vals[i];
            const barH = ((val - minVal) / span) * innerH;
            const bw = Math.max(8, innerW / data.length - 6);
            return (
              <rect
                key={pt.time}
                x={xOf(i) - bw / 2}
                y={padT + innerH - barH}
                width={bw}
                height={Math.max(1, barH)}
                rx={2}
                fill={pt.snowfall && pt.snowfall > 0 ? '#c4b5fd' : '#38bdf8'}
                opacity={0.85}
              />
            );
          })
        ) : (
          <>
            <path d={areaPath} fill={`url(#grad-${kind})`} />
            <path
              d={linePath}
              fill="none"
              stroke={strokeColor}
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
          </>
        )}

        {/* Points + X labels every 3 hours */}
        {data.map((pt, i) => {
          const x = xOf(i);
          const y = yOf(vals[i]);
          const showLabel = i % 3 === 0 || i === data.length - 1;
          const hourLabel = new Date(pt.time).toLocaleTimeString('tr-TR', {
            hour: '2-digit',
            minute: '2-digit',
          });
          return (
            <g key={pt.time}>
              <circle cx={x} cy={y} r={2.8} fill={strokeColor} />
              {showLabel && (
                <>
                  <text
                    x={x}
                    y={Math.max(10, y - 6)}
                    textAnchor="middle"
                    fill="#e2e8f0"
                    fontSize="9.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {kind === 'precipitation'
                      ? vals[i].toFixed(1)
                      : Math.round(vals[i])}
                    {unit}
                  </text>
                  <text
                    x={x}
                    y={h - 6}
                    textAnchor="middle"
                    fill="#94a3b8"
                    fontSize="9.5"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {hourLabel}
                  </text>
                </>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
