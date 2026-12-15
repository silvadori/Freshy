import {
  isValidBarcode,
  normalizeBarcode,
  parseOpenFoodFactsProduct,
  type OpenFoodFactsProductInfo,
} from './scan-utils.ts';

const FIELDS = [
  'product_name',
  'product_name_fr',
  'generic_name',
  'generic_name_fr',
  'brands',
  'categories',
  'categories_tags',
  'image_front_url',
  'image_url',
  'quantity',
].join(',');

/**
 * Cherche un produit dans Open Food Facts, base publique sans clé.
 * Retourne null si le produit est inconnu, et lève une erreur en français
 * si le réseau échoue, pour laisser l'utilisateur compléter à la main.
 */
export async function fetchOpenFoodFactsProduct(
  barcode: string
): Promise<OpenFoodFactsProductInfo | null> {
  const code = normalizeBarcode(barcode);
  if (!isValidBarcode(code)) {
    throw new Error('Ce code-barres semble invalide, vérifiez les chiffres.');
  }
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(
      `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(code)}.json?fields=${FIELDS}`,
      { signal: controller.signal, headers: { Accept: 'application/json' } }
    );
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new Error('Open Food Facts ne répond pas, complétez le produit à la main.');
    }
    const payload: unknown = await response.json();
    return parseOpenFoodFactsProduct(payload, code);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Open Food Facts')) throw error;
    throw new Error(
      'Impossible de joindre Open Food Facts, vérifiez votre connexion ou complétez à la main.'
    );
  } finally {
    window.clearTimeout(timeout);
  }
}
