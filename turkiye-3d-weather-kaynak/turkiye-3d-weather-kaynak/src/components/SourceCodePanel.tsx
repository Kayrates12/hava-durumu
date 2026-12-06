import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Code2, Copy, Download, FileCode2, Trash2, Upload, X } from 'lucide-react';

interface SourceCodePanelProps {
  open: boolean;
  onClose: () => void;
}

interface CodeFile {
  id: string;
  name: string;
  ext: string;
  size: number;
  content: string;
}

const ACCEPTED = [
  '.ts', '.tsx', '.js', '.jsx', '.json', '.md', '.txt', '.css', '.html',
  '.py', '.java', '.c', '.cpp', '.h', '.rs', '.go', '.sql', '.yml', '.yaml',
  '.xml', '.sh', '.glsl', '.vue', '.svelte', '.php', '.rb', '.cs', '.kt',
];

const MAX_FILES = 120;
const MAX_BYTES = 1.5 * 1024 * 1024;

function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  return i >= 0 ? name.slice(i).toLowerCase() : '';
}

function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function SourceCodePanel({ open, onClose }: SourceCodePanelProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const folderRef = useRef<HTMLInputElement | null>(null);
  const [files, setFiles] = useState<CodeFile[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [loadingProject, setLoadingProject] = useState(false);
  const [downloadingZip, setDownloadingZip] = useState(false);

  const selected = useMemo(
    () => files.find((f) => f.id === selectedId) ?? files[0] ?? null,
    [files, selectedId]
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const addFiles = useCallback((list: FileList | File[]) => {
    setError(null);
    const incoming = Array.from(list);
    const readers: Promise<CodeFile | null>[] = incoming.map((file) => {
      const ext = extOf(file.name);
      if (!ACCEPTED.includes(ext)) {
        setError(`Desteklenmeyen dosya türü: ${file.name}`);
        return Promise.resolve(null);
      }
      if (file.size > MAX_BYTES) {
        setError(`${file.name} çok büyük (en fazla ${fmtBytes(MAX_BYTES)}).`);
        return Promise.resolve(null);
      }
      return new Promise<CodeFile | null>((resolve) => {
        const reader = new FileReader();
        reader.onload = () =>
          resolve({
            id: `${file.name}-${file.size}-${file.lastModified}-${Math.random().toString(36).slice(2, 8)}`,
            name: file.name,
            ext,
            size: file.size,
            content: String(reader.result ?? ''),
          });
        reader.onerror = () => resolve(null);
        reader.readAsText(file);
      });
    });
    Promise.all(readers).then((loaded) => {
      const good = loaded.filter((f): f is CodeFile => f !== null);
      if (!good.length) return;
      setFiles((prev) => [...prev, ...good].slice(0, MAX_FILES));
      setSelectedId((prev) => prev ?? good[0].id);
    });
  }, []);

  const loadProjectSource = useCallback(async () => {
    setError(null);
    setLoadingProject(true);
    try {
      const res = await fetch('/api/source/all');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { files?: Array<{ path: string; content: string }> };
      const loaded: CodeFile[] = (data.files ?? []).map((f) => ({
        id: `srv:${f.path}`,
        name: f.path,
        ext: extOf(f.path),
        size: new Blob([f.content]).size,
        content: f.content,
      }));
      if (!loaded.length) {
        setError('Sunucuda okunabilir kaynak dosyası bulunamadı.');
        return;
      }
      setFiles((prev) => {
        const map = new Map(prev.map((f) => [f.name, f] as const));
        for (const f of loaded) map.set(f.name, f);
        return Array.from(map.values()).slice(-MAX_FILES);
      });
      setSelectedId((prev) => prev ?? loaded[0].id);
    } catch (err) {
      setError(`Proje kaynağı yüklenemedi: ${(err as Error).message}`);
    } finally {
      setLoadingProject(false);
    }
  }, []);

  const downloadAllSource = useCallback(async () => {
    setError(null);
    setDownloadingZip(true);
    try {
      const res = await fetch('/api/source/download');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'turkiye-3d-weather-kaynak.zip';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(`Kaynak ZIP indirilemedi: ${(err as Error).message}`);
    } finally {
      setDownloadingZip(false);
    }
  }, []);

  const removeFile = (id: string) => {
    setFiles((prev) => prev.filter((f) => f.id !== id));
    if (selectedId === id) setSelectedId(null);
  };

  const copySelected = async () => {
    if (!selected) return;
    try {
      await navigator.clipboard.writeText(selected.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setError('Panoya kopyalanamadı.');
    }
  };

  const downloadSelected = () => {
    if (!selected) return;
    const blob = new Blob([selected.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = selected.name;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!open) return null;

  const lineCount = selected ? selected.content.split('\n').length : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6">
      <button
        type="button"
        aria-label="Kapat"
        onClick={onClose}
        className="absolute inset-0 bg-slate-950/70 backdrop-blur-sm cursor-default"
      />
      <div className="relative w-full max-w-5xl h-[82vh] rounded-2xl bg-slate-950/95 border border-sky-400/25 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 border-b border-white/10 flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-sky-500/20 border border-sky-400/30 flex items-center justify-center">
            <Code2 className="w-4 h-4 text-sky-300" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white">Kaynak Kodu Yükle &amp; İncele</h2>
            <p className="text-[10px] text-slate-400 truncate">
              Kod dosyalarını tarayıcıda görüntüle · hiçbir kod sunucuda çalıştırılmaz
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto p-1.5 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white"
            title="Kapat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Upload zone */}
        <div className="p-3 border-b border-white/10">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
            }}
            onClick={() => inputRef.current?.click()}
            className={`cursor-pointer rounded-xl border-2 border-dashed px-4 py-3 flex items-center gap-3 transition ${
              dragging
                ? 'border-sky-400 bg-sky-500/10'
                : 'border-sky-400/25 bg-slate-900/50 hover:border-sky-400/50 hover:bg-slate-900'
            }`}
          >
            <Upload className="w-5 h-5 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-medium text-sky-100">
                Dosyaları sürükle bırak veya tıkla
              </div>
              <div className="text-[10px] text-slate-400 truncate">
                {ACCEPTED.join(' ')} · en fazla {MAX_FILES} dosya · dosya başına 1,5 MB
              </div>
            </div>
          </div>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={ACCEPTED.join(',')}
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <input
            ref={folderRef}
            type="file"
            multiple
            className="hidden"
            {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
            onChange={(e) => {
              if (e.target.files?.length) addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={() => folderRef.current?.click()}
              className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-white/10 text-[11px] text-slate-300 hover:text-white flex items-center gap-1.5"
            >
              <Upload className="w-3 h-3" /> Klasör Yükle
            </button>
            <button
              type="button"
              onClick={loadProjectSource}
              disabled={loadingProject}
              className="px-2.5 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-[11px] text-sky-100 flex items-center gap-1.5 disabled:opacity-50"
            >
              <Code2 className="w-3 h-3" /> {loadingProject ? 'Yükleniyor...' : 'Sitenin Kaynağını Yükle'}
            </button>
            <button
              type="button"
              onClick={downloadAllSource}
              disabled={downloadingZip}
              className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/40 text-[11px] text-emerald-100 flex items-center gap-1.5 disabled:opacity-50"
            >
              <Download className="w-3 h-3" /> {downloadingZip ? 'Hazırlanıyor...' : 'Tüm Kaynağı İndir (ZIP)'}
            </button>
            <span className="text-[10px] text-slate-500">{files.length} dosya yüklü</span>
          </div>
          {error && <div className="mt-2 text-[11px] text-amber-300">{error}</div>}
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex">
          {/* File list */}
          <div className="w-52 sm:w-64 border-r border-white/10 flex flex-col min-h-0">
            <div className="px-3 py-2 text-[10px] uppercase tracking-wider text-slate-400 flex items-center justify-between">
              <span>Dosyalar ({files.length})</span>
              {files.length > 0 && (
                <button
                  type="button"
                  onClick={() => { setFiles([]); setSelectedId(null); }}
                  className="text-slate-500 hover:text-rose-300 normal-case"
                >
                  Temizle
                </button>
              )}
            </div>
            <div className="flex-1 overflow-y-auto custom-scrollbar">
              {files.length === 0 && (
                <div className="p-3 text-[11px] text-slate-500">
                  Henüz dosya yok. Yukarıdan yükle.
                </div>
              )}
              {files.map((f) => (
                <div
                  key={f.id}
                  className={`group px-2.5 py-1.5 flex items-center gap-2 cursor-pointer border-l-2 text-xs ${
                    selected?.id === f.id
                      ? 'border-sky-400 bg-sky-500/15 text-white'
                      : 'border-transparent text-slate-300 hover:bg-white/5'
                  }`}
                  onClick={() => setSelectedId(f.id)}
                >
                  <FileCode2 className="w-3.5 h-3.5 text-sky-400/80 shrink-0" />
                  <span className="truncate flex-1">{f.name}</span>
                  <span className="text-[9px] text-slate-500 shrink-0">{fmtBytes(f.size)}</span>
                  <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); removeFile(f.id); }}
                    className="opacity-0 group-hover:opacity-100 text-slate-500 hover:text-rose-300"
                    title="Kaldır"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* Preview */}
          <div className="flex-1 min-w-0 flex flex-col">
            <div className="px-3 py-2 border-b border-white/10 flex items-center gap-2">
              <span className="font-mono text-[11px] text-sky-200 truncate">
                {selected ? selected.name : 'Dosya seçilmedi'}
              </span>
              {selected && (
                <span className="text-[10px] text-slate-500 shrink-0">
                  {lineCount} satır · {fmtBytes(selected.size)}
                </span>
              )}
              <div className="ml-auto flex items-center gap-1">
                <button
                  type="button"
                  onClick={copySelected}
                  disabled={!selected}
                  className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 border border-white/10 text-[10px] text-slate-300 flex items-center gap-1 disabled:opacity-40"
                >
                  <Copy className="w-3 h-3" /> {copied ? 'Kopyalandı' : 'Kopyala'}
                </button>
                <button
                  type="button"
                  onClick={downloadSelected}
                  disabled={!selected}
                  className="px-2 py-1 rounded-md bg-slate-900 hover:bg-slate-800 border border-white/10 text-[10px] text-slate-300 flex items-center gap-1 disabled:opacity-40"
                >
                  <Download className="w-3 h-3" /> İndir
                </button>
              </div>
            </div>
            <pre className="flex-1 overflow-auto custom-scrollbar p-3 text-[11px] leading-relaxed font-mono text-slate-200 whitespace-pre">
              {selected ? selected.content : 'Önizleme için bir dosya seç.'}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
