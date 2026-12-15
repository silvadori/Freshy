import type { Express, NextFunction, RequestHandler, Response } from 'express';
import { requireAuth, type AuthRequest } from '../middleware/auth.js';
import {
  calculateDaysRemaining,
  getTodayDateString,
  normalizeProductSafetyFields,
} from '../lib/expiration.js';
import type { Product } from '../types/freshy.js';
import {
  createRateLimitMiddleware,
  defaultAiRateLimiter,
  defaultRecipeImageRateLimiter,
  type SlidingWindowRateLimiter,
} from './rate-limiter.js';
import {
  suggestIngredientSubstitutions,
  suggestRecipesFromInventory,
} from './recipes.js';
import {
  generateRecipeDishImageWithReason,
  type RecipeDishImageResult,
  type RecipeImageInput,
} from './recipe-image.js';

const VALID_CATEGORIES = new Set([
  'dairy',
  'fruits',
  'vegetables',
  'meat',
  'seafood',
  'bakery',
  'beverages',
  'canned',
  'frozen',
  'pantry_dry',
  'other',
]);

const VALID_UNITS = new Set(['piece', 'kg', 'g', 'L', 'ml', 'package']);
const VALID_STORAGE = new Set(['refrigerator', 'freezer', 'pantry']);
const VALID_STATUSES = new Set(['active', 'consumed', 'discarded']);
const VALID_EXPIRATION_TYPES = new Set(['use_by', 'best_before', 'unknown']);
const VALID_POST_EXPIRATION_POLICIES = new Set([
  'never',
  'check_before_consumption',
  'not_applicable',
]);
const VALID_STORAGE_CONDITIONS = new Set([
  'refrigerator',
  'freezer',
  'room_temperature',
  'unknown',
]);
const VALID_PACKAGE_STATUSES = new Set(['unopened', 'opened', 'unknown']);
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export interface PayloadValidationResult<T> {
  ok: boolean;
  error?: string;
  data?: T;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeValidatedProducts(
  rawProducts: unknown,
  authenticatedUid: string
): PayloadValidationResult<Product[]> {
  if (!Array.isArray(rawProducts)) {
    return { ok: false, error: 'Le champ "products" doit être un tableau.' };
  }
  if (rawProducts.length > 150) {
    return { ok: false, error: 'Trop de produits envoyés (maximum 150).' };
  }

  const sanitized: Product[] = [];
  for (let i = 0; i < rawProducts.length; i++) {
    const item = rawProducts[i];
    if (!isPlainObject(item)) {
      return { ok: false, error: `Produit invalide à l'index ${i}.` };
    }
    if (typeof item.id !== 'string' || !item.id.trim() || item.id.length > 128) {
      return { ok: false, error: `Identifiant de produit invalide à l'index ${i}.` };
    }
    if (typeof item.name !== 'string' || !item.name.trim() || item.name.length > 120) {
      return { ok: false, error: `Nom de produit invalide à l'index ${i}.` };
    }
    if (
      typeof item.expirationDate !== 'string' ||
      !DATE_PATTERN.test(item.expirationDate)
    ) {
      return { ok: false, error: `Date de péremption invalide à l'index ${i}.` };
    }
    const quantity = Number(item.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 100000) {
      return { ok: false, error: `Quantité invalide à l'index ${i}.` };
    }

    if (
      item.categoryId !== undefined &&
      (typeof item.categoryId !== 'string' || !VALID_CATEGORIES.has(item.categoryId))
    ) {
      return { ok: false, error: `Catégorie invalide à l'index ${i}.` };
    }
    if (
      item.unit !== undefined &&
      (typeof item.unit !== 'string' || !VALID_UNITS.has(item.unit))
    ) {
      return { ok: false, error: `Unité invalide à l'index ${i}.` };
    }
    if (
      item.storageLocation !== undefined &&
      (typeof item.storageLocation !== 'string' || !VALID_STORAGE.has(item.storageLocation))
    ) {
      return { ok: false, error: `Emplacement de stockage invalide à l'index ${i}.` };
    }
    if (
      item.status !== undefined &&
      (typeof item.status !== 'string' || !VALID_STATUSES.has(item.status))
    ) {
      return { ok: false, error: `Statut de produit invalide à l'index ${i}.` };
    }
    if (
      item.expirationType !== undefined &&
      (typeof item.expirationType !== 'string' || !VALID_EXPIRATION_TYPES.has(item.expirationType))
    ) {
      return { ok: false, error: `Type d'expiration invalide à l'index ${i}.` };
    }
    if (
      item.postExpirationPolicy !== undefined &&
      (typeof item.postExpirationPolicy !== 'string' ||
        !VALID_POST_EXPIRATION_POLICIES.has(item.postExpirationPolicy))
    ) {
      return { ok: false, error: `Politique post-expiration invalide à l'index ${i}.` };
    }
    if (
      item.storageCondition !== undefined &&
      (typeof item.storageCondition !== 'string' ||
        !VALID_STORAGE_CONDITIONS.has(item.storageCondition))
    ) {
      return { ok: false, error: `Condition de conservation invalide à l'index ${i}.` };
    }
    if (
      item.packageStatus !== undefined &&
      (typeof item.packageStatus !== 'string' || !VALID_PACKAGE_STATUSES.has(item.packageStatus))
    ) {
      return { ok: false, error: `État d'emballage invalide à l'index ${i}.` };
    }
    if (item.packagingDamaged !== undefined && typeof item.packagingDamaged !== 'boolean') {
      return { ok: false, error: `Champ "packagingDamaged" invalide à l'index ${i}.` };
    }
    if (item.coldChainBroken !== undefined && typeof item.coldChainBroken !== 'boolean') {
      return { ok: false, error: `Champ "coldChainBroken" invalide à l'index ${i}.` };
    }
    if (item.ddmReviewedUsable !== undefined && typeof item.ddmReviewedUsable !== 'boolean') {
      return { ok: false, error: `Champ "ddmReviewedUsable" invalide à l'index ${i}.` };
    }
    if (item.ddmReviewedAt !== undefined && typeof item.ddmReviewedAt !== 'string') {
      return { ok: false, error: `Champ "ddmReviewedAt" invalide à l'index ${i}.` };
    }

    const categoryId = (item.categoryId as Product['categoryId'] | undefined) ?? 'other';
    const unit = (item.unit as Product['unit'] | undefined) ?? 'piece';
    const storageLocation =
      (item.storageLocation as Product['storageLocation'] | undefined) ?? 'refrigerator';
    const status = (item.status as Product['status'] | undefined) ?? 'active';

    // Always bind userId to the verified authenticated user and strip ineligible DDM review approvals
    const normalized = normalizeProductSafetyFields({
      id: item.id.trim(),
      userId: authenticatedUid,
      name: item.name.trim(),
      categoryId,
      expirationDate: item.expirationDate,
      purchaseDate:
        typeof item.purchaseDate === 'string' && DATE_PATTERN.test(item.purchaseDate)
          ? item.purchaseDate
          : item.expirationDate,
      quantity,
      unit,
      storageLocation,
      ...(item.expirationType
        ? { expirationType: item.expirationType as Product['expirationType'] }
        : {}),
      ...(item.postExpirationPolicy
        ? { postExpirationPolicy: item.postExpirationPolicy as Product['postExpirationPolicy'] }
        : {}),
      ...(item.storageCondition
        ? { storageCondition: item.storageCondition as Product['storageCondition'] }
        : {}),
      ...(item.packageStatus
        ? { packageStatus: item.packageStatus as Product['packageStatus'] }
        : {}),
      ...(typeof item.packagingDamaged === 'boolean'
        ? { packagingDamaged: item.packagingDamaged }
        : {}),
      ...(typeof item.coldChainBroken === 'boolean'
        ? { coldChainBroken: item.coldChainBroken }
        : {}),
      ...(typeof item.ddmReviewedUsable === 'boolean'
        ? { ddmReviewedUsable: item.ddmReviewedUsable }
        : {}),
      ...(typeof item.ddmReviewedAt === 'string' && item.ddmReviewedAt.trim()
        ? { ddmReviewedAt: item.ddmReviewedAt.trim().slice(0, 64) }
        : {}),
      status,
      createdAt:
        typeof item.createdAt === 'string' ? item.createdAt.slice(0, 64) : new Date().toISOString(),
      updatedAt:
        typeof item.updatedAt === 'string' ? item.updatedAt.slice(0, 64) : new Date().toISOString(),
    });

    sanitized.push(normalized);
  }

  return { ok: true, data: sanitized };
}

export function validateSuggestPayload(
  body: unknown,
  authenticatedUid: string
): PayloadValidationResult<{
  products: Product[];
  preferences?: Record<string, unknown>;
  excludeTitles: string[];
  todayDateStr?: string;
}> {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Corps de requête JSON invalide.' };
  }

  const productsRes = sanitizeValidatedProducts(body.products, authenticatedUid);
  if (!productsRes.ok || !productsRes.data) {
    return { ok: false, error: productsRes.error };
  }

  if (body.products && productsRes.data.length === 0) {
    return { ok: false, error: 'Au moins un produit actif est requis.' };
  }

  if (body.preferences !== undefined && !isPlainObject(body.preferences)) {
    return { ok: false, error: 'Le champ "preferences" doit être un objet.' };
  }
  if (
    isPlainObject(body.preferences) &&
    body.preferences.includeExpired !== undefined &&
    typeof body.preferences.includeExpired !== 'boolean'
  ) {
    return { ok: false, error: 'Le champ "preferences.includeExpired" doit être un booléen.' };
  }

  let excludeTitles: string[] = [];
  if (body.excludeTitles !== undefined) {
    if (!Array.isArray(body.excludeTitles)) {
      return { ok: false, error: 'Le champ "excludeTitles" doit être un tableau.' };
    }
    excludeTitles = body.excludeTitles
      .filter((t): t is string => typeof t === 'string')
      .map((t) => t.trim().slice(0, 120))
      .filter(Boolean)
      .slice(0, 20);
  }

  let todayDateStr: string | undefined;
  if (body.todayDateStr !== undefined) {
    if (typeof body.todayDateStr !== 'string' || !DATE_PATTERN.test(body.todayDateStr)) {
      return { ok: false, error: 'Format de date "todayDateStr" invalide.' };
    }
    // Never trust a client date far from the server date: it could make
    // expired products look fresh. Allow at most one day of timezone drift.
    const serverToday = getTodayDateString();
    try {
      const driftDays = Math.abs(calculateDaysRemaining(body.todayDateStr, serverToday));
      todayDateStr = driftDays <= 1 ? body.todayDateStr : serverToday;
    } catch {
      todayDateStr = serverToday;
    }
  }

  return {
    ok: true,
    data: {
      products: productsRes.data,
      preferences: body.preferences as Record<string, unknown> | undefined,
      excludeTitles,
      todayDateStr,
    },
  };
}

export function validateSubstitutePayload(
  body: unknown,
  authenticatedUid: string
): PayloadValidationResult<{
  recipeTitle: string;
  ingredientName: string;
  products: Product[];
  preferences?: Record<string, unknown>;
}> {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Corps de requête JSON invalide.' };
  }

  const ingredientName =
    typeof body.ingredientName === 'string' ? body.ingredientName.trim() : '';
  if (!ingredientName || ingredientName.length > 80) {
    return { ok: false, error: "Nom d'ingrédient invalide ou manquant." };
  }

  const recipeTitle =
    typeof body.recipeTitle === 'string' && body.recipeTitle.trim()
      ? body.recipeTitle.trim().slice(0, 120)
      : '';
  if (!recipeTitle) {
    return { ok: false, error: 'Titre de recette invalide ou manquant.' };
  }

  const productsInput = body.products === undefined ? [] : body.products;
  const productsRes = sanitizeValidatedProducts(productsInput, authenticatedUid);
  if (!productsRes.ok || !productsRes.data) {
    return { ok: false, error: productsRes.error };
  }

  if (body.preferences !== undefined && !isPlainObject(body.preferences)) {
    return { ok: false, error: 'Le champ "preferences" doit être un objet.' };
  }

  return {
    ok: true,
    data: {
      recipeTitle,
      ingredientName,
      products: productsRes.data,
      preferences: body.preferences as Record<string, unknown> | undefined,
    },
  };
}

// Photo du plat : le client n'envoie que titre, ingrédients réels et cuisine.
// Aucun prompt libre, le serveur construit le prompt image.
export function validateRecipeImagePayload(
  body: unknown
): PayloadValidationResult<RecipeImageInput> {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Corps de requête JSON invalide.' };
  }
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title || title.length > 120) {
    return { ok: false, error: 'Titre de recette invalide ou manquant.' };
  }
  if (!Array.isArray(body.ingredients)) {
    return { ok: false, error: 'Le champ "ingredients" doit être un tableau.' };
  }
  const ingredients = body.ingredients
    .filter((i): i is string => typeof i === 'string')
    .map((i) => i.trim().slice(0, 80))
    .filter(Boolean)
    .slice(0, 12);
  if (ingredients.length === 0) {
    return { ok: false, error: 'Au moins un ingrédient est requis.' };
  }
  const cuisine =
    typeof body.cuisine === 'string' && body.cuisine.trim()
      ? body.cuisine.trim().slice(0, 40)
      : undefined;
  return { ok: true, data: { title, ingredients, cuisine } };
}

export interface RecipeRoutesDependencies {
  authMiddleware?: RequestHandler;
  rateLimiter?: SlidingWindowRateLimiter;
  imageRateLimiter?: SlidingWindowRateLimiter;
  suggestFn?: typeof suggestRecipesFromInventory;
  substituteFn?: typeof suggestIngredientSubstitutions;
  imageFn?: typeof generateRecipeDishImageWithReason;
}

export function registerRecipeRoutes(
  app: Express,
  deps: RecipeRoutesDependencies = {}
): void {
  const authMiddleware: RequestHandler =
    deps.authMiddleware ??
    ((req, res, next: NextFunction) => requireAuth(req as AuthRequest, res, next));
  const rateLimitMiddleware = createRateLimitMiddleware(
    deps.rateLimiter ?? defaultAiRateLimiter
  );
  const imageRateLimitMiddleware = createRateLimitMiddleware(
    deps.imageRateLimiter ?? defaultRecipeImageRateLimiter
  );
  const suggestFn = deps.suggestFn ?? suggestRecipesFromInventory;
  const substituteFn = deps.substituteFn ?? suggestIngredientSubstitutions;
  const imageFn = deps.imageFn ?? generateRecipeDishImageWithReason;

  app.post(
    '/api/recipes/suggest',
    authMiddleware,
    rateLimitMiddleware,
    async (req: AuthRequest, res: Response) => {
      const uid = req.user?.uid;
      if (!uid) {
        res.status(401).json({ error: 'Non autorisé.' });
        return;
      }

      const validation = validateSuggestPayload(req.body, uid);
      if (!validation.ok || !validation.data) {
        res.status(400).json({ error: validation.error || 'Requête invalide.' });
        return;
      }

      try {
        const result = await suggestFn(validation.data);
        res.json(result);
      } catch (err) {
        console.error('Recipe suggestion error:', err);
        res.status(500).json({ error: 'Impossible de générer des recettes pour le moment.' });
      }
    }
  );

  app.post(
    '/api/recipes/substitute',
    authMiddleware,
    rateLimitMiddleware,
    async (req: AuthRequest, res: Response) => {
      const uid = req.user?.uid;
      if (!uid) {
        res.status(401).json({ error: 'Non autorisé.' });
        return;
      }

      const validation = validateSubstitutePayload(req.body, uid);
      if (!validation.ok || !validation.data) {
        res.status(400).json({ error: validation.error || 'Requête invalide.' });
        return;
      }

      try {
        const result = await substituteFn(validation.data);
        res.json(result);
      } catch (err) {
        console.error('Recipe substitution error:', err);
        res.status(500).json({ error: 'Impossible de trouver un remplacement pour le moment.' });
      }
    }
  );

  app.post(
    '/api/recipes/image',
    authMiddleware,
    imageRateLimitMiddleware,
    async (req: AuthRequest, res: Response) => {
      const uid = req.user?.uid;
      if (!uid) {
        res.status(401).json({ error: 'Non autorisé.' });
        return;
      }
      const validation = validateRecipeImagePayload(req.body);
      if (!validation.ok || !validation.data) {
        res.status(400).json({ error: validation.error || 'Requête invalide.' });
        return;
      }
      try {
        const result: RecipeDishImageResult = await imageFn(validation.data);
        const image = result.image;
        if (!image) {
          // Échec ou modèle indisponible : le client garde son en-tête actuel.
          // La raison est exposée pour le diagnostic, sans aucun secret.
          res.status(503).json({
            error: 'Photo du plat indisponible pour le moment.',
            reason: result.reason ?? 'unknown',
          });
          return;
        }
        res.setHeader('Cache-Control', 'private, max-age=86400');
        res.json({
          mimeType: image.mimeType,
          dataBase64: image.dataBase64,
          cached: image.cached,
          aiGenerated: true,
        });
      } catch (err) {
        console.error('Recipe image error:', err);
        res.status(500).json({ error: 'Impossible de générer la photo du plat.' });
      }
    }
  );
}
