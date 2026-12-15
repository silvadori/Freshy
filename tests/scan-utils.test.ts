import { describe, expect, it } from 'vitest';
import {
  detectExpirationType,
  extractExpirationFromText,
  isValidBarcode,
  mapOpenFoodFactsCategory,
  normalizeBarcode,
  parseOpenFoodFactsProduct,
} from '../src/lib/scan-utils.ts';

describe('validation des codes-barres', () => {
  it('accepte un EAN-13 valide', () => {
    expect(isValidBarcode('3017620422003')).toBe(true);
    expect(isValidBarcode('5449000000996')).toBe(true);
  });

  it('accepte un EAN-8 et un UPC-A valides', () => {
    expect(isValidBarcode('96385074')).toBe(true);
    expect(isValidBarcode('036000291452')).toBe(true);
  });

  it('refuse une clé de contrôle fausse', () => {
    expect(isValidBarcode('3017620422004')).toBe(false);
    expect(isValidBarcode('96385075')).toBe(false);
    expect(isValidBarcode('036000291453')).toBe(false);
  });

  it('refuse les longueurs et caractères invalides', () => {
    expect(isValidBarcode('12345')).toBe(false);
    expect(isValidBarcode('30176204220A3')).toBe(false);
    expect(isValidBarcode('')).toBe(false);
  });

  it('normalise espaces et tirets', () => {
    expect(normalizeBarcode('3017 6204-22003')).toBe('3017620422003');
    expect(isValidBarcode('3017 6204 22003')).toBe(true);
  });
});

describe('extraction de date depuis un texte OCR', () => {
  it('lit une DLC au format JJ/MM/AAAA', () => {
    const result = extractExpirationFromText("À consommer jusqu'au 12/03/2027");
    expect(result).toMatchObject({ date: '2027-03-12', expirationType: 'use_by' });
  });

  it('lit une DDM au format JJ-MM-AA', () => {
    const result = extractExpirationFromText('À consommer de préférence avant le 05-11-27');
    expect(result).toMatchObject({ date: '2027-11-05', expirationType: 'best_before' });
  });

  it('lit les points, les espaces OCR et les confusions de chiffres', () => {
    expect(extractExpirationFromText('DLC 12 . 03 . 2027')?.date).toBe('2027-03-12');
    expect(extractExpirationFromText('A consommer jusqu au 12/O3/2027')?.date).toBe('2027-03-12');
  });

  it('lit une date avec mois en toutes lettres', () => {
    expect(extractExpirationFromText('De préférence avant le 3 avril 2027')).toMatchObject({
      date: '2027-04-03',
      expirationType: 'best_before',
    });
    expect(extractExpirationFromText('Best before 12 March 2027')).toMatchObject({
      date: '2027-03-12',
      expirationType: 'best_before',
    });
  });

  it('lit une DDM au mois près et retient la fin du mois', () => {
    expect(extractExpirationFromText('À consommer de préférence avant fin 02/2028')).toMatchObject({
      date: '2028-02-29',
      expirationType: 'best_before',
      precision: 'month',
    });
  });

  it('choisit la date proche de la mention DLC plutôt qu’une autre date', () => {
    const text = 'Fabriqué le 01/01/2027. À consommer jusqu’au 20/01/2027. Lot 12345';
    expect(extractExpirationFromText(text)?.date).toBe('2027-01-20');
  });

  it('refuse les dates impossibles', () => {
    expect(extractExpirationFromText('DLC 31/02/2027')).toBeNull();
    expect(extractExpirationFromText('DLC 12/13/2027')).toBeNull();
    expect(extractExpirationFromText('aucune date ici')).toBeNull();
    expect(extractExpirationFromText('')).toBeNull();
  });

  it('détecte DLC et DDM dans les mentions usuelles', () => {
    expect(detectExpirationType("à consommer jusqu'au")).toBe('use_by');
    expect(detectExpirationType('date limite de consommation')).toBe('use_by');
    expect(detectExpirationType('à consommer de préférence avant')).toBe('best_before');
    expect(detectExpirationType('best before end')).toBe('best_before');
    expect(detectExpirationType('poids net 500 g')).toBe('unknown');
  });
});

describe('correspondance des catégories Open Food Facts', () => {
  it('mappe les grandes familles', () => {
    expect(mapOpenFoodFactsCategory(['en:dairies', 'en:yogurts'])).toBe('dairy');
    expect(mapOpenFoodFactsCategory(['en:meats', 'en:poultries'])).toBe('meat');
    expect(mapOpenFoodFactsCategory(['en:seafood', 'en:fishes'])).toBe('seafood');
    expect(mapOpenFoodFactsCategory(['en:beverages', 'en:juices'])).toBe('beverages');
    expect(mapOpenFoodFactsCategory(['en:breads'])).toBe('bakery');
    expect(mapOpenFoodFactsCategory(['en:fruits'])).toBe('fruits');
    expect(mapOpenFoodFactsCategory(['en:vegetables'])).toBe('vegetables');
    expect(mapOpenFoodFactsCategory(['en:canned-foods'])).toBe('canned');
    expect(mapOpenFoodFactsCategory(['en:pastas'])).toBe('pantry_dry');
  });

  it('donne la priorité au surgelé', () => {
    expect(mapOpenFoodFactsCategory(['en:frozen-foods', 'en:vegetables'])).toBe('frozen');
  });

  it('retombe sur Autres quand rien ne correspond', () => {
    expect(mapOpenFoodFactsCategory(['en:unknown-thing'], '')).toBe('other');
    expect(mapOpenFoodFactsCategory([], '')).toBe('other');
  });
});

describe('analyse d’une réponse Open Food Facts', () => {
  it('extrait nom français, marque, catégorie et image', () => {
    const info = parseOpenFoodFactsProduct(
      {
        status: 1,
        product: {
          product_name: 'Hazelnut spread',
          product_name_fr: 'Pâte à tartiner aux noisettes',
          brands: 'Nutella, Ferrero',
          categories_tags: ['en:spreads', 'en:chocolate-spreads'],
          image_front_url: 'https://images.openfoodfacts.org/front.jpg',
          quantity: '400 g',
        },
      },
      '3017620422003'
    );
    expect(info).toMatchObject({
      barcode: '3017620422003',
      name: 'Pâte à tartiner aux noisettes',
      brand: 'Nutella',
      categoryId: 'pantry_dry',
      imageUrl: 'https://images.openfoodfacts.org/front.jpg',
      quantity: '400 g',
    });
  });

  it('retourne null pour un produit inconnu ou une réponse invalide', () => {
    expect(parseOpenFoodFactsProduct({ status: 0 }, '3017620422003')).toBeNull();
    expect(parseOpenFoodFactsProduct(null, '3017620422003')).toBeNull();
    expect(parseOpenFoodFactsProduct('texte', '3017620422003')).toBeNull();
  });

  it('refuse une image non https', () => {
    const info = parseOpenFoodFactsProduct(
      { status: 1, product: { product_name: 'Test', image_front_url: 'http://example.com/a.jpg' } },
      '3017620422003'
    );
    expect(info?.imageUrl).toBeUndefined();
  });
});
