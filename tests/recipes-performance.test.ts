// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '../src/types/freshy.ts';
import { DEFAULT_RECIPE_PREFERENCES } from '../src/lib/recipes-engine.ts';
import { fetchRecipeSuggestions } from '../src/lib/recipes-service.ts';
import {
  resetRecipeCacheForTests,
  suggestRecipesFromInventory,
} from '../src/server/recipes.ts';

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

const products = [
  makeProduct({ id: 'p1', name: 'Tomate grappe' }),
  makeProduct({ id: 'p2', name: 'Courgette' }),
  makeProduct({ id: 'p3', name: 'Pain au levain', categoryId: 'bakery' }),
];

const aiRecipe = {
  title: 'Poêlée de courgette et tomate',
  description: 'Simple et rapide.',
  cuisine: 'Méditerranéenne',
  prepTimeMinutes: 10,
  cookTimeMinutes: 15,
  difficulty: 'Facile',
  servings: 2,
  imageTheme: 'gratin',
  availableIngredients: [
    { name: 'Courgette', quantity: 1, unit: 'piece' },
    { name: 'Tomate grappe', quantity: 1, unit: 'piece' },
  ],
  missingIngredients: [],
  instructions: ['Couper les légumes.', 'Cuire 15 minutes à la poêle.'],
};

describe('Performance des recettes', () => {
  beforeEach(() => {
    resetRecipeCacheForTests();
    window.localStorage.clear();
  });

  it('serveur : modèle rapide, réflexion minimale, sortie bornée, puis cache', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const aiClient = {
      models: {
        generateContent: async (args: unknown) => {
          calls.push(args as Record<string, unknown>);
          return { text: JSON.stringify({ recipes: [aiRecipe] }) };
        },
      },
    };
    const first = await suggestRecipesFromInventory({
      products,
      preferences: DEFAULT_RECIPE_PREFERENCES,
      todayDateStr: TODAY,
      aiClient,
    });
    expect(first.source).toBe('ai');
    expect(calls).toHaveLength(1);
    expect(calls[0].model).toBe('gemini-3.5-flash-lite');
    const config = calls[0].config as Record<string, unknown>;
    expect(config.thinkingConfig).toEqual({ thinkingLevel: 'MINIMAL' });
    expect(config.maxOutputTokens).toBe(4096);
    expect(config.abortSignal).toBeInstanceOf(AbortSignal);

    const second = await suggestRecipesFromInventory({
      products,
      preferences: DEFAULT_RECIPE_PREFERENCES,
      todayDateStr: TODAY,
      aiClient,
    });
    expect(second.source).toBe('ai');
    expect(calls).toHaveLength(1);
  });

  it('client : déduplique les appels simultanés et sert le cache ensuite', async () => {
    let resolveFetch: ((r: Response) => void) | null = null;
    const fetchFn = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );
    const deps = {
      isOnline: () => true,
      isSignedIn: async () => true,
      fetchFn,
      todayDateStr: TODAY,
    };
    const a = fetchRecipeSuggestions(products, DEFAULT_RECIPE_PREFERENCES, [], deps);
    const b = fetchRecipeSuggestions(products, DEFAULT_RECIPE_PREFERENCES, [], deps);
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(1));
    resolveFetch!(
      new Response(JSON.stringify({ recipes: [aiRecipe], source: 'ai' }), { status: 200 })
    );
    const [ra, rb] = await Promise.all([a, b]);
    expect(ra.source).toBe('ai');
    expect(rb.source).toBe('ai');

    const cached = await fetchRecipeSuggestions(products, DEFAULT_RECIPE_PREFERENCES, [], deps);
    expect(cached.source).toBe('ai');
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const forced = fetchRecipeSuggestions(products, DEFAULT_RECIPE_PREFERENCES, [], {
      ...deps,
      forceRefresh: true,
    });
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalledTimes(2));
    resolveFetch!(
      new Response(JSON.stringify({ recipes: [aiRecipe], source: 'ai' }), { status: 200 })
    );
    await forced;
  });

  it('client : timeout clair avec repli local', async () => {
    const fetchFn = vi.fn(
      (_input: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('timeout');
            err.name = 'TimeoutError';
            reject(err);
          });
        })
    );
    const res = await fetchRecipeSuggestions(products, DEFAULT_RECIPE_PREFERENCES, [], {
      isOnline: () => true,
      isSignedIn: async () => true,
      fetchFn,
      todayDateStr: TODAY,
      timeoutMs: 20,
    });
    expect(res.source).toBe('fallback');
    expect(res.recipes.length).toBeGreaterThanOrEqual(1);
    expect(res.message).toContain('trop de temps');
  });
});
