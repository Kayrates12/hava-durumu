import fs from 'node:fs/promises';
import path from 'node:path';

export interface SourceEntry {
  path: string;
  size: number;
}

const ALLOWED_DIRS = ['src', 'server', 'scripts', 'public'];
const ALLOWED_ROOT_FILES = [
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'vite.config.ts',
  'tailwind.config.js',
  'postcss.config.js',
  'index.html',
  'README.md',
];
const ALLOWED_EXT = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.json', '.md', '.css', '.html',
  '.glsl', '.txt', '.yml', '.yaml', '.sql', '.sh',
]);
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 12 * 1024 * 1024;
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git', '.vite', 'coverage']);

function isAllowedExt(file: string): boolean {
  return ALLOWED_EXT.has(path.extname(file).toLowerCase());
}

async function walk(root: string, rel: string, out: SourceEntry[]): Promise<void> {
  const abs = path.join(root, rel);
  let entries;
  try {
    entries = await fs.readdir(abs, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      await walk(root, childRel, out);
    } else if (entry.isFile() && isAllowedExt(entry.name)) {
      try {
        const st = await fs.stat(path.join(root, childRel));
        if (st.size <= MAX_FILE_BYTES) out.push({ path: childRel, size: st.size });
      } catch {
        // ignore unreadable file
      }
    }
  }
}

export async function listSourceFiles(): Promise<SourceEntry[]> {
  const root = process.cwd();
  const out: SourceEntry[] = [];
  for (const dir of ALLOWED_DIRS) {
    await walk(root, dir, out);
  }
  for (const file of ALLOWED_ROOT_FILES) {
    try {
      const st = await fs.stat(path.join(root, file));
      if (st.isFile() && st.size <= MAX_FILE_BYTES) out.push({ path: file, size: st.size });
    } catch {
      // not present
    }
  }
  out.sort((a, b) => a.path.localeCompare(b.path));
  return out;
}

export async function readSourceFile(relRaw: string): Promise<{ path: string; content: string }> {
  const root = process.cwd();
  const rel = String(relRaw ?? '').replace(/\\/g, '/').trim();
  if (!rel || rel.includes('..') || rel.startsWith('/') || rel.includes('\0')) {
    throw new Error('Geçersiz dosya yolu.');
  }
  const abs = path.resolve(root, rel);
  if (!(abs === root || abs.startsWith(root + path.sep))) {
    throw new Error('Proje dışına erişim engellendi.');
  }
  const relNorm = path.relative(root, abs).replace(/\\/g, '/');
  const inAllowedDir = ALLOWED_DIRS.some((d) => relNorm === d || relNorm.startsWith(`${d}/`));
  if (!inAllowedDir && !ALLOWED_ROOT_FILES.includes(relNorm)) {
    throw new Error('Bu dosya paylaşıma açık değil.');
  }
  if (!isAllowedExt(relNorm)) {
    throw new Error('Desteklenmeyen dosya türü.');
  }
  const st = await fs.stat(abs);
  if (!st.isFile()) throw new Error('Dosya bulunamadı.');
  if (st.size > MAX_FILE_BYTES) throw new Error('Dosya çok büyük.');
  const content = await fs.readFile(abs, 'utf8');
  return { path: relNorm, content };
}

export async function readAllSourceFiles(): Promise<Array<{ path: string; content: string }>> {
  const list = await listSourceFiles();
  const out: Array<{ path: string; content: string }> = [];
  let total = 0;
  for (const entry of list) {
    if (total + entry.size > MAX_TOTAL_BYTES) break;
    try {
      const file = await readSourceFile(entry.path);
      out.push(file);
      total += entry.size;
    } catch {
      // skip unreadable
    }
  }
  return out;
}
