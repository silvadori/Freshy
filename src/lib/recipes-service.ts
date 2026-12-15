import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import type {
  IngredientConsumptionSelection,
  Product,
  Recipe,
  RecipePreferences,
} from '../types/freshy.ts';
import { assessProductSafety, getTodayDateString } from './expiration.ts';
import {
  DEFAULT_RECIPE_PREFERENCES,
  computeInventoryAfterPreparation,
  generateFallbackRecipes,
  lowStockRecipeMessage,
  normalizeFoodText,
  prioritizeActiveIngredients,
  recipeContainsAllergy,
  recipeContainsUnsafeSafetyAdvice,
  recipeUsesBlockedProduct,
  recipeViolatesDiet,
  validateAndNormalizeRecipes,
  type RawRecipeCandidate,
} from './recipes-engine.ts';
import {
  LOCAL_GUEST_UID,
  updateProductDetails,
  updateProductStatus,
} from './data-service.ts';
import {
  auth,
  authFetch,
  db,
  handleFirestoreError,
  OperationType,
} from './firebase.ts';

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

export interface RecipeServiceFetchDeps {
  fetchFn?: (input: string, init?: RequestInit) => Promise<Response>;
  isSignedIn?: () => Promise<boolean>;
  isOnline?: () => boolean;
  todayDateStr?: string;
  forceRefresh?: boolean;
  timeoutMs?: number;
}

const RECIPE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const CLIENT_TIMEOUT_MS = 25_000;
const inFlightRecipeRequests = new Map<string, Promise<RecipeSuggestionResponse>>();

export function recipeSuggestionsCacheKey(parts: unknown): string {
  const text = JSON.stringify(parts);
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  return `freshy:recipes_cache:v2:${hash.toString(36)}-${text.length}`;
}

// Ancien cache v1 : contenait des recettes non strictement limitées au stock.
function purgeOldRecipeCaches(): void {
  try {
    if (typeof window === 'undefined') return;
    const oldKeys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k?.startsWith('freshy:recipes_cache:v1:')) oldKeys.push(k);
    }
    oldKeys.forEach((k) => window.localStorage.removeItem(k));
  } catch { /* ignore */ }
}

function readRecipeCache(key: string): RecipeSuggestionResponse | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; response?: RecipeSuggestionResponse };
    if (!parsed.savedAt || Date.now() - parsed.savedAt > RECIPE_CACHE_TTL_MS) return null;
    if (!parsed.response || !Array.isArray(parsed.response.recipes) || parsed.response.recipes.length === 0) return null;
    return parsed.response;
  } catch { return null; }
}

function writeRecipeCache(key: string, response: RecipeSuggestionResponse): void {
  try {
    if (typeof window === 'undefined' || response.source !== 'ai') return;
    window.localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), response }));
  } catch { /* quota */ }
}

export interface InventoryPersistenceDeps {
  updateStatus?: (
    userId: string,
    product: Product,
    status: 'active' | 'consumed' | 'discarded'
  ) => Promise<Product>;
  updateDetails?: (
    userId: string,
    product: Product,
    updates: { quantity: number }
  ) => Promise<Product>;
}

export class InventoryConsumptionError extends Error {
  readonly code: 'DUPLICATE_SUBMISSION' | 'WRITE_FAILED';
  readonly reconciledProducts: Product[];
  readonly rolledBackCount: number;
  readonly failedRollbackIds: string[];

  constructor(
    message: string,
    options: {
      code: 'DUPLICATE_SUBMISSION' | 'WRITE_FAILED';
      reconciledProducts: Product[];
      rolledBackCount?: number;
      failedRollbackIds?: string[];
    }
  ) {
    super(message);
    this.name = 'InventoryConsumptionError';
    this.code = options.code;
    this.reconciledProducts = options.reconciledProducts;
    this.rolledBackCount = options.rolledBackCount ?? 0;
    this.failedRollbackIds = options.failedRollbackIds ?? [];
  }
}

const inFlightSubmissions = new Set<string>();
const completedSubmissions: string[] = [];
const MAX_COMPLETED_SUBMISSIONS = 50;

function recordCompletedSubmission(key: string): void {
  if (!completedSubmissions.includes(key)) {
    completedSubmissions.push(key);
    if (completedSubmissions.length > MAX_COMPLETED_SUBMISSIONS) {
      completedSubmissions.shift();
    }
  }
}

export function resetPreparationIdempotencyForTests(): void {
  inFlightSubmissions.clear();
  completedSubmissions.length = 0;
}

function prefsStorageKey(userId: string): string {
  return `freshy:recipe_prefs:${userId}`;
}

function favoritesStorageKey(userId: string): string {
  return `freshy:recipe_favs:${userId}`;
}

function sanitizeRecipePreferences(raw: Partial<RecipePreferences> | undefined): RecipePreferences {
  const obj = raw ?? {};
  const cuisine =
    obj.cuisine === 'Marocaine' ||
    obj.cuisine === 'Méditerranéenne' ||
    obj.cuisine === 'Internationale'
      ? obj.cuisine
      : 'all';

  const difficulty =
    obj.difficulty === 'Facile' || obj.difficulty === 'Moyen' || obj.difficulty === 'Difficile'
      ? obj.difficulty
      : 'all';

  const maxPrepMinutes =
    typeof obj.maxPrepMinutes === 'number' && Number.isFinite(obj.maxPrepMinutes) && obj.maxPrepMinutes > 0
      ? Math.min(180, Math.round(obj.maxPrepMinutes))
      : null;

  const servings =
    typeof obj.servings === 'number' && Number.isFinite(obj.servings)
      ? Math.max(1, Math.min(12, Math.round(obj.servings)))
      : DEFAULT_RECIPE_PREFERENCES.servings;

  return {
    cuisine,
    diet: typeof obj.diet === 'string' ? obj.diet.trim().slice(0, 60) : '',
    allergies: Array.isArray(obj.allergies)
      ? obj.allergies
          .filter((a): a is string => typeof a === 'string')
          .map((s) => s.trim().slice(0, 40))
          .filter(Boolean)
          .slice(0, 15)
      : [],
    pantryStaples: Array.isArray(obj.pantryStaples)
      ? obj.pantryStaples
          .filter((a): a is string => typeof a === 'string')
          .map((s) => s.trim().slice(0, 40))
          .filter(Boolean)
          .slice(0, 20)
      : [],
    maxPrepMinutes,
    difficulty,
    servings,
    includeExpired: obj.includeExpired === true,
  };
}

function sanitizeFavoriteRecipe(recipe: Recipe): Recipe {
  return {
    id: String(recipe.id || '').slice(0, 64),
    title: String(recipe.title || '').slice(0, 120),
    description: String(recipe.description || '').slice(0, 240),
    cuisine: String(recipe.cuisine || 'Méditerranéenne').slice(0, 40),
    prepTimeMinutes: Math.max(1, Math.round(Number(recipe.prepTimeMinutes) || 10)),
    cookTimeMinutes: Math.max(0, Math.round(Number(recipe.cookTimeMinutes) || 0)),
    difficulty: recipe.difficulty,
    servings: Math.max(1, Math.min(12, Math.round(Number(recipe.servings) || 2))),
    imageTheme: recipe.imageTheme,
    productImages: Array.isArray(recipe.productImages)
      ? recipe.productImages
          .filter((img) => img && typeof img.imageUrl === 'string' && img.imageUrl.startsWith('https://'))
          .slice(0, 3)
      : [],
    availableIngredients: Array.isArray(recipe.availableIngredients)
      ? recipe.availableIngredients.slice(0, 25)
      : [],
    missingIngredients: Array.isArray(recipe.missingIngredients)
      ? recipe.missingIngredients.slice(0, 25)
      : [],
    ingredientsToPrioritize: Array.isArray(recipe.ingredientsToPrioritize)
      ? recipe.ingredientsToPrioritize.slice(0, 15)
      : [],
    instructions: Array.isArray(recipe.instructions)
      ? recipe.instructions.slice(0, 20).map((s) => String(s).slice(0, 400))
      : [],
    urgentItemsCount: Math.max(0, Math.round(Number(recipe.urgentItemsCount) || 0)),
    expirationPreventionScore: Math.max(0, Math.round(Number(recipe.expirationPreventionScore) || 0)),
  };
}

export function loadRecipePreferences(userId: string): RecipePreferences {
  try {
    if (typeof window === 'undefined') return DEFAULT_RECIPE_PREFERENCES;
    const raw = window.localStorage.getItem(prefsStorageKey(userId));
    if (!raw) return DEFAULT_RECIPE_PREFERENCES;
    const parsed = JSON.parse(raw) as Partial<RecipePreferences>;
    return sanitizeRecipePreferences(parsed);
  } catch {
    return DEFAULT_RECIPE_PREFERENCES;
  }
}

export function saveRecipePreferences(userId: string, prefs: RecipePreferences): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(
      prefsStorageKey(userId),
      JSON.stringify(sanitizeRecipePreferences(prefs))
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function loadFavoriteRecipes(userId: string): Recipe[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = window.localStorage.getItem(favoritesStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Recipe[]).slice(0, 30) : [];
  } catch {
    return [];
  }
}

function saveFavoriteRecipesLocal(userId: string, favorites: Recipe[]): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(
      favoritesStorageKey(userId),
      JSON.stringify(favorites.slice(0, 30))
    );
  } catch {
    // Ignore storage quota errors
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
    : [sanitizeFavoriteRecipe(recipe), ...existing].slice(0, 30);

  saveFavoriteRecipesLocal(userId, next);
  return { favorites: next, isFavorite: !exists };
}

function isClientOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

async function persistUserRecipeProfileToFirestore(
  userId: string,
  preferences: RecipePreferences,
  favorites: Recipe[]
): Promise<void> {
  if (userId === LOCAL_GUEST_UID || !isClientOnline()) return;
  const cleanPrefs = sanitizeRecipePreferences(preferences);
  const cleanFavs = favorites.slice(0, 30).map(sanitizeFavoriteRecipe);

  const path = `userRecipeProfiles/${userId}`;
  try {
    await setDoc(doc(db, 'userRecipeProfiles', userId), {
      userId,
      cuisine: cleanPrefs.cuisine,
      diet: cleanPrefs.diet,
      allergies: cleanPrefs.allergies,
      pantryStaples: cleanPrefs.pantryStaples,
      maxPrepMinutes: cleanPrefs.maxPrepMinutes,
      difficulty: cleanPrefs.difficulty,
      servings: cleanPrefs.servings,
      includeExpired: cleanPrefs.includeExpired,
      favorites: cleanFavs,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadRecipeProfile(userId: string): Promise<{
  preferences: RecipePreferences;
  favorites: Recipe[];
}> {
  const localPrefs = loadRecipePreferences(userId);
  const localFavs = loadFavoriteRecipes(userId);

  if (userId === LOCAL_GUEST_UID || !isClientOnline()) {
    return { preferences: localPrefs, favorites: localFavs };
  }

  const path = `userRecipeProfiles/${userId}`;
  try {
    const snap = await getDoc(doc(db, 'userRecipeProfiles', userId));
    if (!snap.exists()) {
      // Seed cloud profile from local cache (including any guest selections) if present
      const guestPrefs = loadRecipePreferences(LOCAL_GUEST_UID);
      const guestFavs = loadFavoriteRecipes(LOCAL_GUEST_UID);
      const initialPrefs =
        localPrefs !== DEFAULT_RECIPE_PREFERENCES ? localPrefs : guestPrefs;
      const initialFavs = localFavs.length > 0 ? localFavs : guestFavs;

      saveRecipePreferences(userId, initialPrefs);
      saveFavoriteRecipesLocal(userId, initialFavs);
      await persistUserRecipeProfileToFirestore(userId, initialPrefs, initialFavs);
      return { preferences: initialPrefs, favorites: initialFavs };
    }

    const data = snap.data();
    const cloudPrefs = sanitizeRecipePreferences({
      cuisine: data.cuisine,
      diet: data.diet,
      allergies: data.allergies,
      pantryStaples: data.pantryStaples,
      maxPrepMinutes: data.maxPrepMinutes,
      difficulty: data.difficulty,
      servings: data.servings,
      includeExpired: data.includeExpired,
    });
    const cloudFavs = Array.isArray(data.favorites)
      ? (data.favorites as Recipe[]).slice(0, 30).map(sanitizeFavoriteRecipe)
      : [];

    saveRecipePreferences(userId, cloudPrefs);
    saveFavoriteRecipesLocal(userId, cloudFavs);
    return { preferences: cloudPrefs, favorites: cloudFavs };
  } catch (error) {
    if (!isClientOnline()) {
      return { preferences: localPrefs, favorites: localFavs };
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveRecipePreferencesCloud(
  userId: string,
  prefs: RecipePreferences,
  currentFavorites: Recipe[]
): Promise<RecipePreferences> {
  const clean = sanitizeRecipePreferences(prefs);
  saveRecipePreferences(userId, clean);
  if (userId !== LOCAL_GUEST_UID && isClientOnline()) {
    await persistUserRecipeProfileToFirestore(userId, clean, currentFavorites);
  }
  return clean;
}

export async function toggleFavoriteRecipeCloud(
  userId: string,
  recipe: Recipe,
  currentPrefs: RecipePreferences,
  currentFavorites: Recipe[]
): Promise<{
  favorites: Recipe[];
  isFavorite: boolean;
}> {
  const exists = currentFavorites.some(
    (r) => r.id === recipe.id || r.title === recipe.title
  );
  const next = exists
    ? currentFavorites.filter((r) => r.id !== recipe.id && r.title !== recipe.title)
    : [sanitizeFavoriteRecipe(recipe), ...currentFavorites].slice(0, 30);

  saveFavoriteRecipesLocal(userId, next);
  if (userId !== LOCAL_GUEST_UID && isClientOnline()) {
    await persistUserRecipeProfileToFirestore(userId, currentPrefs, next);
  }
  return { favorites: next, isFavorite: !exists };
}

async function defaultIsSignedIn(): Promise<boolean> {
  await auth.authStateReady();
  return Boolean(auth.currentUser);
}

export async function fetchRecipeSuggestions(
  products: Product[],
  preferences: RecipePreferences,
  excludeTitles: string[] = [],
  deps: RecipeServiceFetchDeps = {}
): Promise<RecipeSuggestionResponse> {
  const cleanPrefs = sanitizeRecipePreferences(preferences);
  const todayDateStr = deps.todayDateStr ?? getTodayDateString();
  const fingerprint = {
    todayDateStr,
    prefs: cleanPrefs,
    excludeTitles: excludeTitles.slice(0, 12),
    products: products
      .filter((p) => p.status === 'active' && p.quantity > 0)
      .map((p) => [p.id, p.name, p.quantity, p.unit, p.expirationDate, p.expirationType ?? '', p.packageStatus ?? '', p.packagingDamaged ?? false, p.coldChainBroken ?? false, p.ddmReviewedUsable ?? false])
      .sort(),
  };
  purgeOldRecipeCaches();
  const cacheKey = recipeSuggestionsCacheKey(fingerprint);
  if (!deps.forceRefresh) {
    const cached = readRecipeCache(cacheKey);
    if (cached) {
      // Revalider contre le stock et les allergies actuels avant affichage.
      const prioritized = prioritizeActiveIngredients(products, { todayDateStr, includeExpired: cleanPrefs.includeExpired });
      const blockedProducts = products.filter((p) => p.status === 'active' && p.quantity > 0 && !assessProductSafety(p, todayDateStr).canUseInRecipes);
      const validated = validateAndNormalizeRecipes(cached.recipes as RawRecipeCandidate[], prioritized, cleanPrefs, { blockedProducts, todayDateStr });
      if (validated.length > 0) return { recipes: validated, source: cached.source };
    }
    const pending = inFlightRecipeRequests.get(cacheKey);
    if (pending) return pending;
  }
  const request = fetchRecipeSuggestionsInternal(products, preferences, excludeTitles, deps)
    .then((response) => { writeRecipeCache(cacheKey, response); return response; })
    .finally(() => { inFlightRecipeRequests.delete(cacheKey); });
  inFlightRecipeRequests.set(cacheKey, request);
  return request;
}

async function fetchRecipeSuggestionsInternal(
  products: Product[],
  preferences: RecipePreferences,
  excludeTitles: string[] = [],
  deps: RecipeServiceFetchDeps = {}
): Promise<RecipeSuggestionResponse> {
  const cleanPrefs = sanitizeRecipePreferences(preferences);
  const todayDateStr = deps.todayDateStr ?? getTodayDateString();
  const prioritized = prioritizeActiveIngredients(products, {
    todayDateStr,
    includeExpired: cleanPrefs.includeExpired,
  });
  const blockedProducts = products.filter(
    (p) =>
      p.status === 'active' &&
      p.quantity > 0 &&
      !assessProductSafety(p, todayDateStr).canUseInRecipes
  );

  if (prioritized.length === 0) {
    return {
      recipes: [],
      source: 'fallback',
      message: 'Aucun ingrédient actif disponible pour préparer une recette.',
    };
  }

  const online = deps.isOnline ? deps.isOnline() : isClientOnline();
  if (!online) {
    return {
      recipes: generateFallbackRecipes(prioritized, cleanPrefs, todayDateStr),
      source: 'fallback',
      message: lowStockRecipeMessage(prioritized.length) ?? 'Mode hors ligne : suggestions calculées localement à partir de votre stock.',
    };
  }

  const signedIn = deps.isSignedIn ? await deps.isSignedIn() : await defaultIsSignedIn();
  if (!signedIn) {
    return {
      recipes: generateFallbackRecipes(prioritized, cleanPrefs, todayDateStr),
      source: 'fallback',
      message:
        'Suggestions calculées sur votre appareil. Reconnectez-vous pour activer le chef IA.',
    };
  }

  const fetchImpl = deps.fetchFn ?? authFetch;

  try {
    const response = await fetchImpl('/api/recipes/suggest', {
      method: 'POST',
      signal: AbortSignal.timeout(deps.timeoutMs ?? CLIENT_TIMEOUT_MS),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        products: prioritized.map((p) => p.product),
        preferences: cleanPrefs,
        excludeTitles: excludeTitles.slice(0, 12),
        todayDateStr,
      }),
    });

    if (response.status === 429) {
      return {
        recipes: generateFallbackRecipes(prioritized, cleanPrefs, todayDateStr),
        source: 'fallback',
        message:
          'Limite temporaire des suggestions IA atteinte : recettes calculées localement à partir de votre stock.',
      };
    }

    if (response.status === 401) {
      return {
        recipes: generateFallbackRecipes(prioritized, cleanPrefs, todayDateStr),
        source: 'fallback',
        message:
          'Session expirée : recettes calculées localement. Reconnectez-vous pour retrouver les suggestions IA.',
      };
    }

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = (await response.json()) as {
      recipes?: Recipe[];
      source?: 'ai' | 'fallback';
      message?: string;
    };

    const locallyValidated = Array.isArray(data.recipes)
      ? validateAndNormalizeRecipes(
          data.recipes as RawRecipeCandidate[],
          prioritized,
          cleanPrefs,
          { blockedProducts, todayDateStr }
        )
      : [];

    const safeRecipes =
      locallyValidated.length > 0
        ? locallyValidated
        : generateFallbackRecipes(prioritized, cleanPrefs, todayDateStr);

    return {
      recipes: safeRecipes,
      source: locallyValidated.length > 0 && data.source === 'ai' ? 'ai' : 'fallback',
      message: data.message,
    };
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
    return {
      recipes: generateFallbackRecipes(prioritized, cleanPrefs, todayDateStr),
      source: 'fallback',
      message: timedOut
        ? 'Le chef IA met trop de temps à répondre : recettes calculées localement à partir de votre stock.'
        : undefined,
    };
  }
}

function buildLocalSafeSubstitutions(
  ingredientName: string,
  products: Product[],
  preferences: RecipePreferences,
  todayDateStr: string = getTodayDateString()
): SubstitutionResult[] {
  const prioritized = prioritizeActiveIngredients(products, {
    todayDateStr,
    includeExpired: preferences.includeExpired,
  });
  const normTarget = normalizeFoodText(ingredientName);
  const results: SubstitutionResult[] = [];

  for (const item of prioritized) {
    if (normalizeFoodText(item.product.name) === normTarget) continue;
    const pseudo = {
      title: item.product.name,
      description: '',
      availableIngredients: [],
      missingIngredients: [],
      instructions: [],
    };
    if (
      recipeContainsAllergy(pseudo, preferences.allergies) ||
      recipeViolatesDiet(pseudo, preferences.diet)
    ) {
      continue;
    }
    results.push({
      name: item.product.name,
      quantity: Math.max(0.1, Math.min(item.product.quantity, 1)),
      unit: item.product.unit,
      reason:
        item.daysRemaining <= 3
          ? `Déjà en stock (${item.urgencyLabel.toLowerCase()})`
          : 'Disponible dans votre inventaire',
      inInventory: true,
      productId: item.product.id,
    });
    if (results.length >= 2) break;
  }

  if (results.length === 0) {
    results.push({
      name: 'Ingrédient de saison équivalent',
      quantity: 1,
      unit: 'portion',
      reason: 'Remplacement simple compatible avec vos préférences',
      inInventory: false,
    });
  }

  return results;
}

export async function requestIngredientSubstitution(
  recipeTitle: string,
  ingredientName: string,
  products: Product[],
  preferences: RecipePreferences,
  deps: RecipeServiceFetchDeps = {}
): Promise<SubstitutionResult[]> {
  const cleanPrefs = sanitizeRecipePreferences(preferences);
  const todayDateStr = deps.todayDateStr ?? getTodayDateString();
  const prioritized = prioritizeActiveIngredients(products, {
    todayDateStr,
    includeExpired: cleanPrefs.includeExpired,
  });
  const blockedProducts = products.filter(
    (p) =>
      p.status === 'active' &&
      p.quantity > 0 &&
      !assessProductSafety(p, todayDateStr).canUseInRecipes
  );

  const online = deps.isOnline ? deps.isOnline() : isClientOnline();
  const signedIn = deps.isSignedIn ? await deps.isSignedIn() : await defaultIsSignedIn();

  if (!online || !signedIn) {
    return buildLocalSafeSubstitutions(ingredientName, products, cleanPrefs, todayDateStr);
  }

  const fetchImpl = deps.fetchFn ?? authFetch;

  try {
    const response = await fetchImpl('/api/recipes/substitute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipeTitle,
        ingredientName,
        products: prioritized.map((item) => item.product),
        preferences: cleanPrefs,
      }),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = (await response.json()) as { substitutes?: SubstitutionResult[] };
    const validatedSubs = Array.isArray(data.substitutes)
      ? data.substitutes.filter((sub) => {
          if (!sub || typeof sub.name !== 'string' || !sub.name.trim()) return false;
          if (sub.productId) {
            const matchedSafe = prioritized.find((item) => item.product.id === sub.productId);
            if (!matchedSafe) return false;
          }
          const pseudo = {
            title: sub.name,
            description: typeof sub.reason === 'string' ? sub.reason : '',
            availableIngredients: [{ name: sub.name, quantity: 1, unit: 'unité' }],
            missingIngredients: [],
            instructions: [],
          };
          return (
            !recipeContainsAllergy(pseudo, cleanPrefs.allergies) &&
            !recipeViolatesDiet(pseudo, cleanPrefs.diet) &&
            !recipeContainsUnsafeSafetyAdvice(pseudo) &&
            !recipeUsesBlockedProduct(pseudo, prioritized, blockedProducts)
          );
        })
      : [];

    return validatedSubs.length > 0
      ? validatedSubs
      : buildLocalSafeSubstitutions(ingredientName, products, cleanPrefs, todayDateStr);
  } catch {
    return buildLocalSafeSubstitutions(ingredientName, products, cleanPrefs, todayDateStr);
  }
}

export async function applyRecipePreparationToInventory(
  userId: string,
  products: Product[],
  selections: IngredientConsumptionSelection[],
  options: {
    submissionKey?: string;
    persistence?: InventoryPersistenceDeps;
  } = {}
): Promise<{
  nextProducts: Product[];
  consumedCount: number;
  updatedCount: number;
}> {
  const submissionKey = options.submissionKey?.trim();
  if (submissionKey) {
    if (
      inFlightSubmissions.has(submissionKey) ||
      completedSubmissions.includes(submissionKey)
    ) {
      throw new InventoryConsumptionError(
        'Cette préparation a déjà été validée ou est en cours d’enregistrement.',
        {
          code: 'DUPLICATE_SUBMISSION',
          reconciledProducts: products,
        }
      );
    }
    inFlightSubmissions.add(submissionKey);
  }

  const updateStatusFn = options.persistence?.updateStatus ?? updateProductStatus;
  const updateDetailsFn = options.persistence?.updateDetails ?? updateProductDetails;

  const { changedProducts } = computeInventoryAfterPreparation(products, selections);
  if (changedProducts.length === 0) {
    if (submissionKey) {
      inFlightSubmissions.delete(submissionKey);
      recordCompletedSubmission(submissionKey);
    }
    return { nextProducts: products, consumedCount: 0, updatedCount: 0 };
  }

  let consumedCount = 0;
  let updatedCount = 0;
  const persistedMap = new Map<string, Product>();
  const appliedHistory: Array<{
    original: Product;
    persisted: Product;
    action: 'consumed' | 'quantity';
  }> = [];

  try {
    for (const nextProd of changedProducts) {
      const original = products.find((p) => p.id === nextProd.id);
      if (!original) continue;

      if (nextProd.status === 'consumed') {
        const updated = await updateStatusFn(userId, original, 'consumed');
        persistedMap.set(updated.id, updated);
        appliedHistory.push({ original, persisted: updated, action: 'consumed' });
        consumedCount += 1;
      } else {
        const updated = await updateDetailsFn(userId, original, {
          quantity: nextProd.quantity,
        });
        persistedMap.set(updated.id, updated);
        appliedHistory.push({ original, persisted: updated, action: 'quantity' });
        updatedCount += 1;
      }
    }

    if (submissionKey) {
      recordCompletedSubmission(submissionKey);
    }
    const nextProducts = products.map((p) => persistedMap.get(p.id) ?? p);
    return { nextProducts, consumedCount, updatedCount };
  } catch (writeErr) {
    // Attempt reverse-order rollback of already persisted mutations so inventory never stays half-updated
    let rolledBackCount = 0;
    const failedRollbackIds: string[] = [];
    const reconciledMap = new Map<string, Product>();

    for (let i = appliedHistory.length - 1; i >= 0; i--) {
      const entry = appliedHistory[i];
      try {
        if (entry.action === 'consumed') {
          const restored = await updateStatusFn(
            userId,
            entry.persisted,
            entry.original.status
          );
          reconciledMap.set(entry.original.id, restored);
        } else {
          const restored = await updateDetailsFn(userId, entry.persisted, {
            quantity: entry.original.quantity,
          });
          reconciledMap.set(entry.original.id, restored);
        }
        rolledBackCount += 1;
      } catch {
        failedRollbackIds.push(entry.original.id);
        reconciledMap.set(entry.original.id, entry.persisted);
      }
    }

    const reconciledProducts = products.map((p) => reconciledMap.get(p.id) ?? p);
    const reason =
      writeErr instanceof Error ? writeErr.message : 'Erreur lors de la mise à jour du stock.';

    throw new InventoryConsumptionError(
      failedRollbackIds.length === 0
        ? `La mise à jour du stock a échoué (${reason}). Les modifications précédentes ont été annulées.`
        : `La mise à jour du stock a échoué (${reason}) et certains produits n'ont pas pu être restaurés.`,
      {
        code: 'WRITE_FAILED',
        reconciledProducts,
        rolledBackCount,
        failedRollbackIds,
      }
    );
  } finally {
    if (submissionKey) {
      inFlightSubmissions.delete(submissionKey);
    }
  }
}
