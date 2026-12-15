import { useState } from 'react';
import { CheckCircle2, Download, Share, PlusSquare, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall.ts';
import { etatBoutonInstallation } from '../lib/pwa-install.ts';

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`flex items-center justify-center gap-2 rounded-xl bg-[#2E7D5B] text-white font-medium hover:bg-[#25664A] transition-colors whitespace-nowrap shrink-0 ${
          compact ? 'px-3 py-2 text-xs min-h-[40px]' : 'px-4 py-2.5 text-sm min-h-[44px]'
        }`}
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>Installer Freshy</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`flex items-center justify-center gap-2 rounded-xl border border-[#2E7D5B]/30 bg-[#E8F3EC] text-[#2E7D5B] font-medium hover:bg-[#2E7D5B]/15 transition-colors whitespace-nowrap shrink-0 ${
            compact ? 'px-3 py-2 text-xs min-h-[40px]' : 'px-4 py-2.5 text-sm min-h-[44px]'
          }`}
        >
          <Download className="w-4 h-4 shrink-0" />
          <span>Installer sur iOS</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#202923]/50 backdrop-blur-sm p-4">
            <div className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-xl border border-[#202923]/8">
              <div className="flex items-start justify-between gap-4">
                <h3 className="font-display text-lg font-semibold text-[#202923]">
                  Installer Freshy sur iPhone / iPad
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Fermer"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#7A847D] hover:bg-[#F8F9F6]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <p className="mt-2 text-sm text-[#7A847D]">
                Sur iOS, l'installation sur l'écran d'accueil active le mode application autonome et
                les notifications Push.
              </p>
              <ol className="mt-4 space-y-3 text-sm text-[#202923]">
                <li className="flex items-start gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#E8F3EC] text-[#2E7D5B] font-mono text-xs font-semibold">
                    1
                  </span>
                  <span>
                    Appuyez sur le bouton <Share className="inline w-4 h-4 mx-0.5 text-[#2E7D5B]" />{' '}
                    <strong>Partager</strong> dans la barre Safari.
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#E8F3EC] text-[#2E7D5B] font-mono text-xs font-semibold">
                    2
                  </span>
                  <span>
                    Faites défiler et touchez{' '}
                    <PlusSquare className="inline w-4 h-4 mx-0.5 text-[#2E7D5B]" />{' '}
                    <strong>Sur l'écran d'accueil</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#E8F3EC] text-[#2E7D5B] font-mono text-xs font-semibold">
                    3
                  </span>
                  <span>
                    Ouvrez Freshy depuis l'icône d'accueil puis activez les rappels dans{' '}
                    <strong>Profil</strong>.
                  </span>
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full min-h-[44px] rounded-xl bg-[#2E7D5B] text-white text-sm font-medium hover:bg-[#25664A] transition-colors"
              >
                Compris
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}

/**
 * Section « Installer l'application » du Profil.
 * Toujours visible, contrairement au bouton compact qui se masque :
 * invite native sur Android et Chrome, étapes manuelles sur iOS,
 * message clair si le navigateur ne propose pas encore l'installation,
 * et état confirmé si l'application est déjà installée.
 */
export function ProfileInstallSection() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSSteps, setShowIOSSteps] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const etat = etatBoutonInstallation({
    installee: isInstalled,
    ios: isIOS,
    inviteNativeDisponible: isInstallable,
  });

  const lancerInstallation = async () => {
    if (installing) return;
    setInstalling(true);
    setFeedback(null);
    try {
      const acceptee = await install();
      setFeedback(
        acceptee
          ? 'Installation acceptée. Freshy va apparaître sur votre écran d’accueil.'
          : 'Installation non terminée. Vous pourrez réessayer depuis cette section.'
      );
    } finally {
      setInstalling(false);
    }
  };

  const expliquerIndisponible = () => {
    setFeedback(
      'Ce navigateur ne propose pas encore l’installation. Réessayez dans Chrome, ou vérifiez si Freshy est déjà installée sur cet appareil.'
    );
  };

  return (
    <section
      aria-labelledby="installer-application-titre"
      className="rounded-3xl bg-white p-5 sm:p-6 border border-[#202923]/8 shadow-[0_1px_4px_rgba(32,41,35,0.04)]"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#E8F3EC] text-[#2E7D5B]">
            <Download className="w-5 h-5" />
          </span>
          <div>
            <h2
              id="installer-application-titre"
              className="font-display text-lg font-semibold text-[#202923]"
            >
              Installer l’application
            </h2>
            <p className="mt-1 text-sm text-[#7A847D] leading-relaxed">
              {etat === 'installee'
                ? 'Freshy est installée sur cet appareil et s’ouvre en plein écran.'
                : 'Ajoutez Freshy à votre écran d’accueil pour l’ouvrir comme une application et recevoir vos rappels.'}
            </p>
          </div>
        </div>

        <div className="shrink-0">
          {etat === 'installee' ? (
            <button
              type="button"
              disabled
              className="min-h-[44px] px-4 rounded-xl bg-[#E8F3EC] text-[#2E7D5B] text-sm font-semibold flex items-center gap-2 whitespace-nowrap cursor-default"
            >
              <CheckCircle2 className="w-4 h-4" />
              Application déjà installée
            </button>
          ) : etat === 'native' ? (
            <button
              type="button"
              onClick={() => void lancerInstallation()}
              disabled={installing}
              aria-busy={installing}
              className="min-h-[44px] px-4 rounded-xl bg-[#2E7D5B] text-white text-sm font-semibold hover:bg-[#25664A] transition-colors flex items-center gap-2 whitespace-nowrap disabled:opacity-60 disabled:cursor-wait"
            >
              <Download className="w-4 h-4" />
              {installing ? 'Installation en cours...' : 'Installer l’application'}
            </button>
          ) : etat === 'ios' ? (
            <button
              type="button"
              onClick={() => setShowIOSSteps((visible) => !visible)}
              aria-expanded={showIOSSteps}
              className="min-h-[44px] px-4 rounded-xl bg-[#2E7D5B] text-white text-sm font-semibold hover:bg-[#25664A] transition-colors flex items-center gap-2 whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              Installer l’application
            </button>
          ) : (
            <button
              type="button"
              onClick={expliquerIndisponible}
              className="min-h-[44px] px-4 rounded-xl border border-[#2E7D5B]/30 bg-[#E8F3EC] text-[#2E7D5B] text-sm font-semibold hover:bg-[#2E7D5B]/15 transition-colors flex items-center gap-2 whitespace-nowrap"
            >
              <Download className="w-4 h-4" />
              Installer l’application
            </button>
          )}
        </div>
      </div>

      {etat === 'ios' && showIOSSteps && (
        <ol className="mt-4 space-y-2.5 rounded-2xl bg-[#F8F9F6] p-4 text-sm text-[#202923]">
          <li>
            1. Dans Safari, touchez <Share className="inline w-4 h-4 text-[#2E7D5B]" />{' '}
            <strong>Partager</strong>.
          </li>
          <li>
            2. Touchez <PlusSquare className="inline w-4 h-4 text-[#2E7D5B]" />{' '}
            <strong>Sur l’écran d’accueil</strong>, puis confirmez avec <strong>Ajouter</strong>.
          </li>
          <li>3. Ouvrez Freshy depuis la nouvelle icône sur votre écran d’accueil.</li>
        </ol>
      )}

      {feedback && (
        <div
          role="status"
          className="mt-4 rounded-xl bg-[#E8F3EC] border border-[#2E7D5B]/20 px-4 py-3 text-xs font-medium text-[#202923]"
        >
          {feedback}
        </div>
      )}
    </section>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="fixed top-3 right-3 z-50 flex items-center gap-2 rounded-xl bg-[#202923] px-3.5 py-2 text-xs font-medium text-white shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5 text-[#F2A541] shrink-0" />
      <span>Hors ligne, modifications synchronisées dès le retour du réseau</span>
    </div>
  );
}
