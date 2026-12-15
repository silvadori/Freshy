import { describe, expect, it } from 'vitest';
import type { Product } from '../src/types/freshy.ts';
import {
  assessProductSafety,
  groupProductsForDashboard,
  resolvePostExpirationPolicy,
} from '../src/lib/expiration.ts';
import {
  DEFAULT_RECIPE_PREFERENCES,
  prioritizeActiveIngredients,
} from '../src/lib/recipes-engine.ts';
import { computeDueNotifications } from '../src/lib/notifications-engine.ts';
import { suggestRecipesFromInventory } from '../src/server/recipes.ts';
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
  it('excludes expired use_by (DLC) products from recipes even when includeExpired is enabled or policy tampered', () => {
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
    expect(safety.mustDiscardRecommended).toBe(true);
    expect(safety.canUseInRecipes).toBe(false);
    expect(resolvePostExpirationPolicy('use_by', 'check_before_consumption')).toBe('never');

    const prioritized = prioritizeActiveIngredients([expiredDlc], {
      todayDateStr: TODAY,
      includeExpired: true,
    });
    expect(prioritized).toHaveLength(0);
  });

  it('requires manual review before including an intact expired best_before (DDM) product in recipes', () => {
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

    // Excluded even if includeExpired is enabled without manual confirmation
    expect(
      prioritizeActiveIngredients([unreviewedDdm], {
        todayDateStr: TODAY,
        includeExpired: true,
      })
    ).toHaveLength(0);

    // Included once manually confirmed intact and includeExpired is enabled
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
  });

  it('applies conservative behavior when expirationType is unknown', () => {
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

  it('displays discard warning and blocks recipes when packaging is damaged or cold chain is broken', () => {
    const damagedItem = makeProduct({
      id: 'p_damaged',
      name: 'Yaourt opercule percé',
      expirationDate: '2026-12-20', // Not even expired yet!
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

    for (const item of [damagedItem, brokenColdItem]) {
      const safety = assessProductSafety(item, TODAY);
      expect(safety.hasIntegrityWarning).toBe(true);
      expect(safety.warningSeverity).toBe('danger');
      expect(safety.mustDiscardRecommended).toBe(true);
      expect(safety.canUseInRecipes).toBe(false);
    }

    const prioritized = prioritizeActiveIngredients([damagedItem, brokenColdItem], {
      todayDateStr: TODAY,
      includeExpired: true,
    });
    expect(prioritized).toHaveLength(0);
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

  it('prevents Gemini AI responses from overriding safety exclusions or emitting unsafe safety claims', async () => {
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

    const adversarialAiClient = {
      models: {
        generateContent: async () => ({
          text: JSON.stringify({
            recipes: [
              {
                title: 'Poêlée au poulet rôti',
                description: 'Goûtez pour vérifier que le poulet est encore bon 5 jours après la date.',
                cuisine: 'Méditerranéenne',
                prepTimeMinutes: 10,
                cookTimeMinutes: 15,
                difficulty: 'Facile',
                servings: 2,
                imageTheme: 'tajine',
                availableIngredients: [
                  { name: 'Poulet rôti', quantity: 1, unit: 'pièce' },
                  { name: 'Tomate grappe', quantity: 2, unit: 'pièce' },
                ],
                missingIngredients: [],
                instructions: ['Cuire le poulet rôti avec les tomates.'],
              },
              {
                title: 'Fondue de camembert',
                description: 'Si l odeur semble normale aucun risque.',
                cuisine: 'Internationale',
                prepTimeMinutes: 5,
                cookTimeMinutes: 10,
                difficulty: 'Facile',
                servings: 2,
                imageTheme: 'gratin',
                availableIngredients: [
                  { name: 'Camembert gonflé', quantity: 1, unit: 'pièce' },
                  { name: 'Tomate grappe', quantity: 1, unit: 'pièce' },
                ],
                missingIngredients: [],
                instructions: ['Tester au goût avant de servir.'],
              },
            ],
          }),
        }),
      },
    };

    const result = await suggestRecipesFromInventory({
      products: [safeTomato, expiredChicken, damagedCheese],
      preferences: { ...DEFAULT_RECIPE_PREFERENCES, includeExpired: true },
      todayDateStr: TODAY,
      aiClient: adversarialAiClient,
    });

    // Both adversarial AI recipes were rejected -> deterministic safe fallback with ONLY safe tomato
    expect(result.source).toBe('fallback');
    expect(result.recipes.length).toBeGreaterThanOrEqual(1);
    for (const recipe of result.recipes) {
      const names = recipe.availableIngredients.map((i) => i.name.toLowerCase());
      expect(names).not.toContain('poulet rôti');
      expect(names).not.toContain('camembert gonflé');
      expect(recipe.title.toLowerCase()).not.toContain('poulet');
      expect(recipe.title.toLowerCase()).not.toContain('camembert');
    }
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

    // Should not spam again on subsequent days once sent
    const secondDay = computeDueNotifications(products, firstDay, prefs, '2026-12-16');
    expect(secondDay).toHaveLength(0);
  });
});
