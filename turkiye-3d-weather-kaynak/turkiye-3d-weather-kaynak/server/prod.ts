import path from 'node:path';
import express from 'express';
import cors from 'cors';
import { createApiRouter } from './apiRouter.js';

const app = express();
app.use(cors());
app.use('/api', createApiRouter());

const distDir = path.join(process.cwd(), 'dist');
// Geo data must never be served stale (district ids/coordinates change between builds)
app.use('/data', express.static(path.join(distDir, 'data'), { maxAge: 0, etag: false }));
app.use('/assets', express.static(path.join(distDir, 'assets'), { maxAge: '7d', immutable: true }));
app.use(express.static(distDir, { maxAge: 0 }));

app.get('*', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(distDir, 'index.html'));
});

const port = Number(process.env.PORT ?? 4173);
app.listen(port, '0.0.0.0', () => {
  console.log(`Turkiye 3D Weather Prod Server running at http://localhost:${port}`);
});
