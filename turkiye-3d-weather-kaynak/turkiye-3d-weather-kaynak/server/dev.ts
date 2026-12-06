import express from 'express';
import cors from 'cors';
import { createServer as createViteServer } from 'vite';
import { createApiRouter } from './apiRouter.js';

async function startDev() {
  const app = express();
  app.use(cors());
  app.use('/api', createApiRouter());

  const vite = await createViteServer({
    server: { middlewareMode: true },
    appType: 'spa',
  });
  app.use(vite.middlewares);

  const port = Number(process.env.PORT ?? 5173);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Turkiye 3D Weather Dev Server running at http://localhost:${port}`);
  });
}

startDev().catch((err) => {
  console.error(err);
  process.exit(1);
});
