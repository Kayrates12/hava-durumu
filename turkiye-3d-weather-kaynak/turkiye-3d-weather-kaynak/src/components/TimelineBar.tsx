import { Pause, Play, RotateCcw } from 'lucide-react';

interface TimelineBarProps {
  times: string[];
  index: number;
  playing: boolean;
  onChange: (index: number) => void;
  onTogglePlay: () => void;
  onNow: () => void;
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('tr-TR', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Istanbul',
  });
}

export function TimelineBar({ times, index, playing, onChange, onTogglePlay, onNow }: TimelineBarProps) {
  if (times.length === 0) return null;
  const max = times.length - 1;
  const safeIndex = Math.max(0, Math.min(index, max));

  // Day chips: one per forecast day (times are 3-hourly)
  const days: Array<{ label: string; start: number }> = [];
  const seen = new Set<string>();
  times.forEach((t, i) => {
    const d = new Date(t);
    const key = d.toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul' });
    if (seen.has(key)) return;
    seen.add(key);
    days.push({
      label: d.toLocaleDateString('tr-TR', { weekday: 'short', timeZone: 'Europe/Istanbul' }),
      start: i,
    });
  });

  return (
    <div className="pointer-events-auto absolute bottom-11 left-1/2 -translate-x-1/2 z-20 w-[min(94%,760px)] rounded-xl bg-slate-950/85 backdrop-blur-xl border border-sky-400/25 shadow-2xl px-3 py-2">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onTogglePlay}
          className="p-1 rounded-md bg-sky-500/25 hover:bg-sky-500/40 border border-sky-400/40 text-sky-200"
          title={playing ? 'Duraklat' : 'Oynat'}
        >
          {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
        </button>
        <span className="text-[10px] uppercase tracking-wider font-semibold text-sky-300/90">
          7 Gün Hava Tahmini
        </span>
        <span className={`ml-auto font-mono text-[11px] ${safeIndex === 0 ? 'text-emerald-300' : 'text-amber-300'}`}>
          {safeIndex === 0 ? 'Şimdi (canlı)' : `Tahmin · ${fmtTime(times[safeIndex])}`}
        </span>
        <button
          type="button"
          onClick={onNow}
          className="p-1 rounded-md hover:bg-white/10 text-slate-300 hover:text-white"
          title="Şimdiye dön"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      </div>

      <input
        type="range"
        min={0}
        max={max}
        step={1}
        value={safeIndex}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-sky-400 mt-1.5"
        aria-label="7 günlük hava tahmini zaman çizelgesi"
      />

      <div className="flex items-center justify-between mt-1">
        {days.map((d, i) => {
          const next = days[i + 1]?.start ?? times.length;
          const active = safeIndex >= d.start && safeIndex < next;
          return (
            <button
              key={`${d.label}-${d.start}`}
              type="button"
              onClick={() => onChange(d.start)}
              className={`px-1.5 py-0.5 rounded text-[9px] font-medium transition ${
                active ? 'bg-sky-500/30 text-white border border-sky-400/40' : 'text-slate-400 hover:text-sky-200'
              }`}
            >
              {i === 0 ? 'Bugün' : d.label}
            </button>
          );
        })}
      </div>
      <div className="text-[8px] text-slate-500 mt-0.5">
        Kaynak: Open-Meteo model tahmini · Bulutlar, yağmur ve kar bu zaman çizelgesine göre ilerler
      </div>
    </div>
  );
}
