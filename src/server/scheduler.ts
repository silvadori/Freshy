import fs from 'fs';
import path from 'path';
import * as webpush from 'web-push';
import {
  computeDueNotifications,
  DEFAULT_USER_PREFERENCES,
  type NotificationPreferenceFlags,
} from '../lib/notifications-engine.js';
import { getTodayDateString } from '../lib/expiration.js';
import type {
  ExpirationType,
  NotificationType,
  StorageCondition,
  StorageLocation,
} from '../types/freshy.js';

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

// On Vercel the project filesystem is read-only and ephemeral: keep the
// scheduler state in /tmp so writes succeed, knowing it does not survive
// between function instances. Durable storage (Firestore) is still needed
// for reliable Web Push reminders in production.
const DATA_DIR = process.env.VERCEL
  ? path.resolve('/tmp', 'freshy-data')
  : path.resolve(process.cwd(), '.data');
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
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    try {
      fs.chmodSync(DATA_DIR, 0o700);
    } catch {
      // Best effort on filesystems without POSIX permissions.
    }
    // Atomic write: a crash mid-write must not corrupt the previous state.
    const tmpPath = `${filePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), {
      encoding: 'utf-8',
      mode: 0o600,
    });
    fs.renameSync(tmpPath, filePath);
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {
      // Best effort on filesystems without POSIX permissions.
    }
  } catch (error) {
    console.error('Failed to persist scheduler state:', error);
  }
}

const ALLOWED_PUSH_HOSTS = new Set([
  'fcm.googleapis.com',
  'updates.push.services.mozilla.com',
  'web.push.apple.com',
]);

/**
 * SSRF guard: only legitimate Web Push services may receive server-side
 * requests. Anything else (internal hosts, arbitrary public hosts,
 * credentials in the URL, non-443 ports) is refused.
 */
export function isValidPushEndpoint(endpoint: string): boolean {
  if (typeof endpoint !== 'string' || endpoint.length === 0 || endpoint.length > 2048) {
    return false;
  }
  try {
    const url = new URL(endpoint);
    if (url.protocol !== 'https:') return false;
    if (url.username || url.password) return false;
    if (url.port && url.port !== '443') return false;
    const host = url.hostname.toLowerCase();
    if (ALLOWED_PUSH_HOSTS.has(host)) return true;
    if (host.endsWith('.notify.windows.com')) return true;
    return false;
  } catch {
    return false;
  }
}

const PUSH_SEND_TIMEOUT_MS = 10_000;

function isGoneSubscriptionError(error: unknown): boolean {
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return status === 404 || status === 410;
}

async function sendPushWithTimeout(
  subscription: PushSubscriptionPayload,
  payload: string
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      webpush.sendNotification(subscription, payload),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error('Web Push send timeout')),
          PUSH_SEND_TIMEOUT_MS
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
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
    await sendPushWithTimeout(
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
    if (isGoneSubscriptionError(error)) {
      removeUserSubscription(userId);
      return { delivered: false, reason: 'subscription_gone' };
    }
    console.error('Test push delivery failed:', error);
    return { delivered: false, reason: 'delivery_failed' };
  }
}

let expirationCheckRunning = false;

export async function runScheduledExpirationCheck(options?: {
  forceAllTimes?: boolean;
  currentTimeHHMM?: string;
  todayStr?: string;
}): Promise<{ checkedUsers: number; notificationsDispatched: number }> {
  if (expirationCheckRunning) {
    return { checkedUsers: 0, notificationsDispatched: 0 };
  }
  expirationCheckRunning = true;
  try {
    return await runExpirationCheckLocked(options);
  } finally {
    expirationCheckRunning = false;
  }
}

async function runExpirationCheckLocked(options?: {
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
      if (!vapidReady || !user.subscription) {
        // Not delivered: do not mark as sent, a later run must retry.
        continue;
      }
      try {
        await sendPushWithTimeout(
          user.subscription,
          JSON.stringify({
            title: notif.title,
            body: notif.body,
            url: `/?product=${encodeURIComponent(notif.productId)}`,
            tag: dedupeKey,
          })
        );
        // Mark as sent only after a successful delivery.
        user.sentKeys.push(dedupeKey);
        if (user.sentKeys.length > 500) {
          user.sentKeys = user.sentKeys.slice(-500);
        }
        stateChanged = true;
        notificationsDispatched += 1;
      } catch (err) {
        if (isGoneSubscriptionError(err)) {
          delete user.subscription;
          stateChanged = true;
          console.warn('Web Push subscription gone, removed for user', user.userId);
          break;
        }
        console.error('Web Push send error for user', user.userId, err);
      }
    }
  }

  if (stateChanged) {
    saveSchedulerState(state);
  }

  return { checkedUsers, notificationsDispatched };
}
