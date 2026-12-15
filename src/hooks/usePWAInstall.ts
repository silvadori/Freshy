import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  CLE_DERNIER_REFUS,
  CLE_INSTALLATION_CONFIRMEE,
  doitAfficherInvite,
  estIOS,
  estInstallee,
  estMobile,
} from '../lib/pwa-install.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface EtatInstallation {
  inviteNative: BeforeInstallPromptEvent | null;
  installee: boolean;
  ios: boolean;
  mobile: boolean;
  dernierRefus: string | null;
}

/**
 * État partagé par tous les composants : la bannière mobile, le bouton
 * de la barre latérale et celui du profil écoutent le même événement
 * beforeinstallprompt, qui ne peut être déclenché qu'une seule fois.
 */
let etat: EtatInstallation = {
  inviteNative: null,
  installee: false,
  ios: false,
  mobile: false,
  dernierRefus: null,
};

const abonnes = new Set<() => void>();
let initialise = false;

function mettreAJour(partiel: Partial<EtatInstallation>): void {
  etat = { ...etat, ...partiel };
  abonnes.forEach((abonne) => abonne());
}

function lireStockage(cle: string): string | null {
  try {
    return window.localStorage.getItem(cle);
  } catch {
    return null;
  }
}

function ecrireStockage(cle: string, valeur: string): void {
  try {
    window.localStorage.setItem(cle, valeur);
  } catch {
    // Stockage indisponible, navigation privée par exemple :
    // l'invite reste fonctionnelle, seul le délai de refus est perdu.
  }
}

function detecterPlateforme(): { ios: boolean; mobile: boolean; installee: boolean } {
  const contexte = {
    userAgent: window.navigator.userAgent,
    platform: window.navigator.platform,
    maxTouchPoints: window.navigator.maxTouchPoints,
    largeurEcran: window.innerWidth,
    pointeurTactile: window.matchMedia('(pointer: coarse)').matches,
  };
  return {
    ios: estIOS(contexte),
    mobile: estMobile(contexte),
    installee: estInstallee({
      modeStandalone: window.matchMedia('(display-mode: standalone)').matches,
      standaloneIOS: (window.navigator as unknown as { standalone?: boolean }).standalone,
      installationConfirmee: lireStockage(CLE_INSTALLATION_CONFIRMEE) !== null,
    }),
  };
}

function initialiser(): void {
  if (initialise || typeof window === 'undefined') {
    return;
  }
  initialise = true;

  const invitePrecoce = (
    window as unknown as { __freshyInstallPrompt?: BeforeInstallPromptEvent | null }
  ).__freshyInstallPrompt;

  mettreAJour({
    ...detecterPlateforme(),
    inviteNative: invitePrecoce ?? null,
    dernierRefus: lireStockage(CLE_DERNIER_REFUS),
  });

  window.addEventListener('beforeinstallprompt', (evenement) => {
    // Empêche la mini-barre par défaut du navigateur :
    // c'est la bannière Freshy qui propose l'installation.
    evenement.preventDefault();
    mettreAJour({ inviteNative: evenement as BeforeInstallPromptEvent });
  });

  window.addEventListener('appinstalled', () => {
    ecrireStockage(CLE_INSTALLATION_CONFIRMEE, new Date().toISOString());
    mettreAJour({ installee: true, inviteNative: null });
  });

  const modeStandalone = window.matchMedia('(display-mode: standalone)');
  modeStandalone.addEventListener?.('change', () => {
    mettreAJour(detecterPlateforme());
  });

  // Rotation ou redimensionnement : la détection mobile suit l'écran.
  window.addEventListener('resize', () => {
    const { ios, mobile } = detecterPlateforme();
    if (ios !== etat.ios || mobile !== etat.mobile) {
      mettreAJour({ ios, mobile });
    }
  });
}

function sAbonner(rappel: () => void): () => void {
  initialiser();
  abonnes.add(rappel);
  return () => {
    abonnes.delete(rappel);
  };
}

function lireEtat(): EtatInstallation {
  return etat;
}

/** Mémorise un refus ou une fermeture : pas de réaffichage avant 14 jours. */
function memoriserRefus(): void {
  const maintenant = new Date().toISOString();
  ecrireStockage(CLE_DERNIER_REFUS, maintenant);
  mettreAJour({ dernierRefus: maintenant });
}

export function usePWAInstall() {
  const { inviteNative, installee, ios, mobile, dernierRefus } = useSyncExternalStore(
    sAbonner,
    lireEtat,
    lireEtat
  );

  const install = async (): Promise<boolean> => {
    if (!inviteNative) return false;
    try {
      await inviteNative.prompt();
      const { outcome } = await inviteNative.userChoice;
      // L'événement est consommé dans les deux cas.
      mettreAJour({ inviteNative: null });
      if (outcome === 'accepted') {
        ecrireStockage(CLE_INSTALLATION_CONFIRMEE, new Date().toISOString());
        mettreAJour({ installee: true });
        return true;
      }
      memoriserRefus();
      return false;
    } catch {
      mettreAJour({ inviteNative: null });
      memoriserRefus();
      return false;
    }
  };

  return {
    isInstallable: Boolean(inviteNative),
    isInstalled: installee,
    isIOS: ios,
    isMobile: mobile,
    /** La bannière mobile doit-elle s'afficher, délai d'apparition exclu. */
    shouldShowBanner: doitAfficherInvite({
      mobile,
      installee,
      ios,
      inviteNativeDisponible: Boolean(inviteNative),
      dernierRefus,
    }),
    install,
    dismiss: memoriserRefus,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}
