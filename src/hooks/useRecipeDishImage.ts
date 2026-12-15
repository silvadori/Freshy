import { useCallback, useEffect, useState } from 'react';
import type { Recipe } from '../types/freshy.ts';
import {
  fetchRecipeDishImage,
  recipeDishImageKey,
} from '../lib/recipe-image-service.ts';

// Charge la photo IA du plat en arrière-plan, sans bloquer l'affichage.
// En cas d'échec, failed passe à true pour afficher un bouton réessayer :
// aucun échec muet, aucun cache négatif, retry relance l'appel serveur.
export interface RecipeDishImageState {
  url: string | null;
  pending: boolean;
  failed: boolean;
  retry: () => void;
}

export function useRecipeDishImage(recipe: Recipe | null): RecipeDishImageState {
  const key = recipe ? recipeDishImageKey(recipe) : 'none';
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    key: string;
    url: string | null;
    pending: boolean;
    failed: boolean;
  }>({
    key,
    url: null,
    pending: Boolean(recipe),
    failed: false,
  });

  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!recipe) return;
    let cancelled = false;
    setState((prev) =>
      prev.key === key && prev.url
        ? { ...prev, pending: false, failed: false }
        : { key, url: null, pending: true, failed: false }
    );
    fetchRecipeDishImage(recipe)
      .then((url) => {
        if (!cancelled) {
          setState({ key, url, pending: false, failed: !url });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setState({ key, url: null, pending: false, failed: true });
        }
      });
    return () => {
      cancelled = true;
    };
    // La clé couvre titre, ingrédients et cuisine : nouvelle recette,
    // nouvelle photo ; recette identique, cache, aucune régénération.
    // attempt relance explicitement après un échec.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  if (state.key !== key) {
    return { url: null, pending: Boolean(recipe), failed: false, retry };
  }
  return { url: state.url, pending: state.pending, failed: state.failed, retry };
}
