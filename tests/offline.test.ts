import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createProduct,
  loadProducts,
  removeProduct,
  updateProductStatus,
} from '../src/lib/data-service.ts';
import { offlineStore } from '../src/lib/offline-queue.ts';

describe('Offline-first inventory and mutation queue behavior', () => {
  beforeEach(async () => {
    await offlineStore.clearMemoryForTests();
    vi.stubGlobal('navigator', { onLine: false });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('creates, updates status, and deletes products seamlessly while offline and queues mutations', async () => {
    const uid = 'firebase_user_offline';

    const created = await createProduct(uid, {
      name: 'Avocats mûrs',
      categoryId: 'fruits',
      expirationDate: '2026-12-16',
      purchaseDate: '2026-12-14',
      quantity: 2,
      unit: 'piece',
      storageLocation: 'pantry',
    });

    let cached = await loadProducts(uid);
    expect(cached).toHaveLength(1);
    expect(cached[0].name).toBe('Avocats mûrs');

    await updateProductStatus(uid, created, 'consumed');
    cached = await loadProducts(uid);
    expect(cached[0].status).toBe('consumed');

    await removeProduct(uid, created.id);
    cached = await loadProducts(uid);
    expect(cached).toHaveLength(0);

    const pending = await offlineStore.getPendingMutations();
    expect(pending.map((m) => m.type)).toEqual(['create', 'update', 'delete']);
  });
});
