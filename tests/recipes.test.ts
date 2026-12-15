import { describe, expect, it } from 'vitest';
import type { Product, RecipePreferences } from '../src/types/freshy.ts';
import {
  computeInventoryAfterPreparation,
  DEFAULT_RECIPE_PREFERENCES,
  generateFallbackRecipes,
  prioritizeActiveIngredients,
  validateAndNormalizeRecipes,
} from '../src/lib/recipes-engine.ts';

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

describe('Smart Ingredient Prioritization & Recipe Engine', () => {
  it('prioritizes today -> tomorrow -> within 3 days -> longer expiry and excludes consumed/discarded/expired', () => {
    const products: Product[] = [
      makeProduct({ id: 'p_fresh', name: 'Pâtes complètes', categoryId: 'pantry_dry', expirationDate: '2027-01-05' }),
      makeProduct({ id: 'p_soon', name: 'Courgette bio', expirationDate: '2026-12-17' }),
      makeProduct({ id: 'p_tomorrow', name: 'Œufs fermiers', categoryId: 'dairy', expirationDate: '2026-12-16' }),
      makeProduct({ id: 'p_today', name: 'Tomate grappe', expirationDate: '2026-12-15' }),
      makeProduct({ id: 'p_expired', name: 'Lait périmé', categoryId: 'dairy', expirationDate: '2026-12-13' }),
      makeProduct({ id: 'p_consumed', name: 'Yaourt consommé', categoryId: 'dairy', expirationDate: '2026-12-15', status: 'consumed' }),
      makeProduct({ id: 'p_discarded', name: 'Salade jetée', expirationDate: '2026-12-15', status: 'discarded' }),
    ];

    const prioritized = prioritizeActiveIngredients(products, { todayDateStr: TODAY });
    expect(prioritized.map((p) => p.product.id)).toEqual([
      'p_today',
      'p_tomorrow',
      'p_soon',
      'p_fresh',
    ]);
    expect(prioritized[0].urgencyTier).toBe(1);
    expect(prioritized[1].urgencyTier).toBe(2);
    expect(prioritized[2].urgencyTier).toBe(3);
    expect(prioritized[3].urgencyTier).toBe(4);

    const withExpired = prioritizeActiveIngredients(products, {
      todayDateStr: TODAY,
      includeExpired: true,
    });
    expect(withExpired.some((p) => p.product.id === 'p_expired')).toBe(true);
  });

  it('validates AI recipe ingredients strictly against inventory & pantry staples and excludes declared allergies', () => {
    const products: Product[] = [
      makeProduct({ id: 'p_tom', name: 'Tomate grappe', expirationDate: '2026-12-15' }),
      makeProduct({ id: 'p_cour', name: 'Courgette', expirationDate: '2026-12-17' }),
      makeProduct({ id: 'p_from', name: 'Fromage râpé', categoryId: 'dairy', expirationDate: '2026-12-16' }),
    ];
    const prioritized = prioritizeActiveIngredients(products, { todayDateStr: TODAY });

    const prefsNoLactose: RecipePreferences = {
      ...DEFAULT_RECIPE_PREFERENCES,
      allergies: ['Lactose'],
      pantryStaples: ["Huile d'olive"],
    };

    const rawCandidates = [
      {
        title: 'Gratin de courgettes au fromage',
        description: 'Gratin crémeux.',
        cuisine: 'Méditerranéenne',
        prepTimeMinutes: 15,
        cookTimeMinutes: 25,
        difficulty: 'Facile',
        servings: 2,
        imageTheme: 'gratin',
        availableIngredients: [
          { name: 'Courgette', quantity: 1, unit: 'pièce' },
          { name: 'Fromage râpé', quantity: 50, unit: 'g' },
        ],
        missingIngredients: [],
        instructions: ['Cuire au four.'],
      },
      {
        title: 'Poêlée tomate courgette express',
        description: 'Légumes sautés sans produits laitiers.',
        cuisine: 'Méditerranéenne',
        prepTimeMinutes: 10,
        cookTimeMinutes: 12,
        difficulty: 'Facile',
        servings: 2,
        imageTheme: 'gratin',
        availableIngredients: [
          { name: 'Tomate', quantity: 2, unit: 'pièce' },
          { name: 'Courgette', quantity: 1, unit: 'pièce' },
          { name: "Huile d'olive", quantity: 1, unit: 'c. à soupe' },
          { name: 'Sel', quantity: 1, unit: 'pincée' }, // Not declared in pantryStaples!
          { name: 'Truffe noire', quantity: 10, unit: 'g' }, // Hallucinated unavailable item!
        ],
        missingIngredients: [],
        instructions: ['Faire revenir les tomates et courgettes.'],
      },
    ];

    const validated = validateAndNormalizeRecipes(rawCandidates, prioritized, prefsNoLactose);
    expect(validated).toHaveLength(1);
    expect(validated[0].title).toBe('Poêlée tomate courgette express');

    // Only real inventory items + declared pantryStaples stay in availableIngredients
    const availNames = validated[0].availableIngredients.map((i) => i.name);
    expect(availNames).toContain('Tomate');
    expect(availNames).toContain('Courgette');
    expect(availNames).toContain("Huile d'olive");
    expect(availNames).not.toContain('Sel');
    expect(availNames).not.toContain('Truffe noire');

    // Unverified salt & hallucinated truffle were moved to missingIngredients
    const missingNames = validated[0].missingIngredients.map((i) => i.name);
    expect(missingNames).toContain('Sel');
    expect(missingNames).toContain('Truffe noire');
    expect(validated[0].urgentItemsCount).toBe(2);
  });

  it('generates 3 to 5 deterministic fallback recipes respecting allergies and prioritizing urgent items', () => {
    const products: Product[] = [
      makeProduct({ id: 'p_saumon', name: 'Filet de saumon frais', categoryId: 'seafood', expirationDate: '2026-12-15' }),
      makeProduct({ id: 'p_fraises', name: 'Fraises Gariguette', categoryId: 'fruits', expirationDate: '2026-12-16', quantity: 500, unit: 'g' }),
      makeProduct({ id: 'p_pain', name: 'Pain au levain', categoryId: 'bakery', expirationDate: '2026-12-17', quantity: 1 }),
      makeProduct({ id: 'p_courgette', name: 'Courgette verte', categoryId: 'vegetables', expirationDate: '2026-12-17', quantity: 2 }),
    ];

    const prioritized = prioritizeActiveIngredients(products, { todayDateStr: TODAY });
    const recipes = generateFallbackRecipes(prioritized, {
      ...DEFAULT_RECIPE_PREFERENCES,
      allergies: ['Poisson'],
    });

    expect(recipes.length).toBeGreaterThanOrEqual(3);
    expect(recipes.length).toBeLessThanOrEqual(5);
    // Ensure Poisson allergy excluded salmon recipes
    expect(
      recipes.some((r) => r.title.toLowerCase().includes('saumon'))
    ).toBe(false);
  });

  it('deducts confirmed ingredient quantities and marks depleted products as consumed without touching unselected items', () => {
    const products: Product[] = [
      makeProduct({ id: 'p1', name: 'Œufs', quantity: 4, unit: 'piece' }),
      makeProduct({ id: 'p2', name: 'Courgette', quantity: 1, unit: 'piece' }),
      makeProduct({ id: 'p3', name: 'Lait', quantity: 1, unit: 'L' }),
    ];

    const { updatedProducts, changedProducts } = computeInventoryAfterPreparation(products, [
      { productId: 'p1', selected: true, consumedQuantity: 2 },
      { productId: 'p2', selected: true, consumedQuantity: 1 },
      { productId: 'p3', selected: false, consumedQuantity: 0.5 },
    ]);

    expect(changedProducts).toHaveLength(2);
    const p1 = updatedProducts.find((p) => p.id === 'p1')!;
    const p2 = updatedProducts.find((p) => p.id === 'p2')!;
    const p3 = updatedProducts.find((p) => p.id === 'p3')!;

    expect(p1.quantity).toBe(2);
    expect(p1.status).toBe('active');
    expect(p2.quantity).toBe(0);
    expect(p2.status).toBe('consumed');
    expect(p3.quantity).toBe(1);
    expect(p3.status).toBe('active');
  });
});
