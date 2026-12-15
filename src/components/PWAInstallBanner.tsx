import { useEffect, useState } from 'react';
import { Download, Leaf, PlusSquare, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { DELAI_AFFICHAGE_INVITE_MS } from '../lib/pwa-install.ts';

/**
 * Bannière d'installation affichée uniquement sur mobile, quand
 * l'application n'est pas encore installée.
 *
 * Android et Chrome : bouton Installer qui déclenche l'invite native.
 * iOS Safari : instructions manuelles, Partager puis Sur l'écran d'accueil.
 * Fermeture ou Plus tard : pas de réaffichage pendant 14 jours.
 * Apparition après quelques secondes, pour laisser voir le contenu.
 */
export function PWAInstallBanner() {
  const { isIOS, shouldShowBanner, install, dismiss } = usePWAInstall();
  const [delaiEcoule, setDelaiEcoule] = useState(false);
  const [installationEnCours, setInstallationEnCours] = useState(false);

  useEffect(() => {
    const minuteur = window.setTimeout(() => setDelaiEcoule(true), DELAI_AFFICHAGE_INVITE_MS);
    return () => window.clearTimeout(minuteur);
  }, []);

  const visible = shouldShowBanner && delaiEcoule;

  useEffect(() => {
    if (!visible) return;
    const fermerAuClavier = (evenement: KeyboardEvent) => {
      if (evenement.key === 'Escape') {
        dismiss();
      }
    };
    window.addEventListener('keydown', fermerAuClavier);
    return () => window.removeEventListener('keydown', fermerAuClavier);
  }, [visible, dismiss]);

  if (!visible) {
    return null;
  }

  const lancerInstallation = async () => {
    setInstallationEnCours(true);
    try {
      await install();
    } finally {
      setInstallationEnCours(false);
    }
  };

  return (
    <section
      aria-label="Installer Freshy sur votre téléphone"
      className="fixed inset-x-3 bottom-20 z-40 mx-auto max-w-md rounded-3xl border border-[#202923]/10 bg-white p-4 shadow-xl shadow-[#202923]/15 lg:bottom-6"
    >
      <div className="flex items-start gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#2E7D5B] text-white">
          <Leaf className="h-5 w-5" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-base font-semibold text-[#202923]">
            Installer Freshy
          </h2>
          <p className="mt-0.5 text-sm text-[#5C665F]">
            Ajoutez Freshy à votre écran d'accueil pour suivre vos dates de péremption et
            recevoir les rappels, même hors ligne.
          </p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Fermer la proposition d'installation"
          className="flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl text-[#7A847D] hover:bg-[#F8F9F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2E7D5B]"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {isIOS ? (
        <>
          <ol className="mt-3 space-y-2 text-sm text-[#202923]">
            <li className="flex items-start gap-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#E8F3EC] font-mono text-xs font-semibold text-[#2E7D5B]">
                1
              </span>
              <span>
                Touchez le bouton{' '}
                <Share className="mx-0.5 inline h-4 w-4 text-[#2E7D5B]" aria-hidden="true" />{' '}
                <strong>Partager</strong> dans la barre Safari.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#E8F3EC] font-mono text-xs font-semibold text-[#2E7D5B]">
                2
              </span>
              <span>
                Choisissez{' '}
                <PlusSquare
                  className="mx-0.5 inline h-4 w-4 text-[#2E7D5B]"
                  aria-hidden="true"
                />{' '}
                <strong>Sur l'écran d'accueil</strong>, puis <strong>Ajouter</strong>.
              </span>
            </li>
          </ol>
          <button
            type="button"
            onClick={dismiss}
            className="mt-4 min-h-[44px] w-full rounded-xl border border-[#2E7D5B]/30 bg-[#E8F3EC] text-sm font-medium text-[#2E7D5B] transition-colors hover:bg-[#2E7D5B]/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2E7D5B]"
          >
            Plus tard
          </button>
        </>
      ) : (
        <div className="mt-4 flex gap-2.5">
          <button
            type="button"
            onClick={() => void lancerInstallation()}
            disabled={installationEnCours}
            className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#2E7D5B] text-sm font-semibold text-white transition-colors hover:bg-[#25664A] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2E7D5B]"
          >
            <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
            Installer
          </button>
          <button
            type="button"
            onClick={dismiss}
            className="min-h-[44px] flex-1 rounded-xl border border-[#202923]/15 bg-white text-sm font-medium text-[#202923] transition-colors hover:bg-[#F8F9F6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2E7D5B]"
          >
            Plus tard
          </button>
        </div>
      )}
    </section>
  );
}
