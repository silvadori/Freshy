import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolveAuthDomain, FIREBASE_AUTH_DOMAIN } from '../src/lib/auth-domain.ts';

describe('connexion Google par redirection sur le domaine Freshy', () => {
  it('utilise le domaine qui sert Freshy en production', () => {
    expect(resolveAuthDomain('freshy-kappa.vercel.app')).toBe(
      'freshy-kappa.vercel.app'
    );
    expect(resolveAuthDomain('Freshy-Kappa.Vercel.App')).toBe(
      'freshy-kappa.vercel.app'
    );
  });

  it('garde le domaine Firebase en développement local', () => {
    expect(resolveAuthDomain('localhost')).toBe(FIREBASE_AUTH_DOMAIN);
    expect(resolveAuthDomain('127.0.0.1')).toBe(FIREBASE_AUTH_DOMAIN);
    expect(resolveAuthDomain(null)).toBe(FIREBASE_AUTH_DOMAIN);
    expect(resolveAuthDomain(undefined)).toBe(FIREBASE_AUTH_DOMAIN);
  });

  it('proxifie le handler Firebase sur le domaine Freshy, avant le repli SPA', () => {
    const vercel = JSON.parse(
      readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')
    ) as {
      rewrites: Array<{ source: string; destination: string }>;
      headers: Array<{
        source: string;
        headers: Array<{ key: string; value: string }>;
      }>;
    };
    const authRewriteIndex = vercel.rewrites.findIndex(
      (r) => r.source === '/__/auth/:path*'
    );
    expect(authRewriteIndex).toBeGreaterThanOrEqual(0);
    expect(vercel.rewrites[authRewriteIndex].destination).toBe(
      'https://freshy-23162.firebaseapp.com/__/auth/:path*'
    );
    const spaIndex = vercel.rewrites.findIndex((r) =>
      r.destination.includes('index.html')
    );
    expect(authRewriteIndex).toBeLessThan(spaIndex);

    const coop = vercel.headers
      .flatMap((h) => h.headers)
      .find((h) => h.key === 'Cross-Origin-Opener-Policy');
    expect(coop?.value).toBe('same-origin-allow-popups');
  });

  it("le service worker n'intercepte pas le handler d'authentification", () => {
    const sw = readFileSync(new URL('../src/sw.ts', import.meta.url), 'utf8');
    expect(sw).toContain('denylist: [/^\\/api\\//, /^\\/__\\//]');
  });
});
