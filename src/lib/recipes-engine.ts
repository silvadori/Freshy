import type {
  IngredientConsumptionSelection,
  PrioritizedIngredient,
  Product,
  Recipe,
  RecipeDifficulty,
  RecipeImageTheme,
  RecipeIngredient,
  RecipePreferences,
} from '../types/freshy.js';
import {
  addDaysToDateString,
  assessProductSafety,
  calculateDaysRemaining,
  getTodayDateString,
} from './expiration.js';

export const DEFAULT_RECIPE_PREFERENCES: RecipePreferences = {
  cuisine: 'all',
  diet: '',
  allergies: [],
  pantryStaples: [],
  maxPrepMinutes: null,
  difficulty: 'all',
  servings: 2,
  includeExpired: false,
};

export const COMMON_PANTRY_STAPLES = [
  "Huile d'olive",
  'Sel',
  'Poivre',
  'Ail',
  'Oignon',
  'Épices (cumin, paprika)',
  'Herbes de Provence',
  'Beurre',
];

export const COMMON_ALLERGIES = [
  'Gluten',
  'Lactose',
  'Œufs',
  'Arachides',
  'Fruits à coque',
  'Poisson',
  'Crustacés',
  'Soja',
];

const ALLERGY_SYNONYMS: Record<string, string[]> = {
  gluten: ['gluten', 'blé', 'ble', 'farine', 'pain', 'pates', 'pâtes', 'semoule', 'boulgour', 'couscous', 'brioche', 'toast', 'seitan', 'orge', 'seigle', 'malt', 'avoine', 'épeautre', 'epeautre', 'kamut', 'chapelure'],
  lactose: ['lactose', 'lait', 'yaourt', 'yogourt', 'fromage', 'beurre', 'creme', 'crème', 'mozzarella', 'gruyere', 'gruyère', 'parmesan', 'caséine', 'caseine', 'lactosérum', 'lactoserum', 'whey', 'kefir', 'kéfir', 'ricotta', 'mascarpone', 'babeurre'],
  oeufs: ['oeuf', 'oeufs', 'œuf', 'œufs', 'omelette', 'mayonnaise', 'albumine', 'lysozyme', 'meringue'],
  arachides: ['arachide', 'arachides', 'cacahuete', 'cacahuète', 'cacahuetes', 'cacahuètes'],
  'fruits a coque': ['noix', 'noisette', 'amande', 'pistache', 'cajou', 'granola', 'pécan', 'pecan', 'macadamia', 'praliné', 'praline', 'châtaigne', 'chataigne', 'marron', 'pignon'],
  poisson: ['poisson', 'saumon', 'thon', 'cabillaud', 'sardine', 'maquereau', 'truite', 'anchois', 'morue', 'colin', 'dorade', 'bar', 'merlu', 'lieu', 'hareng', 'sole', 'turbot', 'lotte', 'rouget', 'brochet', 'perche', 'tilapia', 'panga'],
  crustaces: ['crustace', 'crustacé', 'crevette', 'crabe', 'homard', 'moule', 'fruits de mer', 'langoustine', 'huître', 'huitre', 'saint-jacques', 'coquille saint-jacques', 'palourde', 'coque', 'bulot', 'bigorneau', 'langouste', 'écrevisse', 'ecrevisse'],
  mollusques: ['mollusque', 'moule', 'huître', 'huitre', 'saint-jacques', 'coquille saint-jacques', 'palourde', 'coque', 'bulot', 'bigorneau', 'calamar', 'poulpe', 'seiche', 'escargot'],
  soja: ['soja', 'tofu', 'edamame', 'tempeh', 'miso', 'tamari', 'natto'],
  porc: ['porc', 'jambon', 'lardon', 'lardons', 'lard', 'bacon', 'saucisson', 'chorizo', 'rillettes', 'saindoux', 'pepperoni', 'pancetta', 'coppa', 'andouille', 'boudin'],
  alcool: ['alcool', 'vin', 'biere', 'bière', 'rhum', 'cidre', 'cognac', 'champagne', 'porto', 'vodka', 'whisky', 'gin', 'tequila', 'pastis', 'liqueur', 'kirsch', 'calvados'],
};

export function normalizeFoodText(value: string): string {
  return value
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s']/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const INVARIANT_FOOD_WORDS = new Set([
  'noix', 'jus', 'mais', 'couscous', 'radis', 'ananas', 'brebis', 'riz', 'merguez', 'houmous',
]);

function singularizeFrenchWord(word: string): string {
  if (word.length <= 3 || INVARIANT_FOOD_WORDS.has(word)) return word;
  if (word.endsWith('aux') && word.length > 4) return `${word.slice(0, -3)}al`;
  if (word.endsWith('s') || word.endsWith('x')) return word.slice(0, -1);
  return word;
}

const STOP_WORDS = new Set([
  'de', 'du', 'des', 'le', 'la', 'les', 'un', 'une', 'au', 'aux', 'et', 'en',
  'frais', 'fraiche', 'bio', 'nature', 'fermier', 'fermiers', 'artisanal',
  'artisanale', 'entier', 'entiere', 'demi', 'petit', 'petite', 'grand', 'grande',
  'filet', 'tranche', 'tranches', 'barquette', 'bouteille', 'paquet', 'pot',
  'rape', 'rapee', 'grappe', 'vert', 'verte', 'rouge', 'jaune', 'blanc', 'blanche',
]);

// Culinary derivative/liquid prefixes that change what an ingredient is
// (e.g., "huile d'olive" must never match whole "olives", nor "jus de citron" match "citron" if absent)
const DERIVATIVE_FORM_WORDS = new Set([
  'huile', 'vinaigre', 'jus', 'farine', 'poudre', 'confiture', 'sirop', 'sauce', 'extrait', 'arome',
]);

function extractRawNormalizedWords(value: string): string[] {
  return normalizeFoodText(value)
    .replace(/'/g, ' ')
    .split(' ')
    .map((w) => w.trim())
    .filter(Boolean);
}

function extractSignificantTokens(value: string): string[] {
  return extractRawNormalizedWords(value)
    .map(singularizeFrenchWord)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

export function matchesIngredientName(candidateName: string, targetName: string): boolean {
  const normA = normalizeFoodText(candidateName);
  const normB = normalizeFoodText(targetName);
  if (!normA || !normB) return false;
  if (normA === normB) return true;

  const rawWordsA = extractRawNormalizedWords(candidateName);
  const rawWordsB = extractRawNormalizedWords(targetName);

  // Prevent derivative items ("huile d'olive", "farine de ble", "jus de pomme") from matching raw whole ingredients
  for (const deriv of DERIVATIVE_FORM_WORDS) {
    const inA = rawWordsA.includes(deriv);
    const inB = rawWordsB.includes(deriv);
    if (inA !== inB) return false;
  }

  const tokensA = extractSignificantTokens(candidateName);
  const tokensB = extractSignificantTokens(targetName);
  if (tokensA.length === 0 || tokensB.length === 0) return false;

  return tokensA.some((ta) => tokensB.some((tb) => ta === tb));
}

export function prioritizeActiveIngredients(
  products: Product[],
  options: { todayDateStr?: string; includeExpired?: boolean } = {}
): PrioritizedIngredient[] {
  const todayStr = options.todayDateStr ?? getTodayDateString();
  const includeExpired = options.includeExpired === true;

  const list: PrioritizedIngredient[] = [];
  for (const product of products) {
    if (product.status !== 'active' || product.quantity <= 0) continue;
    let daysRemaining: number;
    try {
      daysRemaining = calculateDaysRemaining(product.expirationDate, todayStr);
    } catch {
      continue;
    }

    const safety = assessProductSafety(product, todayStr);
    if (safety.hasIntegrityWarning) continue;

    if (daysRemaining < 0) {
      if (!includeExpired || !safety.canUseInRecipes) continue;
    }

    let urgencyTier: 1 | 2 | 3 | 4 = 4;
    let urgencyLabel = `Dans ${daysRemaining} jours`;

    if (daysRemaining < 0) {
      urgencyTier = 1;
      urgencyLabel = 'DDM dépassée (vérifié)';
    } else if (daysRemaining === 0) {
      urgencyTier = 1;
      urgencyLabel = "Expire aujourd'hui";
    } else if (daysRemaining === 1) {
      urgencyTier = 2;
      urgencyLabel = 'Expire demain';
    } else if (daysRemaining <= 3) {
      urgencyTier = 3;
      urgencyLabel = `Dans ${daysRemaining} jours`;
    }

    list.push({
      product,
      daysRemaining,
      urgencyTier,
      urgencyLabel,
    });
  }

  return list.sort((a, b) => {
    if (a.urgencyTier !== b.urgencyTier) return a.urgencyTier - b.urgencyTier;
    if (a.daysRemaining !== b.daysRemaining) return a.daysRemaining - b.daysRemaining;
    return a.product.name.localeCompare(b.product.name, 'fr');
  });
}

function corpusContainsTerms(corpus: string, terms: string[]): boolean {
  const padded = ` ${corpus.replace(/'/g, ' ')} `;
  for (const term of terms) {
    const normTerm = normalizeFoodText(term).replace(/'/g, ' ');
    if (!normTerm) continue;
    const escaped = normTerm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(^|\\s)${escaped}(s|x)?(\\s|$)`, 'i');
    if (regex.test(padded)) {
      return true;
    }
  }
  return false;
}

const PORK_TERMS = ALLERGY_SYNONYMS.porc;
const ALCOHOL_TERMS = ALLERGY_SYNONYMS.alcool;
const MEAT_AND_SEAFOOD_TERMS = [
  'viande', 'poulet', 'dinde', 'boeuf', 'veau', 'agneau', 'canard', 'saucisse', 'merguez',
  ...PORK_TERMS,
  ...ALLERGY_SYNONYMS.poisson,
  ...ALLERGY_SYNONYMS.crustaces,
  ...ALLERGY_SYNONYMS.mollusques,
  'gelatine',
];
const ANIMAL_BYPRODUCT_TERMS = [
  ...ALLERGY_SYNONYMS.lactose,
  ...ALLERGY_SYNONYMS.oeufs,
  'miel',
];

export function recipeContainsAllergy(
  recipe: Pick<Recipe, 'title' | 'description' | 'availableIngredients' | 'missingIngredients' | 'instructions'>,
  allergies: string[]
): boolean {
  if (!allergies || allergies.length === 0) return false;

  const corpus = normalizeFoodText(
    [
      recipe.title,
      recipe.description,
      ...recipe.availableIngredients.map((i) => `${i.name} ${i.unit ?? ''}`),
      ...recipe.missingIngredients.map((i) => `${i.name} ${i.unit ?? ''}`),
      ...recipe.instructions,
    ].join(' ')
  );

  for (const rawAllergy of allergies) {
    const normAllergy = normalizeFoodText(rawAllergy);
    if (!normAllergy) continue;
    // Custom multi-word allergies ("noix de cajou", "huile d'arachide") are
    // split into significant tokens so each part is scanned on its own.
    const tokens = extractSignificantTokens(rawAllergy);
    const expanded =
      ALLERGY_SYNONYMS[normAllergy] ??
      Array.from(
        new Set([
          normAllergy,
          singularizeFrenchWord(normAllergy),
          ...tokens,
          ...tokens.map(singularizeFrenchWord),
        ])
      );
    if (corpusContainsTerms(corpus, expanded)) {
      return true;
    }
  }

  return false;
}

export function recipeViolatesDiet(
  recipe: Pick<Recipe, 'title' | 'description' | 'availableIngredients' | 'missingIngredients' | 'instructions'>,
  diet: string
): boolean {
  const normDiet = normalizeFoodText(diet);
  if (!normDiet) return false;

  const corpus = normalizeFoodText(
    [
      recipe.title,
      recipe.description,
      ...recipe.availableIngredients.map((i) => i.name),
      ...recipe.missingIngredients.map((i) => i.name),
      ...recipe.instructions,
    ].join(' ')
  );

  if (normDiet.includes('vegan') || normDiet.includes('vegetalien')) {
    return corpusContainsTerms(corpus, [...MEAT_AND_SEAFOOD_TERMS, ...ANIMAL_BYPRODUCT_TERMS]);
  }
  if (normDiet.includes('vegetarien')) {
    return corpusContainsTerms(corpus, MEAT_AND_SEAFOOD_TERMS);
  }
  if (normDiet.includes('halal')) {
    return corpusContainsTerms(corpus, [...PORK_TERMS, ...ALCOHOL_TERMS, 'gelatine']);
  }
  if (normDiet.includes('sans porc')) {
    return corpusContainsTerms(corpus, PORK_TERMS);
  }

  return false;
}

export function productViolatesAllergyOrDiet(
  product: Pick<Product, 'name' | 'categoryId'>,
  allergies: string[],
  diet: string
): boolean {
  const asPseudoRecipe = {
    title: product.name,
    description: '',
    availableIngredients: [],
    missingIngredients: [],
    instructions: [],
  };
  if (recipeContainsAllergy(asPseudoRecipe, allergies)) return true;
  if (recipeViolatesDiet(asPseudoRecipe, diet)) return true;

  const normDiet = normalizeFoodText(diet);
  if (normDiet.includes('vegan') || normDiet.includes('vegetalien')) {
    if (product.categoryId === 'meat' || product.categoryId === 'seafood' || product.categoryId === 'dairy') {
      return true;
    }
  } else if (normDiet.includes('vegetarien')) {
    if (product.categoryId === 'meat' || product.categoryId === 'seafood') {
      return true;
    }
  }

  return false;
}

function clampPositiveNumber(val: unknown, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.round(num * 10) / 10;
}

function normalizeDifficulty(val: unknown): RecipeDifficulty {
  const s = typeof val === 'string' ? normalizeFoodText(val) : '';
  if (s.includes('difficile')) return 'Difficile';
  if (s.includes('moyen')) return 'Moyen';
  return 'Facile';
}

function inferImageTheme(title: string, cuisine: string, rawTheme?: unknown): RecipeImageTheme {
  const validThemes: RecipeImageTheme[] = ['gratin', 'tajine', 'saumon', 'omelette', 'bol_sucre'];
  if (typeof rawTheme === 'string' && validThemes.includes(rawTheme as RecipeImageTheme)) {
    return rawTheme as RecipeImageTheme;
  }
  const text = normalizeFoodText(`${title} ${cuisine}`);
  if (text.includes('tajine') || text.includes('maroc') || text.includes('couscous')) return 'tajine';
  if (text.includes('saumon') || text.includes('poisson') || text.includes('cabillaud')) return 'saumon';
  if (text.includes('omelette') || text.includes('oeuf') || text.includes('pain perdu') || text.includes('tartine')) return 'omelette';
  if (text.includes('yaourt') || text.includes('fraise') || text.includes('fruit') || text.includes('bol') || text.includes('dessert') || text.includes('smoothie')) return 'bol_sucre';
  return 'gratin';
}

function findMatchingInventoryItem(
  ingredientName: string,
  prioritized: PrioritizedIngredient[]
): PrioritizedIngredient | undefined {
  return prioritized.find((item) => matchesIngredientName(ingredientName, item.product.name));
}

function matchesPantryStaple(ingredientName: string, pantryStaples: string[]): boolean {
  if (!pantryStaples || pantryStaples.length === 0) return false;
  return pantryStaples.some((staple) => matchesIngredientName(ingredientName, staple));
}


// ---------------------------------------------------------------------------
// Recettes strictement limitées au stock réel
// ---------------------------------------------------------------------------

// Seuls ces assaisonnements mineurs peuvent apparaître en « à acheter ».
// Tout ingrédient principal absent du stock fait rejeter la recette.
const MINOR_MISSING_TERMS = [
  'sel', 'poivre', 'huile', 'vinaigre', 'epice', 'epices', 'cumin', 'paprika',
  'curcuma', 'cannelle', 'gingembre', 'piment', 'herbe', 'herbes', 'persil',
  'coriandre', 'menthe', 'basilic', 'thym', 'laurier', 'ail', 'moutarde',
  'sucre', 'miel', 'beurre', 'citron', 'jus de citron', 'sauce soja', 'harissa',
];

export function isMinorMissingIngredient(name: string): boolean {
  const norm = normalizeFoodText(name);
  return MINOR_MISSING_TERMS.some((term) => {
    const t = normalizeFoodText(term);
    return norm === t || norm.startsWith(`${t} `) || norm.includes(` ${t} `) || norm.endsWith(` ${t}`);
  });
}

// Ingrédients principaux : s'ils sont cités dans le titre, la description ou
// les étapes sans être dans le stock (ou le placard déclaré), la recette est
// fausse et rejetée.
const MAIN_FOOD_TERMS = [
  'saumon', 'thon', 'cabillaud', 'poisson', 'crevette', 'moule', 'sardine',
  'poulet', 'dinde', 'boeuf', 'veau', 'agneau', 'canard', 'porc', 'jambon',
  'saucisse', 'merguez', 'viande', 'oeuf', 'oeufs', 'omelette',
  'lait', 'yaourt', 'yogourt', 'fromage', 'creme', 'beurre', 'mozzarella',
  'gruyere', 'parmesan', 'ricotta', 'mascarpone',
  'pain', 'levain', 'brioche', 'pate', 'pates', 'riz', 'semoule', 'couscous',
  'farine', 'quinoa', 'boulgour', 'lentille', 'lentilles', 'pois chiche',
  'haricot', 'haricots', 'tofu',
  'tomate', 'courgette', 'aubergine', 'poivron', 'carotte', 'oignon',
  'pomme de terre', 'patate', 'brocoli', 'chou', 'epinard', 'epinards',
  'laitue', 'concombre', 'avocat', 'champignon', 'champignons',
  'fraise', 'fraises', 'pomme', 'banane', 'poire', 'orange', 'kiwi',
  'mangue', 'ananas', 'raisin', 'peche', 'abricot', 'melon', 'pasteque',
  'olive', 'olives', 'noix', 'amande', 'noisette', 'cacahuete',
  'chocolat', 'cafe',
];

export function recipeCitesAbsentMainIngredient(
  recipe: Pick<Recipe, 'title' | 'description' | 'availableIngredients' | 'missingIngredients' | 'instructions'>
): boolean {
  const allowedNames = [
    ...recipe.availableIngredients.map((i) => i.name),
    ...recipe.missingIngredients.map((i) => i.name),
  ];
  // Titre : correspondance stricte avec un produit ou un assaisonnement
  // déclaré. Description et étapes : un terme présent dans le nom d'un
  // ingrédient listé suffit (ex. « huile d'olive » en assaisonnement).
  const titleCorpus = normalizeFoodText(recipe.title);
  const bodyCorpus = normalizeFoodText(
    [recipe.description, ...recipe.instructions].join(' ')
  );
  for (const term of MAIN_FOOD_TERMS) {
    if (corpusContainsTerms(titleCorpus, [term])) {
      const covered = allowedNames.some((name) => matchesIngredientName(term, name));
      if (!covered) return true;
    }
    if (corpusContainsTerms(bodyCorpus, [term])) {
      const covered = allowedNames.some(
        (name) =>
          matchesIngredientName(term, name) ||
          corpusContainsTerms(normalizeFoodText(name), [term])
      );
      if (!covered) return true;
    }
  }
  return false;
}

export function lowStockRecipeMessage(eligibleCount: number): string | undefined {
  if (eligibleCount === 0) return undefined;
  if (eligibleCount <= 2) {
    return `Votre stock utilisable ne contient que ${eligibleCount} produit${eligibleCount > 1 ? 's' : ''} : voici des idées simples avec ce que vous avez, sans plat inventé. Ajoutez des produits pour de vraies recettes complètes.`;
  }
  return undefined;
}

export interface RawRecipeCandidate {
  id?: unknown;
  title?: unknown;
  description?: unknown;
  cuisine?: unknown;
  prepTimeMinutes?: unknown;
  cookTimeMinutes?: unknown;
  difficulty?: unknown;
  servings?: unknown;
  imageTheme?: unknown;
  availableIngredients?: Array<{ name?: unknown; quantity?: unknown; unit?: unknown }>;
  missingIngredients?: Array<{ name?: unknown; quantity?: unknown; unit?: unknown }>;
  instructions?: unknown[];
}

const UNSAFE_ADVICE_PATTERNS: RegExp[] = [
  /gout(er|ez|e)\s+(un\s+peu\s+)?(pour|avant\s+de)\s+(verifier|savoir|tester|voir\s+si)/i,
  /test(er|ez)\s+(au\s+gout|en\s+goutant)/i,
  /si\s+(l\s*odeur|l\s*aspect|cela|ca)\s+(semble|parait)\s+(bon|normal).*aucun\s+risque/i,
  /odeur\s+(et|ou)\s+(l\s*)?aspect\s+suffi(sen)?t/i,
  /(consommable|comestible|valable|encore\s+bon|sur)\s+(encore\s+)?\d+\s+jours?\s+apres/i,
  /\d+\s+jours?\s+(garanti|de\s+surplus|de\s+marge)\s+apres\s+(la\s+)?(date|dlc|ddm|peremption)/i,
  /ouvrir\s+(l\s*emballage|le\s+paquet)\s+(prolonge|allonge|augmente)/i,
];

export function recipeContainsUnsafeSafetyAdvice(
  recipe: Pick<
    Recipe,
    'title' | 'description' | 'availableIngredients' | 'missingIngredients' | 'instructions'
  >
): boolean {
  const norm = normalizeFoodText(
    [
      recipe.title,
      recipe.description,
      ...recipe.availableIngredients.map((i) => i.name),
      ...recipe.instructions,
    ].join(' ')
  );
  return UNSAFE_ADVICE_PATTERNS.some((pattern) => pattern.test(norm));
}

export function recipeUsesBlockedProduct(
  recipe: Pick<
    Recipe,
    'title' | 'description' | 'availableIngredients' | 'missingIngredients' | 'instructions'
  >,
  prioritized: PrioritizedIngredient[],
  blockedProducts: Product[]
): boolean {
  if (!blockedProducts || blockedProducts.length === 0) return false;

  for (const blocked of blockedProducts) {
    // If a safe product with matching name exists in prioritized, allow matching that safe item
    const hasSafeCounterpart = prioritized.some((safe) =>
      matchesIngredientName(blocked.name, safe.product.name)
    );
    if (hasSafeCounterpart) continue;

    const mentionedInIngredients = [
      ...recipe.availableIngredients,
      ...recipe.missingIngredients,
    ].some((ing) => matchesIngredientName(ing.name, blocked.name));
    if (mentionedInIngredients) return true;

    const textCorpus = normalizeFoodText(
      [recipe.title, recipe.description, ...recipe.instructions].join(' ')
    );
    const normBlocked = normalizeFoodText(blocked.name);
    if (normBlocked.length >= 4 && textCorpus.includes(normBlocked)) {
      return true;
    }
  }
  return false;
}

export function validateAndNormalizeRecipes(
  candidates: RawRecipeCandidate[],
  prioritized: PrioritizedIngredient[],
  prefs: RecipePreferences,
  options: { blockedProducts?: Product[]; todayDateStr?: string } = {}
): Recipe[] {
  const todayStr = options.todayDateStr ?? getTodayDateString();
  const safePrioritized = prioritized.filter(
    (item) => assessProductSafety(item.product, todayStr).canUseInRecipes
  );
  const blockedProducts = options.blockedProducts ?? [];
  const results: Recipe[] = [];
  const seenTitles = new Set<string>();

  for (let idx = 0; idx < candidates.length; idx++) {
    const raw = candidates[idx];
    if (!raw || typeof raw.title !== 'string' || !raw.title.trim()) continue;
    const title = raw.title.trim().slice(0, 120);
    const titleKey = normalizeFoodText(title);
    if (seenTitles.has(titleKey)) continue;

    const rawAvailable = Array.isArray(raw.availableIngredients) ? raw.availableIngredients : [];
    const rawMissing = Array.isArray(raw.missingIngredients) ? raw.missingIngredients : [];

    const availableMap = new Map<string, RecipeIngredient>();
    const missingMap = new Map<string, RecipeIngredient>();

    // Inspect both arrays against actual user inventory and declared pantry staples
    const combinedRaw = [...rawAvailable, ...rawMissing];
    for (const item of combinedRaw) {
      if (!item || typeof item.name !== 'string' || !item.name.trim()) continue;
      const cleanName = item.name.trim().slice(0, 80);
      const key = normalizeFoodText(cleanName);
      if (!key) continue;

      const matched = findMatchingInventoryItem(cleanName, safePrioritized);
      const qty = clampPositiveNumber(item.quantity, matched ? Math.min(matched.product.quantity, 1) : 1);
      const unit =
        typeof item.unit === 'string' && item.unit.trim()
          ? item.unit.trim().slice(0, 24)
          : matched?.product.unit ?? 'unité';

      if (matched) {
        const productKey = `product:${matched.product.id}`;
        if (!availableMap.has(productKey)) {
          availableMap.set(productKey, {
            // Nom exact du produit en stock, jamais un nom inventé.
            name: matched.product.name,
            quantity: qty,
            unit,
            productId: matched.product.id,
            daysRemaining: matched.daysRemaining,
            isUrgent: matched.daysRemaining <= 3,
          });
        }
        missingMap.delete(key);
        missingMap.delete(normalizeFoodText(matched.product.name));
      } else if (matchesPantryStaple(cleanName, prefs.pantryStaples)) {
        if (!availableMap.has(key)) {
          availableMap.set(key, {
            name: cleanName,
            quantity: qty,
            unit,
            isPantryStaple: true,
            isUrgent: false,
          });
        }
        missingMap.delete(key);
      } else if (!availableMap.has(key) && !missingMap.has(key)) {
        missingMap.set(key, {
          name: cleanName,
          quantity: qty,
          unit,
        });
      }
    }

    const availableIngredients = Array.from(availableMap.values());
    const missingIngredients = Array.from(missingMap.values());

    // Must use at least one real safe product from inventory when inventory is non-empty
    const usesRealInventory = availableIngredients.some((ing) => Boolean(ing.productId));
    if (safePrioritized.length > 0 && !usesRealInventory) continue;
    if (safePrioritized.length === 0) continue;

    // Strict : aucun ingrédient principal absent. Seuls des assaisonnements
    // mineurs peuvent être « à acheter », en nombre limité.
    if (missingIngredients.some((ing) => !isMinorMissingIngredient(ing.name))) continue;
    const realCount = availableIngredients.filter((ing) => ing.productId).length;
    if (missingIngredients.length > 3) continue;
    if (missingIngredients.length > Math.max(2, realCount + 1)) continue;

    const instructions = Array.isArray(raw.instructions)
      ? raw.instructions
          .filter((step): step is string => typeof step === 'string' && step.trim().length > 0)
          .map((s) => s.trim().slice(0, 400))
      : [];

    if (instructions.length === 0) continue;

    const cuisine =
      typeof raw.cuisine === 'string' && raw.cuisine.trim()
        ? raw.cuisine.trim().slice(0, 40)
        : prefs.cuisine !== 'all'
          ? prefs.cuisine
          : 'Méditerranéenne';

    const prepTimeMinutes = Math.max(2, Math.round(clampPositiveNumber(raw.prepTimeMinutes, 10)));
    const cookTimeMinutes = Math.max(0, Math.round(Number(raw.cookTimeMinutes ?? 15) || 0));
    const difficulty = normalizeDifficulty(raw.difficulty);
    const servings = Math.max(1, Math.min(12, Math.round(Number(raw.servings ?? prefs.servings) || prefs.servings)));

    const candidateRecipe: Recipe = {
      id:
        typeof raw.id === 'string' && raw.id.trim()
          ? raw.id.trim().slice(0, 64)
          : `rec_${idx + 1}_${titleKey.slice(0, 16).replace(/\s+/g, '_')}`,
      title,
      description:
        typeof raw.description === 'string' && raw.description.trim()
          ? raw.description.trim().slice(0, 240)
          : 'Recette anti-gaspi imaginée à partir de vos ingrédients prioritaires.',
      cuisine,
      prepTimeMinutes,
      cookTimeMinutes,
      difficulty,
      servings,
      imageTheme: inferImageTheme(title, cuisine, raw.imageTheme),
      productImages: availableIngredients
        .filter((ing) => ing.productId)
        .map((ing) => safePrioritized.find((item) => item.product.id === ing.productId))
        .filter((item) => item?.product.imageUrl)
        .slice(0, 3)
        .map((item) => ({
          productId: item!.product.id,
          name: item!.product.name,
          imageUrl: item!.product.imageUrl!,
        })),
      availableIngredients,
      missingIngredients,
      ingredientsToPrioritize: [],
      instructions,
      urgentItemsCount: 0,
      expirationPreventionScore: 0,
    };

    // Strict food safety, allergy, and dietary regime enforcement
    if (recipeCitesAbsentMainIngredient(candidateRecipe)) continue;
    if (recipeContainsUnsafeSafetyAdvice(candidateRecipe)) continue;
    if (recipeUsesBlockedProduct(candidateRecipe, safePrioritized, blockedProducts)) continue;
    if (recipeContainsAllergy(candidateRecipe, prefs.allergies)) continue;
    if (recipeViolatesDiet(candidateRecipe, prefs.diet)) continue;

    if (prefs.maxPrepMinutes !== null && prepTimeMinutes > prefs.maxPrepMinutes) {
      continue;
    }

    if (prefs.difficulty !== 'all' && difficulty !== prefs.difficulty) {
      continue;
    }

    // Deduplicate matched inventory product IDs for accurate urgent count & prevention score
    const matchedProductIds = new Set<string>();
    const prioritizeNames: string[] = [];
    let score = 0;

    for (const ing of availableIngredients) {
      if (!ing.productId || matchedProductIds.has(ing.productId)) continue;
      matchedProductIds.add(ing.productId);
      const item = safePrioritized.find((p) => p.product.id === ing.productId);
      if (!item) continue;

      if (item.daysRemaining <= 3) {
        prioritizeNames.push(item.product.name);
        if (item.daysRemaining <= 0) score += 4;
        else if (item.daysRemaining === 1) score += 3;
        else score += 2;
      } else {
        score += 1;
      }
    }

    candidateRecipe.ingredientsToPrioritize = prioritizeNames;
    candidateRecipe.urgentItemsCount = prioritizeNames.length;
    candidateRecipe.expirationPreventionScore = score;

    seenTitles.add(titleKey);
    results.push(candidateRecipe);
  }

  return results
    .sort((a, b) => {
      if (b.urgentItemsCount !== a.urgentItemsCount) {
        return b.urgentItemsCount - a.urgentItemsCount;
      }
      if (b.expirationPreventionScore !== a.expirationPreventionScore) {
        return b.expirationPreventionScore - a.expirationPreventionScore;
      }
      return a.missingIngredients.length - b.missingIngredients.length;
    })
    .slice(0, 5);
}

interface RecipeTemplate {
  id: string;
  title: string;
  description: string;
  cuisine: string;
  prepTimeMinutes: number;
  cookTimeMinutes: number;
  difficulty: RecipeDifficulty;
  imageTheme: RecipeImageTheme;
  keywords: string[];
  categories: string[];
  // A template is only generated when at least one matched item satisfies
  // one of these required keywords or categories.
  requiredKeywords: string[];
  requiredCategories: string[];
  staples: Array<{ name: string; quantity: number; unit: string }>;
  instructions: string[];
}

const FALLBACK_TEMPLATES: RecipeTemplate[] = [
  {
    id: 'tpl_poelee_saumon',
    title: 'Poêlée de saumon et légumes sautés',
    description:
      'Un plat équilibré et rapide qui sublime le poisson frais avec des légumes tendres et un filet de citron.',
    cuisine: 'Méditerranéenne',
    prepTimeMinutes: 10,
    cookTimeMinutes: 12,
    difficulty: 'Facile',
    imageTheme: 'saumon',
    keywords: ['saumon', 'poisson', 'cabillaud', 'thon', 'courgette', 'tomate', 'brocoli', 'citron'],
    categories: ['seafood', 'vegetables'],
    requiredKeywords: ['saumon', 'poisson', 'cabillaud', 'thon'],
    requiredCategories: ['seafood'],
    staples: [
      { name: "Huile d'olive", quantity: 1, unit: 'c. à soupe' },
      { name: 'Citron', quantity: 0.5, unit: 'pièce' },
      { name: 'Sel', quantity: 1, unit: 'pincée' },
    ],
    instructions: [
      'Lavez et taillez les légumes disponibles en morceaux réguliers.',
      "Faites chauffer une poêle avec l'huile d'olive à feu moyen et saisissez le poisson 4 minutes côté peau.",
      'Ajoutez les légumes dans la poêle et poursuivez la cuisson 6 à 8 minutes en remuant doucement.',
      'Assaisonnez en fin de cuisson, arrosez de jus de citron et servez bien chaud.',
    ],
  },
  {
    id: 'tpl_gratin_legumes',
    title: 'Gratin fondant de légumes et fromage',
    description:
      'Un gratin doré au four parfait pour utiliser vos légumes, produits laitiers ou œufs avant expiration.',
    cuisine: 'Méditerranéenne',
    prepTimeMinutes: 15,
    cookTimeMinutes: 25,
    difficulty: 'Facile',
    imageTheme: 'gratin',
    keywords: ['courgette', 'tomate', 'fromage', 'lait', 'creme', 'oeuf', 'pates', 'aubergine', 'poivron'],
    categories: ['vegetables', 'dairy', 'pantry_dry'],
    requiredKeywords: ['courgette', 'tomate', 'aubergine', 'poivron'],
    requiredCategories: ['vegetables'],
    staples: [
      { name: "Huile d'olive", quantity: 1, unit: 'c. à soupe' },
      { name: 'Herbes de Provence', quantity: 1, unit: 'c. à café' },
      { name: 'Sel', quantity: 1, unit: 'pincée' },
    ],
    instructions: [
      'Préchauffez le four à 190 °C et huilez légèrement un plat à gratin.',
      'Coupez les légumes en fines rondelles et disposez-les en couches régulières.',
      'Mélangez les produits laitiers (lait, crème, yaourt ou fromage) avec les herbes et versez sur les légumes.',
      'Enfournez 25 minutes jusqu’à obtenir une croûte bien dorée et servez chaud.',
    ],
  },
  {
    id: 'tpl_poelee_legumes_herbes',
    title: 'Poêlée méditerranéenne de légumes et herbes',
    description:
      'Une poêlée végétale colorée et parfumée aux herbes pour cuisiner vos légumes et féculents sans allergène.',
    cuisine: 'Méditerranéenne',
    prepTimeMinutes: 10,
    cookTimeMinutes: 15,
    difficulty: 'Facile',
    imageTheme: 'gratin',
    keywords: ['courgette', 'tomate', 'aubergine', 'poivron', 'carotte', 'oignon', 'riz', 'pomme de terre'],
    categories: ['vegetables', 'canned', 'pantry_dry'],
    requiredKeywords: ['courgette', 'tomate', 'aubergine', 'poivron', 'carotte'],
    requiredCategories: ['vegetables'],
    staples: [
      { name: "Huile d'olive", quantity: 1, unit: 'c. à soupe' },
      { name: 'Herbes de Provence', quantity: 1, unit: 'c. à café' },
      { name: 'Sel', quantity: 1, unit: 'pincée' },
    ],
    instructions: [
      'Lavez et coupez les légumes en dés de taille homogène.',
      "Faites chauffer l'huile d'olive dans une grande poêle et saisissez les légumes 12 à 15 minutes à feu moyen.",
      'Ajoutez les herbes de Provence, salez, poivrez et servez bien chaud.',
    ],
  },
  {
    id: 'tpl_tajine_marocain',
    title: 'Tajine express parfumé aux épices',
    description:
      'Un mijoté chaleureux aux saveurs marocaines idéal pour valoriser légumes, légumineuses ou protéines.',
    cuisine: 'Marocaine',
    prepTimeMinutes: 15,
    cookTimeMinutes: 25,
    difficulty: 'Moyen',
    imageTheme: 'tajine',
    keywords: ['carotte', 'courgette', 'tomate', 'poulet', 'viande', 'boeuf', 'pois chiche', 'olive', 'oignon'],
    categories: ['vegetables', 'meat', 'canned', 'pantry_dry'],
    requiredKeywords: ['carotte', 'courgette', 'tomate', 'poulet', 'viande', 'boeuf', 'pois chiche'],
    requiredCategories: ['vegetables', 'meat'],
    staples: [
      { name: 'Épices (cumin, paprika)', quantity: 1, unit: 'c. à café' },
      { name: "Huile d'olive", quantity: 2, unit: 'c. à soupe' },
      { name: 'Sel', quantity: 1, unit: 'pincée' },
    ],
    instructions: [
      'Émincez les légumes disponibles et taillez les autres ingrédients en morceaux moyens.',
      "Faites revenir l'oignon et les épices dans l'huile d'olive pendant 3 minutes à feu doux.",
      'Ajoutez vos ingrédients du réfrigérateur et du placard avec un demi-verre d’eau, puis couvrez.',
      'Laissez mijoter 20 à 25 minutes jusqu’à ce que les légumes soient fondants.',
    ],
  },
  {
    id: 'tpl_tartine_omelette',
    title: 'Tartines dorées & omelette du placard',
    description:
      'Une assiette généreuse et rapide associant pain croustillant, œufs ou fromage et garnitures fraîches.',
    cuisine: 'Internationale',
    prepTimeMinutes: 8,
    cookTimeMinutes: 8,
    difficulty: 'Facile',
    imageTheme: 'omelette',
    keywords: ['pain', 'levain', 'oeuf', 'fromage', 'lait', 'tomate', 'avocat', 'jambon'],
    categories: ['bakery', 'dairy', 'vegetables'],
    requiredKeywords: ['pain', 'levain', 'oeuf'],
    requiredCategories: ['bakery'],
    staples: [
      { name: 'Beurre', quantity: 10, unit: 'g' },
      { name: 'Sel', quantity: 1, unit: 'pincée' },
    ],
    instructions: [
      'Tranchez le pain et faites-le dorer légèrement au grille-pain ou à la poêle.',
      'Battez les œufs avec une cuillère de lait ou de fromage si disponible et assaisonnez.',
      'Faites cuire l’omelette 3 minutes à feu doux en ajoutant les garnitures fraîches coupées en dés.',
      'Servez l’omelette baveuse sur ou à côté des tartines grillées.',
    ],
  },
  {
    id: 'tpl_bol_yaourt_fruits',
    title: 'Bol fraîcheur yaourt et fruits de saison',
    description:
      'Un petit-déjeuner ou dessert léger et anti-gaspi mettant à l’honneur fruits frais et produits laitiers.',
    cuisine: 'Internationale',
    prepTimeMinutes: 5,
    cookTimeMinutes: 0,
    difficulty: 'Facile',
    imageTheme: 'bol_sucre',
    keywords: ['fraise', 'pomme', 'banane', 'poire', 'yaourt', 'lait', 'pain', 'miel', 'flocon'],
    categories: ['fruits', 'dairy', 'bakery'],
    requiredKeywords: ['yaourt', 'fromage blanc'],
    requiredCategories: [],
    staples: [
      { name: 'Miel', quantity: 1, unit: 'c. à soupe' },
    ],
    instructions: [
      'Lavez soigneusement les fruits frais et coupez-les en morceaux ou lamelles.',
      'Versez le yaourt ou le fromage blanc dans un bol et lissez-le à la cuillère.',
      'Disposez les fruits par-dessus puis ajoutez du pain grillé en dés ou des flocons pour le croquant.',
      'Terminez par un filet de miel et dégustez immédiatement.',
    ],
  },
  {
    id: 'tpl_salade_fruits_frais',
    title: 'Salade fraîcheur de fruits de saison',
    description:
      'Un dessert vitaminé, 100 % végétal et sans cuisson pour sauver vos fruits mûrs rapidement.',
    cuisine: 'Internationale',
    prepTimeMinutes: 6,
    cookTimeMinutes: 0,
    difficulty: 'Facile',
    imageTheme: 'bol_sucre',
    keywords: ['fraise', 'pomme', 'banane', 'poire', 'orange', 'kiwi', 'mangue', 'citron'],
    categories: ['fruits'],
    requiredKeywords: ['fraise', 'pomme', 'banane', 'poire', 'orange', 'kiwi', 'mangue'],
    requiredCategories: ['fruits'],
    staples: [
      { name: 'Jus de citron', quantity: 1, unit: 'c. à soupe' },
      { name: 'Menthe fraîche', quantity: 4, unit: 'feuilles' },
    ],
    instructions: [
      'Rincez et découpez les fruits frais en morceaux réguliers dans un saladier.',
      'Arrosez avec un trait de jus de citron pour préserver la fraîcheur et les couleurs.',
      'Parsemez de menthe ciselée et dégustez bien frais.',
    ],
  },
];

function resolveTodayForPrioritized(
  prioritized: PrioritizedIngredient[],
  explicitToday?: string
): string {
  if (explicitToday) return explicitToday;
  const sample = prioritized.find((item) => Number.isFinite(item.daysRemaining));
  if (sample) {
    try {
      return addDaysToDateString(sample.product.expirationDate, -sample.daysRemaining);
    } catch {
      return getTodayDateString();
    }
  }
  return getTodayDateString();
}

const RAW_ANIMAL_TERMS = [
  'viande', 'poulet', 'dinde', 'boeuf', 'veau', 'agneau', 'canard', 'porc',
  'saucisse', 'merguez', 'oeuf', 'oeufs',
  ...ALLERGY_SYNONYMS.poisson,
  ...ALLERGY_SYNONYMS.crustaces,
  ...ALLERGY_SYNONYMS.mollusques,
];

function isRawAnimalProduct(product: Pick<Product, 'name' | 'categoryId'>): boolean {
  if (product.categoryId === 'meat' || product.categoryId === 'seafood') return true;
  return corpusContainsTerms(normalizeFoodText(product.name), RAW_ANIMAL_TERMS);
}


function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} et ${names[names.length - 1]}`;
}

// Titre, description et étapes construits uniquement à partir des produits
// réellement sélectionnés dans le stock, jamais un plat modèle fixe.
function buildTemplateText(
  tpl: RecipeTemplate,
  selected: PrioritizedIngredient[]
): { title: string; description: string; instructions: string[] } {
  const names = selected.map((i) => i.product.name);
  const lower = names.map((n) => n.toLowerCase());
  const list = joinNames(lower);
  const main = lower[0];
  switch (tpl.id) {
    case 'tpl_poelee_saumon':
      return {
        title: `Poêlée de ${list}`,
        description: `Préparation à la poêle avec vos produits en stock : ${list}.`,
        instructions: [
          `Préparez ${list} : rincez ce qui doit l'être et coupez en morceaux réguliers.`,
          "Faites chauffer une poêle avec l'huile d'olive à feu moyen.",
          `Cuisez ${main} jusqu'à cuisson complète à cœur, puis ajoutez le reste et poursuivez quelques minutes.`,
          'Salez, poivrez, ajoutez le citron si vous en avez, et servez bien chaud.',
        ],
      };
    case 'tpl_gratin_legumes':
      return {
        title: `Gratin de ${list}`,
        description: `Gratin au four avec vos produits en stock : ${list}.`,
        instructions: [
          'Préchauffez le four à 190 °C et huilez légèrement un plat.',
          `Coupez ${list} en morceaux et disposez-les dans le plat.`,
          'Ajoutez les herbes de Provence, salez et poivrez.',
          'Enfournez environ 25 minutes, jusqu’à ce que tout soit tendre et doré.',
        ],
      };
    case 'tpl_tajine_marocain':
      return {
        title: `Mijoté épicé de ${list}`,
        description: `Mijoté aux épices avec vos produits en stock : ${list}.`,
        instructions: [
          `Coupez ${list} en morceaux moyens.`,
          "Faites revenir le tout dans l'huile d'olive avec les épices pendant 3 minutes à feu doux.",
          'Ajoutez un demi-verre d’eau, couvrez et laissez mijoter 20 à 25 minutes.',
          'Vérifiez la cuisson complète à cœur, salez et servez chaud.',
        ],
      };
    case 'tpl_tartine_omelette':
      return {
        title: `Assiette de ${list}`,
        description: `Préparation rapide avec vos produits en stock : ${list}.`,
        instructions: [
          `Préparez ${list}.`,
          'Faites dorer ou cuire à la poêle avec le beurre, à feu doux, jusqu’à cuisson complète pour les produits qui l’exigent.',
          'Salez, poivrez et servez aussitôt.',
        ],
      };
    case 'tpl_bol_yaourt_fruits':
      return {
        title: `Bol de ${list}`,
        description: `Bol frais avec vos produits en stock : ${list}.`,
        instructions: [
          `Lavez et coupez ${list} en morceaux si nécessaire.`,
          'Disposez le tout dans un bol, ajoutez le miel si vous en avez.',
          'Dégustez immédiatement.',
        ],
      };
    case 'tpl_salade_fruits_frais':
      return {
        title: `Salade de ${list}`,
        description: `Dessert frais sans cuisson avec vos produits en stock : ${list}.`,
        instructions: [
          `Rincez et coupez ${list} en morceaux réguliers.`,
          'Ajoutez le jus de citron et la menthe si vous en avez.',
          'Dégustez bien frais.',
        ],
      };
    default:
      return {
        title: `Poêlée de ${list}`,
        description: `Poêlée avec vos produits en stock : ${list}.`,
        instructions: [
          `Lavez et coupez ${list} en morceaux homogènes.`,
          "Faites cuire à la poêle dans l'huile d'olive 12 à 15 minutes à feu moyen, jusqu'à cuisson complète à cœur si nécessaire.",
          'Ajoutez les herbes de Provence, salez, poivrez et servez bien chaud.',
        ],
      };
  }
}

export function generateFallbackRecipes(
  prioritized: PrioritizedIngredient[],
  prefs: RecipePreferences,
  todayDateStr?: string
): Recipe[] {
  const effectiveToday = resolveTodayForPrioritized(prioritized, todayDateStr);
  const safePrioritized = prioritized.filter(
    (item) =>
      assessProductSafety(item.product, effectiveToday).canUseInRecipes &&
      !productViolatesAllergyOrDiet(item.product, prefs.allergies, prefs.diet)
  );
  if (safePrioritized.length === 0) return [];

  if (safePrioritized.length <= 2) {
    const names = safePrioritized.map((i) => i.product.name);
    const needsCooking = safePrioritized.some((i) => isRawAnimalProduct(i.product));
    const simple: RawRecipeCandidate[] = [
      {
        id: 'tpl_idee_simple_stock',
        title: `Idée simple avec ${joinNames(names.map((n) => n.toLowerCase()))}`,
        description: `Avec seulement ${joinNames(names)} en stock utilisable, voici une préparation simple, sans ingrédient inventé.`,
        cuisine: prefs.cuisine !== 'all' ? prefs.cuisine : 'Internationale',
        prepTimeMinutes: 5,
        cookTimeMinutes: needsCooking ? 15 : 0,
        difficulty: 'Facile',
        servings: prefs.servings,
        imageTheme: safePrioritized[0].product.categoryId === 'fruits' ? 'bol_sucre' : 'gratin',
        availableIngredients: safePrioritized.map((item) => ({
          name: item.product.name,
          quantity: Math.max(0.1, Math.min(item.product.quantity, prefs.servings)),
          unit: item.product.unit,
        })),
        missingIngredients: [],
        instructions: needsCooking
          ? [
              `Préparez ${joinNames(names)}.`,
              'Cuisez à la poêle ou au four jusqu’à cuisson complète à cœur, sans partie rosée ni translucide.',
              'Assaisonnez avec ce que vous avez sous la main et servez aussitôt.',
            ]
          : [
              `Rincez et préparez ${joinNames(names)}.`,
              'Dégustez tel quel ou assemblez simplement dans une assiette.',
              'Ajoutez un produit de plus à votre stock pour une vraie recette complète.',
            ],
      },
    ];
    return validateAndNormalizeRecipes(simple, safePrioritized, prefs, {
      todayDateStr: effectiveToday,
    });
  }

  const candidates: RawRecipeCandidate[] = [];

  for (const tpl of FALLBACK_TEMPLATES) {
    // Respect cuisine filter when set unless we need fallback breadth
    if (prefs.cuisine !== 'all' && tpl.cuisine !== prefs.cuisine && candidates.length >= 2) {
      continue;
    }

    const matchedItems: PrioritizedIngredient[] = [];
    for (const item of safePrioritized) {
      const normName = normalizeFoodText(item.product.name);
      const matchesKeyword = tpl.keywords.some((kw) => normName.includes(normalizeFoodText(kw)));
      if (matchesKeyword) {
        matchedItems.push(item);
      }
    }

    // Never force unrelated products into a template: it is only generated
    // when a required ingredient or category is actually present.
    const hasRequired = matchedItems.some((item) => {
      const normName = normalizeFoodText(item.product.name);
      return (
        tpl.requiredCategories.includes(item.product.categoryId) ||
        tpl.requiredKeywords.some((kw) => normName.includes(normalizeFoodText(kw)))
      );
    });
    if (!hasRequired) continue;

    // Raw meat, fish and eggs never go into a no-cook template.
    const eligibleItems =
      tpl.cookTimeMinutes === 0
        ? matchedItems.filter((item) => !isRawAnimalProduct(item.product))
        : matchedItems;
    if (eligibleItems.length === 0) continue;
    const selectedFromInventory = eligibleItems.slice(0, 5);

    const availableIngredients = selectedFromInventory.map((item) => ({
      name: item.product.name,
      quantity: Math.max(0.1, Math.min(item.product.quantity, prefs.servings)),
      unit: item.product.unit,
    }));

    const missingIngredients = tpl.staples.filter(
      (st) => !selectedFromInventory.some((inv) => matchesIngredientName(st.name, inv.product.name))
    );

    const text = buildTemplateText(tpl, selectedFromInventory);
    candidates.push({
      id: tpl.id,
      title: text.title,
      description: text.description,
      cuisine: prefs.cuisine !== 'all' ? prefs.cuisine : tpl.cuisine,
      prepTimeMinutes: tpl.prepTimeMinutes,
      cookTimeMinutes: tpl.cookTimeMinutes,
      difficulty: tpl.difficulty,
      servings: prefs.servings,
      imageTheme: tpl.imageTheme,
      availableIngredients,
      missingIngredients,
      instructions: text.instructions,
    });
  }

  const validated = validateAndNormalizeRecipes(candidates, safePrioritized, prefs, {
    todayDateStr: effectiveToday,
  });

  // If filters (like diet/allergies/cuisine/difficulty/maxPrep) left < 3 recipes, synthesize adaptive express bowls from safe items
  const topItemsForAdaptive = safePrioritized.slice(0, 4);
  const hasRawAnimal = topItemsForAdaptive.some((item) =>
    isRawAnimalProduct(item.product)
  );
  const adaptiveTemplates: Array<{
    id: string;
    title: string;
    instructions: string[];
    imageTheme: RecipeImageTheme;
    cooked: boolean;
  }> = [
    {
      id: 'tpl_express_antigaspi',
      cooked: false,
      title: `Assiette anti-gaspi aux ${safePrioritized[0].product.name.toLowerCase()}`,
      imageTheme: safePrioritized[0].product.categoryId === 'fruits' ? 'bol_sucre' : 'gratin',
      instructions: [
        `Préparez en priorité ${safePrioritized.slice(0, 4).map((i) => i.product.name).join(', ')}.`,
        'Découpez ou assemblez les ingrédients selon leur texture, avec une cuisson douce à la poêle si nécessaire.',
        'Assaisonnez selon votre goût et servez immédiatement pour éviter tout gaspillage.',
      ],
    },
    {
      id: 'tpl_express_mijote_doux',
      cooked: true,
      title: `Poêlée express aux ${safePrioritized[0].product.name.toLowerCase()}`,
      imageTheme: 'tajine',
      instructions: [
        'Coupez vos ingrédients prioritaires en morceaux réguliers.',
        "Faites cuire à la poêle avec un filet d'huile d'olive et vos épices préférées, jusqu'à cuisson complète à cœur (aucune partie rosée ni translucide).",
        'Servez aussitôt bien chaud.',
      ],
    },
    {
      id: 'tpl_express_assiette_composee',
      cooked: false,
      title: `Bol composé zéro gaspi (${safePrioritized.slice(0, 2).map((i) => i.product.name.toLowerCase()).join(' & ')})`,
      imageTheme: 'bol_sucre',
      instructions: [
        'Rincez et préparez les ingrédients frais sélectionnés.',
        'Disposez-les harmonieusement dans un grand bol avec un assaisonnement simple.',
        'Dégustez sans attendre.',
      ],
    },
  ];

  if (validated.length < 3) {
    const topItems = topItemsForAdaptive;
    // Raw meat, fish or eggs: only the thoroughly cooked template may run.
    const usableAdaptive = hasRawAnimal
      ? adaptiveTemplates.filter((ad) => ad.cooked)
      : adaptiveTemplates;
    const adaptiveCandidates: RawRecipeCandidate[] = usableAdaptive.map((ad) => ({
      id: ad.id,
      title: ad.title,
      description: `Une préparation rapide imaginée autour de vos ${topItems.length} produits prioritaires compatibles.`,
      cuisine: prefs.cuisine !== 'all' ? prefs.cuisine : 'Internationale',
      prepTimeMinutes: Math.min(10, prefs.maxPrepMinutes ?? 10),
      cookTimeMinutes: ad.cooked ? 20 : 10,
      difficulty: prefs.difficulty !== 'all' ? prefs.difficulty : 'Facile',
      servings: prefs.servings,
      imageTheme: ad.imageTheme,
      availableIngredients: topItems.map((item) => ({
        name: item.product.name,
        quantity: Math.max(0.1, Math.min(item.product.quantity, prefs.servings)),
        unit: item.product.unit,
      })),
      missingIngredients: [
        { name: "Huile d'olive", quantity: 1, unit: 'c. à soupe' },
        { name: 'Sel', quantity: 1, unit: 'pincée' },
      ],
      instructions: ad.instructions,
    }));

    const extra = validateAndNormalizeRecipes(adaptiveCandidates, safePrioritized, prefs, {
      todayDateStr: effectiveToday,
    });
    const existingIds = new Set(validated.map((r) => r.id));
    for (const r of extra) {
      if (!existingIds.has(r.id)) {
        validated.push(r);
        existingIds.add(r.id);
      }
    }
  }

  return validated.slice(0, 5);
}

export function scaleIngredientQuantity(
  baseQuantity: number,
  baseServings: number,
  targetServings: number
): number {
  if (baseServings <= 0 || targetServings <= 0) return baseQuantity;
  const scaled = (baseQuantity * targetServings) / baseServings;
  return Math.max(0.1, Math.round(scaled * 10) / 10);
}

export function computeInventoryAfterPreparation(
  products: Product[],
  selections: IngredientConsumptionSelection[],
  nowIso: string = new Date().toISOString()
): {
  updatedProducts: Product[];
  changedProducts: Product[];
} {
  const selectionMap = new Map<string, IngredientConsumptionSelection>();
  for (const sel of selections) {
    if (
      sel.selected &&
      typeof sel.productId === 'string' &&
      sel.productId.length > 0 &&
      Number.isFinite(sel.consumedQuantity) &&
      sel.consumedQuantity > 0
    ) {
      selectionMap.set(sel.productId, sel);
    }
  }

  const changedProducts: Product[] = [];
  const updatedProducts = products.map((product) => {
    const sel = selectionMap.get(product.id);
    if (!sel || product.status !== 'active' || product.quantity <= 0) return product;

    const remaining = Math.max(
      0,
      Math.round((product.quantity - sel.consumedQuantity) * 100) / 100
    );
    const isDepleted = remaining <= 0;

    const nextProduct: Product = {
      ...product,
      quantity: isDepleted ? 0 : remaining,
      status: isDepleted ? 'consumed' : 'active',
      updatedAt: nowIso,
    };
    changedProducts.push(nextProduct);
    return nextProduct;
  });

  return { updatedProducts, changedProducts };
}

export function buildInitialConsumptionSelections(recipe: Recipe): IngredientConsumptionSelection[] {
  const seen = new Set<string>();
  const selections: IngredientConsumptionSelection[] = [];

  for (const ing of recipe.availableIngredients) {
    if (!ing.productId || seen.has(ing.productId)) continue;
    seen.add(ing.productId);
    selections.push({
      productId: ing.productId,
      selected: true,
      consumedQuantity: ing.quantity > 0 ? ing.quantity : 1,
    });
  }
  return selections;
}
