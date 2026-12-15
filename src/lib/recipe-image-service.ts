import type { Recipe } from '../types/freshy.ts';
import { authFetch } from './firebase.ts';

// Photo du plat générée par IA, chargée après l'affichage des recettes :
// l'en-tête actuel (produits ou typographique) reste visible pendant la
// génération, puis la photo le remplace quand elle est prête. Échec = repli
// sur l'en-tête actuel, avec bouton réessayer dans l'interface. Aucun cache
// négatif : un nouvel essai relance vraiment l'appel serveur.
export const AI_DISH_PHOTO_LABEL = 'Photo générée par IA';

const IMAGE_CACHE_NAME = 'freshy-recipe-dish-images-v3';
const CLIENT_IMAGE_TIMEOUT_MS = 60_000;

const memoryCache = new Map<string, string>();
const inFlight = new Map<string, Promise<string | null>>();

export function recipeDishImageKey(recipe: Pick<Recipe, 'title' | 'cuisine' | 'availableIngredients'>): string {
  const ingredients = recipe.availableIngredients
    .map((i) => i.name.trim().toLowerCase())
    .sort();
  const normalized = JSON.stringify({
    title: recipe.title.trim().toLowerCase(),
    ingredients,
    cuisine: recipe.cuisine.trim().toLowerCase(),
  });
  let hash = 5381;
  for (let i = 0; i < normalized.length; i++) {
    hash = ((hash << 5) + hash + normalized.charCodeAt(i)) >>> 0;
  }
  return `dish-v3-${hash.toString(36)}-${normalized.length}`;
}

function cacheRequest(key: string): Request {
  return new Request(`https://freshy.local/recipe-dish-image/${key}`);
}

async function readCacheStorage(key: string): Promise<string | null> {
  try {
    if (typeof caches === 'undefined') return null;
    const cache = await caches.open(IMAGE_CACHE_NAME);
    const hit = await cache.match(cacheRequest(key));
    if (!hit) return null;
    const text = await hit.text();
    return text.startsWith('data:image/') ? text : null;
  } catch {
    return null;
  }
}

async function writeCacheStorage(key: string, dataUrl: string): Promise<void> {
  try {
    if (typeof caches === 'undefined') return;
    const cache = await caches.open(IMAGE_CACHE_NAME);
    await cache.put(
      cacheRequest(key),
      new Response(dataUrl, { headers: { 'Content-Type': 'text/plain' } })
    );
  } catch {
    /* cache best effort */
  }
}

export interface RecipeImageFetchDeps {
  fetchFn?: (input: string, init?: RequestInit) => Promise<Response>;
  timeoutMs?: number;
}

export async function fetchRecipeDishImage(
  recipe: Recipe,
  deps: RecipeImageFetchDeps = {}
): Promise<string | null> {
  const key = recipeDishImageKey(recipe);
  const inMemory = memoryCache.get(key);
  if (inMemory) return inMemory;
  const pending = inFlight.get(key);
  if (pending) return pending;

  const task = (async (): Promise<string | null> => {
    const fromCache = await readCacheStorage(key);
    if (fromCache) {
      memoryCache.set(key, fromCache);
      return fromCache;
    }
    try {
      const fetchFn = deps.fetchFn ?? ((input: string, init?: RequestInit) => authFetch(input, init));
      const response = await fetchFn('/api/recipes/image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: recipe.title,
          cuisine: recipe.cuisine,
          ingredients: recipe.availableIngredients.map((i) => i.name).slice(0, 12),
        }),
        signal: AbortSignal.timeout(deps.timeoutMs ?? CLIENT_IMAGE_TIMEOUT_MS),
      });
      if (!response.ok) {
        // Diagnostic minimal : la raison serveur part en console, l'écran
        // garde son en-tête produits sans message d'erreur pour l'utilisateur.
        try {
          const payload = (await response.json()) as { reason?: string };
          console.warn('Photo du plat indisponible, raison serveur :', payload.reason ?? response.status);
        } catch {
          console.warn('Photo du plat indisponible, statut :', response.status);
        }
        return null;
      }
      const payload = (await response.json()) as {
        mimeType?: string;
        dataBase64?: string;
      };
      if (
        !payload.mimeType?.startsWith('image/') ||
        !payload.dataBase64 ||
        payload.dataBase64.length > 4_000_000
      ) {
        return null;
      }
      const dataUrl = `data:${payload.mimeType};base64,${payload.dataBase64}`;
      memoryCache.set(key, dataUrl);
      void writeCacheStorage(key, dataUrl);
      return dataUrl;
    } catch {
      return null;
    } finally {
      inFlight.delete(key);
    }
  })();

  inFlight.set(key, task);
  return task;
}

export function resetRecipeImageClientCacheForTests(): void {
  memoryCache.clear();
  inFlight.clear();
}
