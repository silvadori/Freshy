import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-config.json';
import { resolveAuthDomain } from './auth-domain';

// authDomain suit le domaine qui sert Freshy : le handler Firebase
// est proxifié sur la même origine (rewrites /__/auth/ de
// vercel.json), ce qui rend la redirection fiable partout.
const app = getApps().length
  ? getApp()
  : initializeApp({
      ...firebaseConfig,
      authDomain: resolveAuthDomain(
        typeof window !== 'undefined' ? window.location.hostname : null
      ),
    });

// Projet Firebase dédié freshy-23162 : base Firestore (default), sans
// identifiant de base nommée.
let firestoreInstance: Firestore;
try {
  firestoreInstance = initializeFirestore(app, {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager(),
    }),
  });
} catch {
  firestoreInstance = getFirestore(app);
}

export const db = firestoreInstance;
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

// Marqueur posé avant le départ vers Google : au retour, il permet
// de distinguer un simple chargement de page d'une connexion qui
// n'a abouti à aucun compte, pour afficher une erreur au lieu d'un
// silence.
const AUTH_PENDING_KEY = 'freshy-auth-pending';

function setAuthPending(): void {
  try {
    window.sessionStorage.setItem(AUTH_PENDING_KEY, '1');
  } catch {
    // Stockage indisponible : la connexion reste possible, seule
    // la détection d'échec silencieux est perdue.
  }
}

function consumeAuthPending(): boolean {
  try {
    const pending = window.sessionStorage.getItem(AUTH_PENDING_KEY) === '1';
    window.sessionStorage.removeItem(AUTH_PENDING_KEY);
    return pending;
  } catch {
    return false;
  }
}

export async function signInWithGoogle(): Promise<void> {
  // Redirection partout, bureau compris : la popup Firebase repose
  // sur une communication entre fenêtres que les navigateurs
  // modernes peuvent perdre sans erreur, l'utilisateur saisissait
  // son e-mail puis plus rien ne se passait. La redirection, avec
  // le handler proxifié sur le domaine de Freshy, est le flux
  // fiable sur bureau, mobile et PWA installée.
  setAuthPending();
  await signInWithRedirect(auth, googleAuthProvider);
}

export async function completeGoogleRedirectSignIn(): Promise<User | null> {
  const pending = consumeAuthPending();
  const result = await getRedirectResult(auth);
  if (result?.user) return result.user;
  if (pending) {
    await auth.authStateReady();
    if (!auth.currentUser) {
      throw Object.assign(new Error('Google redirect returned no user'), {
        code: 'freshy/redirect-sans-resultat',
      });
    }
    return auth.currentUser;
  }
  return null;
}

export function describeAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  if (code === 'auth/unauthorized-domain') {
    const host = typeof window !== 'undefined' ? window.location.hostname : 'ce domaine';
    return `Connexion Google bloquée : le domaine ${host} n'est pas autorisé dans Firebase Authentication. Ajoutez-le dans la console Firebase, Authentication, Settings, Authorized domains.`;
  }
  if (code === 'auth/network-request-failed') {
    return 'Connexion Google impossible : vérifiez votre connexion internet puis réessayez.';
  }
  if (code === 'freshy/redirect-sans-resultat') {
    return "La connexion Google n'a pas abouti. Fermez les autres onglets Freshy, puis réessayez. Si le problème persiste, videz le cache du site et recommencez.";
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return 'Connexion Google annulée avant la fin. Réessayez quand vous voulez.';
  }
  if (code === 'auth/operation-not-allowed') {
    return "Connexion Google désactivée dans Firebase Authentication. Activez le fournisseur Google dans la console Firebase.";
  }
  return `Connexion annulée ou impossible pour le moment${code ? ` (${code})` : ''}.`;
}
export const logOut = () => signOut(auth);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration (client is offline).');
      return false;
    }
    return true;
  }
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  await auth.authStateReady();
  const user: User | null = auth.currentUser;
  if (!user) {
    throw new Error('User must be signed in.');
  }
  const token = await user.getIdToken();
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers });
}
