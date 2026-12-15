import { authFetch } from './firebase.ts';

export interface PushStatusInfo {
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  serverConfigured: boolean;
  publicKey: string | null;
  subscribed: boolean;
  isStandalone: boolean;
  isIOS: boolean;
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export async function getPushStatusInfo(): Promise<PushStatusInfo> {
  const supported =
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window;

  const isStandalone =
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true);

  const ua = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
  const isIOS = /iphone|ipad|ipod/.test(ua);

  let serverConfigured = false;
  let publicKey: string | null = null;
  try {
    const res = await fetch('/api/push/status');
    if (res.ok) {
      const data = await res.json();
      serverConfigured = Boolean(data.configured);
      publicKey = data.publicKey || null;
    }
  } catch {
    // Offline or server unreachable
  }

  let subscribed = false;
  if (supported && 'serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const existingSub = await reg?.pushManager?.getSubscription();
      subscribed = Boolean(existingSub);
    } catch {
      subscribed = false;
    }
  }

  return {
    supported,
    permission: supported ? Notification.permission : 'unsupported',
    serverConfigured,
    publicKey,
    subscribed,
    isStandalone,
    isIOS,
  };
}

export async function subscribeToWebPush(
  publicKey: string | null,
  isSignedIn: boolean
): Promise<{ ok: boolean; mode: 'web_push' | 'local_notification'; reason?: string }> {
  if (!('Notification' in window)) {
    return { ok: false, mode: 'local_notification', reason: 'Notifications non supportées.' };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      mode: 'local_notification',
      reason: 'Permission refusée dans les réglages du navigateur.',
    };
  }

  if (!publicKey || !('serviceWorker' in navigator) || !('PushManager' in window)) {
    return {
      ok: true,
      mode: 'local_notification',
      reason:
        "Clés Push serveur (VAPID) non configurées : les notifications in-app et locales sont activées.",
    };
  }

  try {
    const registration = await navigator.serviceWorker.ready;
    const keyBytes = urlBase64ToUint8Array(publicKey);
    // Un ancien abonnement créé avec une autre clé VAPID fait échouer
    // subscribe() en silence : on le retire avant de réabonner.
    const existing = await registration.pushManager.getSubscription();
    if (existing) {
      const existingKey = existing.options?.applicationServerKey;
      const existingBytes = existingKey ? new Uint8Array(existingKey) : null;
      const sameKey =
        existingBytes !== null &&
        existingBytes.length === keyBytes.length &&
        existingBytes.every((byte, i) => byte === keyBytes[i]);
      if (!sameKey) {
        await existing.unsubscribe();
      }
    }
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyBytes.buffer as ArrayBuffer,
    });

    if (isSignedIn) {
      const res = await authFetch('/api/push/subscribe', {
        method: 'POST',
        body: JSON.stringify({ subscription: subscription.toJSON() }),
      });
      if (!res.ok) {
        return { ok: false, mode: 'web_push', reason: "Échec de l'enregistrement serveur." };
      }
    }

    if (!isSignedIn) {
      return {
        ok: true,
        mode: 'web_push',
        reason:
          'Notifications activées sur cet appareil. Connectez votre compte Google pour recevoir aussi les rappels planifiés du serveur.',
      };
    }
    return { ok: true, mode: 'web_push' };
  } catch (err) {
    return {
      ok: false,
      mode: 'local_notification',
      reason: `Abonnement Web Push impossible : ${err instanceof Error ? err.message : 'erreur inconnue'}. Les alertes in-app restent actives.`,
    };
  }
}

export async function syncExistingPushSubscription(): Promise<boolean> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return false;
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (!subscription) return false;
  const res = await authFetch('/api/push/subscribe', {
    method: 'POST',
    body: JSON.stringify({ subscription: subscription.toJSON() }),
  });
  return res.ok;
}

export async function unsubscribeFromWebPush(isSignedIn: boolean): Promise<void> {
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager?.getSubscription();
      if (sub) {
        await sub.unsubscribe();
      }
    }
    if (isSignedIn) {
      await authFetch('/api/push/unsubscribe', { method: 'POST' });
    }
  } catch {
    // Non-blocking
  }
}

export async function showInstantLocalNotification(title: string, body: string): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg) {
        await reg.showNotification(title, {
          body,
          icon: '/pwa-192x192.png',
          badge: '/badge-96x96.png',
        });
        return;
      }
    }
    new Notification(title, { body, icon: '/pwa-192x192.png' });
  } catch {
    // Fallback quietly to in-app notification center
  }
}
