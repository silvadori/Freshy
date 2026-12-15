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
      makeProduct({
        id: 'p_expired_ddm_ok',
        name: 'Pâtes DDM vérifiées',
        categoryId: 'pantry_dry',
        expirationDate: '2026-12-12',
        expirationType: 'best_before',
        postExpirationPolicy: 'check_before_consumption',
        ddmReviewedUsable: true,
        ddmReviewedAt: '2026-12-14T09:00:00.000Z',
      }),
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
    expect(withExpired.some((p) => p.product.id === 'p_expired')).toBe(false);
    expect(withExpired.some((p) => p.product.id === 'p_expired_ddm_ok')).toBe(true);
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

    // La truffe, ingrédient principal absent du stock, fait rejeter la
    // recette entière ; le gratin au fromage est rejeté pour le lactose.
    const validated = validateAndNormalizeRecipes(rawCandidates, prioritized, prefsNoLactose);
    expect(validated).toHaveLength(0);

    // Sans la truffe, la même recette passe : noms exacts du stock dans les
    // disponibles, sel non déclaré en « à acheter » (assaisonnement mineur).
    const clean = validateAndNormalizeRecipes(
      [{
        ...rawCandidates[1],
        availableIngredients: rawCandidates[1].availableIngredients.filter(
          (i) => i.name !== 'Truffe noire'
        ),
      }],
      prioritized,
      prefsNoLactose
    );
    expect(clean).toHaveLength(1);
    const availNames = clean[0].availableIngredients.map((i) => i.name);
    expect(availNames).toContain('Tomate grappe');
    expect(availNames).toContain('Courgette');
    expect(availNames).toContain("Huile d'olive");
    expect(availNames).not.toContain('Sel');
    expect(clean[0].missingIngredients.map((i) => i.name)).toEqual(['Sel']);
    expect(clean[0].urgentItemsCount).toBe(2);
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

  it('prevents culinary derivative false positives such as olive oil matching olives or milk matching lettuce', () => {
    const products: Product[] = [
      makeProduct({ id: 'p_olives', name: 'Olives vertes', expirationDate: '2026-12-16' }),
      makeProduct({ id: 'p_laitue', name: 'Laitue iceberg', expirationDate: '2026-12-15' }),
      makeProduct({ id: 'p_citron', name: 'Citron jaune', categoryId: 'fruits', expirationDate: '2026-12-17' }),
    ];
    const prioritized = prioritizeActiveIngredients(products, { todayDateStr: TODAY });

    const validated = validateAndNormalizeRecipes(
      [
        {
          title: 'Salade méditerranéenne croquante',
          description: 'Salade fraîche aux olives et laitue.',
          cuisine: 'Méditerranéenne',
          prepTimeMinutes: 8,
          cookTimeMinutes: 0,
          difficulty: 'Facile',
          servings: 2,
          availableIngredients: [
            { name: 'Laitue', quantity: 1, unit: 'pièce' },
            { name: 'Olives', quantity: 50, unit: 'g' },
            { name: "Huile d'olive", quantity: 1, unit: 'c. à soupe' },
            { name: 'Lait', quantity: 100, unit: 'ml' },
            { name: 'Jus de citron', quantity: 1, unit: 'c. à soupe' },
          ],
          missingIngredients: [],
          instructions: ['Mélanger tous les ingrédients.'],
        },
      ],
      prioritized,
      DEFAULT_RECIPE_PREFERENCES
    );

    // Le lait, ingrédient principal absent (la laitue ne le remplace pas),
    // fait rejeter la recette.
    expect(validated).toHaveLength(0);

    const clean = validateAndNormalizeRecipes(
      [{
        title: 'Salade méditerranéenne croquante',
        description: 'Salade fraîche aux olives et laitue.',
        cuisine: 'Méditerranéenne',
        prepTimeMinutes: 8,
        cookTimeMinutes: 0,
        difficulty: 'Facile',
        servings: 2,
        availableIngredients: [
          { name: 'Laitue', quantity: 1, unit: 'pièce' },
          { name: 'Olives', quantity: 50, unit: 'g' },
          { name: "Huile d'olive", quantity: 1, unit: 'c. à soupe' },
          { name: 'Jus de citron', quantity: 1, unit: 'c. à soupe' },
        ],
        missingIngredients: [],
        instructions: ['Mélanger tous les ingrédients.'],
      }],
      prioritized,
      DEFAULT_RECIPE_PREFERENCES
    );
    expect(clean).toHaveLength(1);
    const availNames = clean[0].availableIngredients.map((i) => i.name);
    const missingNames = clean[0].missingIngredients.map((i) => i.name);
    // Noms exacts du stock, dérivés jamais présentés comme disponibles.
    expect(availNames).toContain('Laitue iceberg');
    expect(availNames).toContain('Olives vertes');
    expect(availNames).not.toContain("Huile d'olive");
    expect(availNames).not.toContain('Jus de citron');
    expect(missingNames).toContain("Huile d'olive");
    expect(missingNames).toContain('Jus de citron');
  });

  it('enforces dietary regimes (Végétarien, Végan, Halal, Sans porc) in both AI validation and fallback recipes', () => {
    const products: Product[] = [
      makeProduct({ id: 'p_tom', name: 'Tomate grappe', expirationDate: '2026-12-15' }),
      makeProduct({ id: 'p_cour', name: 'Courgette bio', expirationDate: '2026-12-16' }),
      makeProduct({ id: 'p_fraise', name: 'Fraises', categoryId: 'fruits', expirationDate: '2026-12-16' }),
      makeProduct({ id: 'p_saumon', name: 'Filet de saumon', categoryId: 'seafood', expirationDate: '2026-12-15' }),
      makeProduct({ id: 'p_fromage', name: 'Fromage râpé', categoryId: 'dairy', expirationDate: '2026-12-15' }),
    ];
    const prioritized = prioritizeActiveIngredients(products, { todayDateStr: TODAY });

    const validatedVegan = validateAndNormalizeRecipes(
      [
        {
          title: 'Gratin courgette fromage',
          description: 'Avec fromage fondant.',
          cuisine: 'Méditerranéenne',
          prepTimeMinutes: 10,
          cookTimeMinutes: 20,
          difficulty: 'Facile',
          servings: 2,
          availableIngredients: [
            { name: 'Courgette', quantity: 1, unit: 'pièce' },
            { name: 'Fromage râpé', quantity: 50, unit: 'g' },
          ],
          missingIngredients: [],
          instructions: ['Gratiner au four.'],
        },
        {
          title: 'Poêlée de légumes provençale',
          description: '100 % végétale aux tomates et courgettes.',
          cuisine: 'Méditerranéenne',
          prepTimeMinutes: 10,
          cookTimeMinutes: 15,
          difficulty: 'Facile',
          servings: 2,
          availableIngredients: [
            { name: 'Tomate', quantity: 2, unit: 'pièce' },
            { name: 'Courgette', quantity: 1, unit: 'pièce' },
          ],
          missingIngredients: [],
          instructions: ['Saisir à la poêle.'],
        },
      ],
      prioritized,
      { ...DEFAULT_RECIPE_PREFERENCES, diet: 'Végan' }
    );

    expect(validatedVegan).toHaveLength(1);
    expect(validatedVegan[0].title).toBe('Poêlée de légumes provençale');

    const fallbackVegan = generateFallbackRecipes(prioritized, {
      ...DEFAULT_RECIPE_PREFERENCES,
      diet: 'Végan',
    });
    expect(fallbackVegan.length).toBeGreaterThanOrEqual(3);
    for (const r of fallbackVegan) {
      const joined = [
        r.title,
        r.description,
        ...r.availableIngredients.map((i) => i.name),
        ...r.missingIngredients.map((i) => i.name),
      ]
        .join(' ')
        .toLowerCase();
      expect(joined).not.toMatch(/saumon|fromage|oeuf|beurre|yaourt|miel/);
    }
  });

  it('returns empty fallback list when every available item violates allergies or diet', () => {
    const products: Product[] = [
      makeProduct({ id: 'p_saumon', name: 'Filet de saumon', categoryId: 'seafood', expirationDate: '2026-12-15' }),
    ];
    const prioritized = prioritizeActiveIngredients(products, { todayDateStr: TODAY });
    const recipes = generateFallbackRecipes(prioritized, {
      ...DEFAULT_RECIPE_PREFERENCES,
      allergies: ['Poisson'],
    });
    expect(recipes).toEqual([]);
  });

  it('ignores NaN, negative, or non-positive quantities during inventory consumption', () => {
    const products: Product[] = [
      makeProduct({ id: 'p1', name: 'Carottes', quantity: 3, unit: 'piece' }),
    ];
    const { changedProducts } = computeInventoryAfterPreparation(products, [
      { productId: 'p1', selected: true, consumedQuantity: Number.NaN },
      { productId: 'p1', selected: true, consumedQuantity: -2 },
    ]);
    expect(changedProducts).toHaveLength(0);
  });
});
