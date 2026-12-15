import { GoogleGenAI, Modality } from '@google/genai';

// Photo du plat proposé, générée par Gemini Image à partir de la recette
// validée (titre + ingrédients réels du stock). Jamais de prompt libre :
// le serveur construit le prompt, le client n'envoie que titre et ingrédients.
// Modèles image par ordre de préférence : le plus récent et le moins cher
// d'abord, repli sur l'ancien. Aucun n'a de quota gratuit API : sans
// facturation activée sur le projet de la clé, Google répond 429 limite 0.
export const GEMINI_IMAGE_MODELS = [
  'gemini-3.1-flash-lite-image',
  'gemini-2.5-flash-image',
] as const;
export const GEMINI_IMAGE_MODEL = GEMINI_IMAGE_MODELS[0];

export type RecipeImageFailureReason =
  | 'no_api_key'
  | 'quota_or_billing'
  | 'model_unavailable'
  | 'timeout'
  | 'no_image_returned'
  | 'unknown';

export interface RecipeDishImageResult {
  image: RecipeDishImage | null;
  reason?: RecipeImageFailureReason;
  model?: string;
}

function classifyImageError(err: unknown): RecipeImageFailureReason {
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  if (/429|RESOURCE_EXHAUSTED|quota|billing|free_tier|limit: 0/i.test(text)) return 'quota_or_billing';
  if (/404|NOT_FOUND|not supported|not available/i.test(text)) return 'model_unavailable';
  if (/abort|timeout|timed out/i.test(text)) return 'timeout';
  return 'unknown';
}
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
const inFlightImages = new Map<string, Promise<RecipeDishImageResult>>();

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

export async function generateRecipeDishImageWithReason(
  input: RecipeImageInput,
  aiClient?: RecipeImageAiClientLike | null
): Promise<RecipeDishImageResult> {
  const key = recipeImageFingerprint(input);
  const cached = imageCache.get(key);
  if (cached && Date.now() - cached.savedAt < IMAGE_CACHE_TTL_MS) {
    return { image: { ...cached.image, cached: true } };
  }
  const inFlight = inFlightImages.get(key);
  if (inFlight) return inFlight;

  const ai = aiClient !== undefined ? aiClient : getGeminiClient();
  if (!ai) {
    console.warn(JSON.stringify({ event: 'recipe_image_failed', reason: 'no_api_key' }));
    return { image: null, reason: 'no_api_key' };
  }

  const task = (async (): Promise<RecipeDishImageResult> => {
    let lastReason: RecipeImageFailureReason = 'no_image_returned';
    try {
      for (const model of GEMINI_IMAGE_MODELS) {
        try {
          const startedAt = Date.now();
          const response = await ai.models.generateContent({
            model,
            contents: buildRecipeImagePrompt(input),
            config: {
              responseModalities: [Modality.IMAGE],
              // Pas d'imageSize : gemini-2.5-flash-image le refuse.
              imageConfig: { aspectRatio: '4:3' },
              abortSignal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
            },
          });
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
            console.info(JSON.stringify({
              event: 'recipe_image_ok', model, ms: Date.now() - startedAt,
            }));
            return { image, model };
          }
          lastReason = 'no_image_returned';
          console.warn(JSON.stringify({ event: 'recipe_image_failed', model, reason: lastReason }));
        } catch (err) {
          lastReason = classifyImageError(err);
          const message = err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300);
          console.warn(JSON.stringify({
            event: 'recipe_image_failed', model, reason: lastReason, message,
          }));
          // Quota ou facturation : l'autre modèle aura le même refus, inutile
          // de brûler un second appel.
          if (lastReason === 'quota_or_billing' || lastReason === 'timeout') break;
        }
      }
      return { image: null, reason: lastReason };
    } finally {
      inFlightImages.delete(key);
    }
  })();

  inFlightImages.set(key, task);
  return task;
}

export async function generateRecipeDishImage(
  input: RecipeImageInput,
  aiClient?: RecipeImageAiClientLike | null
): Promise<RecipeDishImage | null> {
  const result = await generateRecipeDishImageWithReason(input, aiClient);
  return result.image;
}
