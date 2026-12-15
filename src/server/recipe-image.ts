import { GoogleGenAI, Modality } from '@google/genai';

// Photo du plat proposé, générée par Gemini Image à partir de la recette
// validée (titre + ingrédients réels du stock). Jamais de prompt libre :
// le serveur construit le prompt, le client n'envoie que titre et ingrédients.
export const GEMINI_IMAGE_MODEL = 'gemini-2.5-flash-image';
const IMAGE_TIMEOUT_MS = 45_000;
const IMAGE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const IMAGE_CACHE_MAX_ENTRIES = 30;
// Borne de taille : une image 1K dépasse rarement 2 Mo en base64.
const MAX_IMAGE_BASE64_LENGTH = 4_000_000;
const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export interface RecipeDishImage {
  mimeType: string;
  dataBase64: string;
  cached: boolean;
}

export interface RecipeImageInput {
  title: string;
  ingredients: string[];
  cuisine?: string;
}

const imageCache = new Map<string, { savedAt: number; image: RecipeDishImage }>();
const inFlightImages = new Map<string, Promise<RecipeDishImage | null>>();

export function resetRecipeImageCacheForTests(): void {
  imageCache.clear();
  inFlightImages.clear();
}

export function recipeImageFingerprint(input: RecipeImageInput): string {
  const normalized = JSON.stringify({
    title: input.title.trim().toLowerCase(),
    ingredients: input.ingredients.map((i) => i.trim().toLowerCase()).sort(),
    cuisine: (input.cuisine ?? '').trim().toLowerCase(),
  });
  let hash = 5381;
  for (let i = 0; i < normalized.length; i++) {
    hash = ((hash << 5) + hash + normalized.charCodeAt(i)) >>> 0;
  }
  return `dish-v1-${hash.toString(36)}-${normalized.length}`;
}

export function buildRecipeImagePrompt(input: RecipeImageInput): string {
  const ingredients = input.ingredients.map((i) => i.trim()).filter(Boolean).slice(0, 12);
  return [
    `Photographie culinaire réaliste du plat terminé : « ${input.title.trim()} ».`,
    `Le plat est préparé uniquement avec ces ingrédients : ${ingredients.join(', ')}.`,
    input.cuisine?.trim() ? `Style de cuisine : ${input.cuisine.trim()}.` : '',
    'Présentation : une seule assiette appétissante du plat cuit et prêt à servir, vue légèrement plongeante, lumière naturelle douce, table de cuisine simple en arrière-plan flou.',
    'Ne montre aucun ingrédient absent de la liste, aucun emballage, aucun texte, aucun logo, aucune personne, aucune main.',
  ]
    .filter(Boolean)
    .join(' ');
}

export interface RecipeImageAiClientLike {
  models: {
    generateContent: (args: unknown) => Promise<{
      candidates?: Array<{
        content?: {
          parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }>;
        };
      }>;
    }>;
  };
}

function getGeminiClient(): RecipeImageAiClientLike | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'freshy-server' } },
  }) as unknown as RecipeImageAiClientLike;
}

export async function generateRecipeDishImage(
  input: RecipeImageInput,
  aiClient?: RecipeImageAiClientLike | null
): Promise<RecipeDishImage | null> {
  const key = recipeImageFingerprint(input);
  const cached = imageCache.get(key);
  if (cached && Date.now() - cached.savedAt < IMAGE_CACHE_TTL_MS) {
    return { ...cached.image, cached: true };
  }
  const inFlight = inFlightImages.get(key);
  if (inFlight) return inFlight;

  const ai = aiClient !== undefined ? aiClient : getGeminiClient();
  if (!ai) return null;

  const task = (async (): Promise<RecipeDishImage | null> => {
    try {
      const startedAt = Date.now();
      const response = await ai.models.generateContent({
        model: GEMINI_IMAGE_MODEL,
        contents: buildRecipeImagePrompt(input),
        config: {
          responseModalities: [Modality.IMAGE],
          imageConfig: { aspectRatio: '4:3', imageSize: '1K' },
          abortSignal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
        },
      });
      console.info(`Gemini recipe image ${GEMINI_IMAGE_MODEL} ${Date.now() - startedAt}ms`);

      const parts = response.candidates?.[0]?.content?.parts ?? [];
      for (const part of parts) {
        const mimeType = part.inlineData?.mimeType ?? '';
        const data = part.inlineData?.data ?? '';
        if (!ALLOWED_MIME_TYPES.has(mimeType)) continue;
        if (!data || data.length > MAX_IMAGE_BASE64_LENGTH) continue;
        const image: RecipeDishImage = { mimeType, dataBase64: data, cached: false };
        if (imageCache.size >= IMAGE_CACHE_MAX_ENTRIES) {
          imageCache.delete(imageCache.keys().next().value as string);
        }
        imageCache.set(key, { savedAt: Date.now(), image });
        return image;
      }
      return null;
    } catch (err) {
      console.warn('Gemini recipe image generation failed, fallback header kept:', err);
      return null;
    } finally {
      inFlightImages.delete(key);
    }
  })();

  inFlightImages.set(key, task);
  return task;
}
