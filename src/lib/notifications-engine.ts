import type {
  AppNotification,
  NotificationType,
  Product,
  UserPreferences,
} from '../types/freshy.js';
import {
  assessProductSafety,
  calculateDaysRemaining,
  getTodayDateString,
  resolveExpirationType,
} from './expiration.js';

export function buildNotificationMessage(
  productName: string,
  type: NotificationType
): { title: string; body: string } {
  switch (type) {
    case 'J-3':
      return {
        title: 'Freshy — Alerte J-3',
        body: `Attention ! ${productName} expire dans 3 jours.`,
      };
    case 'J-1':
      return {
        title: 'Freshy — Rappel J-1',
        body: `Rappel : ${productName} expire demain. Pensez à le consommer !`,
      };
    case 'J-0':
      return {
        title: "Freshy — À consommer aujourd'hui",
        body: `${productName} arrive à expiration aujourd'hui !`,
      };
    case 'expired_dlc':
      return {
        title: 'Freshy — DLC dépassée',
        body: `DLC dépassée pour ${productName}. Ne consommez pas ce produit après la date limite.`,
      };
    case 'expired_ddm':
      return {
        title: 'Freshy — DDM dépassée',
        body: `DDM dépassée pour ${productName}. Vérifiez l'emballage et la conservation (sans goûter pour tester).`,
      };
    case 'expired':
      return {
        title: 'Freshy — Date dépassée',
        body: `La date indiquée pour ${productName} est dépassée. Type non précisé : ne supposez pas qu'il est sûr.`,
      };
  }
}

export function createNotificationDedupeKey(
  productId: string,
  notificationType: NotificationType,
  scheduledFor: string
): string {
  return `${productId}__${notificationType}__${scheduledFor}`;
}

export interface NotificationPreferenceFlags {
  notifyJ3: boolean;
  notifyJ1: boolean;
  notifyJ0: boolean;
}

export const DEFAULT_USER_PREFERENCES: Omit<UserPreferences, 'userId' | 'updatedAt'> = {
  notificationTime: '09:00',
  notifyJ3: true,
  notifyJ1: true,
  notifyJ0: true,
  pushEnabled: false,
};

export function mapDaysToNotificationType(
  daysRemaining: number,
  prefs: NotificationPreferenceFlags,
  product?: Pick<Product, 'expirationType'>
): NotificationType | null {
  if (daysRemaining === 3 && prefs.notifyJ3) return 'J-3';
  if (daysRemaining === 1 && prefs.notifyJ1) return 'J-1';
  if (daysRemaining === 0 && prefs.notifyJ0) return 'J-0';
  if (daysRemaining < 0) {
    const expType = product ? resolveExpirationType(product) : 'unknown';
    if (expType === 'use_by') return 'expired_dlc';
    if (expType === 'best_before') return 'expired_ddm';
    return 'expired';
  }
  return null;
}

function isPostExpiryNotificationType(type: NotificationType): boolean {
  return type === 'expired' || type === 'expired_dlc' || type === 'expired_ddm';
}

export function computeDueNotifications(
  products: (Pick<
    Product,
    'id' | 'userId' | 'name' | 'expirationDate' | 'status' | 'expirationType'
  > &
    Partial<
      Pick<
        Product,
        'packagingDamaged' | 'coldChainBroken' | 'storageCondition' | 'storageLocation'
      >
    >)[],
  existingNotifications: Pick<
    AppNotification,
    'productId' | 'notificationType' | 'scheduledFor'
  >[],
  prefs: NotificationPreferenceFlags,
  todayStr: string = getTodayDateString()
): AppNotification[] {
  const existingKeys = new Set(
    existingNotifications.map((n) =>
      createNotificationDedupeKey(n.productId, n.notificationType, n.scheduledFor)
    )
  );
  const existingPostExpiryKeys = new Set(
    existingNotifications
      .filter((n) => isPostExpiryNotificationType(n.notificationType))
      .map((n) => `${n.productId}__${n.notificationType}`)
  );

  const due: AppNotification[] = [];
  const nowIso = new Date().toISOString();

  for (const product of products) {
    if (product.status !== 'active') continue;

    let daysRemaining: number;
    try {
      daysRemaining = calculateDaysRemaining(product.expirationDate, todayStr);
    } catch {
      continue;
    }

    const safety = assessProductSafety(
      {
        expirationDate: product.expirationDate,
        status: product.status,
        quantity: 1,
        storageLocation: product.storageLocation ?? 'refrigerator',
        expirationType: product.expirationType,
        storageCondition: product.storageCondition,
        packagingDamaged: product.packagingDamaged,
        coldChainBroken: product.coldChainBroken,
      },
      todayStr
    );

    // Never prompt the user to consume a product with damaged packaging, broken cold chain, or unsafe storage
    if (safety.hasIntegrityWarning) {
      const safetyPostKey = `${product.id}__expired`;
      if (existingPostExpiryKeys.has(safetyPostKey)) {
        continue;
      }
      existingPostExpiryKeys.add(safetyPostKey);
      due.push({
        id: `${product.id}_safety_${todayStr}`,
        userId: product.userId,
        productId: product.id,
        productName: product.name,
        notificationType: 'expired',
        title: 'Freshy — Alerte sécurité',
        body: `Alerte sécurité pour ${product.name} : emballage abîmé, chaîne du froid rompue ou conservation inadaptée. Par précaution, jetez ce produit.`,
        scheduledFor: todayStr,
        sentAt: nowIso,
        status: 'sent',
      });
      continue;
    }

    const type = mapDaysToNotificationType(daysRemaining, prefs, product);
    if (!type) continue;

    if (isPostExpiryNotificationType(type)) {
      const postKey = `${product.id}__${type}`;
      if (existingPostExpiryKeys.has(postKey)) {
        continue;
      }
      existingPostExpiryKeys.add(postKey);
    } else {
      const dedupeKey = createNotificationDedupeKey(product.id, type, todayStr);
      if (existingKeys.has(dedupeKey)) {
        continue;
      }
      existingKeys.add(dedupeKey);
    }

    const { title, body } = buildNotificationMessage(product.name, type);

    due.push({
      id: `${product.id}_${type}_${todayStr}`,
      userId: product.userId,
      productId: product.id,
      productName: product.name,
      notificationType: type,
      title,
      body,
      scheduledFor: todayStr,
      sentAt: nowIso,
      status: 'sent',
    });
  }

  return due;
}
