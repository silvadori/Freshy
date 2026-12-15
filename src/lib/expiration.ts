import type {
  ExpirationStatus,
  ExpirationType,
  PackageStatus,
  PostExpirationPolicy,
  Product,
  StorageCondition,
  StorageLocation,
} from '../types/freshy.ts';

export const EXPIRATION_TYPE_LABELS: Record<ExpirationType, string> = {
  use_by: 'DLC (Date limite de consommation)',
  best_before: 'DDM (Date de durabilité minimale)',
  unknown: 'Je ne sais pas',
};

export const EXPIRATION_TYPE_SHORT_LABELS: Record<ExpirationType, string> = {
  use_by: 'DLC',
  best_before: 'DDM',
  unknown: 'Type non précisé',
};

export const POST_EXPIRATION_POLICY_LABELS: Record<PostExpirationPolicy, string> = {
  never: 'Ne jamais consommer après la date',
  check_before_consumption: 'Vérification nécessaire après la date',
  not_applicable: 'Aucune recommandation après la date',
};

export const STORAGE_CONDITION_LABELS: Record<StorageCondition, string> = {
  refrigerator: 'Réfrigérateur',
  freezer: 'Congélateur',
  room_temperature: 'Température ambiante',
  unknown: 'Conservation non précisée',
};

export const PACKAGE_STATUS_LABELS: Record<PackageStatus, string> = {
  unopened: 'Non ouvert',
  opened: 'Ouvert',
  unknown: 'État non précisé',
};

export const DLC_VS_DDM_EXPLANATION = {
  dlcTitle: 'DLC — Date limite de consommation (« À consommer jusqu’au »)',
  dlcBody:
    'Concerne les denrées périssables (viandes, poissons, plats préparés, certains produits frais). Après la date indiquée, le produit peut présenter un risque sanitaire et ne doit pas être consommé.',
  ddmTitle: 'DDM — Date de durabilité minimale (« À consommer de préférence avant le »)',
  ddmBody:
    'Concerne principalement la qualité optimale (goût, texture). Le dépassement de la DDM ne garantit pas automatiquement la sécurité : vérifiez toujours l’intégrité de l’emballage et la conservation. Ne vous fiez jamais uniquement à l’odeur ou à l’aspect et ne goûtez jamais pour vérifier.',
};

export function resolveExpirationType(
  product: Pick<Product, 'expirationType'>
): ExpirationType {
  if (
    product.expirationType === 'use_by' ||
    product.expirationType === 'best_before' ||
    product.expirationType === 'unknown'
  ) {
    return product.expirationType;
  }
  return 'unknown';
}

export function resolvePostExpirationPolicy(
  expirationType: ExpirationType,
  explicitPolicy?: PostExpirationPolicy
): PostExpirationPolicy {
  if (expirationType === 'use_by') {
    return 'never';
  }
  if (expirationType === 'best_before') {
    return explicitPolicy === 'never' ? 'never' : 'check_before_consumption';
  }
  return explicitPolicy === 'never' ? 'never' : 'not_applicable';
}

export function inferStorageConditionFromLocation(
  location?: StorageLocation
): StorageCondition {
  if (location === 'refrigerator') return 'refrigerator';
  if (location === 'freezer') return 'freezer';
  if (location === 'pantry') return 'room_temperature';
  return 'unknown';
}

export function resolveStorageCondition(
  product: Pick<Product, 'storageCondition' | 'storageLocation'>
): StorageCondition {
  if (
    product.storageCondition === 'refrigerator' ||
    product.storageCondition === 'freezer' ||
    product.storageCondition === 'room_temperature' ||
    product.storageCondition === 'unknown'
  ) {
    return product.storageCondition;
  }
  return inferStorageConditionFromLocation(product.storageLocation);
}

export function resolvePackageStatus(
  product: Pick<Product, 'packageStatus'>
): PackageStatus {
  if (
    product.packageStatus === 'unopened' ||
    product.packageStatus === 'opened' ||
    product.packageStatus === 'unknown'
  ) {
    return product.packageStatus;
  }
  return 'unknown';
}

export function hasStorageConditionMismatch(
  product: Pick<Product, 'storageCondition' | 'storageLocation'>
): boolean {
  const explicit = product.storageCondition;
  if (!explicit || explicit === 'unknown') return false;
  if (explicit === 'refrigerator' && product.storageLocation === 'pantry') {
    return true;
  }
  if (explicit === 'freezer' && product.storageLocation !== 'freezer') {
    return true;
  }
  return false;
}

export type PostExpiryCategoryLabel =
  | 'DLC dépassée — Ne pas consommer'
  | 'DDM dépassée — Vérification nécessaire'
  | 'Date dépassée';

export interface ProductSafetyAssessment {
  expirationType: ExpirationType;
  postExpirationPolicy: PostExpirationPolicy;
  storageCondition: StorageCondition;
  storageConditionMismatch: boolean;
  packageStatus: PackageStatus;
  packagingDamaged: boolean;
  coldChainBroken: boolean;
  hasIntegrityWarning: boolean;
  daysRemaining: number;
  isExpired: boolean;
  postExpiryCategoryLabel: PostExpiryCategoryLabel | null;
  warningSeverity: 'danger' | 'warning' | 'info' | 'none';
  warningMessage: string | null;
  needsManualDdmReview: boolean;
  ddmReviewedUsable: boolean;
  canUseInRecipes: boolean;
  mustDiscardRecommended: boolean;
}

export function assessProductSafety(
  product: Pick<
    Product,
    | 'expirationDate'
    | 'status'
    | 'quantity'
    | 'storageLocation'
    | 'expirationType'
    | 'postExpirationPolicy'
    | 'storageCondition'
    | 'packageStatus'
    | 'packagingDamaged'
    | 'coldChainBroken'
    | 'ddmReviewedUsable'
    | 'ddmReviewedAt'
  >,
  todayDateStr: string = getTodayDateString()
): ProductSafetyAssessment {
  const expirationType = resolveExpirationType(product);
  const postExpirationPolicy = resolvePostExpirationPolicy(
    expirationType,
    product.postExpirationPolicy
  );
  const storageCondition = resolveStorageCondition(product);
  const storageConditionMismatch = hasStorageConditionMismatch(product);
  const packageStatus = resolvePackageStatus(product);
  const packagingDamaged = product.packagingDamaged === true;
  const coldChainBroken = product.coldChainBroken === true;
  const hasIntegrityWarning = packagingDamaged || coldChainBroken || storageConditionMismatch;

  let daysRemaining = 0;
  try {
    daysRemaining = calculateDaysRemaining(product.expirationDate, todayDateStr);
  } catch {
    daysRemaining = -1;
  }
  const isExpired = daysRemaining < 0;

  let postExpiryCategoryLabel: PostExpiryCategoryLabel | null = null;
  if (isExpired) {
    if (expirationType === 'use_by') {
      postExpiryCategoryLabel = 'DLC dépassée — Ne pas consommer';
    } else if (expirationType === 'best_before') {
      postExpiryCategoryLabel = 'DDM dépassée — Vérification nécessaire';
    } else {
      postExpiryCategoryLabel = 'Date dépassée';
    }
  }

  // A DDM review only counts if it happened after the expiration date and
  // recently: a stale or pre-expiry review must never make a product usable.
  const DDM_REVIEW_VALIDITY_DAYS = 7;
  let ddmReviewStillValid = false;
  if (product.ddmReviewedUsable === true && product.ddmReviewedAt) {
    const reviewedMs = Date.parse(product.ddmReviewedAt);
    if (Number.isFinite(reviewedMs)) {
      try {
        const reviewedDateStr = getTodayDateString(new Date(reviewedMs));
        const reviewAfterExpiry =
          calculateDaysRemaining(product.expirationDate, reviewedDateStr) < 0;
        const reviewAgeDays = -calculateDaysRemaining(reviewedDateStr, todayDateStr);
        ddmReviewStillValid =
          reviewAfterExpiry &&
          reviewAgeDays >= -1 &&
          reviewAgeDays <= DDM_REVIEW_VALIDITY_DAYS;
      } catch {
        ddmReviewStillValid = false;
      }
    }
  }

  const ddmReviewedUsable =
    expirationType === 'best_before' &&
    postExpirationPolicy === 'check_before_consumption' &&
    !hasIntegrityWarning &&
    ddmReviewStillValid;

  const needsManualDdmReview =
    isExpired &&
    expirationType === 'best_before' &&
    postExpirationPolicy === 'check_before_consumption' &&
    !hasIntegrityWarning &&
    !ddmReviewedUsable;

  let warningSeverity: ProductSafetyAssessment['warningSeverity'] = 'none';
  let warningMessage: string | null = null;
  let mustDiscardRecommended = false;

  if (packagingDamaged || coldChainBroken) {
    warningSeverity = 'danger';
    mustDiscardRecommended = true;
    warningMessage =
      'Alerte sécurité : emballage abîmé, gonflé ou qui fuit, ou rupture de la chaîne du froid signalée. En cas de doute, jetez ce produit.';
  } else if (storageConditionMismatch) {
    warningSeverity = 'danger';
    mustDiscardRecommended = true;
    warningMessage =
      'Alerte conservation : ce produit nécessite une conservation au frais ou au congélateur mais est rangé dans un emplacement inadapté. Par précaution, jetez ce produit en cas de doute.';
  } else if (isExpired && expirationType === 'use_by') {
    warningSeverity = 'danger';
    mustDiscardRecommended = true;
    warningMessage =
      'Produit à ne pas consommer : DLC dépassée. Ne consommez pas ce produit après la date limite indiquée.';
  } else if (isExpired && expirationType === 'unknown') {
    warningSeverity = 'danger';
    mustDiscardRecommended = true;
    warningMessage =
      "Date dépassée sans type précisé : ne supposez jamais que le produit est encore sûr après sa date. Vérifiez les informations du produit sur l'emballage.";
  } else if (isExpired && expirationType === 'best_before') {
    if (postExpirationPolicy === 'never') {
      warningSeverity = 'danger';
      mustDiscardRecommended = true;
      warningMessage =
        'Règle stricte définie : ne pas consommer ce produit après la date indiquée.';
    } else if (ddmReviewedUsable) {
      warningSeverity = 'info';
      warningMessage =
        packageStatus === 'opened'
          ? "Vérification manuelle enregistrée (produit ouvert) : l'ouverture ne prolonge pas la durée de consommation et la DDM ne garantit pas la sécurité."
          : 'Vérification manuelle enregistrée : la DDM concerne la durabilité minimale et ne constitue pas une garantie automatique de sécurité.';
    } else {
      warningSeverity = 'warning';
      warningMessage =
        packageStatus === 'opened'
          ? "DDM dépassée (produit ouvert) : l'ouverture n'allonge jamais la durée sûre. La DDM indique une durabilité minimale ; vérifiez l'emballage et la conservation, sans vous fier uniquement à l'odeur ou à l'aspect et sans goûter."
          : "DDM dépassée : cette date concerne la durabilité minimale, pas une garantie de sécurité. Vérifiez l'emballage et la conservation ; l'odeur ou l'aspect seuls ne suffisent pas et ne goûtez pas pour tester.";
    }
  } else if (packageStatus === 'opened') {
    warningSeverity = 'info';
    warningMessage =
      "Produit ouvert : l'ouverture d'un emballage ne prolonge jamais sa durée de consommation sûre.";
  }

  const canUseInRecipes =
    product.status === 'active' &&
    product.quantity > 0 &&
    !hasIntegrityWarning &&
    (!isExpired ||
      (expirationType === 'best_before' &&
        postExpirationPolicy === 'check_before_consumption' &&
        ddmReviewedUsable));

  return {
    expirationType,
    postExpirationPolicy,
    storageCondition,
    storageConditionMismatch,
    packageStatus,
    packagingDamaged,
    coldChainBroken,
    hasIntegrityWarning,
    daysRemaining,
    isExpired,
    postExpiryCategoryLabel,
    warningSeverity,
    warningMessage,
    needsManualDdmReview,
    ddmReviewedUsable,
    canUseInRecipes,
    mustDiscardRecommended,
  };
}

/**
 * Normalizes post-expiration safety fields and strips ineligible DDM review approvals.
 */
export function normalizeProductSafetyFields(product: Product): Product {
  const expirationType = resolveExpirationType(product);
  const postExpirationPolicy = resolvePostExpirationPolicy(
    expirationType,
    product.postExpirationPolicy
  );
  const storageCondition = resolveStorageCondition(product);
  const packageStatus = resolvePackageStatus(product);
  const packagingDamaged = product.packagingDamaged === true;
  const coldChainBroken = product.coldChainBroken === true;
  const storageMismatch = hasStorageConditionMismatch({
    storageCondition: product.storageCondition ?? storageCondition,
    storageLocation: product.storageLocation,
  });

  const isEligibleForDdmReview =
    expirationType === 'best_before' &&
    postExpirationPolicy === 'check_before_consumption' &&
    !packagingDamaged &&
    !coldChainBroken &&
    !storageMismatch;

  const ddmReviewedUsable = isEligibleForDdmReview && product.ddmReviewedUsable === true;

  return {
    ...product,
    expirationType,
    postExpirationPolicy,
    storageCondition,
    packageStatus,
    packagingDamaged,
    coldChainBroken,
    ddmReviewedUsable,
    ddmReviewedAt: ddmReviewedUsable ? product.ddmReviewedAt : undefined,
  };
}

/**
 * Centralized update reconciliation that invalidates any prior DDM manual review
 * whenever safety-relevant attributes change (date, type, policy, packaging, storage, damage, cold chain).
 */
export function reconcileProductSafetyUpdates(
  existing: Product,
  updates: Partial<Product>
): Product {
  const merged: Product = {
    ...existing,
    ...updates,
  };

  const prevExpType = resolveExpirationType(existing);
  const nextExpType = resolveExpirationType(merged);
  const prevPolicy = resolvePostExpirationPolicy(prevExpType, existing.postExpirationPolicy);
  const nextPolicy = resolvePostExpirationPolicy(nextExpType, merged.postExpirationPolicy);
  const prevPkg = resolvePackageStatus(existing);
  const nextPkg = resolvePackageStatus(merged);
  const prevStorageCond = resolveStorageCondition(existing);
  const nextStorageCond = resolveStorageCondition(merged);

  const criticalFieldChanged =
    merged.expirationDate !== existing.expirationDate ||
    nextExpType !== prevExpType ||
    nextPolicy !== prevPolicy ||
    nextPkg !== prevPkg ||
    nextStorageCond !== prevStorageCond ||
    merged.storageLocation !== existing.storageLocation ||
    (merged.packagingDamaged === true && existing.packagingDamaged !== true) ||
    (merged.coldChainBroken === true && existing.coldChainBroken !== true);

  const normalized = normalizeProductSafetyFields(merged);

  if (criticalFieldChanged) {
    return {
      ...normalized,
      ddmReviewedUsable: false,
      ddmReviewedAt: undefined,
    };
  }

  return normalized;
}

/**
 * Returns local calendar date as YYYY-MM-DD without UTC timezone drift.
 */
export function getTodayDateString(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Parses YYYY-MM-DD into UTC midnight epoch ms for exact calendar day arithmetic.
 */
function parseCalendarDateUtcMs(dateStr: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) {
    throw new Error(`Invalid calendar date format: ${dateStr}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  return Date.UTC(year, month, day);
}

export function addDaysToDateString(baseDateStr: string, days: number): string {
  const utcMs = parseCalendarDateUtcMs(baseDateStr) + days * 86_400_000;
  const d = new Date(utcMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function calculateDaysRemaining(
  expirationDateStr: string,
  todayDateStr: string = getTodayDateString()
): number {
  const expMs = parseCalendarDateUtcMs(expirationDateStr);
  const todayMs = parseCalendarDateUtcMs(todayDateStr);
  return Math.round((expMs - todayMs) / 86_400_000);
}

export function getExpirationStatus(daysRemaining: number): ExpirationStatus {
  if (daysRemaining < 0) return 'expired';
  if (daysRemaining === 0) return 'today';
  if (daysRemaining === 1) return 'tomorrow';
  if (daysRemaining <= 3) return 'soon';
  return 'fresh';
}

export interface ExpirationBadgeInfo {
  status: ExpirationStatus;
  daysRemaining: number;
  label: string;
  shortLabel: string;
  textColor: string;
  bgColor: string;
  borderColor: string;
  dotColor: string;
}

export function getExpirationBadgeInfo(
  expirationDateStr: string,
  todayDateStr: string = getTodayDateString()
): ExpirationBadgeInfo {
  const daysRemaining = calculateDaysRemaining(expirationDateStr, todayDateStr);
  const status = getExpirationStatus(daysRemaining);

  if (status === 'expired') {
    const overdue = Math.abs(daysRemaining);
    return {
      status,
      daysRemaining,
      label: overdue === 1 ? 'Date dépassée depuis 1 jour' : `Date dépassée depuis ${overdue} jours`,
      shortLabel: `Dépassée (-${overdue}j)`,
      textColor: '#9B2C2C',
      bgColor: '#FEE2E2',
      borderColor: '#FCA5A5',
      dotColor: '#9B2C2C',
    };
  }

  if (status === 'today') {
    return {
      status,
      daysRemaining,
      label: "Expire aujourd'hui",
      shortLabel: "Aujourd'hui",
      textColor: '#C53030',
      bgColor: '#FDECEC',
      borderColor: '#F7B4B4',
      dotColor: '#E45C5C',
    };
  }

  if (status === 'tomorrow') {
    return {
      status,
      daysRemaining,
      label: 'Expire demain (J-1)',
      shortLabel: 'Demain',
      textColor: '#C53030',
      bgColor: '#FDECEC',
      borderColor: '#F7B4B4',
      dotColor: '#E45C5C',
    };
  }

  if (status === 'soon') {
    return {
      status,
      daysRemaining,
      label: `Expire dans ${daysRemaining} jours`,
      shortLabel: `J-${daysRemaining}`,
      textColor: '#B4690E',
      bgColor: '#FEF5E7',
      borderColor: '#F9D79F',
      dotColor: '#F2A541',
    };
  }

  return {
    status,
    daysRemaining,
    label: `Expire dans ${daysRemaining} jours`,
    shortLabel: `${daysRemaining} jours`,
    textColor: '#2E7D5B',
    bgColor: '#E8F3EC',
    borderColor: '#B8DEC9',
    dotColor: '#2E7D5B',
  };
}

export interface DashboardGroups {
  totalActive: number;
  today: Product[];
  tomorrow: Product[];
  within3Days: Product[];
  expired: Product[];
  expiredDlc: Product[];
  expiredDdm: Product[];
  expiredUnknown: Product[];
  fresh: Product[];
  recentlyAdded: Product[];
}

export function groupProductsForDashboard(
  products: Product[],
  todayDateStr: string = getTodayDateString()
): DashboardGroups {
  const active = products.filter((p) => p.status === 'active');

  const sortedByExpiry = [...active].sort((a, b) =>
    a.expirationDate.localeCompare(b.expirationDate)
  );

  const today: Product[] = [];
  const tomorrow: Product[] = [];
  const within3Days: Product[] = [];
  const expired: Product[] = [];
  const expiredDlc: Product[] = [];
  const expiredDdm: Product[] = [];
  const expiredUnknown: Product[] = [];
  const fresh: Product[] = [];

  for (const product of sortedByExpiry) {
    const days = calculateDaysRemaining(product.expirationDate, todayDateStr);
    if (days < 0) {
      expired.push(product);
      const expType = resolveExpirationType(product);
      if (expType === 'use_by') expiredDlc.push(product);
      else if (expType === 'best_before') expiredDdm.push(product);
      else expiredUnknown.push(product);
    } else if (days === 0) {
      today.push(product);
    } else if (days === 1) {
      tomorrow.push(product);
    } else if (days <= 3) {
      within3Days.push(product);
    } else {
      fresh.push(product);
    }
  }

  const recentlyAdded = [...active]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 6);

  return {
    totalActive: active.length,
    today,
    tomorrow,
    within3Days,
    expired,
    expiredDlc,
    expiredDdm,
    expiredUnknown,
    fresh,
    recentlyAdded,
  };
}

export function formatFrenchDate(dateStr: string): string {
  try {
    const [year, month, day] = dateStr.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    return new Intl.DateTimeFormat('fr-FR', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(date);
  } catch {
    return dateStr;
  }
}
