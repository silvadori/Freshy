import type { ProductInput } from '../types/freshy.ts';
import { addDaysToDateString, getTodayDateString } from './expiration.ts';

export const FRESHY_HERO_BASKET_IMAGE =
  '/src/assets/images/freshy_hero_basket_1797293972325.jpg';

export function buildSampleBayaBasket(today: string = getTodayDateString()): ProductInput[] {
  return [
    {
      name: 'Filet de saumon frais',
      imageUrl: '/src/assets/images/sample_salmon_fillet_1797293972533.jpg',
      categoryId: 'seafood',
      expirationDate: today,
      purchaseDate: addDaysToDateString(today, -2),
      quantity: 2,
      unit: 'piece',
      storageLocation: 'refrigerator',
      notes: 'Panier Baya du marché — à cuisiner ce soir avec aneth et citron.',
    },
    {
      name: 'Fraises Gariguette',
      imageUrl: '/src/assets/images/sample_strawberries_1797293973476.jpg',
      categoryId: 'fruits',
      expirationDate: addDaysToDateString(today, 1),
      purchaseDate: addDaysToDateString(today, -1),
      quantity: 500,
      unit: 'g',
      storageLocation: 'refrigerator',
      notes: 'Barquette anti-gaspi, très parfumées.',
    },
    {
      name: 'Pain au levain artisanal',
      imageUrl: '/src/assets/images/sample_sourdough_bread_1797293972118.jpg',
      categoryId: 'bakery',
      expirationDate: addDaysToDateString(today, 3),
      purchaseDate: today,
      quantity: 1,
      unit: 'piece',
      storageLocation: 'pantry',
      notes: 'Possibilité de trancher et congeler le reste.',
    },
    {
      name: 'Lait frais entier bio',
      imageUrl: '/src/assets/images/sample_milk_bottle_1797293973027.jpg',
      categoryId: 'dairy',
      expirationDate: addDaysToDateString(today, 5),
      purchaseDate: today,
      quantity: 1,
      unit: 'L',
      storageLocation: 'refrigerator',
      notes: 'Bouteille en verre consignée.',
    },
    {
      name: 'Yaourts nature fermiers',
      imageUrl: '/src/assets/images/sample_yogurt_pack_1797293972687.jpg',
      categoryId: 'dairy',
      expirationDate: addDaysToDateString(today, -1),
      purchaseDate: addDaysToDateString(today, -8),
      quantity: 2,
      unit: 'piece',
      storageLocation: 'refrigerator',
      notes: 'Vérifier odeur et aspect avant consommation.',
    },
  ];
}
