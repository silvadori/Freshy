import dotenv from 'dotenv';
import express from 'express';
import cron from 'node-cron';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createApp } from './src/server/app.ts';
import { runScheduledExpirationCheck } from './src/server/scheduler.ts';

dotenv.config();

const PORT = Number(process.env.PORT) > 0 ? Number(process.env.PORT) : 3000;

async function startServer() {
  const app = createApp();

  // Schedule server-side cron every minute to evaluate users matching HH:MM preference.
  // Local/self-hosted only: on Vercel, vercel.json declares a daily cron that
  // calls /api/cron/check-expirations instead.
  cron.schedule('* * * * *', () => {
    void runScheduledExpirationCheck().catch((err) => {
      console.error('Cron expiration check error:', err);
    });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Freshy server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
