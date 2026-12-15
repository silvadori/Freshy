import type { RecipeImageTheme } from '../types/freshy.ts';

export const RECIPE_THEME_IMAGES: Record<RecipeImageTheme, string> = {
  gratin: '/src/assets/images/recipe_gratin_legumes_1797294895735.jpg',
  tajine: '/src/assets/images/recipe_tajine_marocain_1797294894336.jpg',
  saumon: '/src/assets/images/recipe_poelee_saumon_1797294894961.jpg',
  omelette: '/src/assets/images/recipe_omelette_herbes_1797294894889.jpg',
  bol_sucre: '/src/assets/images/recipe_bol_yaourt_fruits_1797294895109.jpg',
};

export const RECIPE_THEME_GRADIENTS: Record<RecipeImageTheme, string> = {
  gratin: 'from-[#F6ECE1] to-[#E8F3EC]',
  tajine: 'from-[#F8EAD8] to-[#F3E1D2]',
  saumon: 'from-[#E5F2EE] to-[#F4F7F5]',
  omelette: 'from-[#FDF4DC] to-[#EFECE4]',
  bol_sucre: 'from-[#FCECEE] to-[#F4F7F2]',
};

export function getRecipeImageUrl(theme: RecipeImageTheme): string {
  return RECIPE_THEME_IMAGES[theme] ?? RECIPE_THEME_IMAGES.gratin;
}
