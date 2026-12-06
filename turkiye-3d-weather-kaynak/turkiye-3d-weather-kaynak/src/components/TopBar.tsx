import { useEffect, useState } from 'react';
import {
  Activity,
  Code2,
  Compass,
  RefreshCw,
  SlidersHorizontal,
} from 'lucide-react';
import type { QualityPreset } from '../shared/types';

interface TopBarProps {
  updatedAt: string | null;
  mgmActiveCount: number;
  openMeteoActiveCount: number;
  isRefreshing: boolean;
  quality: QualityPreset;
  onChangeQuality: (q: QualityPreset) => void;
  onRefresh: () => void;
  onResetCamera: () => void;
  onOpenSourceCode: () => void;
}

const QUALITY_LABELS: Array<{ id: QualityPreset; label: string }> = [
  { id: 'low', label: 'Düşük' },
  { id: 'medium', label: 'Orta' },
  { id: 'high', label: 'Yüksek' },
  { id: 'ultra', label: 'Ultra' },
];

export function TopBar({
  updatedAt,
  mgmActiveCount,
  openMeteoActiveCount,
  isRefreshing,
  quality,
  onChangeQuality,
  onRefresh,
  onResetCamera,
  onOpenSourceCode,
}: TopBarProps) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  const dateStr = now.toLocaleDateString('tr-TR', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    timeZone: 'Europe/Istanbul',
  });

  const timeStr = now.toLocaleTimeString('tr-TR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    timeZone: 'Europe/Istanbul',
  });

  const updatedStr = updatedAt
    ? new Date(updatedAt).toLocaleTimeString('tr-TR', {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Europe/Istanbul',
      })
    : '—';

  return (
    <header className="w-full max-w-full overflow-hidden h-14 px-2.5 sm:px-5 flex items-center justify-between gap-2 sm:gap-3 bg-slate-950/75 backdrop-blur-xl border-b border-sky-400/15 z-30 shrink-0">
      {/* Brand / Logo */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
        <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-gradient-to-br from-sky-500/30 to-blue-700/40 border border-sky-400/40 flex items-center justify-center shrink-0 shadow-lg shadow-sky-500/10">
          <Activity className="w-4 h-4 sm:w-5 sm:h-5 text-sky-300" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="text-[11px] sm:text-sm font-bold tracking-wider text-white uppercase truncate">
              TÜRKİYE 3D METEOROLOJİ
            </h1>
            <span className="hidden lg:inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/30 text-[10px] font-mono text-emerald-300">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
              CANLI
            </span>
          </div>
          <p className="text-[10px] text-sky-300/70 truncate hidden sm:block">
            Sıfırdan 3D Coğrafya, Hacimli Bulut &amp; Gerçek Atmosfer Gözlem Merkezi
          </p>
        </div>
      </div>

      {/* Center Status Pills (Desktop) */}
      <div className="hidden xl:flex items-center gap-2 text-[11px]">
        <div className="px-2.5 py-1 rounded-md bg-slate-900/80 border border-white/10 text-slate-300 flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-sky-400" />
          <span>MGM Gözlem:</span>
          <strong className="font-mono text-white">{mgmActiveCount}/81</strong>
        </div>
        <div className="px-2.5 py-1 rounded-md bg-slate-900/80 border border-white/10 text-slate-300 flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-blue-400" />
          <span>Open-Meteo:</span>
          <strong className="font-mono text-white">{openMeteoActiveCount}/81</strong>
        </div>
        <div className="px-2.5 py-1 rounded-md bg-slate-900/80 border border-white/10 text-slate-300">
          Son Güncelleme: <strong className="font-mono text-sky-300">{updatedStr}</strong>
        </div>
      </div>

      {/* Right Controls: Clock, Quality, Reset, Refresh */}
      <div className="flex items-center gap-2 shrink-0">
        <div className="hidden md:flex flex-col items-end leading-tight mr-1">
          <span className="font-mono text-xs font-semibold text-white">{timeStr} TSİ</span>
          <span className="text-[10px] text-slate-400">{dateStr}</span>
        </div>

        {/* Graphics Quality Selector */}
        <div className="hidden sm:flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900/85 border border-white/10">
          <SlidersHorizontal className="w-3.5 h-3.5 text-sky-400 mr-1" />
          {QUALITY_LABELS.map((q) => (
            <button
              key={q.id}
              type="button"
              onClick={() => onChangeQuality(q.id)}
              className={`px-2 py-0.5 rounded text-[11px] font-medium transition ${
                quality === q.id
                  ? 'bg-sky-500 text-white shadow shadow-sky-500/30'
                  : 'text-slate-400 hover:text-white hover:bg-white/5'
              }`}
            >
              {q.label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onOpenSourceCode}
          title="Kaynak Kodu Yükle & İncele"
          className="px-2.5 py-1.5 rounded-lg bg-slate-900/85 hover:bg-slate-800 border border-white/10 text-xs text-slate-300 hover:text-white flex items-center gap-1.5 transition"
        >
          <Code2 className="w-3.5 h-3.5 text-sky-400" />
          <span className="hidden lg:inline">Kaynak Kodu</span>
        </button>

        <button
          type="button"
          onClick={onResetCamera}
          title="Türkiye Geneline Dön"
          className="px-2.5 py-1.5 rounded-lg bg-slate-900/85 hover:bg-slate-800 border border-sky-400/25 text-xs text-sky-200 flex items-center gap-1.5 transition"
        >
          <Compass className="w-3.5 h-3.5 text-sky-400" />
          <span className="hidden lg:inline">Türkiye Geneli</span>
        </button>

        <button
          type="button"
          onClick={onRefresh}
          disabled={isRefreshing}
          title="Verileri Yenile"
          className="p-1.5 rounded-lg bg-slate-900/85 hover:bg-slate-800 border border-white/10 text-slate-300 hover:text-white transition disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-sky-400' : ''}`} />
        </button>
      </div>
    </header>
  );
}
