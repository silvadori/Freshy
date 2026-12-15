import type {
  IngredientConsumptionSelection,
  Product,
  Recipe,
  RecipePreferences,
} from '../types/freshy.ts';
import { getTodayDateString } from './expiration.ts';
import {
  computeInventoryAfterPreparation,
  DEFAULT_RECIPE_PREFERENCES,
  generateFallbackRecipes,
  prioritizeActiveIngredients,
} from './recipes-engine.ts';
import { updateProductDetails, updateProductStatus } from './data-service.ts';

export interface SubstitutionResult {
  name: string;
  quantity: number;
  unit: string;
  reason: string;
  inInventory: boolean;
  productId?: string;
}

export interface RecipeSuggestionResponse {
  recipes: Recipe[];
  source: 'ai' | 'fallback';
  message?: string;
}

function prefsStorageKey(userId: string): string {
  return `freshy:recipe_prefs:${userId}`;
}

function favoritesStorageKey(userId: string): string {
  return `freshy:recipe_favs:${userId}`;
}

export function loadRecipePreferences(userId: string): RecipePreferences {
  try {
    const raw = window.localStorage.getItem(prefsStorageKey(userId));
    if (!raw) return DEFAULT_RECIPE_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<RecipePreferences>;
    return {
      ...DEFAULT_RECIPE_PREFERENCES,
      ...parsed,
      allergies: Array.isArray(parsed.allergies) ? parsed.allergies : [],
      pantryStaples: Array.isArray(parsed.pantryStaples) ? parsed.pantryStaples : [],
    };
  } catch {
    return DEFAULT_RECIPE_PREFERENCES;
  }
}

export function saveRecipePreferences(userId: string, prefs: RecipePreferences): void {
  try {
    window.localStorage.setItem(prefsStorageKey(userId), JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadFavoriteRecipes(userId: string): Recipe[] {
  try {
    const raw = window.localStorage.getItem(favoritesStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Recipe[]) : [];
  } catch {
    return [];
  }
}

export function toggleFavoriteRecipe(userId: string, recipe: Recipe): {
  favorites: Recipe[];
  isFavorite: boolean;
} {
  const existing = loadFavoriteRecipes(userId);
  const exists = existing.some((r) => r.id === recipe.id || r.title === recipe.title);
  const next = exists
    ? existing.filter((r) => r.id !== recipe.id && r.title !== recipe.title)
    : [recipe, ...existing].slice(0, 30);

  try {
    window.localStorage.setItem(favoritesStorageKey(userId), JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }

  return { favorites: next, isFavorite: !exists };
}

export async function fetchRecipeSuggestions(
  products: Product[],
  preferences: RecipePreferences,
  excludeTitles: string[] = []
): Promise<RecipeSuggestionResponse> {
  const todayDateStr = getTodayDateString();
  const prioritized = prioritizeActiveIngredients(products, {
    todayDateStr,
    includeExpired: preferences.includeExpired,
  });

  if (prioritized.length === 0) {
    return {
      recipes: [],
      source: 'fallback',
      message: 'Aucun ingrédient actif disponible pour préparer une recette.',
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      recipes: generateFallbackRecipes(prioritized, preferences),
      source: 'fallback',
      message: 'Mode hors ligne : suggestions calculées localement à partir de votre stock.',
    };
  }

  try {
    const response = await fetch('/api/recipes/suggest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        products: prioritized.map((p) => p.product),
        preferences,
        excludeTitles,
        todayDateStr,
      }),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = (await response.json()) as {
      recipes?: Recipe[];
      source?: 'ai' | 'fallback';
      message?: string;
    };

    return {
      recipes: Array.isArray(data.recipes)
        ? data.recipes
        : generateFallbackRecipes(prioritized, preferences),
      source: data.source === 'ai' ? 'ai' : 'fallback',
      message: data.message,
    };
  } catch {
    return {
      recipes: generateFallbackRecipes(prioritized, preferences),
      source: 'fallback',
    };
  }
}

export async function requestIngredientSubstitution(
  recipeTitle: string,
  ingredientName: string,
  products: Product[],
  preferences: RecipePreferences
): Promise<SubstitutionResult[]> {
  try {
    const response = await fetch('/api/recipes/substitute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipeTitle,
        ingredientName,
        products: products.filter((p) => p.status === 'active'),
        preferences,
      }),
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = (await response.json()) as { substitutes?: SubstitutionResult[] };
    return Array.isArray(data.substitutes) ? data.substitutes : [];
  } catch {
    return [
      {
        name: 'Ingrédient de saison équivalent',
        quantity: 1,
        unit: 'portion',
        reason: 'Remplacement simple disponible hors ligne',
        inInventory: false,
      },
    ];
  }
}

export async function applyRecipePreparationToInventory(
  userId: string,
  products: Product[],
  selections: IngredientConsumptionSelection[]
): Promise<{
  nextProducts: Product[];
  consumedCount: number;
  updatedCount: number;
}> {
  const { changedProducts } = computeInventoryAfterPreparation(products, selections);
  if (changedProducts.length === 0) {
    return { nextProducts: products, consumedCount: 0, updatedCount: 0 };
  }

  let consumedCount = 0;
  let updatedCount = 0;
  const persistedMap = new Map<string, Product>();

  for (const nextProd of changedProducts) {
    const original = products.find((p) => p.id === nextProd.id);
    if (!original) continue;

    if (nextProd.status === 'consumed') {
      const updated = await updateProductStatus(userId, original, 'consumed');
      persistedMap.set(updated.id, updated);
      consumedCount += 1;
    } else {
      const updated = await updateProductDetails(userId, original, {
        quantity: nextProd.quantity,
      });
      persistedMap.set(updated.id, updated);
      updatedCount += 1;
    }
  }

  const nextProducts = products.map((p) => persistedMap.get(p.id) ?? p);
  return { nextProducts, consumedCount, updatedCount };
}
