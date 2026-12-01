import express, { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import { testDbConnection } from './db/database.ts';
import { createApiRouter } from './routes/api.ts';

export interface AppOptions {
  distPath?: string;
}

export function createExpressApp(options: AppOptions = {}) {
  const app = express();
  app.set('trust proxy', 1);

  const distPath = options.distPath || path.resolve(process.cwd(), 'dist');
  const rawBasePath = (
    process.env.BASE_PATH ||
    process.env.PASSENGER_BASE_URI ||
    ''
  ).trim();
  const configuredBasePath =
    rawBasePath && rawBasePath !== '/'
      ? `/${rawBasePath.replace(/^\/+|\/+$/g, '')}`
      : '';

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false,
    })
  );
  app.use(express.json({ limit: '10mb' }));

  app.use((req: Request, res: Response, next: NextFunction) => {
    const qIndex = req.url.indexOf('?');
    const pathname = qIndex >= 0 ? req.url.slice(0, qIndex) : req.url;
    const search = qIndex >= 0 ? req.url.slice(qIndex) : '';

    if (configuredBasePath) {
      if (pathname === configuredBasePath && req.method === 'GET') {
        return res.redirect(302, `${configuredBasePath}/${search}`);
      }
      if (
        pathname === `${configuredBasePath}/` ||
        pathname.startsWith(`${configuredBasePath}/`)
      ) {
        req.url = (pathname.slice(configuredBasePath.length) || '/') + search;
        return next();
      }
    }

    const apiIdx = pathname.indexOf('/api/');
    if (apiIdx > 0) {
      req.url = pathname.slice(apiIdx) + search;
      return next();
    }

    const assetsIdx = pathname.indexOf('/assets/');
    if (assetsIdx > 0) {
      req.url = pathname.slice(assetsIdx) + search;
      return next();
    }

    if (
      process.env.NODE_ENV === 'production' &&
      !process.env.VERCEL &&
      req.method === 'GET' &&
      pathname !== '/' &&
      !pathname.startsWith('/api') &&
      !pathname.endsWith('/') &&
      !path.posix.basename(pathname).includes('.') &&
      !fs.existsSync(path.join(distPath, pathname))
    ) {
      return res.redirect(302, `${pathname}/${search}`);
    }

    next();
  });

  app.get('/api/health', async (_req: Request, res: Response) => {
    try {
      const dbStatus = await testDbConnection();
      res.json({
        status: 'ok',
        engine: dbStatus.engine,
        serverTime: new Date().toISOString(),
      });
    } catch (err: any) {
      res.status(500).json({
        status: 'error',
        error: err?.message || 'Koneksi database gagal.',
        serverTime: new Date().toISOString(),
      });
    }
  });

  app.use('/api', createApiRouter());

  return app;
}
