import express from 'express';
import JSZip from 'jszip';
import {
  getPointDetail,
  getPointWeather,
  getProvinceDetail,
  getRadarMetadata,
  getReprojectedRadarPng,
  getSatelliteImage,
  getSatelliteMetadata,
  getTurkeyWeatherBatch,
  getTurkeyWeatherTimeline,
} from './weatherService.js';
import { listSourceFiles, readAllSourceFiles, readSourceFile } from './sourceService.js';

export function createApiRouter() {
  const router = express.Router();

  router.get('/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  router.get('/weather/turkey', async (_req, res) => {
    try {
      const data = await getTurkeyWeatherBatch();
      res.json(data);
    } catch (err) {
      res.status(502).json({
        error: 'Hava durumu verileri alınamadı.',
        detail: (err as Error).message,
      });
    }
  });

  router.get('/weather/timeline', async (_req, res) => {
    try {
      const data = await getTurkeyWeatherTimeline();
      res.json(data);
    } catch (err) {
      res.status(502).json({
        error: 'Zamanli tahmin verileri alinamadi.',
        detail: (err as Error).message,
      });
    }
  });

  router.get('/weather/city/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1 || id > 81) {
      res.status(400).json({ error: 'Geçersiz il plaka kodu (1-81).' });
      return;
    }
    try {
      const data = await getProvinceDetail(id);
      res.json(data);
    } catch (err) {
      res.status(502).json({
        error: 'İl tahmin detayları alınamadı.',
        detail: (err as Error).message,
      });
    }
  });

  // District-level point forecasts (real Open-Meteo model data for each coordinate)
  router.get('/weather/points', async (req, res) => {
    const raw = String(req.query.coords ?? '');
    const points = raw
      .split(';')
      .map((part) => part.split(',').map(Number))
      .filter((pair) => pair.length === 2 && pair.every((n) => Number.isFinite(n)))
      .map(([lat, lon]) => ({ lat, lon }))
      .filter((p) => p.lat >= -90 && p.lat <= 90 && p.lon >= -180 && p.lon <= 180);
    if (points.length === 0) {
      res.status(400).json({ error: 'Missing or invalid coords parameter (lat,lon;lat,lon).' });
      return;
    }
    if (points.length > 60) {
      res.status(400).json({ error: 'En fazla 60 nokta isteyebilirsiniz.' });
      return;
    }
    try {
      const data = await getPointWeather(points);
      res.json({ source: 'Open-Meteo', kind: 'forecast', points: data });
    } catch (err) {
      res.status(502).json({
        error: 'Nokta hava tahmini alinamadi.',
        detail: (err as Error).message,
      });
    }
  });

  // Detailed hourly + 7-day forecast for a single coordinate (selected district)
  router.get('/weather/point-detail', async (req, res) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      res.status(400).json({ error: 'Gecersiz lat/lon.' });
      return;
    }
    try {
      const data = await getPointDetail(lat, lon);
      res.json(data);
    } catch (err) {
      res.status(502).json({
        error: 'Nokta detay tahmini alinamadi.',
        detail: (err as Error).message,
      });
    }
  });

  // Read-only access to this project's own source code (for the in-app source browser)
  router.get('/source/tree', async (_req, res) => {
    try {
      res.json({ files: await listSourceFiles() });
    } catch (err) {
      res.status(500).json({ error: 'Kaynak listesi alinamadi.', detail: (err as Error).message });
    }
  });

  router.get('/source/all', async (_req, res) => {
    try {
      res.json({ files: await readAllSourceFiles() });
    } catch (err) {
      res.status(500).json({ error: 'Kaynak dosyalari okunamadi.', detail: (err as Error).message });
    }
  });

  router.get('/source/download', async (_req, res) => {
    try {
      const files = await readAllSourceFiles();
      const zip = new JSZip();
      const root = zip.folder('turkiye-3d-weather-kaynak');
      if (!root) throw new Error('ZIP klasoru olusturulamadi.');
      for (const f of files) root.file(f.path, f.content);
      const buf = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="turkiye-3d-weather-kaynak.zip"'
      );
      res.setHeader('Cache-Control', 'no-store');
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: 'Kaynak ZIP olusturulamadi.', detail: (err as Error).message });
    }
  });

  router.get('/source/file', async (req, res) => {
    try {
      const file = await readSourceFile(String(req.query.path ?? ''));
      res.json(file);
    } catch (err) {
      res.status(400).json({ error: 'Kaynak dosyasi okunamadi.', detail: (err as Error).message });
    }
  });

  router.get('/radar', async (_req, res) => {
    const meta = await getRadarMetadata();
    res.json(meta);
  });

  router.get('/radar/frame', async (req, res) => {
    const radarPath = String(req.query.path ?? '');
    if (!radarPath) {
      res.status(400).json({ error: 'Missing path parameter' });
      return;
    }
    try {
      const png = await getReprojectedRadarPng(radarPath);
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=600');
      res.send(png);
    } catch (err) {
      res.status(502).json({
        error: 'Radar karesi oluşturulamadı.',
        detail: (err as Error).message,
      });
    }
  });

  router.get('/satellite', async (req, res) => {
    const layer = typeof req.query.layer === 'string' ? req.query.layer : undefined;
    const meta = await getSatelliteMetadata(layer);
    res.json(meta);
  });

  router.get('/satellite/image', async (req, res) => {
    const layer = String(req.query.layer ?? 'mtg_fd:ir105_hrfi');
    const time = typeof req.query.time === 'string' ? req.query.time : undefined;
    try {
      const img = await getSatelliteImage(layer, time);
      res.setHeader('Content-Type', img.contentType);
      res.setHeader('Cache-Control', 'public, max-age=600');
      res.send(img.buffer);
    } catch (err) {
      res.status(502).json({
        error: 'Uydu görüntüsü alınamadı.',
        detail: (err as Error).message,
      });
    }
  });

  return router;
}
