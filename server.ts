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
import {
  suggestIngredientSubstitutions,
  suggestRecipesFromInventory,
} from './src/server/recipes.ts';

dotenv.config();

const PORT = 3000;

function timingSafeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sanitizeIncomingProducts(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, 150)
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
      userId: typeof p.userId === 'string' ? p.userId.slice(0, 128) : 'client',
      name: String(p.name).slice(0, 120),
      categoryId: typeof p.categoryId === 'string' ? p.categoryId : 'other',
      expirationDate: String(p.expirationDate),
      purchaseDate: typeof p.purchaseDate === 'string' ? p.purchaseDate : String(p.expirationDate),
      quantity: Number(p.quantity) > 0 ? Number(p.quantity) : 1,
      unit: typeof p.unit === 'string' ? p.unit : 'piece',
      storageLocation: typeof p.storageLocation === 'string' ? p.storageLocation : 'refrigerator',
      status: p.status === 'consumed' || p.status === 'discarded' ? p.status : 'active',
      createdAt: typeof p.createdAt === 'string' ? p.createdAt : new Date().toISOString(),
      updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : new Date().toISOString(),
    }));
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

  // Smart recipe suggestions prioritizing expiring active inventory
  app.post('/api/recipes/suggest', async (req, res) => {
    try {
      const products = sanitizeIncomingProducts(req.body?.products) as any;
      const excludeTitles = Array.isArray(req.body?.excludeTitles)
        ? req.body.excludeTitles.filter((t: unknown): t is string => typeof t === 'string')
        : [];
      const todayDateStr =
        typeof req.body?.todayDateStr === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.todayDateStr)
          ? req.body.todayDateStr
          : undefined;

      const result = await suggestRecipesFromInventory({
        products,
        preferences: req.body?.preferences,
        excludeTitles,
        todayDateStr,
      });
      res.json(result);
    } catch (err) {
      console.error('Recipe suggestion error:', err);
      res.status(500).json({ error: 'Impossible de générer des recettes pour le moment.' });
    }
  });

  // Smart ingredient substitution suggestions
  app.post('/api/recipes/substitute', async (req, res) => {
    try {
      const ingredientName =
        typeof req.body?.ingredientName === 'string' ? req.body.ingredientName.trim() : '';
      if (!ingredientName) {
        res.status(400).json({ error: "Nom d'ingrédient manquant." });
        return;
      }
      const recipeTitle =
        typeof req.body?.recipeTitle === 'string' ? req.body.recipeTitle.trim() : 'Recette';
      const products = sanitizeIncomingProducts(req.body?.products) as any;

      const result = await suggestIngredientSubstitutions({
        recipeTitle,
        ingredientName,
        products,
        preferences: req.body?.preferences,
      });
      res.json(result);
    } catch (err) {
      console.error('Recipe substitution error:', err);
      res.status(500).json({ error: 'Impossible de trouver un remplacement pour le moment.' });
    }
  });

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
