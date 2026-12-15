export type CategoryId =
  | 'dairy'
  | 'fruits'
  | 'vegetables'
  | 'meat'
  | 'seafood'
  | 'bakery'
  | 'beverages'
  | 'canned'
  | 'frozen'
  | 'pantry_dry'
  | 'other';

export type ProductUnit = 'piece' | 'kg' | 'g' | 'L' | 'ml' | 'package';

export type StorageLocation = 'refrigerator' | 'freezer' | 'pantry';

export type ProductStatus = 'active' | 'consumed' | 'discarded';

export type ExpirationStatus = 'expired' | 'today' | 'tomorrow' | 'soon' | 'fresh';

export type ExpirationType = 'use_by' | 'best_before' | 'unknown';

export type PostExpirationPolicy =
  | 'never'
  | 'check_before_consumption'
  | 'not_applicable';

export type StorageCondition =
  | 'refrigerator'
  | 'freezer'
  | 'room_temperature'
  | 'unknown';

export type PackageStatus = 'unopened' | 'opened' | 'unknown';

export type NotificationType =
  | 'J-3'
  | 'J-1'
  | 'J-0'
  | 'expired'
  | 'expired_dlc'
  | 'expired_ddm';

export type NotificationStatus = 'pending' | 'sent' | 'read';

export interface CategoryDefinition {
  id: CategoryId;
  name: string;
  icon: string;
  color: string;
  softBg: string;
}

export interface Product {
  id: string;
  userId: string;
  name: string;
  imageUrl?: string;
  categoryId: CategoryId;
  expirationDate: string; // YYYY-MM-DD
  purchaseDate: string; // YYYY-MM-DD
  quantity: number;
  unit: ProductUnit;
  storageLocation: StorageLocation;
  expirationType?: ExpirationType;
  postExpirationPolicy?: PostExpirationPolicy;
  storageCondition?: StorageCondition;
  packageStatus?: PackageStatus;
  packagingDamaged?: boolean;
  coldChainBroken?: boolean;
  ddmReviewedUsable?: boolean;
  ddmReviewedAt?: string; // ISO string
  notes?: string;
  status: ProductStatus;
  createdAt: string; // ISO string
  updatedAt: string; // ISO string
}

export type ProductInput = Omit<Product, 'id' | 'userId' | 'createdAt' | 'updatedAt' | 'status'> & {
  status?: ProductStatus;
};

export interface AppNotification {
  id: string;
  userId: string;
  productId: string;
  productName: string;
  notificationType: NotificationType;
  title: string;
  body: string;
  scheduledFor: string; // YYYY-MM-DD
  sentAt: string; // ISO string
  status: NotificationStatus;
}

export interface UserPreferences {
  userId: string;
  notificationTime: string; // HH:MM
  notifyJ3: boolean;
  notifyJ1: boolean;
  notifyJ0: boolean;
  pushEnabled: boolean;
  updatedAt: string;
}

export interface OfflineMutation {
  id: string;
  // Owner of the mutation. Optional only for legacy queued entries written
  // before this field existed; new mutations always carry it.
  userId?: string;
  type: 'create' | 'update' | 'delete';
  productId: string;
  payload?: Partial<Product>;
  timestamp: number;
}

export type AppView =
  | 'dashboard'
  | 'inventory'
  | 'cook'
  | 'categories'
  | 'notifications'
  | 'profile';

export type CuisinePreference = 'all' | 'Marocaine' | 'Méditerranéenne' | 'Internationale';

export type RecipeDifficulty = 'Facile' | 'Moyen' | 'Difficile';

export type RecipeImageTheme = 'gratin' | 'tajine' | 'saumon' | 'omelette' | 'bol_sucre';

export interface RecipeIngredient {
  name: string;
  quantity: number;
  unit: string;
  productId?: string;
  daysRemaining?: number;
  isUrgent?: boolean;
  isPantryStaple?: boolean;
}

export interface RecipeProductImage {
  productId: string;
  name: string;
  imageUrl: string;
}

export interface Recipe {
  id: string;
  title: string;
  description: string;
  cuisine: string;
  prepTimeMinutes: number;
  cookTimeMinutes: number;
  difficulty: RecipeDifficulty;
  servings: number;
  imageTheme: RecipeImageTheme;
  // Photos réelles des produits du stock utilisés, jamais une photo de plat générique.
  productImages?: RecipeProductImage[];
  availableIngredients: RecipeIngredient[];
  missingIngredients: RecipeIngredient[];
  ingredientsToPrioritize: string[];
  instructions: string[];
  urgentItemsCount: number;
  expirationPreventionScore: number;
}

export interface RecipePreferences {
  cuisine: CuisinePreference;
  diet: string;
  allergies: string[];
  pantryStaples: string[];
  maxPrepMinutes: number | null;
  difficulty: RecipeDifficulty | 'all';
  servings: number;
  includeExpired: boolean;
}

export interface PrioritizedIngredient {
  product: Product;
  daysRemaining: number;
  urgencyTier: 1 | 2 | 3 | 4;
  urgencyLabel: string;
}

export interface IngredientConsumptionSelection {
  productId: string;
  selected: boolean;
  consumedQuantity: number;
}

