/**
 * Logique pure de l'invite d'installation PWA.
 *
 * Ces fonctions ne touchent ni au DOM ni au stockage : le hook
 * usePWAInstall leur fournit les valeurs lues dans le navigateur.
 * Elles sont donc testables directement, sans environnement navigateur.
 */

/** Délai avant l'apparition de la bannière, pour laisser voir le contenu. */
export const DELAI_AFFICHAGE_INVITE_MS = 5_000;

/** Après un refus ou une fermeture, on ne repropose pas avant 14 jours. */
export const DELAI_REAFFICHAGE_JOURS = 14;

export const CLE_DERNIER_REFUS = 'freshy:pwa-install-dismissed-at';
export const CLE_INSTALLATION_CONFIRMEE = 'freshy:pwa-installed-at';

const JOUR_MS = 24 * 60 * 60 * 1000;

/** Largeur maximale, en pixels CSS, pour considérer un écran tactile comme mobile. */
const LARGEUR_MOBILE_MAX = 1024;

export interface ContextePlateforme {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  /** Largeur de la fenêtre en pixels CSS. */
  largeurEcran?: number;
  /** Vrai si le pointeur principal est tactile, media query pointer: coarse. */
  pointeurTactile?: boolean;
}

/**
 * iPhone, iPod, iPad, et iPadOS qui se déclare comme un Mac tactile
 * (platform MacIntel avec plusieurs points de contact).
 */
export function estIOS(contexte: ContextePlateforme): boolean {
  const userAgent = contexte.userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(userAgent)) {
    return true;
  }
  return contexte.platform === 'MacIntel' && (contexte.maxTouchPoints ?? 0) > 1;
}

/**
 * Mobile si l'agent utilisateur le dit, si c'est un appareil iOS,
 * ou si le pointeur est tactile sur un petit écran. Un ordinateur
 * de bureau, même à écran tactile large, n'est pas mobile.
 */
export function estMobile(contexte: ContextePlateforme): boolean {
  if (estIOS(contexte)) {
    return true;
  }
  const userAgent = contexte.userAgent.toLowerCase();
  if (/android|webos|blackberry|iemobile|opera mini|mobile|tablet/.test(userAgent)) {
    return true;
  }
  return (
    contexte.pointeurTactile === true &&
    typeof contexte.largeurEcran === 'number' &&
    contexte.largeurEcran <= LARGEUR_MOBILE_MAX
  );
}

export interface ContexteInstallation {
  /** Media query display-mode: standalone. */
  modeStandalone: boolean;
  /** navigator.standalone, propre à iOS Safari. */
  standaloneIOS?: boolean;
  /** Installation déjà confirmée lors d'une visite précédente. */
  installationConfirmee?: boolean;
}

/** L'application tourne déjà comme application installée, ou l'a été. */
export function estInstallee(contexte: ContexteInstallation): boolean {
  return (
    contexte.modeStandalone ||
    contexte.standaloneIOS === true ||
    contexte.installationConfirmee === true
  );
}

/**
 * Vrai si le délai de 14 jours depuis le dernier refus est écoulé.
 * Une valeur absente ou illisible n'empêche pas l'affichage.
 * Une date dans le futur, horloge déréglée, fait attendre.
 */
export function delaiRefusEcoule(
  dernierRefus: string | null | undefined,
  maintenant: number = Date.now()
): boolean {
  if (!dernierRefus) {
    return true;
  }
  const refuseLe = Date.parse(dernierRefus);
  if (Number.isNaN(refuseLe)) {
    return true;
  }
  return maintenant - refuseLe >= DELAI_REAFFICHAGE_JOURS * JOUR_MS;
}

export interface ContexteAffichage {
  mobile: boolean;
  installee: boolean;
  ios: boolean;
  /** L'événement beforeinstallprompt a été reçu, Android et Chrome. */
  inviteNativeDisponible: boolean;
  dernierRefus?: string | null;
  maintenant?: number;
}

/**
 * Décision complète : mobile uniquement, pas déjà installée, un moyen
 * d'installer existe, invite native sur Android et Chrome ou
 * instructions manuelles sur iOS, et délai de refus écoulé.
 */
export type EtatBoutonInstallation = 'installee' | 'native' | 'ios' | 'indisponible';

export interface ContexteBoutonInstallation {
  installee: boolean;
  ios: boolean;
  inviteNativeDisponible: boolean;
}

/**
 * État du bouton « Installer l'application » dans le Profil.
 * Contrairement à la bannière, cette section reste toujours visible :
 * chaque plateforme reçoit une action ou une explication claire.
 */
export function etatBoutonInstallation(
  contexte: ContexteBoutonInstallation
): EtatBoutonInstallation {
  if (contexte.installee) {
    return 'installee';
  }
  if (contexte.inviteNativeDisponible) {
    return 'native';
  }
  if (contexte.ios) {
    return 'ios';
  }
  return 'indisponible';
}

export function doitAfficherInvite(contexte: ContexteAffichage): boolean {
  if (!contexte.mobile || contexte.installee) {
    return false;
  }
  if (!contexte.ios && !contexte.inviteNativeDisponible) {
    return false;
  }
  return delaiRefusEcoule(contexte.dernierRefus, contexte.maintenant);
}
