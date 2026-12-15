import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Product } from '../src/types/freshy.ts';
import { DEFAULT_RECIPE_PREFERENCES } from '../src/lib/recipes-engine.ts';
import {
  applyRecipePreparationToInventory,
  fetchRecipeSuggestions,
  InventoryConsumptionError,
  requestIngredientSubstitution,
  resetPreparationIdempotencyForTests,
} from '../src/lib/recipes-service.ts';
import { SlidingWindowRateLimiter } from '../src/server/rate-limiter.ts';
import { registerRecipeRoutes } from '../src/server/recipe-routes.ts';

function makeProduct(overrides: Partial<Product> & { id: string; name: string }): Product {
  return {
    userId: 'user_alice',
    categoryId: 'vegetables',
    expirationDate: '2026-12-16',
    purchaseDate: '2026-12-12',
    quantity: 3,
    unit: 'piece',
    storageLocation: 'refrigerator',
    status: 'active',
    createdAt: '2026-12-12T10:00:00.000Z',
    updatedAt: '2026-12-12T10:00:00.000Z',
    ...overrides,
  };
}

async function startTestServer(
  setup: (app: express.Express) => void
): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const app = express();
  app.use(express.json());
  setup(app);

  const server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

describe('Phase 2 Recipe API Security, Validation & Rate Limiting', () => {
  const activeServers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (activeServers.length > 0) {
      const close = activeServers.pop()!;
      await close();
    }
  });

  it('rejects unauthorized requests to /api/recipes/suggest and /api/recipes/substitute with HTTP 401', async () => {
    const suggestSpy = vi.fn();
    const substituteSpy = vi.fn();

    const srv = await startTestServer((app) => {
      // Uses production requireAuth middleware (no bypass)
      registerRecipeRoutes(app, {
        suggestFn: suggestSpy,
        substituteFn: substituteSpy,
      });
    });
    activeServers.push(srv.close);

    const suggestNoAuth = await fetch(`${srv.baseUrl}/api/recipes/suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ products: [makeProduct({ id: 'p1', name: 'Tomate' })] }),
    });
    expect(suggestNoAuth.status).toBe(401);

    const suggestMalformedAuth = await fetch(`${srv.baseUrl}/api/recipes/suggest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Basic invalid_token',
      },
      body: JSON.stringify({ products: [makeProduct({ id: 'p1', name: 'Tomate' })] }),
    });
    expect(suggestMalformedAuth.status).toBe(401);

    const substituteNoAuth = await fetch(`${srv.baseUrl}/api/recipes/substitute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipeTitle: 'Gratin',
        ingredientName: 'Fromage',
        products: [],
      }),
    });
    expect(substituteNoAuth.status).toBe(401);

    expect(suggestSpy).not.toHaveBeenCalled();
    expect(substituteSpy).not.toHaveBeenCalled();
  });

  it('rejects malformed or oversized payloads with HTTP 400 and pins product ownership to req.user.uid', async () => {
    let capturedProducts: Product[] = [];

    const srv = await startTestServer((app) => {
      registerRecipeRoutes(app, {
        authMiddleware: (req, _res, next) => {
          (req as express.Request & { user?: { uid: string } }).user = { uid: 'uid_verified_alice' };
          next();
        },
        rateLimiter: new SlidingWindowRateLimiter({ windowMs: 60_000, maxRequests: 50 }),
        suggestFn: async (input) => {
          capturedProducts = input.products;
          return { recipes: [], prioritizedIngredients: [], source: 'fallback' };
        },
        substituteFn: async () => ({ substitutes: [], source: 'fallback' }),
      });
    });
    activeServers.push(srv.close);

    // 1. Non-array products
    const badArrayRes = await fetch(`${srv.baseUrl}/api/recipes/suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ products: 'not-an-array' }),
    });
    expect(badArrayRes.status).toBe(400);

    // 2. Empty products array
    const emptyProductsRes = await fetch(`${srv.baseUrl}/api/recipes/suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ products: [] }),
    });
    expect(emptyProductsRes.status).toBe(400);

    // 3. Invalid expirationDate & quantity <= 0
    const badQtyRes = await fetch(`${srv.baseUrl}/api/recipes/suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        products: [makeProduct({ id: 'p1', name: 'Tomate', quantity: -4 })],
      }),
    });
    expect(badQtyRes.status).toBe(400);

    const badDateRes = await fetch(`${srv.baseUrl}/api/recipes/suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        products: [makeProduct({ id: 'p1', name: 'Tomate', expirationDate: 'demain' })],
      }),
    });
    expect(badDateRes.status).toBe(400);

    // 4. Oversized products (> 150)
    const oversizedList = Array.from({ length: 151 }, (_, idx) =>
      makeProduct({ id: `p_${idx}`, name: `Produit ${idx}` })
    );
    const tooManyRes = await fetch(`${srv.baseUrl}/api/recipes/suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ products: oversizedList }),
    });
    expect(tooManyRes.status).toBe(400);

    // 5. Missing ingredientName on substitute
    const badSubRes = await fetch(`${srv.baseUrl}/api/recipes/substitute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ recipeTitle: 'Tajine', ingredientName: '   ' }),
    });
    expect(badSubRes.status).toBe(400);

    // 6. Invalid post-expiration safety enums or non-boolean flags must return HTTP 400
    const badSafetyEnumRes = await fetch(`${srv.baseUrl}/api/recipes/suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        products: [
          {
            ...makeProduct({ id: 'p_bad_enum', name: 'Lait' }),
            expirationType: 'never_expires',
          },
        ],
      }),
    });
    expect(badSafetyEnumRes.status).toBe(400);

    const badSafetyBoolRes = await fetch(`${srv.baseUrl}/api/recipes/suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        products: [
          {
            ...makeProduct({ id: 'p_bad_bool', name: 'Yaourt' }),
            packagingDamaged: 'yes',
          },
        ],
      }),
    });
    expect(badSafetyBoolRes.status).toBe(400);

    // 7. Spoofed userId and forged ddmReviewedUsable on DLC/damaged items must be neutralized
    const spoofedRes = await fetch(`${srv.baseUrl}/api/recipes/suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        products: [
          makeProduct({
            id: 'p1',
            name: 'Courgette',
            userId: 'victim_bob',
            expirationType: 'use_by',
            ddmReviewedUsable: true,
            ddmReviewedAt: '2026-12-15T08:00:00.000Z',
          }),
        ],
        preferences: { ...DEFAULT_RECIPE_PREFERENCES, includeExpired: true },
      }),
    });
    expect(spoofedRes.status).toBe(200);
    expect(capturedProducts).toHaveLength(1);
    expect(capturedProducts[0].userId).toBe('uid_verified_alice');
    expect(capturedProducts[0].ddmReviewedUsable).toBe(false);
    expect(capturedProducts[0].ddmReviewedAt).toBeUndefined();
    expect(capturedProducts[0].postExpirationPolicy).toBe('never');
  });

  it('enforces per-user rate limiting on AI routes and returns HTTP 429 with Retry-After', async () => {
    let clock = 1_700_000_000_000;
    const limiter = new SlidingWindowRateLimiter({
      windowMs: 60_000,
      maxRequests: 2,
      nowFn: () => clock,
    });

    const srv = await startTestServer((app) => {
      registerRecipeRoutes(app, {
        authMiddleware: (req, _res, next) => {
          const uidHeader = req.headers['x-test-uid'];
          (req as express.Request & { user?: { uid: string } }).user = {
            uid: typeof uidHeader === 'string' ? uidHeader : 'uid_user_a',
          };
          next();
        },
        rateLimiter: limiter,
        suggestFn: async () => ({ recipes: [], prioritizedIngredients: [], source: 'fallback' }),
        substituteFn: async () => ({ substitutes: [], source: 'fallback' }),
      });
    });
    activeServers.push(srv.close);

    const payload = JSON.stringify({
      products: [makeProduct({ id: 'p1', name: 'Tomate' })],
      preferences: DEFAULT_RECIPE_PREFERENCES,
    });

    // User A: 2 requests allowed, 3rd rejected with 429
    const r1 = await fetch(`${srv.baseUrl}/api/recipes/suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'user_a' },
      body: payload,
    });
    expect(r1.status).toBe(200);
    expect(r1.headers.get('x-ratelimit-remaining')).toBe('1');

    const r2 = await fetch(`${srv.baseUrl}/api/recipes/substitute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'user_a' },
      body: JSON.stringify({
        recipeTitle: 'Poêlée',
        ingredientName: 'Tomate',
        products: [],
      }),
    });
    expect(r2.status).toBe(200);
    expect(r2.headers.get('x-ratelimit-remaining')).toBe('0');

    const r3 = await fetch(`${srv.baseUrl}/api/recipes/suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'user_a' },
      body: payload,
    });
    expect(r3.status).toBe(429);
    expect(Number(r3.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);

    // Separate user B still has full quota
    const rUserB = await fetch(`${srv.baseUrl}/api/recipes/suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'user_b' },
      body: payload,
    });
    expect(rUserB.status).toBe(200);

    // After sliding window passes, user A can query again
    clock += 61_000;
    const r4 = await fetch(`${srv.baseUrl}/api/recipes/suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-test-uid': 'user_a' },
      body: payload,
    });
    expect(r4.status).toBe(200);
  });
});

describe('Phase 2 Frontend Service Auth, Fallback, Rollback & Idempotency', () => {
  beforeEach(() => {
    resetPreparationIdempotencyForTests();
  });

  it('uses local fallback without calling AI API for guests, and handles 429 cleanly for signed-in users', async () => {
    const products = [
      makeProduct({ id: 'p1', name: 'Tomate grappe' }),
      makeProduct({ id: 'p2', name: 'Courgette' }),
      makeProduct({ id: 'p3', name: 'Pain au levain', categoryId: 'bakery' }),
    ];

    const unauthFetchSpy = vi.fn();
    const guestRes = await fetchRecipeSuggestions(products, DEFAULT_RECIPE_PREFERENCES, [], {
      isOnline: () => true,
      isSignedIn: async () => false,
      fetchFn: unauthFetchSpy,
    });

    expect(unauthFetchSpy).not.toHaveBeenCalled();
    expect(guestRes.source).toBe('fallback');
    expect(guestRes.recipes.length).toBeGreaterThanOrEqual(3);

    const auth429Fetch = vi.fn(
      async () => new Response(JSON.stringify({ error: 'rate limit' }), { status: 429 })
    );
    const rateLimitedRes = await fetchRecipeSuggestions(
      products,
      DEFAULT_RECIPE_PREFERENCES,
      [],
      {
        isOnline: () => true,
        isSignedIn: async () => true,
        fetchFn: auth429Fetch,
      }
    );

    expect(auth429Fetch).toHaveBeenCalledTimes(1);
    expect(rateLimitedRes.source).toBe('fallback');
    expect(rateLimitedRes.message).toContain('Limite temporaire');
    expect(rateLimitedRes.recipes.length).toBeGreaterThanOrEqual(3);

    const guestSubRes = await requestIngredientSubstitution(
      'Poêlée',
      'Tomate grappe',
      products,
      { ...DEFAULT_RECIPE_PREFERENCES, allergies: [] },
      {
        isOnline: () => true,
        isSignedIn: async () => false,
        fetchFn: unauthFetchSpy,
      }
    );
    expect(unauthFetchSpy).not.toHaveBeenCalled();
    expect(guestSubRes.length).toBeGreaterThanOrEqual(1);
    expect(guestSubRes[0].inInventory).toBe(true);
  });

  it('rolls back previously committed updates and preserves consistent inventory state if a mid-batch write fails', async () => {
    const p1 = makeProduct({ id: 'p1', name: 'Œufs', quantity: 4, status: 'active' });
    const p2 = makeProduct({ id: 'p2', name: 'Courgette', quantity: 1, status: 'active' });
    const p3 = makeProduct({ id: 'p3', name: 'Lait', quantity: 2, status: 'active' });
    const products = [p1, p2, p3];

    // Simulated Firestore backing store
    const store = new Map<string, Product>(products.map((p) => [p.id, { ...p }]));
    let failSecondUpdate = true;

    const persistence = {
      updateStatus: vi.fn(async (_uid: string, prod: Product, status: Product['status']) => {
        if (prod.id === 'p2' && failSecondUpdate) {
          throw new Error('Firestore transient write failure');
        }
        const updated = { ...store.get(prod.id)!, status };
        store.set(prod.id, updated);
        return updated;
      }),
      updateDetails: vi.fn(async (_uid: string, prod: Product, updates: { quantity: number }) => {
        const updated = { ...store.get(prod.id)!, quantity: updates.quantity };
        store.set(prod.id, updated);
        return updated;
      }),
    };

    let caught: unknown;
    try {
      await applyRecipePreparationToInventory(
        'user_alice',
        products,
        [
          { productId: 'p1', selected: true, consumedQuantity: 2 },
          { productId: 'p2', selected: true, consumedQuantity: 1 },
          { productId: 'p3', selected: false, consumedQuantity: 1 },
        ],
        { submissionKey: 'prep_fail_1', persistence }
      );
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(InventoryConsumptionError);
    const err = caught as InventoryConsumptionError;
    expect(err.code).toBe('WRITE_FAILED');
    expect(err.rolledBackCount).toBe(1);
    expect(err.failedRollbackIds).toEqual([]);

    // Backing store and reconciledProducts must both reflect original quantities (4, 1, 2)
    expect(store.get('p1')!.quantity).toBe(4);
    expect(store.get('p2')!.status).toBe('active');
    expect(store.get('p3')!.quantity).toBe(2);
    expect(err.reconciledProducts.find((p) => p.id === 'p1')!.quantity).toBe(4);

    // Retry with a new submission key after transient failure resolves succeeds cleanly
    failSecondUpdate = false;
    const retryRes = await applyRecipePreparationToInventory(
      'user_alice',
      err.reconciledProducts,
      [
        { productId: 'p1', selected: true, consumedQuantity: 2 },
        { productId: 'p2', selected: true, consumedQuantity: 1 },
        { productId: 'p3', selected: false, consumedQuantity: 1 },
      ],
      { submissionKey: 'prep_retry_2', persistence }
    );

    expect(retryRes.updatedCount).toBe(1);
    expect(retryRes.consumedCount).toBe(1);
    expect(store.get('p1')!.quantity).toBe(2);
    expect(store.get('p2')!.status).toBe('consumed');
    expect(store.get('p3')!.quantity).toBe(2);
  });

  it('prevents duplicate preparation confirmations from deducting ingredients twice', async () => {
    const p1 = makeProduct({ id: 'p1', name: 'Tomates', quantity: 5, status: 'active' });
    const store = new Map<string, Product>([[p1.id, { ...p1 }]]);

    const persistence = {
      updateStatus: vi.fn(async (_uid: string, prod: Product, status: Product['status']) => {
        const updated = { ...store.get(prod.id)!, status };
        store.set(prod.id, updated);
        return updated;
      }),
      updateDetails: vi.fn(async (_uid: string, prod: Product, updates: { quantity: number }) => {
        await new Promise((r) => setTimeout(r, 15));
        const updated = { ...store.get(prod.id)!, quantity: updates.quantity };
        store.set(prod.id, updated);
        return updated;
      }),
    };

    const selections = [{ productId: 'p1', selected: true, consumedQuantity: 2 }];

    // Concurrent double-submit with identical submissionKey
    const [firstResult, secondResult] = await Promise.allSettled([
      applyRecipePreparationToInventory('user_alice', [p1], selections, {
        submissionKey: 'prep_double_click_key',
        persistence,
      }),
      applyRecipePreparationToInventory('user_alice', [p1], selections, {
        submissionKey: 'prep_double_click_key',
        persistence,
      }),
    ]);

    expect(firstResult.status).toBe('fulfilled');
    expect(secondResult.status).toBe('rejected');
    if (secondResult.status === 'rejected') {
      expect(secondResult.reason).toBeInstanceOf(InventoryConsumptionError);
      expect((secondResult.reason as InventoryConsumptionError).code).toBe('DUPLICATE_SUBMISSION');
    }

    // Sequential duplicate replay with same submissionKey must also be blocked
    await expect(
      applyRecipePreparationToInventory('user_alice', [p1], selections, {
        submissionKey: 'prep_double_click_key',
        persistence,
      })
    ).rejects.toMatchObject({ code: 'DUPLICATE_SUBMISSION' });

    expect(persistence.updateDetails).toHaveBeenCalledTimes(1);
    expect(store.get('p1')!.quantity).toBe(3);
  });
});
