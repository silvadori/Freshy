import type {
  AppNotification,
  OfflineMutation,
  Product,
  UserPreferences,
} from '../types/freshy.ts';
import { DEFAULT_USER_PREFERENCES } from './notifications-engine.ts';

const DB_NAME = 'freshy-offline-db';
const DB_VERSION = 1;

const STORES = {
  PRODUCTS: 'products',
  NOTIFICATIONS: 'notifications',
  PREFERENCES: 'preferences',
  MUTATIONS: 'mutations',
} as const;

// In-memory fallback for non-browser environments (e.g. unit tests)
const memoryStore = {
  products: new Map<string, Product>(),
  notifications: new Map<string, AppNotification>(),
  preferences: new Map<string, UserPreferences>(),
  mutations: new Map<string, OfflineMutation>(),
};

function hasIndexedDB(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORES.PRODUCTS)) {
        db.createObjectStore(STORES.PRODUCTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.NOTIFICATIONS)) {
        db.createObjectStore(STORES.NOTIFICATIONS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.PREFERENCES)) {
        db.createObjectStore(STORES.PREFERENCES, { keyPath: 'userId' });
      }
      if (!db.objectStoreNames.contains(STORES.MUTATIONS)) {
        db.createObjectStore(STORES.MUTATIONS, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function getAllFromStore<T>(storeName: string): Promise<T[]> {
  if (!hasIndexedDB()) {
    const map = memoryStore[storeName as keyof typeof memoryStore] as Map<string, T>;
    return Array.from(map.values());
  }
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as T[]) || []);
    req.onerror = () => reject(req.error);
  });
}

async function putInStore<T>(storeName: string, value: T, keyForMemory: string): Promise<void> {
  if (!hasIndexedDB()) {
    const map = memoryStore[storeName as keyof typeof memoryStore] as Map<string, T>;
    map.set(keyForMemory, value);
    return;
  }
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(value);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function deleteFromStore(storeName: string, key: string): Promise<void> {
  if (!hasIndexedDB()) {
    const map = memoryStore[storeName as keyof typeof memoryStore] as Map<string, unknown>;
    map.delete(key);
    return;
  }
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function replaceStoreItems<T>(
  storeName: string,
  items: T[],
  keyExtractor: (item: T) => string
): Promise<void> {
  if (!hasIndexedDB()) {
    const map = memoryStore[storeName as keyof typeof memoryStore] as Map<string, T>;
    map.clear();
    for (const item of items) {
      map.set(keyExtractor(item), item);
    }
    return;
  }
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    store.clear();
    for (const item of items) {
      store.put(item);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export const offlineStore = {
  async getProducts(userId: string): Promise<Product[]> {
    const all = await getAllFromStore<Product>(STORES.PRODUCTS);
    return all.filter((p) => p.userId === userId);
  },

  async saveProduct(product: Product): Promise<void> {
    await putInStore(STORES.PRODUCTS, product, product.id);
  },

  async deleteProduct(productId: string): Promise<void> {
    await deleteFromStore(STORES.PRODUCTS, productId);
  },

  async replaceUserProducts(userId: string, products: Product[]): Promise<void> {
    const all = await getAllFromStore<Product>(STORES.PRODUCTS);
    const others = all.filter((p) => p.userId !== userId);
    await replaceStoreItems(STORES.PRODUCTS, [...others, ...products], (p) => p.id);
  },

  async getNotifications(userId: string): Promise<AppNotification[]> {
    const all = await getAllFromStore<AppNotification>(STORES.NOTIFICATIONS);
    return all
      .filter((n) => n.userId === userId)
      .sort((a, b) => b.sentAt.localeCompare(a.sentAt));
  },

  async saveNotification(notification: AppNotification): Promise<void> {
    await putInStore(STORES.NOTIFICATIONS, notification, notification.id);
  },

  async replaceUserNotifications(
    userId: string,
    notifications: AppNotification[]
  ): Promise<void> {
    const all = await getAllFromStore<AppNotification>(STORES.NOTIFICATIONS);
    const others = all.filter((n) => n.userId !== userId);
    await replaceStoreItems(STORES.NOTIFICATIONS, [...others, ...notifications], (n) => n.id);
  },

  async getPreferences(userId: string): Promise<UserPreferences> {
    const all = await getAllFromStore<UserPreferences>(STORES.PREFERENCES);
    const found = all.find((p) => p.userId === userId);
    if (found) return found;
    return {
      userId,
      ...DEFAULT_USER_PREFERENCES,
      updatedAt: new Date().toISOString(),
    };
  },

  async savePreferences(prefs: UserPreferences): Promise<void> {
    await putInStore(STORES.PREFERENCES, prefs, prefs.userId);
  },

  async enqueueMutation(mutation: OfflineMutation): Promise<void> {
    await putInStore(STORES.MUTATIONS, mutation, mutation.id);
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.ready;
        const syncReg = reg as ServiceWorkerRegistration & {
          sync?: { register: (tag: string) => Promise<void> };
        };
        if (syncReg.sync) {
          await syncReg.sync.register('freshy-offline-sync');
        }
      } catch {
        // Background Sync API not supported on all browsers (e.g. Safari)
      }
    }
  },

  async getPendingMutations(): Promise<OfflineMutation[]> {
    const all = await getAllFromStore<OfflineMutation>(STORES.MUTATIONS);
    return all.sort((a, b) => a.timestamp - b.timestamp);
  },

  async removeMutation(id: string): Promise<void> {
    await deleteFromStore(STORES.MUTATIONS, id);
  },

  async clearMemoryForTests(): Promise<void> {
    memoryStore.products.clear();
    memoryStore.notifications.clear();
    memoryStore.preferences.clear();
    memoryStore.mutations.clear();
  },
};
