import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createProduct,
  flushPendingMutations,
  isPermanentFirestoreError,
  mutationBelongsToUser,
} from '../src/lib/data-service.ts';
import { assessProductSafety } from '../src/lib/expiration.ts';
import { offlineStore } from '../src/lib/offline-queue.ts';
import {
  DEFAULT_RECIPE_PREFERENCES,
  generateFallbackRecipes,
  prioritizeActiveIngredients,
  recipeContainsAllergy,
} from '../src/lib/recipes-engine.ts';
import { isValidPushEndpoint } from '../src/server/scheduler.ts';
import type { Product } from '../src/types/freshy.ts';

const TODAY = '2026-12-15';

function makeProduct(overrides: Partial<Product> & { id: string; name: string }): Product {
  return {
    userId: 'user_test',
    categoryId: 'vegetables',
    expirationDate: TODAY,
    purchaseDate: '2026-12-12',
    quantity: 2,
    unit: 'piece',
    storageLocation: 'refrigerator',
    status: 'active',
    createdAt: '2026-12-12T10:00:00.000Z',
    updatedAt: '2026-12-12T10:00:00.000Z',
    ...overrides,
  };
}

describe('Web Push endpoint SSRF guard', () => {
  it('accepts only legitimate push service hosts', () => {
    expect(isValidPushEndpoint('https://fcm.googleapis.com/fcm/send/abc123')).toBe(true);
    expect(
      isValidPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc')
    ).toBe(true);
    expect(isValidPushEndpoint('https://web.push.apple.com/QABC123')).toBe(true);
    expect(
      isValidPushEndpoint('https://wns2-par02p.notify.windows.com/w/?token=abc')
    ).toBe(true);
  });

  it('refuses internal, arbitrary, credentialed and non-443 endpoints', () => {
    expect(isValidPushEndpoint('https://169.254.169.254/latest/meta-data/')).toBe(false);
    expect(isValidPushEndpoint('https://localhost:3000/api/cron/check-expirations')).toBe(false);
    expect(isValidPushEndpoint('https://evil.example.com/push')).toBe(false);
    expect(isValidPushEndpoint('https://fcm.googleapis.com.evil.example.com/x')).toBe(false);
    expect(isValidPushEndpoint('https://user:pass@fcm.googleapis.com/fcm/send/x')).toBe(false);
    expect(isValidPushEndpoint('https://fcm.googleapis.com:8443/fcm/send/x')).toBe(false);
    expect(isValidPushEndpoint('http://fcm.googleapis.com/fcm/send/x')).toBe(false);
    expect(isValidPushEndpoint(`https://fcm.googleapis.com/${'a'.repeat(2100)}`)).toBe(false);
  });
});

describe('Fallback recipes food safety', () => {
  it('never puts raw chicken alone into a no-cook or unrelated template', () => {
    const products = [
      makeProduct({
        id: 'p_poulet',
        name: 'Filet de poulet cru',
        categoryId: 'meat',
        expirationDate: TODAY,
      }),
    ];
    const prioritized = prioritizeActiveIngredients(products, { todayDateStr: TODAY });
    const recipes = generateFallbackRecipes(prioritized, DEFAULT_RECIPE_PREFERENCES, TODAY);

    expect(recipes.length).toBeGreaterThan(0);
    for (const recipe of recipes) {
      expect(recipe.cookTimeMinutes).toBeGreaterThan(0);
      const text = [recipe.title, ...recipe.instructions].join(' ').toLowerCase();
      expect(text).not.toMatch(/salade|bol fraîcheur|tartine|dégustez sans attendre/);
      expect(text).toMatch(/mijot|cuire|cuisson|poêle/);
    }
  });

  it('detects derived allergens, unit field and custom multi-word allergies', () => {
    const base = {
      title: 'Plat du jour',
      description: '',
      missingIngredients: [],
      instructions: ['Mélanger et servir.'],
    };
    const withIngredient = (name: string, unit = 'g') => ({
      ...base,
      availableIngredients: [{ name, quantity: 1, unit }],
    });

    expect(recipeContainsAllergy(withIngredient('Seitan grillé'), ['Gluten'])).toBe(true);
    expect(recipeContainsAllergy(withIngredient('Poudre de whey'), ['Lactose'])).toBe(true);
    expect(recipeContainsAllergy(withIngredient('Albumine'), ['Œufs'])).toBe(true);
    expect(recipeContainsAllergy(withIngredient('Praliné noisette'), ['Fruits à coque'])).toBe(true);
    expect(recipeContainsAllergy(withIngredient('Anchois marinés'), ['Poisson'])).toBe(true);
    expect(recipeContainsAllergy(withIngredient('Langoustine rôtie'), ['Crustacés'])).toBe(true);
    expect(recipeContainsAllergy(withIngredient('Tempeh fumé'), ['Soja'])).toBe(true);
    // Allergen hidden in the unit field is scanned too.
    expect(recipeContainsAllergy(withIngredient('Sauce maison', 'au lait'), ['Lactose'])).toBe(true);
    // Custom multi-word allergy split into tokens.
    expect(recipeContainsAllergy(withIngredient('Cajou grillé'), ['noix de cajou'])).toBe(true);
    expect(recipeContainsAllergy(withIngredient('Courgette rôtie'), ['Gluten'])).toBe(false);
  });
});

describe('DDM review validity window', () => {
  const baseDdm = makeProduct({
    id: 'p_ddm',
    name: 'Riz basmati',
    categoryId: 'pantry_dry',
    storageLocation: 'pantry',
    storageCondition: 'room_temperature',
    packageStatus: 'unopened',
    expirationDate: '2026-12-10',
    expirationType: 'best_before',
    postExpirationPolicy: 'check_before_consumption',
    ddmReviewedUsable: true,
  });

  it('accepts a recent review made after the expiration date', () => {
    const safety = assessProductSafety(
      { ...baseDdm, ddmReviewedAt: '2026-12-14T09:00:00.000Z' },
      TODAY
    );
    expect(safety.ddmReviewedUsable).toBe(true);
    expect(safety.canUseInRecipes).toBe(true);
  });

  it('refuses a stale review, a pre-expiry review and a review without date', () => {
    const stale = assessProductSafety(
      { ...baseDdm, expirationDate: '2026-11-01', ddmReviewedAt: '2026-11-03T09:00:00.000Z' },
      TODAY
    );
    expect(stale.ddmReviewedUsable).toBe(false);
    expect(stale.canUseInRecipes).toBe(false);
    expect(stale.needsManualDdmReview).toBe(true);

    const preExpiry = assessProductSafety(
      { ...baseDdm, ddmReviewedAt: '2026-12-09T09:00:00.000Z' },
      TODAY
    );
    expect(preExpiry.ddmReviewedUsable).toBe(false);
    expect(preExpiry.canUseInRecipes).toBe(false);

    const noDate = assessProductSafety({ ...baseDdm, ddmReviewedAt: undefined }, TODAY);
    expect(noDate.ddmReviewedUsable).toBe(false);
    expect(noDate.canUseInRecipes).toBe(false);
  });
});

describe('Offline mutation ownership', () => {
  beforeEach(async () => {
    await offlineStore.clearMemoryForTests();
    vi.stubGlobal('navigator', { onLine: false });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('stamps userId on queued mutations and never flushes another account', async () => {
    const created = await createProduct('user_alice', {
      name: 'Avocats',
      categoryId: 'fruits',
      expirationDate: '2026-12-16',
      purchaseDate: '2026-12-14',
      quantity: 2,
      unit: 'piece',
      storageLocation: 'pantry',
    });
    expect(created.id).toBeTruthy();

    const pending = await offlineStore.getPendingMutations();
    expect(pending).toHaveLength(1);
    expect(pending[0].userId).toBe('user_alice');
    expect(mutationBelongsToUser(pending[0], 'user_alice')).toBe(true);
    expect(mutationBelongsToUser(pending[0], 'user_bob')).toBe(false);

    vi.stubGlobal('navigator', { onLine: true });
    const flushedForBob = await flushPendingMutations('user_bob');
    expect(flushedForBob).toBe(0);
    expect(await offlineStore.getPendingMutations()).toHaveLength(1);
  });

  it('classifies permanent vs transient Firestore errors', () => {
    expect(isPermanentFirestoreError({ code: 'permission-denied' })).toBe(true);
    expect(isPermanentFirestoreError({ code: 'invalid-argument' })).toBe(true);
    expect(isPermanentFirestoreError({ code: 'unavailable' })).toBe(false);
    expect(isPermanentFirestoreError({ code: 'deadline-exceeded' })).toBe(false);
    expect(isPermanentFirestoreError(new Error('network'))).toBe(false);
  });
});
