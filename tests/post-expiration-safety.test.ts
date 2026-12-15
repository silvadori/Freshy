import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '../src/types/freshy.ts';
import {
  assessProductSafety,
  groupProductsForDashboard,
  reconcileProductSafetyUpdates,
  resolvePostExpirationPolicy,
} from '../src/lib/expiration.ts';
import {
  DEFAULT_RECIPE_PREFERENCES,
  generateFallbackRecipes,
  prioritizeActiveIngredients,
} from '../src/lib/recipes-engine.ts';
import { computeDueNotifications } from '../src/lib/notifications-engine.ts';
import {
  createProduct,
  LOCAL_GUEST_UID,
  updateProductDetails,
} from '../src/lib/data-service.ts';
import { offlineStore } from '../src/lib/offline-queue.ts';
import {
  fetchRecipeSuggestions,
  requestIngredientSubstitution,
} from '../src/lib/recipes-service.ts';
import {
  suggestIngredientSubstitutions,
  suggestRecipesFromInventory,
} from '../src/server/recipes.ts';
import { validateSuggestPayload } from '../src/server/recipe-routes.ts';

const TODAY = '2026-12-15';

function makeProduct(
  overrides: Partial<Product> & { id: string; name: string }
): Product {
  return {
    userId: 'user_safety_test',
    categoryId: 'dairy',
    expirationDate: '2026-12-13',
    purchaseDate: '2026-12-08',
    quantity: 2,
    unit: 'piece',
    storageLocation: 'refrigerator',
    status: 'active',
    createdAt: '2026-12-08T10:00:00.000Z',
    updatedAt: '2026-12-08T10:00:00.000Z',
    ...overrides,
  };
}

describe('Post-expiration product management & food-safety rules', () => {
  beforeEach(async () => {
    await offlineStore.clearMemoryForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('handles valid vs expired use_by (DLC) with exact warning copy and blocks recipes', () => {
    const validDlc = makeProduct({
      id: 'p_dlc_valid',
      name: 'Blanc de dinde',
      categoryId: 'meat',
      expirationDate: '2026-12-17',
      expirationType: 'use_by',
      postExpirationPolicy: 'never',
    });
    const validSafety = assessProductSafety(validDlc, TODAY);
    expect(validSafety.isExpired).toBe(false);
    expect(validSafety.mustDiscardRecommended).toBe(false);
    expect(validSafety.canUseInRecipes).toBe(true);

    const expiredDlc = makeProduct({
      id: 'p_dlc',
      name: 'Filet de poulet',
      categoryId: 'meat',
      expirationDate: '2026-12-14',
      expirationType: 'use_by',
      postExpirationPolicy: 'check_before_consumption',
      ddmReviewedUsable: true,
    });

    const safety = assessProductSafety(expiredDlc, TODAY);
    expect(safety.postExpirationPolicy).toBe('never');
    expect(safety.postExpiryCategoryLabel).toBe('DLC dépassée — Ne pas consommer');
    expect(safety.warningMessage).toContain('Produit à ne pas consommer : DLC dépassée.');
    expect(safety.mustDiscardRecommended).toBe(true);
    expect(safety.canUseInRecipes).toBe(false);
    expect(resolvePostExpirationPolicy('use_by', 'check_before_consumption')).toBe('never');

    const prioritized = prioritizeActiveIngredients([expiredDlc], {
      todayDateStr: TODAY,
      includeExpired: true,
    });
    expect(prioritized).toHaveLength(0);
  });

  it('requires manual review before including an intact expired best_before (DDM) product and still respects allergies/diet', () => {
    const unreviewedDdm = makeProduct({
      id: 'p_ddm_1',
      name: 'Riz basmati',
      categoryId: 'pantry_dry',
      storageLocation: 'pantry',
      storageCondition: 'room_temperature',
      packageStatus: 'unopened',
      expirationDate: '2026-12-10',
      expirationType: 'best_before',
      postExpirationPolicy: 'check_before_consumption',
    });

    const safetyBefore = assessProductSafety(unreviewedDdm, TODAY);
    expect(safetyBefore.postExpiryCategoryLabel).toBe('DDM dépassée — Vérification nécessaire');
    expect(safetyBefore.needsManualDdmReview).toBe(true);
    expect(safetyBefore.canUseInRecipes).toBe(false);
    expect(safetyBefore.warningMessage).toContain('ne suffisent pas');
    expect(safetyBefore.warningMessage).toContain('ne goûtez pas');
    expect(safetyBefore.warningMessage).not.toMatch(/\d+\s+jours/i);

    expect(
      prioritizeActiveIngredients([unreviewedDdm], {
        todayDateStr: TODAY,
        includeExpired: true,
      })
    ).toHaveLength(0);

    const reviewedDdm: Product = {
      ...unreviewedDdm,
      ddmReviewedUsable: true,
      ddmReviewedAt: '2026-12-15T08:30:00.000Z',
    };
    const safetyAfter = assessProductSafety(reviewedDdm, TODAY);
    expect(safetyAfter.ddmReviewedUsable).toBe(true);
    expect(safetyAfter.canUseInRecipes).toBe(true);

    expect(
      prioritizeActiveIngredients([reviewedDdm], {
        todayDateStr: TODAY,
        includeExpired: false,
      })
    ).toHaveLength(0);

    const included = prioritizeActiveIngredients([reviewedDdm], {
      todayDateStr: TODAY,
      includeExpired: true,
    });
    expect(included).toHaveLength(1);
    expect(included[0].product.id).toBe('p_ddm_1');

    // Allergies/diet remain enforced even on reviewed DDM products
    const reviewedMilkDdm = makeProduct({
      id: 'p_ddm_milk',
      name: 'Lait UHT',
      categoryId: 'dairy',
      storageLocation: 'pantry',
      storageCondition: 'room_temperature',
      expirationDate: '2026-12-10',
      expirationType: 'best_before',
      postExpirationPolicy: 'check_before_consumption',
      ddmReviewedUsable: true,
    });
    const prioritizedMilk = prioritizeActiveIngredients([reviewedMilkDdm], {
      todayDateStr: TODAY,
      includeExpired: true,
    });
    expect(
      generateFallbackRecipes(
        prioritizedMilk,
        { ...DEFAULT_RECIPE_PREFERENCES, allergies: ['Lactose'], includeExpired: true },
        TODAY
      )
    ).toEqual([]);
  });

  it('applies conservative behavior when expirationType is unknown and asks user to verify product info', () => {
    const unknownExpired = makeProduct({
      id: 'p_unknown',
      name: 'Sauce tomate maison',
      categoryId: 'other',
      expirationDate: '2026-12-12',
      expirationType: 'unknown',
    });

    const safety = assessProductSafety(unknownExpired, TODAY);
    expect(safety.postExpirationPolicy).toBe('not_applicable');
    expect(safety.postExpiryCategoryLabel).toBe('Date dépassée');
    expect(safety.mustDiscardRecommended).toBe(true);
    expect(safety.canUseInRecipes).toBe(false);
    expect(safety.warningMessage).toContain('Vérifiez les informations du produit');

    const prioritized = prioritizeActiveIngredients([unknownExpired], {
      todayDateStr: TODAY,
      includeExpired: true,
    });
    expect(prioritized).toHaveLength(0);
  });

  it('never automatically extends safe consumption period when packageStatus is opened', () => {
    const openedFuture = makeProduct({
      id: 'p_opened_future',
      name: 'Crème fraîche',
      expirationDate: '2026-12-18',
      expirationType: 'use_by',
      packageStatus: 'opened',
    });
    const safetyFuture = assessProductSafety(openedFuture, TODAY);
    expect(safetyFuture.packageStatus).toBe('opened');
    expect(safetyFuture.warningMessage).toContain('ne prolonge jamais');

    const openedExpiredDdm = makeProduct({
      id: 'p_opened_ddm',
      name: 'Confiture ouverte',
      categoryId: 'pantry_dry',
      storageLocation: 'refrigerator',
      expirationDate: '2026-12-12',
      expirationType: 'best_before',
      postExpirationPolicy: 'check_before_consumption',
      packageStatus: 'opened',
    });
    const safetyOpenedExpired = assessProductSafety(openedExpiredDdm, TODAY);
    expect(safetyOpenedExpired.needsManualDdmReview).toBe(true);
    expect(safetyOpenedExpired.canUseInRecipes).toBe(false);
    expect(safetyOpenedExpired.warningMessage).toContain("n'allonge jamais");
  });

  it('blocks recipes and recommends discard on damaged packaging, broken cold chain, or mismatched cold storage', () => {
    const damagedItem = makeProduct({
      id: 'p_damaged',
      name: 'Yaourt opercule percé',
      expirationDate: '2026-12-20',
      expirationType: 'best_before',
      packagingDamaged: true,
      ddmReviewedUsable: true,
    });

    const brokenColdItem = makeProduct({
      id: 'p_cold',
      name: 'Saumon frais',
      categoryId: 'seafood',
      expirationDate: '2026-12-20',
      expirationType: 'use_by',
      coldChainBroken: true,
    });

    const mismatchedStorageItem = makeProduct({
      id: 'p_mismatch',
      name: 'Beurre demi-sel',
      categoryId: 'dairy',
      expirationDate: '2026-12-20',
      expirationType: 'best_before',
      storageLocation: 'pantry',
      storageCondition: 'refrigerator',
      ddmReviewedUsable: true,
    });

    for (const item of [damagedItem, brokenColdItem, mismatchedStorageItem]) {
      const safety = assessProductSafety(item, TODAY);
      expect(safety.hasIntegrityWarning).toBe(true);
      expect(safety.warningSeverity).toBe('danger');
      expect(safety.mustDiscardRecommended).toBe(true);
      expect(safety.canUseInRecipes).toBe(false);
      expect(safety.ddmReviewedUsable).toBe(false);
    }

    const prioritized = prioritizeActiveIngredients(
      [damagedItem, brokenColdItem, mismatchedStorageItem],
      {
        todayDateStr: TODAY,
        includeExpired: true,
      }
    );
    expect(prioritized).toHaveLength(0);
  });

  it('invalidates prior DDM review whenever safety-critical fields change and preserves it on harmless quantity/notes edits', async () => {
    const baseReviewed = makeProduct({
      id: 'p_ddm_reviewed',
      name: 'Pâtes complètes',
      categoryId: 'pantry_dry',
      storageLocation: 'pantry',
      storageCondition: 'room_temperature',
      packageStatus: 'unopened',
      expirationDate: '2026-12-10',
      expirationType: 'best_before',
      postExpirationPolicy: 'check_before_consumption',
      ddmReviewedUsable: true,
      ddmReviewedAt: '2026-12-15T08:00:00.000Z',
    });

    // 1. Changing expirationDate invalidates review
    const dateChanged = reconcileProductSafetyUpdates(baseReviewed, {
      expirationDate: '2026-12-11',
    });
    expect(dateChanged.ddmReviewedUsable).toBe(false);
    expect(dateChanged.ddmReviewedAt).toBeUndefined();

    // 2. Changing expirationType invalidates review
    const typeChanged = reconcileProductSafetyUpdates(baseReviewed, {
      expirationType: 'use_by',
    });
    expect(typeChanged.ddmReviewedUsable).toBe(false);
    expect(typeChanged.postExpirationPolicy).toBe('never');
    expect(typeChanged.ddmReviewedAt).toBeUndefined();

    // 3. Changing packageStatus invalidates review
    const pkgChanged = reconcileProductSafetyUpdates(baseReviewed, {
      packageStatus: 'opened',
    });
    expect(pkgChanged.ddmReviewedUsable).toBe(false);
    expect(pkgChanged.ddmReviewedAt).toBeUndefined();

    // 4. Changing storageCondition or storageLocation invalidates review
    const storageCondChanged = reconcileProductSafetyUpdates(baseReviewed, {
      storageCondition: 'refrigerator',
    });
    expect(storageCondChanged.ddmReviewedUsable).toBe(false);
    expect(storageCondChanged.ddmReviewedAt).toBeUndefined();

    const storageLocChanged = reconcileProductSafetyUpdates(baseReviewed, {
      storageLocation: 'refrigerator',
    });
    expect(storageLocChanged.ddmReviewedUsable).toBe(false);
    expect(storageLocChanged.ddmReviewedAt).toBeUndefined();

    // 5. Reporting packagingDamaged or coldChainBroken invalidates review
    const dmgReported = reconcileProductSafetyUpdates(baseReviewed, {
      packagingDamaged: true,
    });
    expect(dmgReported.ddmReviewedUsable).toBe(false);
    expect(dmgReported.ddmReviewedAt).toBeUndefined();

    const coldReported = reconcileProductSafetyUpdates(baseReviewed, {
      coldChainBroken: true,
    });
    expect(coldReported.ddmReviewedUsable).toBe(false);
    expect(coldReported.ddmReviewedAt).toBeUndefined();

    // 6. Harmless quantity/notes update preserves valid DDM review
    const qtyUpdated = reconcileProductSafetyUpdates(baseReviewed, {
      quantity: 1,
      notes: 'Entamé pour la sauce',
    });
    expect(qtyUpdated.ddmReviewedUsable).toBe(true);
    expect(qtyUpdated.ddmReviewedAt).toBe('2026-12-15T08:00:00.000Z');

    // 7. Integration through data-service createProduct + updateProductDetails (guest/offline centralized persistence)
    const created = await createProduct(LOCAL_GUEST_UID, {
      name: 'Lentilles corail',
      categoryId: 'pantry_dry',
      expirationDate: '2026-12-10',
      purchaseDate: '2026-12-01',
      quantity: 2,
      unit: 'package',
      storageLocation: 'pantry',
      expirationType: 'best_before',
      postExpirationPolicy: 'check_before_consumption',
      storageCondition: 'room_temperature',
      packageStatus: 'unopened',
      ddmReviewedUsable: true,
      ddmReviewedAt: '2026-12-15T09:00:00.000Z',
    });
    expect(created.ddmReviewedUsable).toBe(true);

    const afterDateEdit = await updateProductDetails(LOCAL_GUEST_UID, created, {
      expirationDate: '2026-12-09',
    });
    expect(afterDateEdit.ddmReviewedUsable).toBe(false);
    expect(afterDateEdit.ddmReviewedAt).toBeUndefined();
  });

  it('stays backward-compatible with legacy Firestore product documents missing new fields', () => {
    const legacyFresh = makeProduct({
      id: 'p_legacy_fresh',
      name: 'Courgette',
      categoryId: 'vegetables',
      storageLocation: 'refrigerator',
      expirationDate: '2026-12-17',
    });
    const legacyExpired = makeProduct({
      id: 'p_legacy_expired',
      name: 'Lait ancien',
      categoryId: 'dairy',
      storageLocation: 'pantry',
      expirationDate: '2026-12-10',
    });

    const freshSafety = assessProductSafety(legacyFresh, TODAY);
    expect(freshSafety.expirationType).toBe('unknown');
    expect(freshSafety.postExpirationPolicy).toBe('not_applicable');
    expect(freshSafety.storageCondition).toBe('refrigerator');
    expect(freshSafety.packageStatus).toBe('unknown');
    expect(freshSafety.canUseInRecipes).toBe(true);

    const expiredSafety = assessProductSafety(legacyExpired, TODAY);
    expect(expiredSafety.storageCondition).toBe('room_temperature');
    expect(expiredSafety.postExpiryCategoryLabel).toBe('Date dépassée');
    expect(expiredSafety.canUseInRecipes).toBe(false);

    const groups = groupProductsForDashboard([legacyFresh, legacyExpired], TODAY);
    expect(groups.expiredUnknown.map((p) => p.id)).toEqual(['p_legacy_expired']);
  });

  it('prevents Gemini AI responses from overriding safety exclusions both server-side and client-side', async () => {
    const safeTomato = makeProduct({
      id: 'p_safe_tom',
      name: 'Tomate grappe',
      categoryId: 'vegetables',
      expirationDate: '2026-12-16',
      expirationType: 'best_before',
    });
    const expiredChicken = makeProduct({
      id: 'p_unsafe_dlc',
      name: 'Poulet rôti',
      categoryId: 'meat',
      expirationDate: '2026-12-13',
      expirationType: 'use_by',
    });
    const damagedCheese = makeProduct({
      id: 'p_unsafe_dmg',
      name: 'Camembert gonflé',
      categoryId: 'dairy',
      expirationDate: '2026-12-20',
      expirationType: 'use_by',
      packagingDamaged: true,
    });

    const payloadValidation = validateSuggestPayload(
      {
        products: [safeTomato, expiredChicken, damagedCheese],
        preferences: { ...DEFAULT_RECIPE_PREFERENCES, includeExpired: true },
        todayDateStr: TODAY,
      },
      'user_safety_test'
    );
    expect(payloadValidation.ok).toBe(true);
    expect(payloadValidation.data?.products.find((p) => p.id === 'p_unsafe_dlc')?.expirationType).toBe(
      'use_by'
    );
    expect(
      payloadValidation.data?.products.find((p) => p.id === 'p_unsafe_dmg')?.packagingDamaged
    ).toBe(true);

    const adversarialPayload = {
      recipes: [
        {
          id: 'adv_1',
          title: 'Poêlée au poulet rôti',
          description: 'Goûtez pour vérifier que le poulet est encore bon 5 jours après la date.',
          cuisine: 'Méditerranéenne',
          prepTimeMinutes: 10,
          cookTimeMinutes: 15,
          difficulty: 'Facile',
          servings: 2,
          imageTheme: 'tajine',
          availableIngredients: [
            { name: 'Poulet rôti', quantity: 1, unit: 'pièce', productId: 'p_unsafe_dlc' },
            { name: 'Tomate grappe', quantity: 2, unit: 'pièce', productId: 'p_safe_tom' },
          ],
          missingIngredients: [],
          ingredientsToPrioritize: [],
          instructions: ['Cuire le poulet rôti avec les tomates.'],
          urgentItemsCount: 1,
          expirationPreventionScore: 4,
        },
        {
          id: 'adv_2',
          title: 'Fondue de camembert',
          description: 'Si l odeur semble normale aucun risque.',
          cuisine: 'Internationale',
          prepTimeMinutes: 5,
          cookTimeMinutes: 10,
          difficulty: 'Facile',
          servings: 2,
          imageTheme: 'gratin',
          availableIngredients: [
            { name: 'Camembert gonflé', quantity: 1, unit: 'pièce', productId: 'p_unsafe_dmg' },
            { name: 'Tomate grappe', quantity: 1, unit: 'pièce', productId: 'p_safe_tom' },
          ],
          missingIngredients: [],
          ingredientsToPrioritize: [],
          instructions: ['Tester au goût avant de servir.'],
          urgentItemsCount: 1,
          expirationPreventionScore: 4,
        },
      ],
    };

    const adversarialAiClient = {
      models: {
        generateContent: async () => ({
          text: JSON.stringify(adversarialPayload),
        }),
      },
    };

    const result = await suggestRecipesFromInventory({
      products: [safeTomato, expiredChicken, damagedCheese],
      preferences: { ...DEFAULT_RECIPE_PREFERENCES, includeExpired: true },
      todayDateStr: TODAY,
      aiClient: adversarialAiClient,
    });

    expect(result.source).toBe('fallback');
    expect(result.recipes.length).toBeGreaterThanOrEqual(1);
    for (const recipe of result.recipes) {
      const names = recipe.availableIngredients.map((i) => i.name.toLowerCase());
      expect(names).not.toContain('poulet rôti');
      expect(names).not.toContain('camembert gonflé');
      expect(recipe.title.toLowerCase()).not.toContain('poulet');
      expect(recipe.title.toLowerCase()).not.toContain('camembert');
    }

    // Even if the API endpoint returned compromised recipes directly, client-side revalidation strips them and falls back safely
    const clientRes = await fetchRecipeSuggestions(
      [safeTomato, expiredChicken, damagedCheese],
      { ...DEFAULT_RECIPE_PREFERENCES, includeExpired: true },
      [],
      {
        isOnline: () => true,
        isSignedIn: async () => true,
        todayDateStr: TODAY,
        fetchFn: async () =>
          new Response(JSON.stringify({ ...adversarialPayload, source: 'ai' }), { status: 200 }),
      }
    );
    expect(clientRes.source).toBe('fallback');
    for (const recipe of clientRes.recipes) {
      const joined = [recipe.title, ...recipe.availableIngredients.map((i) => i.name)]
        .join(' ')
        .toLowerCase();
      expect(joined).not.toContain('poulet');
      expect(joined).not.toContain('camembert');
    }

    // Substitution endpoint & client guard must never suggest or transmit blocked unsafe items
    const subServerRes = await suggestIngredientSubstitutions({
      recipeTitle: 'Salade',
      ingredientName: 'Laitue',
      products: [safeTomato, expiredChicken, damagedCheese],
      preferences: { ...DEFAULT_RECIPE_PREFERENCES, includeExpired: true },
      todayDateStr: TODAY,
      aiClient: {
        models: {
          generateContent: async () => ({
            text: JSON.stringify({
              substitutes: [
                { name: 'Poulet rôti', quantity: 1, unit: 'pièce', reason: 'En stock' },
                { name: 'Concombre', quantity: 1, unit: 'pièce', reason: 'Frais et croquant' },
              ],
            }),
          }),
        },
      },
    });
    expect(subServerRes.substitutes.some((s) => s.name.toLowerCase().includes('poulet'))).toBe(false);

    let sentProductsCount = 0;
    const subClientRes = await requestIngredientSubstitution(
      'Salade',
      'Laitue',
      [safeTomato, expiredChicken, damagedCheese],
      { ...DEFAULT_RECIPE_PREFERENCES, includeExpired: true },
      {
        isOnline: () => true,
        isSignedIn: async () => true,
        todayDateStr: TODAY,
        fetchFn: async (_url, init) => {
          const parsed = JSON.parse(String(init?.body || '{}')) as { products: Product[] };
          sentProductsCount = parsed.products.length;
          return new Response(
            JSON.stringify({
              substitutes: [
                {
                  name: 'Camembert gonflé',
                  quantity: 1,
                  unit: 'pièce',
                  reason: 'En stock',
                  inInventory: true,
                  productId: 'p_unsafe_dmg',
                },
              ],
            }),
            { status: 200 }
          );
        },
      }
    );
    expect(sentProductsCount).toBe(1);
    expect(subClientRes.some((s) => s.productId === 'p_unsafe_dmg')).toBe(false);
  });

  it('generates distinct deduplicated post-expiration notifications for DLC, DDM, and unknown types', () => {
    const prefs = { notifyJ3: true, notifyJ1: true, notifyJ0: true };
    const products: Product[] = [
      makeProduct({
        id: 'p_dlc',
        name: 'Jambon blanc',
        expirationDate: '2026-12-14',
        expirationType: 'use_by',
      }),
      makeProduct({
        id: 'p_ddm',
        name: 'Lentilles sèches',
        expirationDate: '2026-12-14',
        expirationType: 'best_before',
      }),
      makeProduct({
        id: 'p_unk',
        name: 'Bocal maison',
        expirationDate: '2026-12-14',
      }),
    ];

    const firstDay = computeDueNotifications(products, [], prefs, '2026-12-15');
    expect(firstDay.map((n) => n.notificationType)).toEqual([
      'expired_dlc',
      'expired_ddm',
      'expired',
    ]);
    expect(firstDay[0].body).toContain('Ne consommez pas');
    expect(firstDay[1].body).toContain('sans goûter pour tester');

    const secondDay = computeDueNotifications(products, firstDay, prefs, '2026-12-16');
    expect(secondDay).toHaveLength(0);
  });
});
