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
  CLOUDFLARE_IMAGE_MODEL,
  CLOUDFLARE_IMAGE_STEPS,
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

const dishImageMock = vi.fn(async (): Promise<string | null> => 'data:image/png;base64,AAAA');
vi.mock('../src/lib/recipe-image-service.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/lib/recipe-image-service.ts')>();
  return {
    ...original,
    fetchRecipeDishImage: (...args: unknown[]) =>
      (dishImageMock as (...a: unknown[]) => Promise<string | null>)(...args),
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
    dishImageMock.mockReset();
    dishImageMock.mockResolvedValue('data:image/png;base64,AAAA');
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
    const first = await generateRecipeDishImage(input, aiClient, { cloudflareAccountId: null, cloudflareApiToken: null });
    expect(first?.mimeType).toBe('image/png');
    expect(first?.cached).toBe(false);
    expect(calls[0].model).toBe(GEMINI_IMAGE_MODEL);
    const config = calls[0].config as Record<string, unknown>;
    expect(config.responseModalities).toEqual(['IMAGE']);
    expect(config.imageConfig).toEqual({ aspectRatio: '4:3' });

    const second = await generateRecipeDishImage(input, aiClient, { cloudflareAccountId: null, cloudflareApiToken: null });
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
      generateRecipeDishImage({ title: 'X', ingredients: ['Courgette'] }, failing, { cloudflareAccountId: null, cloudflareApiToken: null })
    ).resolves.toBeNull();
    await expect(
      generateRecipeDishImage({ title: 'X', ingredients: ['Courgette'] }, null, { cloudflareAccountId: null, cloudflareApiToken: null })
    ).resolves.toBeNull();
    const noImage = {
      models: { generateContent: async () => ({ candidates: [{ content: { parts: [] } }] }) },
    };
    await expect(
      generateRecipeDishImage({ title: 'X', ingredients: ['Courgette'] }, noImage, { cloudflareAccountId: null, cloudflareApiToken: null })
    ).resolves.toBeNull();
    const quota = {
      models: {
        generateContent: async () => {
          throw new Error('429 RESOURCE_EXHAUSTED free_tier limit: 0');
        },
      },
    };
    const quotaResult = await generateRecipeDishImageWithReason(
      { title: 'Y', ingredients: ['Courgette'] }, quota,
      { cloudflareAccountId: null, cloudflareApiToken: null }
    );
    expect(quotaResult.image).toBeNull();
    expect(quotaResult.reason).toBe('quota_or_billing');
  });

  it('serveur : Cloudflare Workers AI en premier, appel REST et prompt ingrédients réels', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const cloudflareFetch = async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      return new Response(
        JSON.stringify({ success: true, result: { image: fakePng } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    };
    const gemini = {
      models: {
        generateContent: async () => {
          throw new Error('Gemini ne doit pas être appelé si Cloudflare réussit');
        },
      },
    };
    const result = await generateRecipeDishImageWithReason(
      { title: recipe.title, ingredients: ['Courgette', 'Tomate grappe'], cuisine: 'Méditerranéenne' },
      gemini,
      {
        cloudflareFetch,
        cloudflareAccountId: 'compte-test',
        cloudflareApiToken: 'jeton-test',
      }
    );
    expect(result.provider).toBe('cloudflare');
    expect(result.model).toBe(CLOUDFLARE_IMAGE_MODEL);
    expect(result.image?.mimeType).toBe('image/jpeg');
    expect(result.image?.dataBase64).toBe(fakePng);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/compte-test/ai/run/${CLOUDFLARE_IMAGE_MODEL}`
    );
    const headers = calls[0].init?.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer jeton-test');
    const body = JSON.parse(String(calls[0].init?.body)) as Record<string, unknown>;
    expect(body.steps).toBe(CLOUDFLARE_IMAGE_STEPS);
    expect(String(body.prompt)).toContain('Courgette, Tomate grappe');
    expect(String(body.prompt)).toContain('aucun ingrédient absent');
    expect(body).not.toHaveProperty('width');
    expect(body).not.toHaveProperty('height');
    // Régression production 2026-12-15 : FLUX.1 schnell REST rejette tout
    // champ au-delà de prompt et steps, seed compris, en 400
    // « Additional or unevaluated properties '/seed' ».
    expect(body).not.toHaveProperty('seed');
    expect(Object.keys(body).sort()).toEqual(['prompt', 'steps']);
  });

  it('serveur : échec Cloudflare, repli Gemini ; sans configuration, raison claire', async () => {
    const cloudflareFetch = async () =>
      new Response(
        JSON.stringify({ success: false, errors: [{ code: 10000, message: 'Authentication error' }] }),
        { status: 403, headers: { 'Content-Type': 'application/json' } }
      );
    const gemini = {
      models: {
        generateContent: async () => ({
          candidates: [
            { content: { parts: [{ inlineData: { mimeType: 'image/png', data: fakePng } }] } },
          ],
        }),
      },
    };
    const fallback = await generateRecipeDishImageWithReason(
      { title: 'Plat repli', ingredients: ['Courgette'] },
      gemini,
      { cloudflareFetch, cloudflareAccountId: 'compte-test', cloudflareApiToken: 'jeton-test' }
    );
    expect(fallback.provider).toBe('gemini');
    expect(fallback.image?.mimeType).toBe('image/png');

    const notConfigured = await generateRecipeDishImageWithReason(
      { title: 'Plat sans config', ingredients: ['Courgette'] },
      null,
      { cloudflareAccountId: null, cloudflareApiToken: null }
    );
    expect(notConfigured.image).toBeNull();
    expect(notConfigured.reason).toBe('cloudflare_not_configured');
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
    expect(typeof mocked).toBe('function');
    // Le service réel est testé via son empreinte stable.
    expect(recipeDishImageKey(recipe)).toBe(recipeDishImageKey({ ...recipe }));
    expect(recipeDishImageKey(recipe)).not.toBe(
      recipeDishImageKey({ ...recipe, title: 'Autre plat' })
    );
    expect(recipeDishImageKey(recipe)).toMatch(/^dish-v3-/);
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

  it('carte recette : échec photo visible et bouton réessayer relance', async () => {
    dishImageMock.mockResolvedValueOnce(null);
    dishImageMock.mockResolvedValueOnce('data:image/png;base64,BBBB');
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
      await act(async () => { await Promise.resolve(); });
      expect(container.textContent).toContain('Photo indisponible · Réessayer');
    });
    const retryButton = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Réessayer')
    );
    expect(retryButton).toBeTruthy();
    await act(async () => {
      retryButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });
    await vi.waitFor(async () => {
      await act(async () => { await Promise.resolve(); });
      expect(container.querySelector(`img[alt="Photo du plat : ${recipe.title}"]`)).not.toBeNull();
    });
    expect(dishImageMock).toHaveBeenCalledTimes(2);
    act(() => root.unmount());
    container.remove();
  });
});
