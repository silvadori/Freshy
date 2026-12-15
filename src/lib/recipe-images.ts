import type { Product, Recipe, RecipeImageTheme, RecipeProductImage } from '../types/freshy.ts';

// Plus aucune photo de plat générique : l'en-tête d'une recette montre soit
// les photos réelles des produits du stock utilisés, soit un en-tête
// typographique neutre. Jamais une image qui prétend montrer le plat.
export const RECIPE_THEME_GRADIENTS: Record<RecipeImageTheme, string> = {
  gratin: 'from-[#F6ECE1] to-[#E8F3EC]',
  tajine: 'from-[#F8EAD8] to-[#F3E1D2]',
  saumon: 'from-[#E5F2EE] to-[#F4F7F5]',
  omelette: 'from-[#FDF4DC] to-[#EFECE4]',
  bol_sucre: 'from-[#FCECEE] to-[#F4F7F2]',
};

export function getRecipeProductImages(
  recipe: Recipe,
  products: Product[] = []
): RecipeProductImage[] {
  if (Array.isArray(recipe.productImages) && recipe.productImages.length > 0) {
    return recipe.productImages.slice(0, 3);
  }
  const images: RecipeProductImage[] = [];
  for (const ing of recipe.availableIngredients) {
    if (!ing.productId) continue;
    const product = products.find((p) => p.id === ing.productId);
    if (product?.imageUrl) {
      images.push({ productId: product.id, name: product.name, imageUrl: product.imageUrl });
    }
    if (images.length >= 3) break;
  }
  return images;
}
