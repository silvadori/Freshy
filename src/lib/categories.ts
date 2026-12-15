import type { CategoryDefinition, CategoryId, ProductUnit, StorageLocation } from '../types/freshy.ts';

export const FRESHY_CATEGORIES: CategoryDefinition[] = [
  {
    id: 'dairy',
    name: 'Produits laitiers',
    icon: 'Milk',
    color: '#2E7D5B',
    softBg: '#E8F3EC',
  },
  {
    id: 'fruits',
    name: 'Fruits',
    icon: 'Apple',
    color: '#D97706',
    softBg: '#FEF3C7',
  },
  {
    id: 'vegetables',
    name: 'Légumes',
    icon: 'Carrot',
    color: '#16A34A',
    softBg: '#DCFCE7',
  },
  {
    id: 'meat',
    name: 'Viandes',
    icon: 'Beef',
    color: '#DC2626',
    softBg: '#FEE2E2',
  },
  {
    id: 'seafood',
    name: 'Poissons et fruits de mer',
    icon: 'Fish',
    color: '#0284C7',
    softBg: '#E0F2FE',
  },
  {
    id: 'bakery',
    name: 'Boulangerie',
    icon: 'Croissant',
    color: '#B45309',
    softBg: '#FEF3C7',
  },
  {
    id: 'beverages',
    name: 'Boissons',
    icon: 'CupSoda',
    color: '#0D9488',
    softBg: '#CCFBF1',
  },
  {
    id: 'canned',
    name: 'Conserves',
    icon: 'Package',
    color: '#64748B',
    softBg: '#F1F5F9',
  },
  {
    id: 'frozen',
    name: 'Surgelés',
    icon: 'Snowflake',
    color: '#2563EB',
    softBg: '#DBEAFE',
  },
  {
    id: 'pantry_dry',
    name: 'Épicerie',
    icon: 'Wheat',
    color: '#A16207',
    softBg: '#FEF9C3',
  },
  {
    id: 'other',
    name: 'Autres',
    icon: 'Utensils',
    color: '#52525B',
    softBg: '#F4F4F5',
  },
];

export const CATEGORY_MAP: Record<CategoryId, CategoryDefinition> = FRESHY_CATEGORIES.reduce(
  (acc, cat) => {
    acc[cat.id] = cat;
    return acc;
  },
  {} as Record<CategoryId, CategoryDefinition>
);

export const UNIT_LABELS: Record<ProductUnit, { short: string; label: string }> = {
  piece: { short: 'pièce(s)', label: 'Pièce' },
  kg: { short: 'kg', label: 'Kilogramme (kg)' },
  g: { short: 'g', label: 'Gramme (g)' },
  L: { short: 'L', label: 'Litre (L)' },
  ml: { short: 'ml', label: 'Millilitre (ml)' },
  package: { short: 'paquet(s)', label: 'Paquet' },
};

export const STORAGE_LABELS: Record<StorageLocation, string> = {
  refrigerator: 'Réfrigérateur',
  freezer: 'Congélateur',
  pantry: 'Placard',
};

export function getCategoryById(id: CategoryId): CategoryDefinition {
  return CATEGORY_MAP[id] ?? CATEGORY_MAP.other;
}
