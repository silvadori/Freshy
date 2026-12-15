// Domaine du handler d'authentification Firebase.
//
// En production, le handler est servi sur le domaine même de Freshy,
// proxifié par Vercel vers freshy-23162.firebaseapp.com (voir les
// rewrites /__/auth/ dans vercel.json). Le flux de connexion par
// redirection reste ainsi sur la même origine : les navigateurs
// modernes partitionnent le stockage des domaines tiers, ce qui
// faisait échouer silencieusement la popup et la redirection quand
// authDomain pointait sur firebaseapp.com depuis vercel.app.
//
// En développement local, on garde le domaine Firebase par défaut,
// localhost étant un domaine autorisé dans la console.
export const FIREBASE_AUTH_DOMAIN = 'freshy-23162.firebaseapp.com';

export function resolveAuthDomain(hostname: string | undefined | null): string {
  if (!hostname) return FIREBASE_AUTH_DOMAIN;
  const host = hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '[::1]') {
    return FIREBASE_AUTH_DOMAIN;
  }
  return host;
}
