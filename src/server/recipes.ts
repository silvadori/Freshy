import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  PrioritizedIngredient,
  Product,
  Recipe,
  RecipePreferences,
} from '../types/freshy.js';
import { assessProductSafety, getTodayDateString } from '../lib/expiration.js';
import {
  DEFAULT_RECIPE_PREFERENCES,
  generateFallbackRecipes,
  lowStockRecipeMessage,
  matchesIngredientName,
  normalizeFoodText,
  prioritizeActiveIngredients,
  recipeContainsAllergy,
  recipeContainsUnsafeSafetyAdvice,
  recipeUsesBlockedProduct,
  recipeViolatesDiet,
  validateAndNormalizeRecipes,
  type RawRecipeCandidate,
} from '../lib/recipes-engine.js';

// Modèle rapide : gemini-4-hydrogen réfléchissait au niveau « high » par
// défaut, principale cause de lenteur. Flash-Lite + réflexion minimale
// suffit pour des recettes structurées et validées ensuite côté serveur.
const GEMINI_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_TIMEOUT_MS = 20_000;
const RECIPE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const recipeCache = new Map<string, { savedAt: number; result: SuggestRecipesResult }>();

function recipeCacheKey(parts: unknown): string {
  const text = JSON.stringify(parts);
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) >>> 0;
  return `r2-${hash.toString(36)}-${text.length}`;
}

export function resetRecipeCacheForTests(): void {
  recipeCache.clear();
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'freshy-server' } },
  });
}

const RECIPE_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    recipes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          description: { type: Type.STRING },
          cuisine: { type: Type.STRING },
          prepTimeMinutes: { type: Type.NUMBER },
          cookTimeMinutes: { type: Type.NUMBER },
          difficulty: { type: Type.STRING },
          servings: { type: Type.NUMBER },
          imageTheme: { type: Type.STRING },
          availableIngredients: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                quantity: { type: Type.NUMBER },
                unit: { type: Type.STRING },
              },
              required: ['name', 'quantity', 'unit'],
            },
          },
          missingIngredients: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                quantity: { type: Type.NUMBER },
                unit: { type: Type.STRING },
              },
              required: ['name', 'quantity', 'unit'],
            },
          },
          instructions: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: [
          'title',
          'description',
          'cuisine',
          'prepTimeMinutes',
          'cookTimeMinutes',
          'difficulty',
          'servings',
          'imageTheme',
          'availableIngredients',
          'missingIngredients',
          'instructions',
        ],
      },
    },
  },
  required: ['recipes'],
};

const SUBSTITUTION_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    substitutes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          quantity: { type: Type.NUMBER },
          unit: { type: Type.STRING },
          reason: { type: Type.STRING },
        },
        required: ['name', 'quantity', 'unit', 'reason'],
      },
    },
  },
  required: ['substitutes'],
};

export interface SuggestRecipesResult {
  recipes: Recipe[];
  prioritizedIngredients: PrioritizedIngredient[];
  source: 'ai' | 'fallback';
  message?: string;
}

export interface SubstitutionOption {
  name: string;
  quantity: number;
  unit: string;
  reason: string;
  inInventory: boolean;
  productId?: string;
}

function sanitizePreferences(raw: unknown): RecipePreferences {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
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
      ? obj.allergies.filter((a): a is string => typeof a === 'string').map((s) => s.trim().slice(0, 40)).filter(Boolean).slice(0, 15)
      : [],
    pantryStaples: Array.isArray(obj.pantryStaples)
      ? obj.pantryStaples.filter((a): a is string => typeof a === 'string').map((s) => s.trim().slice(0, 40)).filter(Boolean).slice(0, 20)
      : [],
    maxPrepMinutes,
    difficulty,
    servings,
    includeExpired: obj.includeExpired === true,
  };
}

export interface RecipeAiClientLike {
  models: {
    generateContent: (args: unknown) => Promise<{ text?: string }>;
  };
}

export async function suggestRecipesFromInventory(input: {
  products: Product[];
  preferences?: unknown;
  excludeTitles?: string[];
  todayDateStr?: string;
  aiClient?: RecipeAiClientLike | null;
}): Promise<SuggestRecipesResult> {
  const todayDateStr = input.todayDateStr ?? getTodayDateString();
  const prefs = sanitizePreferences(input.preferences);
  const prioritized = prioritizeActiveIngredients(input.products, {
    todayDateStr,
    includeExpired: prefs.includeExpired,
  });

  const blockedProducts = input.products.filter((p) => {
    if (p.status !== 'active' || p.quantity <= 0) return false;
    const safety = assessProductSafety(p, todayDateStr);
    return !safety.canUseInRecipes;
  });

  if (prioritized.length === 0) {
    return {
      recipes: [],
      prioritizedIngredients: [],
      source: 'fallback',
      message:
        'Aucun produit sûr et éligible disponible. Ajoutez des produits actifs ou vérifiez manuellement vos DDM dépassées intactes.',
    };
  }

  const ai = input.aiClient !== undefined ? input.aiClient : getGeminiClient();
  if (!ai) {
    return {
      recipes: generateFallbackRecipes(prioritized, prefs, todayDateStr),
      prioritizedIngredients: prioritized,
      source: 'fallback',
      message: lowStockRecipeMessage(prioritized.length),
    };
  }

  const inventoryPromptList = prioritized.slice(0, 30).map((item) => {
    const safety = assessProductSafety(item.product, todayDateStr);
    return {
      name: item.product.name,
      category: item.product.categoryId,
      quantity: item.product.quantity,
      unit: item.product.unit,
      expirationDate: item.product.expirationDate,
      daysRemaining: item.daysRemaining,
      urgency: item.urgencyLabel,
      storage: item.product.storageLocation,
      expirationType: safety.expirationType,
      storageCondition: safety.storageCondition,
      packageStatus: safety.packageStatus,
    };
  });

  const excludeTitles = Array.isArray(input.excludeTitles)
    ? input.excludeTitles.filter((t): t is string => typeof t === 'string').slice(0, 12)
    : [];

  const systemInstruction = [
    'Tu es un chef cuisinier anti-gaspillage expert pour Freshy.',
    'Réponds STRICTEMENT en français avec un objet JSON conforme au schéma fourni.',
    prioritized.length <= 2
      ? 'Le stock est très pauvre : propose 1 ou 2 idées simples uniquement avec les produits listés, sans inventer de plat complet.'
      : 'Propose exactement 3 recettes réalistes, savoureuses et faisables à la maison, descriptions courtes et étapes concises.',
    'LISTE FERMÉE : inventaire_actif_trie est la seule source d’ingrédients principaux. Copie les noms de produits exactement comme ils y figurent, avec leurs quantités et dates. N’invente aucun produit.',
    'RÈGLE CRITIQUE 1 : Priorise au maximum les ingrédients dont daysRemaining <= 3 (aujourd’hui, demain, ou sous 3 jours).',
    'RÈGLE CRITIQUE 2 : Dans availableIngredients, n’inscris QUE des ingrédients présents dans inventaire_actif_trie (ou explicitement déclarés dans pantryStaples), noms exacts. Dans missingIngredients, seuls des assaisonnements mineurs sont tolérés (sel, poivre, huile, épices, herbes, ail, citron), 3 maximum. Tout ingrédient principal absent de la liste fermée est INTERDIT partout : titre, description, ingrédients et étapes. Une recette qui cite un produit absent sera rejetée.',
    'RÈGLE CRITIQUE 3 : Respecte ABSOLUMENT les allergies et intolérances : n’inclus aucun allergène déclaré ni dérivé dans aucune recette.',
    'RÈGLE CRITIQUE 4 : Choisis imageTheme parmi exactement : "gratin", "tajine", "saumon", "omelette", "bol_sucre".',
    'RÈGLE CRITIQUE 5 : difficulty doit être exactement "Facile", "Moyen" ou "Difficile".',
    'RÈGLE SÉCURITÉ ALIMENTAIRE 1 : Ne propose JAMAIS de produit dont la DLC est dépassée, dont la date est dépassée sans type précisé, ou dont l’emballage est abîmé / la chaîne du froid rompue.',
    'RÈGLE SÉCURITÉ ALIMENTAIRE 2 : Ne calcule et n’invente JAMAIS un nombre de jours garantis de consommation après une date dépassée.',
    'RÈGLE SÉCURITÉ ALIMENTAIRE 3 : Ne conseille JAMAIS de goûter un produit pour vérifier s’il est encore consommable, et n’affirme jamais que l’odeur ou l’aspect suffisent à garantir la sécurité alimentaire.',
    'RÈGLE SÉCURITÉ ALIMENTAIRE 4 : L’ouverture d’un emballage ne prolonge jamais sa durée de consommation sûre.',
  ].join('\n');

  const userPrompt = JSON.stringify({
    objectif: prioritized.length <= 2 ? 'Proposer des idées simples uniquement avec les produits listés, stock très pauvre.' : 'Proposer exactement 3 recettes maximisant la consommation des ingrédients proches de leur date limite, uniquement avec les produits listés.',
    inventaire_actif_trie: inventoryPromptList,
    preferences: {
      cuisine: prefs.cuisine === 'all' ? 'Libre (Marocaine, Méditerranéenne ou Internationale)' : prefs.cuisine,
      regime_alimentaire: prefs.diet || 'Aucun régime particulier',
      allergies_strictes_a_exclure: prefs.allergies,
      placard_de_base_disponible: prefs.pantryStaples,
      temps_preparation_max_minutes: prefs.maxPrepMinutes,
      difficulte_souhaitee: prefs.difficulty === 'all' ? 'Libre' : prefs.difficulty,
      portions_cibles: prefs.servings,
    },
    recettes_a_eviter_pour_varier: excludeTitles,
  });

  const cacheKey = recipeCacheKey({ inventoryPromptList, prefs, excludeTitles, todayDateStr });
  const cached = recipeCache.get(cacheKey);
  if (cached && Date.now() - cached.savedAt < RECIPE_CACHE_TTL_MS) {
    return cached.result;
  }

  try {
    const startedAt = Date.now();
    const response = await ai.models.generateContent({
      model: GEMINI_MODEL,
      contents: userPrompt,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: RECIPE_RESPONSE_SCHEMA,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        maxOutputTokens: 4096,
        abortSignal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
      },
    });
    console.info(`Gemini recipes ${GEMINI_MODEL} ${Date.now() - startedAt}ms`);

    const rawText = response.text;
    if (!rawText) {
      throw new Error('Réponse vide du modèle.');
    }

    const parsed = JSON.parse(rawText) as { recipes?: RawRecipeCandidate[] };
    const candidates = Array.isArray(parsed?.recipes) ? parsed.recipes : [];
    const validated = validateAndNormalizeRecipes(candidates, prioritized, prefs, {
      blockedProducts,
      todayDateStr,
    });

    if (validated.length === 0) {
      return {
        recipes: generateFallbackRecipes(prioritized, prefs, todayDateStr),
        prioritizedIngredients: prioritized,
        source: 'fallback',
        message: lowStockRecipeMessage(prioritized.length),
      };
    }

    const result: SuggestRecipesResult = {
      recipes: validated.slice(0, 3),
      prioritizedIngredients: prioritized,
      source: 'ai',
      message: lowStockRecipeMessage(prioritized.length),
    };
    if (recipeCache.size >= 50) recipeCache.delete(recipeCache.keys().next().value as string);
    recipeCache.set(cacheKey, { savedAt: Date.now(), result });
    return result;
  } catch (err) {
    console.warn('Gemini recipe generation fallback triggered:', err);
    return {
      recipes: generateFallbackRecipes(prioritized, prefs, todayDateStr),
      prioritizedIngredients: prioritized,
      source: 'fallback',
      message: lowStockRecipeMessage(prioritized.length),
    };
  }
}

export async function suggestIngredientSubstitutions(input: {
  recipeTitle: string;
  ingredientName: string;
  products: Product[];
  preferences?: unknown;
  todayDateStr?: string;
  aiClient?: RecipeAiClientLike | null;
}): Promise<{ substitutes: SubstitutionOption[]; source: 'ai' | 'fallback' }> {
  const todayDateStr = input.todayDateStr ?? getTodayDateString();
  const prefs = sanitizePreferences(input.preferences);
  const prioritized = prioritizeActiveIngredients(input.products, {
    todayDateStr,
    includeExpired: prefs.includeExpired,
  });
  const blockedProducts = input.products.filter((p) => {
    if (p.status !== 'active' || p.quantity <= 0) return false;
    return !assessProductSafety(p, todayDateStr).canUseInRecipes;
  });

  const cleanTarget = input.ingredientName.trim().slice(0, 80);
  const ai = input.aiClient !== undefined ? input.aiClient : getGeminiClient();

  if (ai && cleanTarget) {
    try {
      const response = await ai.models.generateContent({
        model: GEMINI_MODEL,
        contents: JSON.stringify({
          recette: input.recipeTitle.slice(0, 120),
          ingredient_a_remplacer: cleanTarget,
          inventaire_disponible: prioritized.slice(0, 30).map((p) => ({
            name: p.product.name,
            quantity: p.product.quantity,
            unit: p.product.unit,
            daysRemaining: p.daysRemaining,
          })),
          allergies_a_exclure: prefs.allergies,
          regime: prefs.diet || 'Aucun',
        }),
        config: {
          systemInstruction:
            'Propose 3 remplacements culinaires réalistes en français (en privilégiant les produits déjà disponibles dans inventaire_disponible si compatibles). Respecte strictement allergies_a_exclure. Ne propose jamais de produit périmé, abîmé, ou de goûter pour vérifier.',
          responseMimeType: 'application/json',
          responseSchema: SUBSTITUTION_RESPONSE_SCHEMA,
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          maxOutputTokens: 1024,
          abortSignal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
        },
      });

      const rawText = response.text;
      if (rawText) {
        const parsed = JSON.parse(rawText) as {
          substitutes?: Array<{ name?: string; quantity?: number; unit?: string; reason?: string }>;
        };
        const list = Array.isArray(parsed?.substitutes) ? parsed.substitutes : [];
        const cleaned: SubstitutionOption[] = list
          .filter((s) => s && typeof s.name === 'string' && s.name.trim())
          .filter((s) => {
            const subName = s.name!.trim();
            const pseudo = {
              title: subName,
              description: s.reason ?? '',
              availableIngredients: [{ name: subName, quantity: 1, unit: 'unité' }],
              missingIngredients: [],
              instructions: [],
            };
            return (
              !recipeContainsAllergy(pseudo, prefs.allergies) &&
              !recipeViolatesDiet(pseudo, prefs.diet) &&
              !recipeContainsUnsafeSafetyAdvice(pseudo) &&
              !recipeUsesBlockedProduct(pseudo, prioritized, blockedProducts)
            );
          })
          .slice(0, 3)
          .map((s) => {
            const name = s.name!.trim().slice(0, 80);
            const matched = prioritized.find((p) =>
              matchesIngredientName(name, p.product.name)
            );
            return {
              name,
              quantity: Number(s.quantity) > 0 ? Number(s.quantity) : 1,
              unit: typeof s.unit === 'string' && s.unit.trim() ? s.unit.trim() : 'unité',
              reason: typeof s.reason === 'string' && s.reason.trim() ? s.reason.trim() : 'Alternative adaptée à la recette',
              inInventory: Boolean(matched),
              productId: matched?.product.id,
            };
          });

        if (cleaned.length > 0) {
          return { substitutes: cleaned, source: 'ai' };
        }
      }
    } catch (err) {
      console.warn('Gemini substitution fallback triggered:', err);
    }
  }

  // Deterministic fallback substitutions
  const fallbackPool: SubstitutionOption[] = [];
  for (const item of prioritized.slice(0, 8)) {
    if (normalizeFoodText(item.product.name) === normalizeFoodText(cleanTarget)) continue;
    const pseudo = {
      title: item.product.name,
      description: '',
      availableIngredients: [],
      missingIngredients: [],
      instructions: [],
    };
    if (
      recipeContainsAllergy(pseudo, prefs.allergies) ||
      recipeViolatesDiet(pseudo, prefs.diet)
    ) {
      continue;
    }
    fallbackPool.push({
      name: item.product.name,
      quantity: Math.min(item.product.quantity, 1),
      unit: item.product.unit,
      reason:
        item.daysRemaining <= 3
          ? `Déjà dans votre stock (${item.urgencyLabel.toLowerCase()})`
          : 'Disponible dans votre inventaire',
      inInventory: true,
      productId: item.product.id,
    });
    if (fallbackPool.length >= 2) break;
  }

  const genericSwaps: Array<{ match: string; sub: SubstitutionOption }> = [
    {
      match: 'creme',
      sub: {
        name: 'Yaourt nature',
        quantity: 125,
        unit: 'g',
        reason: 'Apporte la même onctuosité avec plus de légèreté',
        inInventory: false,
      },
    },
    {
      match: 'beurre',
      sub: {
        name: "Huile d'olive",
        quantity: 1,
        unit: 'c. à soupe',
        reason: 'Alternative méditerranéenne saine pour la cuisson',
        inInventory: false,
      },
    },
    {
      match: 'courgette',
      sub: {
        name: 'Aubergine ou poivron',
        quantity: 1,
        unit: 'pièce',
        reason: 'Texture fondante similaire à la cuisson',
        inInventory: false,
      },
    },
    {
      match: 'saumon',
      sub: {
        name: 'Tofu ferme mariné',
        quantity: 200,
        unit: 'g',
        reason: 'Protéine douce adaptée à la cuisson poêlée',
        inInventory: false,
      },
    },
  ];

  const normTarget = normalizeFoodText(cleanTarget);
  for (const entry of genericSwaps) {
    if (normTarget.includes(entry.match)) {
      const pseudo = {
        title: entry.sub.name,
        description: entry.sub.reason,
        availableIngredients: [],
        missingIngredients: [],
        instructions: [],
      };
      if (
        !recipeContainsAllergy(pseudo, prefs.allergies) &&
        !recipeViolatesDiet(pseudo, prefs.diet)
      ) {
        fallbackPool.push(entry.sub);
      }
    }
  }

  if (fallbackPool.length < 3) {
    fallbackPool.push({
      name: 'Légumes de saison ou herbes fraîches',
      quantity: 1,
      unit: 'portion',
      reason: 'Permet d’adapter facilement la recette selon vos envies',
      inInventory: false,
    });
  }

  return {
    substitutes: fallbackPool.slice(0, 3),
    source: 'fallback',
  };
}
