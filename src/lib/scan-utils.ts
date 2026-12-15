import type { CategoryId, ExpirationType } from '../types/freshy.ts';

export interface ExtractedExpiration {
  date: string; // YYYY-MM-DD
  expirationType: ExpirationType;
  rawText: string;
  precision: 'day' | 'month';
}

export interface OpenFoodFactsProductInfo {
  barcode: string;
  name?: string;
  brand?: string;
  categoryId: CategoryId;
  imageUrl?: string;
  quantity?: string;
}

const BARCODE_LENGTHS = new Set([8, 12, 13]);

export function normalizeBarcode(value: string): string {
  return value.replace(/[\s-]/g, '').trim();
}

/**
 * Valide un EAN-8, un UPC-A (12 chiffres) ou un EAN-13, clé de contrôle incluse.
 * Pour l'UPC-A et l'EAN-13, la pondération part de la droite : le chiffre
 * juste avant la clé est multiplié par 3. Pour l'EAN-8, le premier chiffre
 * est multiplié par 3, ce qui revient à la même règle depuis la droite.
 */
export function isValidBarcode(value: string): boolean {
  const code = normalizeBarcode(value);
  if (!/^\d+$/.test(code) || !BARCODE_LENGTHS.has(code.length)) return false;
  const digits = code.split('').map(Number);
  const check = digits[digits.length - 1];
  let sum = 0;
  for (let i = digits.length - 2, position = 0; i >= 0; i -= 1, position += 1) {
    sum += digits[i] * (position % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10 === check;
}

function stripAccents(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

function normalizeOcrText(value: string): string {
  return stripAccents(value)
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Corrige les confusions OCR fréquentes uniquement à l'intérieur des suites
 * qui ressemblent à des dates, pour ne pas abîmer le reste du texte.
 */
function fixOcrDigits(value: string): string {
  // Uniquement les suites séparées par / . ou -, pour ne jamais transformer
  // une lettre d'un mot, par exemple le l de avril, en chiffre.
  return value.replace(
    /\b[0-9oOIl|SsB]{1,4}(?:\s*[/.\-]\s*[0-9oOIl|SsB]{1,4}){1,2}\b/g,
    (chunk) =>
      chunk
        .replace(/[oO]/g, '0')
        .replace(/[Il|]/g, '1')
        .replace(/S/g, '5')
        .replace(/B/g, '8')
  );
}

const DLC_PHRASES = [
  'a consommer jusqu',
  'consommer jusqu',
  'date limite de consommation',
  'dlc',
  'use by',
  'use-by',
  'expires on',
  'expiration date',
  'exp date',
];

const DDM_PHRASES = [
  'a consommer de preference avant',
  'de preference avant',
  'date de durabilite minimale',
  'ddm',
  'dluo',
  'best before',
  'best-before',
  'a consommer avant fin',
];

export function detectExpirationType(text: string): ExpirationType {
  const normalized = normalizeOcrText(text);
  const dlcIndex = firstPhraseIndex(normalized, DLC_PHRASES);
  const ddmIndex = firstPhraseIndex(normalized, DDM_PHRASES);
  if (dlcIndex === -1 && ddmIndex === -1) return 'unknown';
  if (ddmIndex === -1) return 'use_by';
  if (dlcIndex === -1) return 'best_before';
  return dlcIndex <= ddmIndex ? 'use_by' : 'best_before';
}

function firstPhraseIndex(text: string, phrases: string[]): number {
  let best = -1;
  for (const phrase of phrases) {
    const index = text.indexOf(phrase);
    if (index !== -1 && (best === -1 || index < best)) best = index;
  }
  return best;
}

const MONTHS: Record<string, number> = {
  janv: 1, janvier: 1, jan: 1, january: 1,
  fevr: 2, fevrier: 2, fev: 2, feb: 2, february: 2,
  mars: 3, mar: 3, march: 3,
  avr: 4, avril: 4, apr: 4, april: 4,
  mai: 5, may: 5,
  juin: 6, jun: 6, june: 6,
  juil: 7, juillet: 7, jul: 7, july: 7,
  aout: 8, aou: 8, aug: 8, august: 8,
  sept: 9, septembre: 9, sep: 9, september: 9,
  oct: 10, octobre: 10, october: 10,
  nov: 11, novembre: 11, november: 11,
  dec: 12, decembre: 12, december: 12,
};

function toIsoDate(year: number, month: number, day: number): string | null {
  if (year < 2020 || year > 2045 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function expandYear(rawYear: string): number {
  const year = Number(rawYear);
  return rawYear.length === 2 ? 2000 + year : year;
}

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

interface DateCandidate {
  date: string;
  rawText: string;
  index: number;
  precision: 'day' | 'month';
}

function collectDateCandidates(text: string): DateCandidate[] {
  const candidates: DateCandidate[] = [];
  const seen = new Set<string>();

  const push = (
    iso: string | null,
    rawText: string,
    index: number,
    precision: 'day' | 'month'
  ) => {
    if (!iso) return;
    const key = `${iso}-${index}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ date: iso, rawText: rawText.trim(), index, precision });
  };

  // JJ/MM/AAAA, JJ-MM-AA, JJ.MM.AAAA, avec espaces OCR éventuels.
  const dayFirst = /\b(\d{1,2})\s*[/.\-]\s*(\d{1,2})\s*[/.\-]\s*(\d{2,4})\b/g;
  for (const match of text.matchAll(dayFirst)) {
    const [, day, month, year] = match;
    push(
      toIsoDate(expandYear(year), Number(month), Number(day)),
      match[0],
      match.index ?? 0,
      'day'
    );
  }

  // AAAA-MM-JJ
  const yearFirst = /\b(\d{4})\s*[/.\-]\s*(\d{1,2})\s*[/.\-]\s*(\d{1,2})\b/g;
  for (const match of text.matchAll(yearFirst)) {
    const [, year, month, day] = match;
    push(toIsoDate(Number(year), Number(month), Number(day)), match[0], match.index ?? 0, 'day');
  }

  // 12 mars 2027, 12 mar 27, march 12 2027
  const monthNames = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
  const dayMonthName = new RegExp(
    `\\b(\\d{1,2})(?:er)?\\s+(${monthNames})\\.?\\s+(\\d{2,4})\\b`,
    'g'
  );
  for (const match of text.matchAll(dayMonthName)) {
    const [, day, monthName, year] = match;
    push(
      toIsoDate(expandYear(year), MONTHS[monthName], Number(day)),
      match[0],
      match.index ?? 0,
      'day'
    );
  }
  const monthNameDay = new RegExp(
    `\\b(${monthNames})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{2,4})\\b`,
    'g'
  );
  for (const match of text.matchAll(monthNameDay)) {
    const [, monthName, day, year] = match;
    push(
      toIsoDate(expandYear(year), MONTHS[monthName], Number(day)),
      match[0],
      match.index ?? 0,
      'day'
    );
  }

  // MM/AAAA ou MM-AA : fréquent sur les DDM, on retient la fin du mois.
  const monthYear = /\b(0?[1-9]|1[0-2])\s*[/.\-]\s*(\d{2,4})\b/g;
  for (const match of text.matchAll(monthYear)) {
    const [, month, year] = match;
    const fullYear = expandYear(year);
    const monthNumber = Number(month);
    // Évite de relire le début d'une date complète déjà captée.
    const before = text.slice(Math.max(0, (match.index ?? 0) - 5), match.index ?? 0);
    if (/\d\s*[/.\-]\s*$/.test(before)) continue;
    const covered = candidates.some(
      (candidate) =>
        Math.abs(candidate.index - (match.index ?? 0)) <= 3 && candidate.precision === 'day'
    );
    if (covered) continue;
    push(
      toIsoDate(fullYear, monthNumber, lastDayOfMonth(fullYear, monthNumber)),
      match[0],
      match.index ?? 0,
      'month'
    );
  }

  return candidates.sort((a, b) => a.index - b.index);
}

/**
 * Extrait la date de péremption la plus plausible d'un texte OCR.
 * Priorité : la date la plus proche d'une mention DLC ou DDM, sinon la
 * première date complète, sinon une date au mois près.
 */
export function extractExpirationFromText(text: string): ExtractedExpiration | null {
  if (!text.trim()) return null;
  const prepared = fixOcrDigits(normalizeOcrText(text));
  const candidates = collectDateCandidates(prepared);
  if (candidates.length === 0) return null;

  const dlcIndex = firstPhraseIndex(prepared, DLC_PHRASES);
  const ddmIndex = firstPhraseIndex(prepared, DDM_PHRASES);
  const keywordIndex =
    dlcIndex === -1 ? ddmIndex : ddmIndex === -1 ? dlcIndex : Math.min(dlcIndex, ddmIndex);

  let chosen: DateCandidate;
  if (keywordIndex !== -1) {
    const score = (candidate: DateCandidate) =>
      candidate.index >= keywordIndex
        ? candidate.index - keywordIndex
        : 1000 + (keywordIndex - candidate.index);
    chosen = [...candidates].sort((a, b) => {
      const distanceA = score(a);
      const distanceB = score(b);
      if (distanceA !== distanceB) return distanceA - distanceB;
      return a.precision === 'day' ? -1 : 1;
    })[0];
  } else {
    chosen = candidates.find((candidate) => candidate.precision === 'day') ?? candidates[0];
  }

  const contextStart = Math.max(0, chosen.index - 80);
  const context = prepared.slice(contextStart, chosen.index + chosen.rawText.length + 20);
  let expirationType = detectExpirationType(context);
  if (expirationType === 'unknown' && chosen.precision === 'month') {
    // Une date au mois près est presque toujours une DDM.
    expirationType = 'best_before';
  }

  return {
    date: chosen.date,
    expirationType,
    rawText: chosen.rawText,
    precision: chosen.precision,
  };
}

const CATEGORY_RULES: Array<{ categoryId: CategoryId; keywords: string[] }> = [
  { categoryId: 'frozen', keywords: ['frozen', 'surgel', 'glace', 'ice-cream', 'ice cream'] },
  {
    categoryId: 'seafood',
    keywords: ['seafood', 'fish', 'poisson', 'fruits-de-mer', 'shellfish', 'crustace', 'thon', 'saumon', 'sardine'],
  },
  {
    categoryId: 'meat',
    keywords: ['meat', 'viande', 'poultry', 'volaille', 'charcuterie', 'beef', 'boeuf', 'pork', 'porc', 'chicken', 'poulet', 'ham', 'jambon', 'sausage', 'saucisse'],
  },
  {
    categoryId: 'dairy',
    keywords: ['dairy', 'laitier', 'milk', 'lait', 'cheese', 'fromage', 'yogurt', 'yaourt', 'yoghourt', 'butter', 'beurre', 'cream', 'creme', 'egg', 'oeuf'],
  },
  {
    categoryId: 'beverages',
    keywords: ['beverage', 'boisson', 'drink', 'juice', 'jus', 'soda', 'water', 'eau', 'coffee', 'cafe', 'tea', 'the', 'wine', 'vin', 'beer', 'biere'],
  },
  {
    categoryId: 'bakery',
    keywords: ['bakery', 'boulangerie', 'bread', 'pain', 'pastry', 'patisserie', 'croissant', 'brioche', 'cake', 'gateau', 'biscuit', 'cookie'],
  },
  {
    categoryId: 'canned',
    keywords: ['canned', 'conserve', 'tinned', 'preserved'],
  },
  {
    categoryId: 'fruits',
    keywords: ['fruit', 'apple', 'pomme', 'banana', 'banane', 'orange', 'citrus', 'agrume', 'berry', 'fraise', 'raisin', 'grape'],
  },
  {
    categoryId: 'vegetables',
    keywords: ['vegetable', 'legume', 'salad', 'salade', 'carrot', 'carotte', 'potato', 'pomme-de-terre', 'tomato', 'tomate', 'onion', 'oignon'],
  },
  {
    categoryId: 'pantry_dry',
    keywords: ['pantry', 'epicerie', 'pasta', 'pates', 'rice', 'riz', 'flour', 'farine', 'cereal', 'cereale', 'sugar', 'sucre', 'oil', 'huile', 'sauce', 'spice', 'epice', 'chocolate', 'chocolat', 'snack', 'nuts', 'legumineuse', 'lentil', 'lentille'],
  },
];

/**
 * Correspondance entre les catégories Open Food Facts (tags en anglais,
 * parfois en français) et les catégories Freshy.
 */
export function mapOpenFoodFactsCategory(
  categoriesTags: string[] = [],
  categoriesText = ''
): CategoryId {
  const haystack = normalizeOcrText([...categoriesTags, categoriesText].join(' ')).replace(
    /en:|fr:/g,
    ''
  );
  for (const rule of CATEGORY_RULES) {
    if (rule.keywords.some((keyword) => haystack.includes(keyword))) {
      return rule.categoryId;
    }
  }
  return 'other';
}

interface OpenFoodFactsResponse {
  status?: number;
  product?: {
    product_name?: string;
    product_name_fr?: string;
    generic_name?: string;
    generic_name_fr?: string;
    brands?: string;
    categories?: string;
    categories_tags?: string[];
    image_front_url?: string;
    image_url?: string;
    quantity?: string;
  };
}

export function parseOpenFoodFactsProduct(
  payload: unknown,
  barcode: string
): OpenFoodFactsProductInfo | null {
  if (!payload || typeof payload !== 'object') return null;
  const data = payload as OpenFoodFactsResponse;
  if (data.status !== 1 || !data.product) return null;
  const product = data.product;
  const name =
    product.product_name_fr?.trim() ||
    product.product_name?.trim() ||
    product.generic_name_fr?.trim() ||
    product.generic_name?.trim() ||
    undefined;
  const imageUrl = product.image_front_url?.trim() || product.image_url?.trim() || undefined;
  return {
    barcode: normalizeBarcode(barcode),
    name,
    brand: product.brands?.split(',')[0]?.trim() || undefined,
    categoryId: mapOpenFoodFactsCategory(product.categories_tags ?? [], product.categories ?? ''),
    imageUrl: imageUrl && /^https:\/\//.test(imageUrl) ? imageUrl : undefined,
    quantity: product.quantity?.trim() || undefined,
  };
}
