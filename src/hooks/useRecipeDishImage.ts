import { useEffect, useState } from 'react';
import type { Recipe } from '../types/freshy.ts';
import {
  fetchRecipeDishImage,
  recipeDishImageKey,
} from '../lib/recipe-image-service.ts';

// Charge la photo IA du plat en arrière-plan, sans bloquer l'affichage.
// Retourne null tant qu'elle n'est pas prête ou en cas d'échec : l'appelant
// garde alors son en-tête produits ou typographique.
export function useRecipeDishImage(recipe: Recipe | null): string | null {
  const key = recipe ? recipeDishImageKey(recipe) : 'none';
  const [state, setState] = useState<{ key: string; url: string | null }>({
    key,
    url: null,
  });

  useEffect(() => {
    if (!recipe) return;
    let cancelled = false;
    fetchRecipeDishImage(recipe).then((url) => {
      if (!cancelled && url) setState({ key, url });
    });
    return () => {
      cancelled = true;
    };
    // La clé couvre titre, ingrédients et cuisine : nouvelle recette,
    // nouvelle photo ; recette identique, cache, aucune régénération.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return state.key === key ? state.url : null;
}
