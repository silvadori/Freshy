import fs from 'fs';
import path from 'path';
import * as webpush from 'web-push';
import {
  computeDueNotifications,
  DEFAULT_USER_PREFERENCES,
  type NotificationPreferenceFlags,
} from '../lib/notifications-engine.ts';
import { getTodayDateString } from '../lib/expiration.ts';
import type {
  ExpirationType,
  NotificationType,
  StorageCondition,
  StorageLocation,
} from '../types/freshy.ts';

export interface PushSubscriptionPayload {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface SyncedProductEntry {
  id: string;
  name: string;
  expirationDate: string;
  expirationType?: ExpirationType;
  storageLocation?: StorageLocation;
  storageCondition?: StorageCondition;
  packagingDamaged?: boolean;
  coldChainBroken?: boolean;
  status: 'active' | 'consumed' | 'discarded';
}

export interface UserScheduleRecord {
  userId: string;
  subscription?: PushSubscriptionPayload;
  products: SyncedProductEntry[];
  notificationTime: string; // HH:MM
  preferences: NotificationPreferenceFlags;
  sentKeys: string[]; // `${productId}__${type}__${YYYY-MM-DD}`
}

interface SchedulerState {
  users: Record<string, UserScheduleRecord>;
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const STATE_FILE = path.resolve(DATA_DIR, 'scheduler-state.json');

function ensureSafeStatePath(): string {
  if (!STATE_FILE.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid state file path');
  }
  return STATE_FILE;
}

export function isVapidConfigured(): boolean {
  return Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);
}

export function getVapidPublicKey(): string | null {
  return process.env.VAPID_PUBLIC_KEY || null;
}

function configureWebPush(): boolean {
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  const subject = process.env.VAPID_SUBJECT || 'mailto:notifications@freshy.app';
  if (!pub || !priv) return false;
  webpush.setVapidDetails(subject, pub, priv);
  return true;
}

export function loadSchedulerState(): SchedulerState {
  try {
    const filePath = ensureSafeStatePath();
    if (!fs.existsSync(filePath)) {
      return { users: {} };
    }
    const raw = fs.readFileSync(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as SchedulerState;
    return parsed && typeof parsed.users === 'object' ? parsed : { users: {} };
  } catch {
    return { users: {} };
  }
}

export function saveSchedulerState(state: SchedulerState): void {
  try {
    const filePath = ensureSafeStatePath();
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(filePath, JSON.stringify(state, null, 2), 'utf-8');
  } catch (error) {
    console.error('Failed to persist scheduler state:', error);
  }
}

export function isValidPushEndpoint(endpoint: string): boolean {
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:') return false;
    const host = url.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function upsertUserSubscription(
  userId: string,
  subscription: PushSubscriptionPayload
): void {
  const state = loadSchedulerState();
  const existing = state.users[userId] || {
    userId,
    products: [],
    notificationTime: DEFAULT_USER_PREFERENCES.notificationTime,
    preferences: {
      notifyJ3: DEFAULT_USER_PREFERENCES.notifyJ3,
      notifyJ1: DEFAULT_USER_PREFERENCES.notifyJ1,
      notifyJ0: DEFAULT_USER_PREFERENCES.notifyJ0,
    },
    sentKeys: [],
  };
  existing.subscription = subscription;
  state.users[userId] = existing;
  saveSchedulerState(state);
}

export function removeUserSubscription(userId: string): void {
  const state = loadSchedulerState();
  if (state.users[userId]) {
    delete state.users[userId].subscription;
    saveSchedulerState(state);
  }
}

export function upsertUserSchedule(
  userId: string,
  products: SyncedProductEntry[],
  notificationTime: string,
  preferences: NotificationPreferenceFlags
): void {
  const state = loadSchedulerState();
  const existing = state.users[userId] || {
    userId,
    products: [],
    notificationTime: '09:00',
    preferences: { notifyJ3: true, notifyJ1: true, notifyJ0: true },
    sentKeys: [],
  };
  existing.products = products;
  existing.notificationTime = notificationTime;
  existing.preferences = preferences;
  state.users[userId] = existing;
  saveSchedulerState(state);
}

export async function sendTestPushToUser(
  userId: string
): Promise<{ delivered: boolean; reason?: string }> {
  if (!configureWebPush()) {
    return { delivered: false, reason: 'vapid_not_configured' };
  }
  const state = loadSchedulerState();
  const user = state.users[userId];
  if (!user?.subscription) {
    return { delivered: false, reason: 'no_subscription' };
  }

  try {
    await webpush.sendNotification(
      user.subscription,
      JSON.stringify({
        title: 'Freshy — Notification test',
        body: 'Les rappels anti-gaspi sont bien activés sur cet appareil.',
        url: '/',
        tag: 'freshy-test',
      })
    );
    return { delivered: true };
  } catch (error) {
    console.error('Test push delivery failed:', error);
    return { delivered: false, reason: 'delivery_failed' };
  }
}

export async function runScheduledExpirationCheck(options?: {
  forceAllTimes?: boolean;
  currentTimeHHMM?: string;
  todayStr?: string;
}): Promise<{ checkedUsers: number; notificationsDispatched: number }> {
  const now = new Date();
  const currentHHMM =
    options?.currentTimeHHMM ||
    `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const todayStr = options?.todayStr || getTodayDateString(now);
  const vapidReady = configureWebPush();

  const state = loadSchedulerState();
  let checkedUsers = 0;
  let notificationsDispatched = 0;
  let stateChanged = false;

  for (const user of Object.values(state.users)) {
    if (!options?.forceAllTimes && user.notificationTime !== currentHHMM) {
      continue;
    }
    checkedUsers += 1;

    const existingRecords = user.sentKeys.map((key) => {
      const [productId, notificationType, scheduledFor] = key.split('__');
      return {
        productId,
        notificationType: notificationType as NotificationType,
        scheduledFor,
      };
    });

    const due = computeDueNotifications(
      user.products.map((p) => ({
        ...p,
        userId: user.userId,
      })),
      existingRecords,
      user.preferences,
      todayStr
    );

    for (const notif of due) {
      const dedupeKey = `${notif.productId}__${notif.notificationType}__${notif.scheduledFor}`;
      user.sentKeys.push(dedupeKey);
      if (user.sentKeys.length > 500) {
        user.sentKeys = user.sentKeys.slice(-500);
      }
      stateChanged = true;

      if (vapidReady && user.subscription) {
        try {
          await webpush.sendNotification(
            user.subscription,
            JSON.stringify({
              title: notif.title,
              body: notif.body,
              url: `/?product=${encodeURIComponent(notif.productId)}`,
              tag: dedupeKey,
            })
          );
          notificationsDispatched += 1;
        } catch (err) {
          console.error('Web Push send error for user', user.userId, err);
        }
      }
    }
  }

  if (stateChanged) {
    saveSchedulerState(state);
  }

  return { checkedUsers, notificationsDispatched };
}
