import { useRef, useState } from 'react';
import { Bell, ChefHat, LogIn, Package } from 'lucide-react';

interface SignInScreenProps {
  errorBanner: string | null;
  onSignIn: () => Promise<void>;
}

/**
 * Écran affiché sans connexion : Freshy nécessite un compte Google,
 * aucun écran de l'application n'est accessible avant connexion.
 */
export function SignInScreen({ errorBanner, onSignIn }: SignInScreenProps) {
  const [signingIn, setSigningIn] = useState(false);
  const signingInRef = useRef(false);

  const handleClick = async () => {
    if (signingInRef.current) return;
    signingInRef.current = true;
    setSigningIn(true);
    try {
      await onSignIn();
    } finally {
      signingInRef.current = false;
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8F9F6] text-[#202923] flex items-center justify-center px-4 py-10">
      <main className="w-full max-w-md rounded-3xl bg-white border border-[#202923]/8 shadow-[0_2px_12px_rgba(32,41,35,0.06)] p-6 sm:p-8">
        <div className="flex items-center gap-2.5">
          <div className="h-10 w-10 overflow-hidden rounded-xl"><img src="/pwa-192x192.png" alt="" aria-hidden="true" className="h-full w-full object-cover rounded-[inherit]" /></div>
          <span className="font-display text-2xl font-bold tracking-tight">Freshy</span>
        </div>

        <h1 className="mt-6 font-display text-xl font-bold">
          Connectez-vous pour continuer
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[#7A847D]">
          Freshy nécessite un compte Google pour synchroniser vos produits, vos
          notifications et vos recettes entre vos appareils. Vos données restent
          liées à votre compte et protégées.
        </p>

        <ul className="mt-5 space-y-2.5 text-sm text-[#202923]">
          <li className="flex items-center gap-2.5">
            <Package className="w-4 h-4 text-[#2E7D5B] shrink-0" />
            Vos produits et leurs dates de péremption
          </li>
          <li className="flex items-center gap-2.5">
            <Bell className="w-4 h-4 text-[#2E7D5B] shrink-0" />
            Vos rappels avant péremption
          </li>
          <li className="flex items-center gap-2.5">
            <ChefHat className="w-4 h-4 text-[#2E7D5B] shrink-0" />
            Vos recettes et favoris anti-gaspi
          </li>
        </ul>

        {errorBanner && (
          <div
            role="alert"
            className="mt-5 rounded-2xl bg-[#FDECEC] border border-[#E45C5C]/30 px-4 py-3 text-sm text-[#C53030]"
          >
            {errorBanner}
          </div>
        )}

        <button
          type="button"
          onClick={() => void handleClick()}
          disabled={signingIn}
          aria-busy={signingIn}
          className="mt-6 w-full min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-[#2E7D5B] text-white text-sm font-semibold hover:bg-[#25664A] transition-colors disabled:opacity-60 disabled:cursor-wait"
        >
          <LogIn className="w-4 h-4" />
          {signingIn ? 'Connexion en cours...' : 'Connexion Google'}
        </button>

        <p className="mt-4 text-xs leading-relaxed text-[#7A847D]">
          Si vous aviez déjà des produits enregistrés sur cet appareil, ils seront
          rattachés à votre compte à la première connexion.
        </p>
      </main>
    </div>
  );
}

/** Écran d'attente pendant la restauration de la session, sans flash. */
export function AuthLoadingScreen() {
  return (
    <div
      className="min-h-screen bg-[#F8F9F6] text-[#202923] flex flex-col items-center justify-center gap-4 px-4"
      role="status"
      aria-label="Chargement de Freshy"
    >
      <div className="h-12 w-12 overflow-hidden rounded-2xl animate-pulse"><img src="/pwa-192x192.png" alt="" aria-hidden="true" className="h-full w-full object-cover rounded-[inherit]" /></div>
      <p className="text-sm font-medium text-[#7A847D]">Chargement de Freshy...</p>
    </div>
  );
}
