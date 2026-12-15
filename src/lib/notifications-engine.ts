import type {
  AppNotification,
  NotificationType,
  Product,
  UserPreferences,
} from '../types/freshy.ts';
import { calculateDaysRemaining, getTodayDateString } from './expiration.ts';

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
    case 'expired':
      return {
        title: 'Freshy — Produit expiré',
        body: `${productName} a dépassé sa date de péremption.`,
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
  prefs: NotificationPreferenceFlags
): NotificationType | null {
  if (daysRemaining === 3 && prefs.notifyJ3) return 'J-3';
  if (daysRemaining === 1 && prefs.notifyJ1) return 'J-1';
  if (daysRemaining === 0 && prefs.notifyJ0) return 'J-0';
  return null;
}

export function computeDueNotifications(
  products: Pick<Product, 'id' | 'userId' | 'name' | 'expirationDate' | 'status'>[],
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

    const type = mapDaysToNotificationType(daysRemaining, prefs);
    if (!type) continue;

    const dedupeKey = createNotificationDedupeKey(product.id, type, todayStr);
    if (existingKeys.has(dedupeKey)) {
      continue;
    }

    existingKeys.add(dedupeKey);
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
