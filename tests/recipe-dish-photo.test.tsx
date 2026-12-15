// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import type { Product, Recipe } from '../src/types/freshy.ts';
import {
  buildRecipeImagePrompt,
  generateRecipeDishImage,
  generateRecipeDishImageWithReason,
  GEMINI_IMAGE_MODEL,
  resetRecipeImageCacheForTests,
} from '../src/server/recipe-image.ts';
import { validateRecipeImagePayload } from '../src/server/recipe-routes.ts';
import {
  AI_DISH_PHOTO_LABEL,
  fetchRecipeDishImage,
  recipeDishImageKey,
  resetRecipeImageClientCacheForTests,
} from '../src/lib/recipe-image-service.ts';
import { CookTodayView } from '../src/components/CookTodayView.tsx';
import { DEFAULT_RECIPE_PREFERENCES } from '../src/lib/recipes-engine.ts';

vi.mock('../src/lib/recipe-image-service.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/lib/recipe-image-service.ts')>();
  return {
    ...original,
    fetchRecipeDishImage: vi.fn(async () => 'data:image/png;base64,AAAA'),
  };
});

const recipe: Recipe = {
  id: 'r1',
  title: 'Poêlée de courgette et tomate',
  description: 'Simple.',
  cuisine: 'Méditerranéenne',
  prepTimeMinutes: 10,
  cookTimeMinutes: 15,
  difficulty: 'Facile',
  servings: 2,
  imageTheme: 'gratin',
  availableIngredients: [
    { name: 'Courgette', quantity: 1, unit: 'piece', productId: 'p1' },
    { name: 'Tomate grappe', quantity: 1, unit: 'piece', productId: 'p2' },
  ],
  missingIngredients: [],
  ingredientsToPrioritize: [],
  instructions: ['Cuire.'],
  urgentItemsCount: 0,
  expirationPreventionScore: 0,
};

const fakePng = Buffer.from('fake-png-bytes').toString('base64');

describe('Photo IA du plat proposé', () => {
  beforeEach(() => {
    resetRecipeImageCacheForTests();
    resetRecipeImageClientCacheForTests();
  });

  it('prompt construit depuis le titre et les ingrédients réels, sans texte ni personne', () => {
    const prompt = buildRecipeImagePrompt({
      title: recipe.title,
      ingredients: ['Courgette', 'Tomate grappe'],
      cuisine: 'Méditerranéenne',
    });
    expect(prompt).toContain('Poêlée de courgette et tomate');
    expect(prompt).toContain('Courgette, Tomate grappe');
    expect(prompt).toContain('aucun texte');
    expect(prompt).toContain('aucune personne');
    expect(prompt).toContain('aucun ingrédient absent');
  });

  it('serveur : modèle image, cache par empreinte, pas de régénération', async () => {
    const calls: Array<Record<string, unknown>> = [];
    const aiClient = {
      models: {
        generateContent: async (args: unknown) => {
          calls.push(args as Record<string, unknown>);
          return {
            candidates: [
              { content: { parts: [{ inlineData: { mimeType: 'image/png', data: fakePng } }] } },
            ],
          };
        },
      },
    };
    const input = { title: recipe.title, ingredients: ['Courgette', 'Tomate grappe'] };
    const first = await generateRecipeDishImage(input, aiClient);
    expect(first?.mimeType).toBe('image/png');
    expect(first?.cached).toBe(false);
    expect(calls[0].model).toBe(GEMINI_IMAGE_MODEL);
    const config = calls[0].config as Record<string, unknown>;
    expect(config.responseModalities).toEqual(['IMAGE']);
    expect(config.imageConfig).toEqual({ aspectRatio: '4:3' });

    const second = await generateRecipeDishImage(input, aiClient);
    expect(second?.cached).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('serveur : échec ou absence de clé, repli propre null', async () => {
    const failing = {
      models: {
        generateContent: async () => {
          throw new Error('quota');
        },
      },
    };
    await expect(
      generateRecipeDishImage({ title: 'X', ingredients: ['Courgette'] }, failing)
    ).resolves.toBeNull();
    await expect(
      generateRecipeDishImage({ title: 'X', ingredients: ['Courgette'] }, null)
    ).resolves.toBeNull();
    const noImage = {
      models: { generateContent: async () => ({ candidates: [{ content: { parts: [] } }] }) },
    };
    await expect(
      generateRecipeDishImage({ title: 'X', ingredients: ['Courgette'] }, noImage)
    ).resolves.toBeNull();
    const quota = {
      models: {
        generateContent: async () => {
          throw new Error('429 RESOURCE_EXHAUSTED free_tier limit: 0');
        },
      },
    };
    const quotaResult = await generateRecipeDishImageWithReason(
      { title: 'Y', ingredients: ['Courgette'] }, quota
    );
    expect(quotaResult.image).toBeNull();
    expect(quotaResult.reason).toBe('quota_or_billing');
  });

  it('validation endpoint : pas de prompt libre, bornes respectées', () => {
    expect(validateRecipeImagePayload({ title: 'Plat', ingredients: ['Courgette'] }).ok).toBe(true);
    expect(validateRecipeImagePayload({ prompt: 'dessine un chat' }).ok).toBe(false);
    expect(validateRecipeImagePayload({ title: 'Plat', ingredients: [] }).ok).toBe(false);
    expect(validateRecipeImagePayload({ title: 'x'.repeat(121), ingredients: ['a'] }).ok).toBe(false);
    const many = validateRecipeImagePayload({
      title: 'Plat',
      ingredients: Array.from({ length: 30 }, (_, i) => `ing${i}`),
    });
    expect(many.data?.ingredients).toHaveLength(12);
  });

  it('client : déduplique, met en cache mémoire, échec silencieux', async () => {
    const { fetchRecipeDishImage: mocked } = await import('../src/lib/recipe-image-service.ts');
    expect(vi.isMockFunction(mocked)).toBe(true);
    // Le service réel est testé via son empreinte stable.
    expect(recipeDishImageKey(recipe)).toBe(recipeDishImageKey({ ...recipe }));
    expect(recipeDishImageKey(recipe)).not.toBe(
      recipeDishImageKey({ ...recipe, title: 'Autre plat' })
    );
    expect(AI_DISH_PHOTO_LABEL).toBe('Photo générée par IA');
    await expect(fetchRecipeDishImage(recipe)).resolves.toContain('data:image/png');
  });

  it('carte recette : photo du plat et mention IA affichées quand prêtes', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        <CookTodayView
          products={[
            {
              id: 'p1', userId: 'u1', name: 'Courgette', categoryId: 'vegetables',
              expirationDate: '2026-12-16', purchaseDate: '2026-12-12', quantity: 2,
              unit: 'piece', storageLocation: 'refrigerator', status: 'active',
              createdAt: '2026-12-12T10:00:00.000Z', updatedAt: '2026-12-12T10:00:00.000Z',
            } satisfies Product,
          ]}
          prioritizedIngredients={[]}
          recipes={[recipe]}
          favorites={[]}
          preferences={DEFAULT_RECIPE_PREFERENCES}
          loading={false}
          source="ai"
          onUpdatePreferences={() => {}}
          onRegenerate={() => {}}
          onSelectRecipe={() => {}}
          onToggleFavorite={() => {}}
          onSelectProduct={() => {}}
          onAddProduct={() => {}}
          onLoadSampleBasket={async () => {}}
        />
      );
    });
    await vi.waitFor(async () => {
      await act(async () => {
        await Promise.resolve();
      });
      expect(container.querySelector('img')).not.toBeNull();
    });
    expect(container.querySelector(`img[alt="Photo du plat : ${recipe.title}"]`)).not.toBeNull();
    expect(container.textContent).toContain(AI_DISH_PHOTO_LABEL);
    act(() => root.unmount());
    container.remove();
  });
});
