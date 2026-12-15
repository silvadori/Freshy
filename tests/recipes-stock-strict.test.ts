import { describe, expect, it } from 'vitest';
import type { Product } from '../src/types/freshy.ts';
import {
  DEFAULT_RECIPE_PREFERENCES,
  generateFallbackRecipes,
  isMinorMissingIngredient,
  lowStockRecipeMessage,
  prioritizeActiveIngredients,
  validateAndNormalizeRecipes,
} from '../src/lib/recipes-engine.ts';
import { getRecipeProductImages } from '../src/lib/recipe-images.ts';
import { recipeSuggestionsCacheKey } from '../src/lib/recipes-service.ts';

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

describe('Recettes strictement limitées au stock réel', () => {
  const products = [
    makeProduct({ id: 'p_cour', name: 'Courgette verte', expirationDate: '2026-12-16', imageUrl: 'https://example.com/courgette.jpg' }),
    makeProduct({ id: 'p_tom', name: 'Tomate grappe', expirationDate: '2026-12-15' }),
    makeProduct({ id: 'p_citron', name: 'Citron jaune', categoryId: 'fruits', expirationDate: '2026-12-20' }),
  ];
  const prioritized = prioritizeActiveIngredients(products, { todayDateStr: TODAY });

  it('rejette une recette dont l’ingrédient principal est absent du stock', () => {
    const validated = validateAndNormalizeRecipes(
      [{
        title: 'Poêlée de saumon au citron',
        description: 'Saumon doré au citron.',
        cuisine: 'Méditerranéenne',
        prepTimeMinutes: 10, cookTimeMinutes: 12, difficulty: 'Facile', servings: 2,
        availableIngredients: [
          { name: 'Citron jaune', quantity: 1, unit: 'pièce' },
          { name: 'Saumon', quantity: 2, unit: 'filets' },
        ],
        missingIngredients: [],
        instructions: ['Cuire le saumon à la poêle.'],
      }],
      prioritized,
      DEFAULT_RECIPE_PREFERENCES
    );
    expect(validated).toHaveLength(0);
  });

  it('rejette un titre ou des étapes qui citent un produit absent, même si les ingrédients sont propres', () => {
    const validated = validateAndNormalizeRecipes(
      [{
        title: 'Gratin de courgettes au fromage',
        description: 'Gratin fondant.',
        cuisine: 'Méditerranéenne',
        prepTimeMinutes: 10, cookTimeMinutes: 25, difficulty: 'Facile', servings: 2,
        availableIngredients: [
          { name: 'Courgette verte', quantity: 1, unit: 'pièce' },
          { name: 'Tomate grappe', quantity: 2, unit: 'pièce' },
        ],
        missingIngredients: [{ name: 'Sel', quantity: 1, unit: 'pincée' }],
        instructions: ['Parsemez de fromage râpé et enfournez.'],
      }],
      prioritized,
      DEFAULT_RECIPE_PREFERENCES
    );
    expect(validated).toHaveLength(0);
  });

  it('accepte une recette conforme, noms exacts du stock, assaisonnement mineur à acheter', () => {
    const validated = validateAndNormalizeRecipes(
      [{
        title: 'Poêlée de courgette et tomate',
        description: 'Légumes du stock sautés à la poêle.',
        cuisine: 'Méditerranéenne',
        prepTimeMinutes: 10, cookTimeMinutes: 12, difficulty: 'Facile', servings: 2,
        availableIngredients: [
          { name: 'Courgette', quantity: 1, unit: 'pièce' },
          { name: 'Tomate', quantity: 2, unit: 'pièce' },
        ],
        missingIngredients: [
          { name: "Huile d'olive", quantity: 1, unit: 'c. à soupe' },
          { name: 'Sel', quantity: 1, unit: 'pincée' },
        ],
        instructions: ['Faire revenir la courgette et la tomate dans l’huile d’olive, saler.'],
      }],
      prioritized,
      DEFAULT_RECIPE_PREFERENCES
    );
    expect(validated).toHaveLength(1);
    expect(validated[0].availableIngredients.map((i) => i.name)).toEqual([
      'Courgette verte',
      'Tomate grappe',
    ]);
    expect(validated[0].missingIngredients.map((i) => i.name)).toEqual([
      "Huile d'olive",
      'Sel',
    ]);
    expect(isMinorMissingIngredient("Huile d'olive")).toBe(true);
    expect(isMinorMissingIngredient('Saumon')).toBe(false);
  });

  it('stock pauvre : idée simple honnête, aucun plat inventé, message explicite', () => {
    const poor = [makeProduct({ id: 'p_pomme', name: 'Pomme', categoryId: 'fruits' })];
    const recipes = generateFallbackRecipes(
      prioritizeActiveIngredients(poor, { todayDateStr: TODAY }),
      DEFAULT_RECIPE_PREFERENCES,
      TODAY
    );
    expect(recipes).toHaveLength(1);
    expect(recipes[0].title).toContain('Idée simple');
    expect(recipes[0].availableIngredients.map((i) => i.name)).toEqual(['Pomme']);
    expect(recipes[0].missingIngredients).toEqual([]);
    expect(lowStockRecipeMessage(1)).toContain('sans plat inventé');
    expect(lowStockRecipeMessage(5)).toBeUndefined();
  });

  it('images : uniquement les photos des produits utilisés, jamais une photo de plat générique', () => {
    const validated = validateAndNormalizeRecipes(
      [{
        title: 'Poêlée de courgette et tomate',
        description: 'Légumes du stock.',
        cuisine: 'Méditerranéenne',
        prepTimeMinutes: 10, cookTimeMinutes: 12, difficulty: 'Facile', servings: 2,
        availableIngredients: [
          { name: 'Courgette verte', quantity: 1, unit: 'pièce' },
          { name: 'Tomate grappe', quantity: 2, unit: 'pièce' },
        ],
        missingIngredients: [],
        instructions: ['Cuire à la poêle.'],
      }],
      prioritized,
      DEFAULT_RECIPE_PREFERENCES
    );
    expect(validated).toHaveLength(1);
    expect(validated[0].productImages).toEqual([
      { productId: 'p_cour', name: 'Courgette verte', imageUrl: 'https://example.com/courgette.jpg' },
    ]);
    expect(getRecipeProductImages(validated[0], products)).toEqual(validated[0].productImages);
    // Sans photo de produit : aucune image, en-tête typographique côté UI.
    const noPhoto = { ...validated[0], productImages: [], availableIngredients: validated[0].availableIngredients.filter((i) => i.productId === 'p_tom') };
    expect(getRecipeProductImages(noPhoto, products)).toEqual([]);
  });

  it('cache recettes version 2, ancien cache invalidé', () => {
    expect(recipeSuggestionsCacheKey({ a: 1 })).toContain('freshy:recipes_cache:v2:');
  });

  it('le moteur local ne nomme jamais un plat avec un produit absent', () => {
    const recipes = generateFallbackRecipes(prioritized, DEFAULT_RECIPE_PREFERENCES, TODAY);
    expect(recipes.length).toBeGreaterThan(0);
    for (const r of recipes) {
      const text = `${r.title} ${r.description}`.toLowerCase();
      expect(text).not.toMatch(/saumon|fromage|yaourt|poulet|oeuf/);
      for (const ing of r.availableIngredients) {
        if (ing.productId) {
          expect(products.some((p) => p.id === ing.productId && p.name === ing.name)).toBe(true);
        }
      }
      for (const ing of r.missingIngredients) {
        expect(isMinorMissingIngredient(ing.name)).toBe(true);
      }
    }
  });
});
