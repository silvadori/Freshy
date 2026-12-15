import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import type {
  AppNotification,
  OfflineMutation,
  Product,
  ProductInput,
  ProductStatus,
  UserPreferences,
} from '../types/freshy.ts';
import {
  normalizeProductSafetyFields,
  reconcileProductSafetyUpdates,
} from './expiration.ts';
import { authFetch, db, handleFirestoreError, OperationType } from './firebase.ts';
import {
  computeDueNotifications,
  DEFAULT_USER_PREFERENCES,
} from './notifications-engine.ts';
import { offlineStore } from './offline-queue.ts';

export const LOCAL_GUEST_UID = 'local_guest';

function generateId(prefix = 'prd'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function timestampToIso(value: unknown, fallback: string): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (typeof value === 'string') {
    return value;
  }
  return fallback;
}

function isOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine;
}

const PERMANENT_FIRESTORE_CODES = new Set([
  'permission-denied',
  'invalid-argument',
  'failed-precondition',
  'not-found',
  'already-exists',
  'out-of-range',
  'unimplemented',
]);

/**
 * Permanent errors will fail again on every replay, so the mutation must not
 * block the queue forever. Everything else (unavailable, deadline-exceeded,
 * aborted, resource-exhausted, internal, network) is treated as transient.
 */
export function isPermanentFirestoreError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && PERMANENT_FIRESTORE_CODES.has(code);
}

export function mutationBelongsToUser(
  mutation: OfflineMutation,
  userId: string
): boolean {
  if (mutation.userId) return mutation.userId === userId;
  // Legacy entries without userId: only a create payload can prove ownership.
  const payloadUserId = (mutation.payload as Partial<Product> | undefined)?.userId;
  return typeof payloadUserId === 'string' && payloadUserId === userId;
}

async function enqueueMutationForUser(
  userId: string,
  type: OfflineMutation['type'],
  productId: string,
  payload?: Partial<Product>
): Promise<void> {
  await offlineStore.enqueueMutation({
    id: generateId('mut'),
    userId,
    type,
    productId,
    ...(payload ? { payload } : {}),
    timestamp: Date.now(),
  });
}

function sanitizeProductFirestorePayload(
  product: Product,
  isCreate: boolean
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    userId: product.userId,
    name: product.name.trim().slice(0, 120),
    categoryId: product.categoryId,
    expirationDate: product.expirationDate,
    purchaseDate: product.purchaseDate,
    quantity: Number(product.quantity),
    unit: product.unit,
    storageLocation: product.storageLocation,
    status: product.status,
    updatedAt: serverTimestamp(),
  };

  if (product.imageUrl) {
    base.imageUrl = product.imageUrl.slice(0, 300000);
  }
  if (product.expirationType) {
    base.expirationType = product.expirationType;
  }
  if (product.postExpirationPolicy) {
    base.postExpirationPolicy = product.postExpirationPolicy;
  }
  if (product.storageCondition) {
    base.storageCondition = product.storageCondition;
  }
  if (product.packageStatus) {
    base.packageStatus = product.packageStatus;
  }
  if (typeof product.packagingDamaged === 'boolean') {
    base.packagingDamaged = product.packagingDamaged;
  }
  if (typeof product.coldChainBroken === 'boolean') {
    base.coldChainBroken = product.coldChainBroken;
  }
  if (typeof product.ddmReviewedUsable === 'boolean') {
    base.ddmReviewedUsable = product.ddmReviewedUsable;
  }
  if (product.ddmReviewedAt) {
    base.ddmReviewedAt = product.ddmReviewedAt.slice(0, 64);
  }
  if (product.notes && product.notes.trim().length > 0) {
    base.notes = product.notes.trim().slice(0, 500);
  }
  if (isCreate) {
    base.createdAt = serverTimestamp();
  }
  return base;
}

export async function syncScheduleWithServer(
  userId: string,
  products: Product[],
  prefs: UserPreferences
): Promise<void> {
  if (userId === LOCAL_GUEST_UID || !isOnline()) return;
  try {
    await authFetch('/api/products/sync-schedule', {
      method: 'POST',
      body: JSON.stringify({
        products: products
          .filter((p) => p.status === 'active')
          .slice(0, 200)
          .map((p) => ({
            id: p.id,
            name: p.name,
            expirationDate: p.expirationDate,
            status: p.status,
            expirationType: p.expirationType,
            storageLocation: p.storageLocation,
            storageCondition: p.storageCondition,
            packagingDamaged: p.packagingDamaged === true,
            coldChainBroken: p.coldChainBroken === true,
          })),
        preferences: {
          notificationTime: prefs.notificationTime,
          notifyJ3: prefs.notifyJ3,
          notifyJ1: prefs.notifyJ1,
          notifyJ0: prefs.notifyJ0,
          pushEnabled: prefs.pushEnabled,
        },
      }),
    });
  } catch {
    // Non-blocking background schedule sync
  }
}

export async function flushPendingMutations(userId: string): Promise<number> {
  if (userId === LOCAL_GUEST_UID || !isOnline()) return 0;
  const pending = await offlineStore.getPendingMutations();
  let flushed = 0;

  for (const mutation of pending) {
    // Never replay another account's mutations under the current session.
    if (!mutationBelongsToUser(mutation, userId)) continue;
    try {
      if (mutation.type === 'create' && mutation.payload) {
        const prod = normalizeProductSafetyFields(mutation.payload as Product);
        if (prod.userId !== userId) continue;
        const ref = doc(db, 'products', prod.id);
        await setDoc(ref, sanitizeProductFirestorePayload(prod, true));
      } else if (mutation.type === 'update' && mutation.payload) {
        const ref = doc(db, 'products', mutation.productId);
        const { id: _id, userId: _uid, createdAt: _c, ...rawRest } = mutation.payload;
        const cleanPatch: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(rawRest)) {
          if (v !== undefined) {
            cleanPatch[k] = v;
          }
        }
        if (
          rawRest.ddmReviewedUsable === false &&
          rawRest.ddmReviewedAt === undefined
        ) {
          cleanPatch.ddmReviewedAt = deleteField();
        }
        await updateDoc(ref, {
          ...cleanPatch,
          updatedAt: serverTimestamp(),
        });
      } else if (mutation.type === 'delete') {
        const ref = doc(db, 'products', mutation.productId);
        await deleteDoc(ref);
      }
      await offlineStore.removeMutation(mutation.id);
      flushed += 1;
    } catch (error) {
      if (isPermanentFirestoreError(error)) {
        // Drop the poisoned mutation so the rest of the queue can proceed.
        console.warn(
          'Offline mutation dropped after permanent Firestore error:',
          mutation.type,
          mutation.productId,
          error
        );
        await offlineStore.removeMutation(mutation.id);
        continue;
      }
      console.warn('Offline mutation flush deferred:', error);
      break;
    }
  }

  return flushed;
}

export async function loadProducts(userId: string): Promise<Product[]> {
  if (userId === LOCAL_GUEST_UID || !isOnline()) {
    return offlineStore.getProducts(userId);
  }

  await flushPendingMutations(userId);

  const path = 'products';
  try {
    const q = query(collection(db, path), where('userId', '==', userId), limit(200));
    const snap = await getDocs(q);
    const nowIso = new Date().toISOString();
    const list: Product[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        userId: String(data.userId),
        name: String(data.name),
        imageUrl: data.imageUrl ? String(data.imageUrl) : undefined,
        categoryId: data.categoryId,
        expirationDate: String(data.expirationDate),
        purchaseDate: String(data.purchaseDate),
        quantity: Number(data.quantity),
        unit: data.unit,
        storageLocation: data.storageLocation,
        expirationType: data.expirationType,
        postExpirationPolicy: data.postExpirationPolicy,
        storageCondition: data.storageCondition,
        packageStatus: data.packageStatus,
        packagingDamaged:
          typeof data.packagingDamaged === 'boolean' ? data.packagingDamaged : undefined,
        coldChainBroken:
          typeof data.coldChainBroken === 'boolean' ? data.coldChainBroken : undefined,
        ddmReviewedUsable:
          typeof data.ddmReviewedUsable === 'boolean' ? data.ddmReviewedUsable : undefined,
        ddmReviewedAt: data.ddmReviewedAt ? String(data.ddmReviewedAt) : undefined,
        notes: data.notes ? String(data.notes) : undefined,
        status: data.status,
        createdAt: timestampToIso(data.createdAt, nowIso),
        updatedAt: timestampToIso(data.updatedAt, nowIso),
      };
    });
    await offlineStore.replaceUserProducts(userId, list);
    return list;
  } catch (error) {
    // If offline at network layer, fall back cleanly to IndexedDB cache
    if (!isOnline()) {
      return offlineStore.getProducts(userId);
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createProduct(
  userId: string,
  input: ProductInput
): Promise<Product> {
  const nowIso = new Date().toISOString();
  const product: Product = normalizeProductSafetyFields({
    id: generateId('prd'),
    userId,
    name: input.name.trim().slice(0, 120),
    imageUrl: input.imageUrl,
    categoryId: input.categoryId,
    expirationDate: input.expirationDate,
    purchaseDate: input.purchaseDate,
    quantity: Number(input.quantity) > 0 ? Number(input.quantity) : 1,
    unit: input.unit,
    storageLocation: input.storageLocation,
    expirationType: input.expirationType,
    postExpirationPolicy: input.postExpirationPolicy,
    storageCondition: input.storageCondition,
    packageStatus: input.packageStatus,
    packagingDamaged: input.packagingDamaged,
    coldChainBroken: input.coldChainBroken,
    ddmReviewedUsable: input.ddmReviewedUsable,
    ddmReviewedAt: input.ddmReviewedAt,
    notes: input.notes?.trim() || undefined,
    status: input.status ?? 'active',
    createdAt: nowIso,
    updatedAt: nowIso,
  });

  await offlineStore.saveProduct(product);

  if (userId === LOCAL_GUEST_UID) {
    return product;
  }

  if (!isOnline()) {
    await enqueueMutationForUser(userId, 'create', product.id, product);
    return product;
  }

  const path = `products/${product.id}`;
  try {
    await setDoc(doc(db, 'products', product.id), sanitizeProductFirestorePayload(product, true));
    return product;
  } catch (error) {
    if (!isPermanentFirestoreError(error)) {
      await enqueueMutationForUser(userId, 'create', product.id, product);
      return product;
    }
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateProductDetails(
  userId: string,
  product: Product,
  updates: Partial<ProductInput>
): Promise<Product> {
  const nowIso = new Date().toISOString();
  const updated = reconcileProductSafetyUpdates(product, {
    ...updates,
    name: (updates.name ?? product.name).trim().slice(0, 120),
    quantity: Number(updates.quantity ?? product.quantity),
    notes:
      updates.notes !== undefined
        ? updates.notes.trim() || undefined
        : product.notes,
    updatedAt: nowIso,
  });

  await offlineStore.saveProduct(updated);

  if (userId === LOCAL_GUEST_UID) {
    return updated;
  }

  const patch: Record<string, unknown> = {
    name: updated.name,
    categoryId: updated.categoryId,
    expirationDate: updated.expirationDate,
    purchaseDate: updated.purchaseDate,
    quantity: updated.quantity,
    unit: updated.unit,
    storageLocation: updated.storageLocation,
    updatedAt: serverTimestamp(),
  };
  if (updated.imageUrl !== undefined) {
    patch.imageUrl = updated.imageUrl.slice(0, 300000);
  }
  if (updated.expirationType !== undefined) {
    patch.expirationType = updated.expirationType;
  }
  if (updated.postExpirationPolicy !== undefined) {
    patch.postExpirationPolicy = updated.postExpirationPolicy;
  }
  if (updated.storageCondition !== undefined) {
    patch.storageCondition = updated.storageCondition;
  }
  if (updated.packageStatus !== undefined) {
    patch.packageStatus = updated.packageStatus;
  }
  if (updated.packagingDamaged !== undefined) {
    patch.packagingDamaged = updated.packagingDamaged;
  }
  if (updated.coldChainBroken !== undefined) {
    patch.coldChainBroken = updated.coldChainBroken;
  }
  if (updated.ddmReviewedUsable !== undefined) {
    patch.ddmReviewedUsable = updated.ddmReviewedUsable;
  }
  if (updated.ddmReviewedAt !== undefined) {
    patch.ddmReviewedAt = updated.ddmReviewedAt.slice(0, 64);
  } else if (product.ddmReviewedAt !== undefined) {
    patch.ddmReviewedAt = deleteField();
  }
  if (updated.notes !== undefined) {
    patch.notes = updated.notes.slice(0, 500);
  } else if (product.notes !== undefined && updates.notes !== undefined) {
    patch.notes = deleteField();
  }

  const mutationPayload: Partial<Product> = {
    name: updated.name,
    imageUrl: updated.imageUrl,
    categoryId: updated.categoryId,
    expirationDate: updated.expirationDate,
    purchaseDate: updated.purchaseDate,
    quantity: updated.quantity,
    unit: updated.unit,
    storageLocation: updated.storageLocation,
    expirationType: updated.expirationType,
    postExpirationPolicy: updated.postExpirationPolicy,
    storageCondition: updated.storageCondition,
    packageStatus: updated.packageStatus,
    packagingDamaged: updated.packagingDamaged,
    coldChainBroken: updated.coldChainBroken,
    ddmReviewedUsable: updated.ddmReviewedUsable,
    ddmReviewedAt: updated.ddmReviewedAt,
    notes: updated.notes,
  };

  if (!isOnline()) {
    await enqueueMutationForUser(userId, 'update', product.id, mutationPayload);
    return updated;
  }

  const path = `products/${product.id}`;
  try {
    await updateDoc(doc(db, 'products', product.id), patch);
    return updated;
  } catch (error) {
    if (!isPermanentFirestoreError(error)) {
      await enqueueMutationForUser(userId, 'update', product.id, mutationPayload);
      return updated;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateProductStatus(
  userId: string,
  product: Product,
  status: ProductStatus
): Promise<Product> {
  const nowIso = new Date().toISOString();
  const updated: Product = {
    ...product,
    status,
    updatedAt: nowIso,
  };

  await offlineStore.saveProduct(updated);

  if (userId === LOCAL_GUEST_UID) {
    return updated;
  }

  if (!isOnline()) {
    await enqueueMutationForUser(userId, 'update', product.id, { status });
    return updated;
  }

  const path = `products/${product.id}`;
  try {
    await updateDoc(doc(db, 'products', product.id), {
      status,
      updatedAt: serverTimestamp(),
    });
    return updated;
  } catch (error) {
    if (!isPermanentFirestoreError(error)) {
      await enqueueMutationForUser(userId, 'update', product.id, { status });
      return updated;
    }
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeProduct(userId: string, productId: string): Promise<void> {
  await offlineStore.deleteProduct(productId);

  if (userId === LOCAL_GUEST_UID) {
    return;
  }

  if (!isOnline()) {
    await enqueueMutationForUser(userId, 'delete', productId);
    return;
  }

  const path = `products/${productId}`;
  try {
    await deleteDoc(doc(db, 'products', productId));
  } catch (error) {
    if (!isPermanentFirestoreError(error)) {
      await enqueueMutationForUser(userId, 'delete', productId);
      return;
    }
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadPreferences(userId: string): Promise<UserPreferences> {
  if (userId === LOCAL_GUEST_UID || !isOnline()) {
    return offlineStore.getPreferences(userId);
  }

  const path = `userPreferences/${userId}`;
  try {
    const snap = await getDoc(doc(db, 'userPreferences', userId));
    if (!snap.exists()) {
      const defaults: UserPreferences = {
        userId,
        ...DEFAULT_USER_PREFERENCES,
        updatedAt: new Date().toISOString(),
      };
      await offlineStore.savePreferences(defaults);
      return defaults;
    }
    const data = snap.data();
    const prefs: UserPreferences = {
      userId,
      notificationTime: String(data.notificationTime || '09:00'),
      notifyJ3: Boolean(data.notifyJ3),
      notifyJ1: Boolean(data.notifyJ1),
      notifyJ0: Boolean(data.notifyJ0),
      pushEnabled: Boolean(data.pushEnabled),
      updatedAt: timestampToIso(data.updatedAt, new Date().toISOString()),
    };
    await offlineStore.savePreferences(prefs);
    return prefs;
  } catch (error) {
    if (!isOnline()) {
      return offlineStore.getPreferences(userId);
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveUserPreferences(prefs: UserPreferences): Promise<UserPreferences> {
  const updated: UserPreferences = {
    ...prefs,
    updatedAt: new Date().toISOString(),
  };
  await offlineStore.savePreferences(updated);

  if (prefs.userId === LOCAL_GUEST_UID || !isOnline()) {
    return updated;
  }

  const path = `userPreferences/${prefs.userId}`;
  try {
    await setDoc(doc(db, 'userPreferences', prefs.userId), {
      userId: prefs.userId,
      notificationTime: updated.notificationTime,
      notifyJ3: updated.notifyJ3,
      notifyJ1: updated.notifyJ1,
      notifyJ0: updated.notifyJ0,
      pushEnabled: updated.pushEnabled,
      updatedAt: serverTimestamp(),
    });
    return updated;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadNotifications(userId: string): Promise<AppNotification[]> {
  if (userId === LOCAL_GUEST_UID || !isOnline()) {
    return offlineStore.getNotifications(userId);
  }

  const path = 'notifications';
  try {
    const q = query(collection(db, path), where('userId', '==', userId), limit(100));
    const snap = await getDocs(q);
    const nowIso = new Date().toISOString();
    const list: AppNotification[] = snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          userId: String(data.userId),
          productId: String(data.productId),
          productName: String(data.productName),
          notificationType: data.notificationType,
          title: String(data.title),
          body: String(data.body),
          scheduledFor: String(data.scheduledFor),
          sentAt: timestampToIso(data.sentAt, nowIso),
          status: data.status,
        };
      })
      .sort((a, b) => b.sentAt.localeCompare(a.sentAt));

    await offlineStore.replaceUserNotifications(userId, list);
    return list;
  } catch (error) {
    if (!isOnline()) {
      return offlineStore.getNotifications(userId);
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function generateAndPersistDueNotifications(
  userId: string,
  products: Product[],
  existing: AppNotification[],
  prefs: UserPreferences
): Promise<AppNotification[]> {
  const due = computeDueNotifications(products, existing, prefs);
  if (due.length === 0) return existing;

  for (const notif of due) {
    await offlineStore.saveNotification(notif);
    if (userId !== LOCAL_GUEST_UID && isOnline()) {
      const path = `notifications/${notif.id}`;
      try {
        await setDoc(doc(db, 'notifications', notif.id), {
          userId: notif.userId,
          productId: notif.productId,
          productName: notif.productName,
          notificationType: notif.notificationType,
          title: notif.title,
          body: notif.body,
          scheduledFor: notif.scheduledFor,
          sentAt: serverTimestamp(),
          status: notif.status,
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    }
  }

  return [...due, ...existing].sort((a, b) => b.sentAt.localeCompare(a.sentAt));
}

export async function markNotificationRead(
  userId: string,
  notif: AppNotification
): Promise<AppNotification> {
  if (notif.status === 'read') return notif;
  const updated: AppNotification = { ...notif, status: 'read' };
  await offlineStore.saveNotification(updated);

  if (userId !== LOCAL_GUEST_UID && isOnline()) {
    const path = `notifications/${notif.id}`;
    try {
      await updateDoc(doc(db, 'notifications', notif.id), { status: 'read' });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }
  return updated;
}

/**
 * Migrates local guest products to a newly signed-in user's account once.
 */
export async function migrateGuestProductsToUser(uid: string): Promise<number> {
  const guestProducts = await offlineStore.getProducts(LOCAL_GUEST_UID);
  if (guestProducts.length === 0) return 0;

  let migrated = 0;
  for (const gp of guestProducts) {
    await createProduct(uid, {
      name: gp.name,
      imageUrl: gp.imageUrl,
      categoryId: gp.categoryId,
      expirationDate: gp.expirationDate,
      purchaseDate: gp.purchaseDate,
      quantity: gp.quantity,
      unit: gp.unit,
      storageLocation: gp.storageLocation,
      expirationType: gp.expirationType,
      postExpirationPolicy: gp.postExpirationPolicy,
      storageCondition: gp.storageCondition,
      packageStatus: gp.packageStatus,
      packagingDamaged: gp.packagingDamaged,
      coldChainBroken: gp.coldChainBroken,
      ddmReviewedUsable: gp.ddmReviewedUsable,
      ddmReviewedAt: gp.ddmReviewedAt,
      notes: gp.notes,
      status: gp.status,
    });
    await offlineStore.deleteProduct(gp.id);
    migrated += 1;
  }
  return migrated;
}
