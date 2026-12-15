import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, StaleWhileRevalidate } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';

interface SwGlobal {
  __WB_MANIFEST: Array<{ url: string; revision: string | null } | string>;
  skipWaiting: () => Promise<void>;
  clients: {
    claim: () => Promise<void>;
    matchAll: (opts?: { type?: string; includeUncontrolled?: boolean }) => Promise<Array<{
      url: string;
      focus?: () => Promise<void>;
      postMessage: (msg: unknown) => void;
    }>>;
    openWindow?: (url: string) => Promise<unknown>;
  };
  registration: {
    showNotification: (title: string, options?: NotificationOptions) => Promise<void>;
  };
  addEventListener: (type: string, listener: (event: any) => void) => void;
}

const sw = self as unknown as SwGlobal;

cleanupOutdatedCaches();
precacheAndRoute((self as unknown as SwGlobal).__WB_MANIFEST || []);

try {
  const navHandler = createHandlerBoundToURL('/index.html');
  const navRoute = new NavigationRoute(navHandler, {
    // /__/auth/ est le handler Firebase proxifié sur ce domaine :
    // le service worker ne doit jamais lui servir index.html, sinon
    // le retour de connexion Google casse.
    denylist: [/^\/api\//, /^\/__\//],
  });
  registerRoute(navRoute);
} catch {
  // In dev mode without precached index.html, Vite dev server handles navigation
}

registerRoute(
  ({ url }) =>
    url.origin === 'https://fonts.googleapis.com' ||
    url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'freshy-fonts-cache',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 15,
        maxAgeSeconds: 60 * 60 * 24 * 365,
      }),
    ],
  })
);

// Chunks chargés à la demande, par exemple scan et OCR : mis en cache
// après leur premier usage, sans alourdir le précache initial.
registerRoute(
  ({ url }) => url.pathname.startsWith('/assets/') && url.pathname.endsWith('.js'),
  new StaleWhileRevalidate({
    cacheName: 'freshy-chunks-cache',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 30,
        maxAgeSeconds: 60 * 60 * 24 * 30,
      }),
    ],
  })
);

registerRoute(
  ({ request, url }) =>
    request.destination === 'image' && url.pathname.startsWith('/src/assets/'),
  new StaleWhileRevalidate({
    cacheName: 'freshy-images-cache',
    plugins: [
      new ExpirationPlugin({
        maxEntries: 60,
        maxAgeSeconds: 60 * 60 * 24 * 30,
      }),
    ],
  })
);

sw.addEventListener('install', () => {
  void sw.skipWaiting();
});

sw.addEventListener('activate', (event: { waitUntil: (p: Promise<unknown>) => void }) => {
  event.waitUntil(sw.clients.claim());
});

sw.addEventListener(
  'push',
  (event: {
    data?: { json: () => any; text: () => string };
    waitUntil: (p: Promise<unknown>) => void;
  }) => {
    let payload: { title?: string; body?: string; url?: string; tag?: string } = {
      title: 'Freshy — Rappel péremption',
      body: 'Un produit arrive bientôt à expiration.',
      url: '/',
      tag: 'freshy-expiry',
    };

    try {
      if (event.data) {
        const parsed = event.data.json();
        payload = { ...payload, ...parsed };
      }
    } catch {
      if (event.data) {
        payload.body = event.data.text();
      }
    }

    event.waitUntil(
      sw.registration.showNotification(payload.title || 'Freshy', {
        body: payload.body,
        icon: '/pwa-192x192.png',
        badge: '/badge-96x96.png',
        tag: payload.tag || 'freshy-expiry',
        data: { url: payload.url || '/' },
      })
    );
  }
);

sw.addEventListener(
  'notificationclick',
  (event: {
    notification: { close: () => void; data?: { url?: string } };
    waitUntil: (p: Promise<unknown>) => void;
  }) => {
    event.notification.close();
    const targetUrl = event.notification.data?.url || '/';

    event.waitUntil(
      sw.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((clientList) => {
          for (const client of clientList) {
            if (client.focus) {
              return client.focus();
            }
          }
          if (sw.clients.openWindow) {
            return sw.clients.openWindow(targetUrl);
          }
          return undefined;
        })
    );
  }
);

sw.addEventListener(
  'sync',
  (event: { tag: string; waitUntil: (p: Promise<unknown>) => void }) => {
    if (event.tag === 'freshy-offline-sync') {
      event.waitUntil(
        sw.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
          for (const client of clients) {
            client.postMessage({ type: 'FRESHY_SYNC_REQUESTED' });
          }
        })
      );
    }
  }
);
