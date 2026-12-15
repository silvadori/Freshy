import fs from 'fs';
import path from 'path';
import { beforeEach, describe, expect, it } from 'vitest';
import { createProduct, loadProducts } from '../src/lib/data-service.ts';
import { offlineStore } from '../src/lib/offline-queue.ts';
import { isValidPushEndpoint } from '../src/server/scheduler.ts';

describe('User data isolation and security invariants', () => {
  beforeEach(async () => {
    await offlineStore.clearMemoryForTests();
  });

  it('isolates stored products strictly per userId', async () => {
    await createProduct('user_alpha', {
      name: 'Lait Alpha',
      categoryId: 'dairy',
      expirationDate: '2026-12-20',
      purchaseDate: '2026-12-14',
      quantity: 1,
      unit: 'L',
      storageLocation: 'refrigerator',
    });

    await createProduct('user_beta', {
      name: 'Pommes Beta',
      categoryId: 'fruits',
      expirationDate: '2026-12-19',
      purchaseDate: '2026-12-14',
      quantity: 4,
      unit: 'piece',
      storageLocation: 'pantry',
    });

    const alphaProducts = await offlineStore.getProducts('user_alpha');
    const betaProducts = await offlineStore.getProducts('user_beta');

    expect(alphaProducts).toHaveLength(1);
    expect(alphaProducts[0].name).toBe('Lait Alpha');

    expect(betaProducts).toHaveLength(1);
    expect(betaProducts[0].name).toBe('Pommes Beta');

    const guestProducts = await loadProducts('local_guest');
    expect(guestProducts).toHaveLength(0);
  });

  it('validates Web Push subscription endpoints against SSRF and insecure schemes', () => {
    expect(isValidPushEndpoint('https://fcm.googleapis.com/fcm/send/abc123')).toBe(true);
    expect(isValidPushEndpoint('http://fcm.googleapis.com/fcm/send/abc123')).toBe(false);
    expect(isValidPushEndpoint('https://127.0.0.1/push')).toBe(false);
    expect(isValidPushEndpoint('https://192.168.1.5/push')).toBe(false);
    expect(isValidPushEndpoint('https://169.254.169.254/latest')).toBe(false);
  });

  it('enforces owner isolation and email verification in firestore.rules', () => {
    const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
    const rules = fs.readFileSync(rulesPath, 'utf-8');

    expect(rules).toContain('allow read, write: if false;');
    expect(rules).toContain('request.auth.token.email_verified == true');
    expect(rules).toContain('allow list: if isVerifiedUser() && resource.data.userId == request.auth.uid;');
    expect(rules).toContain('incoming().userId == existing().userId');
    expect(rules).toContain('incoming().createdAt == existing().createdAt');
  });
});
