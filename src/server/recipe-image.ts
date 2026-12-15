import { GoogleGenAI, Modality } from '@google/genai';

// Photo du plat proposé, générée à partir de la recette validée (titre +
// ingrédients réels du stock). Jamais de prompt libre : le serveur construit
// le prompt, le client n'envoie que titre et ingrédients.
//
// Fournisseur principal : Cloudflare Workers AI, modèle FLUX.1 schnell,
// dont le plan gratuit inclut 10 000 neurones par jour. Gemini Image reste
// un repli si Cloudflare n'est pas configuré ou échoue, mais ses modèles
// image n'ont pas de quota gratuit API : sans facturation sur le projet de
// la clé, Google répond 429 limite 0. Dernier repli côté client : l'en-tête
// produits ou typographique.
export const CLOUDFLARE_IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell';
export const CLOUDFLARE_IMAGE_STEPS = 4;
export const GEMINI_IMAGE_MODELS = [
  'gemini-3.1-flash-lite-image',
  'gemini-2.5-flash-image',
] as const;
export const GEMINI_IMAGE_MODEL = GEMINI_IMAGE_MODELS[0];

export type RecipeImageProvider = 'cloudflare' | 'gemini';

export type RecipeImageFailureReason =
  | 'no_api_key'
  | 'cloudflare_not_configured'
  | 'cloudflare_auth'
  | 'cloudflare_quota'
  | 'cloudflare_unavailable'
  | 'quota_or_billing'
  | 'model_unavailable'
  | 'timeout'
  | 'no_image_returned'
  | 'unknown';

export interface RecipeDishImageResult {
  image: RecipeDishImage | null;
  reason?: RecipeImageFailureReason;
  model?: string;
  provider?: RecipeImageProvider;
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
  // v2 : fournisseur Cloudflare, ne pas resservir les anciens échecs ni les
  // images Gemini mises en cache par la v1.
  return `dish-v2-${hash.toString(36)}-${normalized.length}`;
}

function recipeImageSeed(input: RecipeImageInput): number {
  const fingerprint = recipeImageFingerprint(input);
  let hash = 0;
  for (let i = 0; i < fingerprint.length; i++) {
    hash = ((hash << 5) - hash + fingerprint.charCodeAt(i)) >>> 0;
  }
  return (hash % 999_999_999) + 1;
}

export function buildRecipeImagePrompt(input: RecipeImageInput): string {
  const ingredients = input.ingredients.map((i) => i.trim()).filter(Boolean).slice(0, 12);
  return [
    `Photographie culinaire réaliste, composition horizontale 4:3, du plat terminé : « ${input.title.trim()} ».`,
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

export type RecipeImageFetchLike = (
  input: string,
  init?: RequestInit
) => Promise<Response>;

export interface RecipeImageProviderDeps {
  /** Client Gemini explicite ; undefined = lecture de GEMINI_API_KEY. */
  geminiClient?: RecipeImageAiClientLike | null;
  /** Fetch injectable pour les tests ; défaut : fetch global. */
  cloudflareFetch?: RecipeImageFetchLike;
  /** undefined = lecture de l'environnement, null ou vide = non configuré. */
  cloudflareAccountId?: string | null;
  cloudflareApiToken?: string | null;
}

function getGeminiClient(): RecipeImageAiClientLike | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'freshy-server' } },
  }) as unknown as RecipeImageAiClientLike;
}

function cacheImage(key: string, image: RecipeDishImage): void {
  if (imageCache.size >= IMAGE_CACHE_MAX_ENTRIES) {
    imageCache.delete(imageCache.keys().next().value as string);
  }
  imageCache.set(key, { savedAt: Date.now(), image });
}

function sanitizeProviderMessage(message: string, secrets: string[]): string {
  let safe = message;
  for (const secret of secrets) {
    if (secret) safe = safe.split(secret).join('[masqué]');
  }
  return safe.slice(0, 300);
}

interface ProviderAttempt {
  image: RecipeDishImage | null;
  reason?: RecipeImageFailureReason;
  model: string;
  provider: RecipeImageProvider;
}

async function tryCloudflareImage(
  input: RecipeImageInput,
  deps: RecipeImageProviderDeps
): Promise<ProviderAttempt> {
  const accountId = (
    deps.cloudflareAccountId !== undefined
      ? deps.cloudflareAccountId
      : process.env.CLOUDFLARE_ACCOUNT_ID
  )?.trim();
  const apiToken = (
    deps.cloudflareApiToken !== undefined
      ? deps.cloudflareApiToken
      : process.env.CLOUDFLARE_API_TOKEN
  )?.trim();

  if (!accountId || !apiToken) {
    console.warn(JSON.stringify({
      event: 'recipe_image_failed',
      provider: 'cloudflare',
      model: CLOUDFLARE_IMAGE_MODEL,
      reason: 'cloudflare_not_configured',
    }));
    return {
      image: null,
      reason: 'cloudflare_not_configured',
      model: CLOUDFLARE_IMAGE_MODEL,
      provider: 'cloudflare',
    };
  }

  const fetchFn: RecipeImageFetchLike =
    deps.cloudflareFetch ?? ((url, init) => fetch(url, init));
  const startedAt = Date.now();
  try {
    // FLUX.1 schnell sur Workers AI n'expose pas width/height : prompt,
    // steps (4 par défaut, 8 max) et seed. La composition 4:3 est demandée
    // dans le prompt et la carte recadre en object-cover.
    const response = await fetchFn(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${CLOUDFLARE_IMAGE_MODEL}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          prompt: buildRecipeImagePrompt(input),
          steps: CLOUDFLARE_IMAGE_STEPS,
          seed: recipeImageSeed(input),
        }),
        signal: AbortSignal.timeout(IMAGE_TIMEOUT_MS),
      }
    );

    const contentType = response.headers.get('content-type') ?? '';
    if (response.ok && contentType.startsWith('image/')) {
      const mimeType = contentType.split(';')[0].trim().toLowerCase();
      const bytes = Buffer.from(await response.arrayBuffer());
      const dataBase64 = bytes.toString('base64');
      if (ALLOWED_MIME_TYPES.has(mimeType) && dataBase64 && dataBase64.length <= MAX_IMAGE_BASE64_LENGTH) {
        console.info(JSON.stringify({
          event: 'recipe_image_ok',
          provider: 'cloudflare',
          model: CLOUDFLARE_IMAGE_MODEL,
          ms: Date.now() - startedAt,
        }));
        return {
          image: { mimeType, dataBase64, cached: false },
          model: CLOUDFLARE_IMAGE_MODEL,
          provider: 'cloudflare',
        };
      }
    }

    const payload = (await response.json().catch(() => null)) as {
      success?: boolean;
      result?: { image?: string };
      errors?: Array<{ code?: number; message?: string }>;
    } | null;

    if (response.ok && payload?.result?.image) {
      const raw = payload.result.image.trim();
      const dataUri = raw.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/s);
      const mimeType = dataUri?.[1] ?? 'image/jpeg';
      const dataBase64 = (dataUri?.[2] ?? raw).replace(/\s/g, '');
      if (dataBase64 && dataBase64.length <= MAX_IMAGE_BASE64_LENGTH) {
        console.info(JSON.stringify({
          event: 'recipe_image_ok',
          provider: 'cloudflare',
          model: CLOUDFLARE_IMAGE_MODEL,
          ms: Date.now() - startedAt,
        }));
        return {
          image: { mimeType, dataBase64, cached: false },
          model: CLOUDFLARE_IMAGE_MODEL,
          provider: 'cloudflare',
        };
      }
    }

    const providerMessage = sanitizeProviderMessage(
      payload?.errors?.map((e) => e.message ?? '').filter(Boolean).join(' ; ') ||
        `HTTP ${response.status}`,
      [apiToken, accountId]
    );
    let reason: RecipeImageFailureReason = 'cloudflare_unavailable';
    if (response.status === 401 || response.status === 403) reason = 'cloudflare_auth';
    else if (
      response.status === 429 ||
      /quota|neuron|limit|rate/i.test(providerMessage)
    ) reason = 'cloudflare_quota';
    else if (response.ok) reason = 'no_image_returned';
    console.warn(JSON.stringify({
      event: 'recipe_image_failed',
      provider: 'cloudflare',
      model: CLOUDFLARE_IMAGE_MODEL,
      reason,
      status: response.status,
      message: providerMessage,
    }));
    return { image: null, reason, model: CLOUDFLARE_IMAGE_MODEL, provider: 'cloudflare' };
  } catch (err) {
    const classified = classifyImageError(err);
    const reason: RecipeImageFailureReason =
      classified === 'timeout' ? 'timeout' : 'cloudflare_unavailable';
    const message = sanitizeProviderMessage(
      err instanceof Error ? err.message : String(err),
      [apiToken, accountId]
    );
    console.warn(JSON.stringify({
      event: 'recipe_image_failed',
      provider: 'cloudflare',
      model: CLOUDFLARE_IMAGE_MODEL,
      reason,
      message,
    }));
    return { image: null, reason, model: CLOUDFLARE_IMAGE_MODEL, provider: 'cloudflare' };
  }
}

async function tryGeminiImage(
  input: RecipeImageInput,
  ai: RecipeImageAiClientLike
): Promise<ProviderAttempt> {
  let lastReason: RecipeImageFailureReason = 'no_image_returned';
  let lastModel: string = GEMINI_IMAGE_MODEL;
  for (const model of GEMINI_IMAGE_MODELS) {
    lastModel = model;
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
        console.info(JSON.stringify({
          event: 'recipe_image_ok',
          provider: 'gemini',
          model,
          ms: Date.now() - startedAt,
        }));
        return {
          image: { mimeType, dataBase64: data, cached: false },
          model,
          provider: 'gemini',
        };
      }
      lastReason = 'no_image_returned';
      console.warn(JSON.stringify({
        event: 'recipe_image_failed', provider: 'gemini', model, reason: lastReason,
      }));
    } catch (err) {
      lastReason = classifyImageError(err);
      const message = err instanceof Error ? err.message.slice(0, 300) : String(err).slice(0, 300);
      console.warn(JSON.stringify({
        event: 'recipe_image_failed', provider: 'gemini', model, reason: lastReason, message,
      }));
      // Quota ou facturation : l'autre modèle aura le même refus.
      if (lastReason === 'quota_or_billing' || lastReason === 'timeout') break;
    }
  }
  return { image: null, reason: lastReason, model: lastModel, provider: 'gemini' };
}

export async function generateRecipeDishImageWithReason(
  input: RecipeImageInput,
  aiClient?: RecipeImageAiClientLike | null,
  deps: RecipeImageProviderDeps = {}
): Promise<RecipeDishImageResult> {
  const key = recipeImageFingerprint(input);
  const cached = imageCache.get(key);
  if (cached && Date.now() - cached.savedAt < IMAGE_CACHE_TTL_MS) {
    return { image: { ...cached.image, cached: true } };
  }
  const inFlight = inFlightImages.get(key);
  if (inFlight) return inFlight;

  const task = (async (): Promise<RecipeDishImageResult> => {
    try {
      // 1. Cloudflare Workers AI gratuit.
      const cloudflare = await tryCloudflareImage(input, deps);
      if (cloudflare.image) {
        cacheImage(key, cloudflare.image);
        return { image: cloudflare.image, model: cloudflare.model, provider: 'cloudflare' };
      }

      // 2. Repli Gemini image, utile seulement si une clé existe.
      const ai =
        deps.geminiClient !== undefined
          ? deps.geminiClient
          : aiClient !== undefined
            ? aiClient
            : getGeminiClient();
      if (!ai) {
        // Raison la plus actionnable : Cloudflare non configuré ou en échec
        // prime sur l'absence de clé Gemini, repli secondaire.
        const reason =
          cloudflare.reason && cloudflare.reason !== 'cloudflare_not_configured'
            ? cloudflare.reason
            : cloudflare.reason === 'cloudflare_not_configured'
              ? 'cloudflare_not_configured'
              : 'no_api_key';
        return { image: null, reason, model: cloudflare.model, provider: 'cloudflare' };
      }
      const gemini = await tryGeminiImage(input, ai);
      if (gemini.image) {
        cacheImage(key, gemini.image);
        return { image: gemini.image, model: gemini.model, provider: 'gemini' };
      }
      // Les deux ont échoué : rapporter la raison Cloudflare, fournisseur
      // principal, sauf si Cloudflare n'était simplement pas configuré.
      if (cloudflare.reason && cloudflare.reason !== 'cloudflare_not_configured') {
        return {
          image: null,
          reason: cloudflare.reason,
          model: cloudflare.model,
          provider: 'cloudflare',
        };
      }
      return { image: null, reason: gemini.reason, model: gemini.model, provider: 'gemini' };
    } finally {
      inFlightImages.delete(key);
    }
  })();

  inFlightImages.set(key, task);
  return task;
}

export async function generateRecipeDishImage(
  input: RecipeImageInput,
  aiClient?: RecipeImageAiClientLike | null,
  deps: RecipeImageProviderDeps = {}
): Promise<RecipeDishImage | null> {
  const result = await generateRecipeDishImageWithReason(input, aiClient, deps);
  return result.image;
}
