import dotenv from 'dotenv';
import express, { Request, Response } from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createExpressApp } from './src/app.ts';
import { getDbEngineLabel } from './src/db/database.ts';
import { ensureSeeded } from './src/db/seed.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const distPath = path.resolve(__dirname, 'dist');

const app = createExpressApp({ distPath });

async function startServer() {
  await ensureSeeded();

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const hmrDisabled = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrDisabled ? false : { server: httpServer },
        ws: hmrDisabled ? false : undefined,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (req: Request, res: Response) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/assets/')) {
        return res.status(404).end();
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error(
        `Port ${PORT} sudah digunakan oleh proses lain di server. Ubah PORT di file .env (misalnya PORT=3100) atau hentikan proses lama sebelum menjalankan ulang.`
      );
      process.exit(1);
    }
    throw err;
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(
      `MKC CBT Server listening on http://0.0.0.0:${PORT} (DB: ${getDbEngineLabel()})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start MKC CBT server:', err);
  process.exit(1);
});
