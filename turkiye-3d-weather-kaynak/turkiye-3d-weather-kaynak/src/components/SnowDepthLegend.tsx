import { Snowflake } from 'lucide-react';
import { SNOW_SCALE_STOPS } from '../shared/snowScale';

interface SnowDepthLegendProps {
  snowPreview: boolean;
  onToggleSnowPreview: () => void;
}

export function SnowDepthLegend({
  snowPreview,
  onToggleSnowPreview,
}: SnowDepthLegendProps) {
  return (
    <div className="pointer-events-auto flex items-center gap-2.5 px-3 py-1.5 rounded-2xl bg-[#070b18]/90 backdrop-blur-xl border border-white/15 shadow-2xl max-w-[96vw] overflow-x-auto custom-scrollbar">
      <div className="flex flex-col shrink-0">
        <div className="flex items-center gap-1.5 mb-0.5">
          <span className="text-[11px] font-semibold text-slate-200 leading-none w-5 text-center">
            cm
          </span>
          <div className="flex items-center rounded-sm overflow-hidden border border-white/10">
            {SNOW_SCALE_STOPS.map((stop) => (
              <div
                key={stop.label}
                className="h-2.5 w-5 sm:w-6"
                style={{ backgroundColor: stop.color }}
                title={`${stop.label} cm`}
              />
            ))}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-5 shrink-0" />
          <div className="flex items-center">
            {SNOW_SCALE_STOPS.map((stop) => (
              <span
                key={stop.label}
                className="w-5 sm:w-6 text-center text-[9px] sm:text-[10px] font-mono text-slate-200 leading-none"
              >
                {stop.label}
              </span>
            ))}
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={onToggleSnowPreview}
        title={
          snowPreview
            ? 'Gerçek canlı kar derinliği verisine dön'
            : 'Kış / kar kalınlığı görünümünü önizle'
        }
        className={`shrink-0 px-2.5 py-1 rounded-xl border text-[10px] font-semibold flex items-center gap-1.5 transition cursor-pointer ${
          snowPreview
            ? 'bg-violet-600/90 border-violet-300/70 text-white shadow-lg shadow-violet-600/30'
            : 'bg-slate-900/90 border-sky-400/35 text-sky-200 hover:bg-sky-500/20'
        }`}
      >
        <Snowflake className="w-3 h-3" />
        <span>{snowPreview ? 'Kar Önizleme' : 'Canlı Kar'}</span>
      </button>
    </div>
  );
}
