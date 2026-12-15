import { describe, expect, it } from 'vitest';
import {
  DELAI_REAFFICHAGE_JOURS,
  delaiRefusEcoule,
  doitAfficherInvite,
  estIOS,
  estInstallee,
  estMobile,
} from '../src/lib/pwa-install.ts';

const UA_IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const UA_IPAD =
  'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const UA_IPADOS =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
const UA_ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';
const UA_BUREAU =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const UA_MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

describe('détection iOS', () => {
  it('reconnaît iPhone et iPad', () => {
    expect(estIOS({ userAgent: UA_IPHONE })).toBe(true);
    expect(estIOS({ userAgent: UA_IPAD })).toBe(true);
  });

  it('reconnaît iPadOS qui se déclare comme un Mac tactile', () => {
    expect(estIOS({ userAgent: UA_IPADOS, platform: 'MacIntel', maxTouchPoints: 5 })).toBe(true);
  });

  it('ne confond pas un vrai Mac avec iOS', () => {
    expect(estIOS({ userAgent: UA_MAC, platform: 'MacIntel', maxTouchPoints: 0 })).toBe(false);
    expect(estIOS({ userAgent: UA_MAC, platform: 'MacIntel', maxTouchPoints: 1 })).toBe(false);
  });

  it('refuse Android et bureau', () => {
    expect(estIOS({ userAgent: UA_ANDROID })).toBe(false);
    expect(estIOS({ userAgent: UA_BUREAU })).toBe(false);
  });
});

describe('détection mobile', () => {
  it('reconnaît les téléphones par agent utilisateur', () => {
    expect(estMobile({ userAgent: UA_IPHONE })).toBe(true);
    expect(estMobile({ userAgent: UA_ANDROID })).toBe(true);
    expect(estMobile({ userAgent: UA_IPAD })).toBe(true);
  });

  it('reconnaît un iPad iPadOS malgré son agent Mac', () => {
    expect(
      estMobile({ userAgent: UA_IPADOS, platform: 'MacIntel', maxTouchPoints: 5 })
    ).toBe(true);
  });

  it('reconnaît un petit écran tactile même sans agent mobile', () => {
    expect(
      estMobile({ userAgent: UA_BUREAU, pointeurTactile: true, largeurEcran: 390 })
    ).toBe(true);
  });

  it('ne montre rien sur ordinateur de bureau', () => {
    expect(
      estMobile({ userAgent: UA_BUREAU, pointeurTactile: false, largeurEcran: 1920 })
    ).toBe(false);
    expect(estMobile({ userAgent: UA_MAC, pointeurTactile: false, largeurEcran: 1440 })).toBe(
      false
    );
  });

  it('un grand écran tactile de bureau reste un bureau', () => {
    expect(
      estMobile({ userAgent: UA_BUREAU, pointeurTactile: true, largeurEcran: 1600 })
    ).toBe(false);
  });
});

describe('détection application installée', () => {
  it('détecte le mode standalone', () => {
    expect(estInstallee({ modeStandalone: true })).toBe(true);
  });

  it('détecte navigator.standalone sur iOS', () => {
    expect(estInstallee({ modeStandalone: false, standaloneIOS: true })).toBe(true);
  });

  it('détecte une installation confirmée lors d’une visite précédente', () => {
    expect(estInstallee({ modeStandalone: false, installationConfirmee: true })).toBe(true);
  });

  it('reste fausse dans un navigateur classique', () => {
    expect(estInstallee({ modeStandalone: false })).toBe(false);
    expect(estInstallee({ modeStandalone: false, standaloneIOS: false })).toBe(false);
  });
});

describe('délai après refus', () => {
  const maintenant = Date.parse('2026-12-15T12:00:00.000Z');
  const ilYAJours = (jours: number) =>
    new Date(maintenant - jours * 24 * 60 * 60 * 1000).toISOString();

  it('autorise sans refus précédent', () => {
    expect(delaiRefusEcoule(null, maintenant)).toBe(true);
    expect(delaiRefusEcoule(undefined, maintenant)).toBe(true);
    expect(delaiRefusEcoule('', maintenant)).toBe(true);
  });

  it('bloque pendant 14 jours après un refus', () => {
    expect(delaiRefusEcoule(ilYAJours(0), maintenant)).toBe(false);
    expect(delaiRefusEcoule(ilYAJours(13), maintenant)).toBe(false);
  });

  it('autorise à partir de 14 jours', () => {
    expect(DELAI_REAFFICHAGE_JOURS).toBe(14);
    expect(delaiRefusEcoule(ilYAJours(14), maintenant)).toBe(true);
    expect(delaiRefusEcoule(ilYAJours(30), maintenant)).toBe(true);
  });

  it('ignore une valeur illisible et attend si la date est dans le futur', () => {
    expect(delaiRefusEcoule('pas une date', maintenant)).toBe(true);
    expect(delaiRefusEcoule(ilYAJours(-2), maintenant)).toBe(false);
  });
});

describe('décision d’affichage de la bannière', () => {
  const maintenant = Date.parse('2026-12-15T12:00:00.000Z');

  it('affiche sur Android quand l’invite native est disponible', () => {
    expect(
      doitAfficherInvite({
        mobile: true,
        installee: false,
        ios: false,
        inviteNativeDisponible: true,
        maintenant,
      })
    ).toBe(true);
  });

  it('affiche les instructions sur iOS sans invite native', () => {
    expect(
      doitAfficherInvite({
        mobile: true,
        installee: false,
        ios: true,
        inviteNativeDisponible: false,
        maintenant,
      })
    ).toBe(true);
  });

  it('n’affiche rien sur bureau, même installable', () => {
    expect(
      doitAfficherInvite({
        mobile: false,
        installee: false,
        ios: false,
        inviteNativeDisponible: true,
        maintenant,
      })
    ).toBe(false);
  });

  it('n’affiche rien si déjà installée', () => {
    expect(
      doitAfficherInvite({
        mobile: true,
        installee: true,
        ios: true,
        inviteNativeDisponible: true,
        maintenant,
      })
    ).toBe(false);
  });

  it('attend l’invite native sur Android', () => {
    expect(
      doitAfficherInvite({
        mobile: true,
        installee: false,
        ios: false,
        inviteNativeDisponible: false,
        maintenant,
      })
    ).toBe(false);
  });

  it('respecte le délai de 14 jours après un refus', () => {
    const refusRecent = new Date(maintenant - 3 * 24 * 60 * 60 * 1000).toISOString();
    const refusAncien = new Date(maintenant - 20 * 24 * 60 * 60 * 1000).toISOString();
    expect(
      doitAfficherInvite({
        mobile: true,
        installee: false,
        ios: true,
        inviteNativeDisponible: false,
        dernierRefus: refusRecent,
        maintenant,
      })
    ).toBe(false);
    expect(
      doitAfficherInvite({
        mobile: true,
        installee: false,
        ios: true,
        inviteNativeDisponible: false,
        dernierRefus: refusAncien,
        maintenant,
      })
    ).toBe(true);
  });
});
