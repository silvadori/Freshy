import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import cron from 'node-cron';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import {
  getVapidPublicKey,
  isValidPushEndpoint,
  isVapidConfigured,
  removeUserSubscription,
  runScheduledExpirationCheck,
  sendTestPushToUser,
  upsertUserSchedule,
  upsertUserSubscription,
  type SyncedProductEntry,
} from './src/server/scheduler.ts';
import { registerRecipeRoutes } from './src/server/recipe-routes.ts';

dotenv.config();

const PORT = 3000;

function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  // Healthcheck
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'freshy' });
  });

  // Public Web Push capability status (never exposes private key)
  app.get('/api/push/status', (_req, res) => {
    res.json({
      configured: isVapidConfigured(),
      publicKey: getVapidPublicKey(),
    });
  });

  // Register or update Web Push subscription for signed-in user
  app.post('/api/push/subscribe', requireAuth, (req: AuthRequest, res) => {
    const uid = req.user!.uid;
    const sub = req.body?.subscription;
    if (
      !sub ||
      typeof sub.endpoint !== 'string' ||
      !isValidPushEndpoint(sub.endpoint) ||
      !sub.keys ||
      typeof sub.keys.p256dh !== 'string' ||
      typeof sub.keys.auth !== 'string' ||
      sub.keys.p256dh.length < 10 ||
      sub.keys.auth.length < 6
    ) {
      res.status(400).json({ error: 'Abonnement Web Push invalide.' });
      return;
    }

    upsertUserSubscription(uid, {
      endpoint: sub.endpoint,
      keys: {
        p256dh: sub.keys.p256dh,
        auth: sub.keys.auth,
      },
    });
    res.json({ subscribed: true });
  });

  // Unsubscribe Web Push
  app.post('/api/push/unsubscribe', requireAuth, (req: AuthRequest, res) => {
    removeUserSubscription(req.user!.uid);
    res.json({ subscribed: false });
  });

  // Trigger a test Web Push notification
  app.post('/api/push/test', requireAuth, async (req: AuthRequest, res) => {
    const result = await sendTestPushToUser(req.user!.uid);
    res.json(result);
  });

  // Sync user's active expiration schedule to server-side cron store
  app.post('/api/products/sync-schedule', requireAuth, (req: AuthRequest, res) => {
    const uid = req.user!.uid;
    const rawProducts = Array.isArray(req.body?.products) ? req.body.products : [];
    const prefs = req.body?.preferences || {};

    const cleanProducts: SyncedProductEntry[] = rawProducts
      .slice(0, 200)
      .filter(
        (p: any) =>
          p &&
          typeof p.id === 'string' &&
          typeof p.name === 'string' &&
          typeof p.expirationDate === 'string' &&
          /^\d{4}-\d{2}-\d{2}$/.test(p.expirationDate)
      )
      .map((p: any) => ({
        id: String(p.id).slice(0, 128),
        name: String(p.name).slice(0, 120),
        expirationDate: String(p.expirationDate),
        ...(p.expirationType === 'use_by' ||
        p.expirationType === 'best_before' ||
        p.expirationType === 'unknown'
          ? { expirationType: p.expirationType }
          : {}),
        ...(p.storageLocation === 'refrigerator' ||
        p.storageLocation === 'freezer' ||
        p.storageLocation === 'pantry'
          ? { storageLocation: p.storageLocation }
          : {}),
        ...(p.storageCondition === 'refrigerator' ||
        p.storageCondition === 'freezer' ||
        p.storageCondition === 'room_temperature' ||
        p.storageCondition === 'unknown'
          ? { storageCondition: p.storageCondition }
          : {}),
        ...(typeof p.packagingDamaged === 'boolean'
          ? { packagingDamaged: p.packagingDamaged }
          : {}),
        ...(typeof p.coldChainBroken === 'boolean'
          ? { coldChainBroken: p.coldChainBroken }
          : {}),
        status: p.status === 'consumed' || p.status === 'discarded' ? p.status : 'active',
      }));

    const time =
      typeof prefs.notificationTime === 'string' &&
      /^([01]\d|2[0-3]):[0-5]\d$/.test(prefs.notificationTime)
        ? prefs.notificationTime
        : '09:00';

    upsertUserSchedule(uid, cleanProducts, time, {
      notifyJ3: prefs.notifyJ3 !== false,
      notifyJ1: prefs.notifyJ1 !== false,
      notifyJ0: prefs.notifyJ0 !== false,
    });

    res.json({ synced: cleanProducts.length });
  });

  // Protected AI recipe suggestion & substitution endpoints (requireAuth + rate limit + strict payload validation)
  registerRecipeRoutes(app);

  // External cron trigger (protected via CRON_SECRET header)
  app.post('/api/cron/check-expirations', async (req, res) => {
    const expectedSecret = process.env.CRON_SECRET;
    const providedSecret = req.headers['x-cron-secret'];
    if (
      !expectedSecret ||
      typeof providedSecret !== 'string' ||
      !timingSafeCompare(providedSecret, expectedSecret)
    ) {
      res.status(401).json({ error: 'Non autorisé.' });
      return;
    }

    const summary = await runScheduledExpirationCheck({ forceAllTimes: true });
    res.json(summary);
  });

  // Schedule server-side cron every minute to evaluate users matching HH:MM preference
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
