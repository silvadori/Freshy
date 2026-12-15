import { useState } from 'react';
import {
  ChefHat,
  Clock,
  Heart,
  Minus,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShoppingBasket,
  SlidersHorizontal,
  UtensilsCrossed,
} from 'lucide-react';
import type {
  CuisinePreference,
  PrioritizedIngredient,
  Product,
  Recipe,
  RecipeDifficulty,
  RecipePreferences,
} from '../types/freshy.ts';
import { getCategoryById } from '../lib/categories.ts';
import { assessProductSafety } from '../lib/expiration.ts';
import {
  COMMON_ALLERGIES,
  COMMON_PANTRY_STAPLES,
} from '../lib/recipes-engine.ts';
import { getRecipeProductImages, RECIPE_THEME_GRADIENTS } from '../lib/recipe-images.ts';
import { AI_DISH_PHOTO_LABEL } from '../lib/recipe-image-service.ts';
import { useRecipeDishImage } from '../hooks/useRecipeDishImage.ts';
import { CategoryIcon } from './CategoryIcon.tsx';

interface CookTodayViewProps {
  products: Product[];
  prioritizedIngredients: PrioritizedIngredient[];
  recipes: Recipe[];
  favorites: Recipe[];
  preferences: RecipePreferences;
  loading: boolean;
  source: 'ai' | 'fallback';
  infoMessage?: string;
  onUpdatePreferences: (next: RecipePreferences, regenerate?: boolean) => void;
  onRegenerate: () => void;
  onSelectRecipe: (recipe: Recipe) => void;
  onToggleFavorite: (recipe: Recipe) => void;
  onSelectProduct: (product: Product) => void;
  onAddProduct: () => void;
  onLoadSampleBasket: () => Promise<void>;
}

function RecipeCardImage({ recipe, products }: { recipe: Recipe; products: Product[] }) {
  const [failed, setFailed] = useState(false);
  const [dishFailed, setDishFailed] = useState(false);
  const { url: dishImage, pending: dishPending, failed: dishPhotoFailed, retry: retryDishPhoto } = useRecipeDishImage(recipe);
  const productImages = getRecipeProductImages(recipe, products);
  const gradient = RECIPE_THEME_GRADIENTS[recipe.imageTheme] ?? RECIPE_THEME_GRADIENTS.gratin;
  const ingredientNames = recipe.availableIngredients
    .filter((ing) => ing.productId)
    .map((ing) => ing.name)
    .slice(0, 4);

  if (dishImage && !dishFailed) {
    return (
      <div className="relative h-full w-full">
        <img
          src={dishImage}
          alt={`Photo du plat : ${recipe.title}`}
          onError={() => setDishFailed(true)}
          className="h-full w-full object-cover"
        />
        <span className="absolute bottom-2 left-2 rounded-lg bg-black/55 px-2 py-1 text-[11px] font-medium text-white">
          {AI_DISH_PHOTO_LABEL}
        </span>
      </div>
    );
  }

  if (productImages.length > 0 && !failed) {
    return (
      <div className="relative h-full w-full">
        <div className={`grid h-full w-full ${productImages.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
          {productImages.slice(0, 2).map((img) => (
            <img
              key={img.productId}
              src={img.imageUrl}
              alt={img.name}
              referrerPolicy="no-referrer"
              onError={() => setFailed(true)}
              className="h-full w-full object-cover"
            />
          ))}
        </div>
        {dishPending ? (
          <span className="absolute bottom-2 left-2 rounded-lg bg-white/92 px-2 py-1 text-[11px] font-semibold text-[#202923]">
            Photo du plat en préparation...
          </span>
        ) : dishPhotoFailed ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              retryDishPhoto();
            }}
            className="absolute bottom-2 left-2 min-h-[36px] rounded-lg bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-[#202923] shadow-sm"
          >
            Photo indisponible · Réessayer
          </button>
        ) : (
          <span className="absolute bottom-2 left-2 rounded-lg bg-white/92 px-2 py-1 text-[11px] font-semibold text-[#202923]">
            Vos produits
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      className={`h-full w-full bg-gradient-to-br ${gradient} flex flex-col items-center justify-center p-5 text-center gap-2`}
    >
      <UtensilsCrossed className="w-8 h-8 text-[#2E7D5B]/70" />
      <span className="font-display text-base font-bold text-[#202923]/85 line-clamp-2 text-balance">
        {recipe.title}
      </span>
      {ingredientNames.length > 0 && (
        <span className="text-xs text-[#202923]/65 line-clamp-2">
          Avec : {ingredientNames.join(' · ')}
        </span>
      )}
      {dishPending ? (
        <span className="rounded-lg bg-white/92 px-2 py-1 text-[11px] font-semibold text-[#202923]">
          Photo du plat en préparation...
        </span>
      ) : dishPhotoFailed ? (
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            retryDishPhoto();
          }}
          className="min-h-[36px] rounded-lg bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-[#202923] shadow-sm"
        >
          Photo indisponible · Réessayer
        </button>
      ) : null}
    </div>
  );
}

export function CookTodayView({
  products,
  prioritizedIngredients,
  recipes,
  favorites,
  preferences,
  loading,
  infoMessage,
  onUpdatePreferences,
  onRegenerate,
  onSelectRecipe,
  onToggleFavorite,
  onSelectProduct,
  onAddProduct,
  onLoadSampleBasket,
}: CookTodayViewProps) {
  const [activeTab, setActiveTab] = useState<'suggestions' | 'favorites'>('suggestions');
  const [showPrefs, setShowPrefs] = useState(false);
  const [draftPrefs, setDraftPrefs] = useState<RecipePreferences>(preferences);
  const [customAllergy, setCustomAllergy] = useState('');

  const activeCount = products.filter((p) => p.status === 'active').length;
  const urgentCount = prioritizedIngredients.filter((p) => p.daysRemaining <= 3).length;
  const unreviewedDdmProducts = products.filter(
    (p) => p.status === 'active' && assessProductSafety(p).needsManualDdmReview
  );

  const isFavorite = (recipe: Recipe) =>
    favorites.some((f) => f.id === recipe.id || f.title === recipe.title);

  const displayedRecipes = activeTab === 'suggestions' ? recipes : favorites;

  const cuisines: Array<{ id: CuisinePreference; label: string }> = [
    { id: 'all', label: 'Toutes' },
    { id: 'Marocaine', label: 'Marocaine' },
    { id: 'Méditerranéenne', label: 'Méditerranéenne' },
    { id: 'Internationale', label: 'Internationale' },
  ];

  const diets = ['', 'Végétarien', 'Végan', 'Halal', 'Sans porc', 'Léger'];
  const prepLimits: Array<{ value: number | null; label: string }> = [
    { value: null, label: 'Libre' },
    { value: 15, label: '≤ 15 min' },
    { value: 30, label: '≤ 30 min' },
    { value: 45, label: '≤ 45 min' },
  ];
  const difficulties: Array<{ value: RecipeDifficulty | 'all'; label: string }> = [
    { value: 'all', label: 'Toutes' },
    { value: 'Facile', label: 'Facile' },
    { value: 'Moyen', label: 'Moyen' },
    { value: 'Difficile', label: 'Difficile' },
  ];

  const toggleAllergy = (allergy: string) => {
    const exists = draftPrefs.allergies.some(
      (a) => a.toLowerCase() === allergy.toLowerCase()
    );
    setDraftPrefs({
      ...draftPrefs,
      allergies: exists
        ? draftPrefs.allergies.filter((a) => a.toLowerCase() !== allergy.toLowerCase())
        : [...draftPrefs.allergies, allergy],
    });
  };

  const handleAddCustomAllergy = () => {
    const trimmed = customAllergy.trim();
    if (!trimmed) return;
    if (!draftPrefs.allergies.some((a) => a.toLowerCase() === trimmed.toLowerCase())) {
      setDraftPrefs({
        ...draftPrefs,
        allergies: [...draftPrefs.allergies, trimmed],
      });
    }
    setCustomAllergy('');
  };

  const toggleStaple = (staple: string) => {
    const exists = draftPrefs.pantryStaples.includes(staple);
    setDraftPrefs({
      ...draftPrefs,
      pantryStaples: exists
        ? draftPrefs.pantryStaples.filter((s) => s !== staple)
        : [...draftPrefs.pantryStaples, staple],
    });
  };

  const handleApplyPreferences = () => {
    onUpdatePreferences(draftPrefs, true);
    setShowPrefs(false);
    setActiveTab('suggestions');
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <section className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#202923] tracking-tight text-balance">
            Que cuisiner aujourd'hui ?
          </h2>
          <p className="mt-1 text-sm text-[#7A847D]">
            Transformez vos produits en délicieux repas.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setDraftPrefs(preferences);
              setShowPrefs((prev) => !prev);
            }}
            className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-semibold border transition-colors flex items-center gap-2 whitespace-nowrap ${
              showPrefs
                ? 'bg-[#E8F3EC] border-[#2E7D5B]/30 text-[#2E7D5B]'
                : 'bg-white border-[#202923]/12 text-[#202923] hover:border-[#2E7D5B]/35'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            Préférences
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveTab('suggestions');
              onRegenerate();
            }}
            disabled={loading || prioritizedIngredients.length === 0}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[#2E7D5B] text-white text-sm font-semibold hover:bg-[#25664A] disabled:opacity-50 transition-colors flex items-center gap-2 whitespace-nowrap"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Générer d'autres recettes
          </button>
        </div>
      </section>

      {/* Collapsible Preferences Panel */}
      {showPrefs && (
        <section
          aria-label="Préférences culinaires"
          className="rounded-3xl bg-white border border-[#202923]/10 p-5 sm:p-6 space-y-5 shadow-[0_2px_12px_rgba(32,41,35,0.04)]"
        >
          <div className="flex items-center justify-between gap-4 border-b border-[#202923]/8 pb-3">
            <div>
              <h3 className="font-display text-base font-bold text-[#202923]">
                Affiner vos suggestions
              </h3>
              <p className="text-xs text-[#7A847D] mt-0.5">
                Les allergènes déclarés sont strictement exclus de toutes les recettes.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-[#7A847D]">Portions</span>
              <div className="flex items-center gap-1 rounded-xl bg-[#F8F9F6] p-1 border border-[#202923]/8">
                <button
                  type="button"
                  aria-label="Diminuer les portions"
                  onClick={() =>
                    setDraftPrefs({
                      ...draftPrefs,
                      servings: Math.max(1, draftPrefs.servings - 1),
                    })
                  }
                  className="h-8 w-8 flex items-center justify-center rounded-lg bg-white text-[#202923] hover:bg-[#E8F3EC]"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="w-7 text-center font-mono text-sm font-semibold tabular-nums">
                  {draftPrefs.servings}
                </span>
                <button
                  type="button"
                  aria-label="Augmenter les portions"
                  onClick={() =>
                    setDraftPrefs({
                      ...draftPrefs,
                      servings: Math.min(10, draftPrefs.servings + 1),
                    })
                  }
                  className="h-8 w-8 flex items-center justify-center rounded-lg bg-white text-[#202923] hover:bg-[#E8F3EC]"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Cuisine */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#202923]">
                Cuisine souhaitée
              </label>
              <div className="flex flex-wrap gap-2">
                {cuisines.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setDraftPrefs({ ...draftPrefs, cuisine: c.id })}
                    className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap ${
                      draftPrefs.cuisine === c.id
                        ? 'bg-[#2E7D5B] text-white'
                        : 'bg-[#F8F9F6] text-[#202923] hover:bg-[#E8F3EC]'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Diet */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#202923]">
                Régime alimentaire
              </label>
              <div className="flex flex-wrap gap-2">
                {diets.map((diet) => (
                  <button
                    key={diet || 'none'}
                    type="button"
                    onClick={() => setDraftPrefs({ ...draftPrefs, diet })}
                    className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap ${
                      draftPrefs.diet === diet
                        ? 'bg-[#2E7D5B] text-white'
                        : 'bg-[#F8F9F6] text-[#202923] hover:bg-[#E8F3EC]'
                    }`}
                  >
                    {diet || 'Standard'}
                  </button>
                ))}
              </div>
            </div>

            {/* Max Prep Time & Difficulty */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#202923]">
                Temps de préparation max
              </label>
              <div className="flex flex-wrap gap-2">
                {prepLimits.map((lim) => (
                  <button
                    key={String(lim.value)}
                    type="button"
                    onClick={() => setDraftPrefs({ ...draftPrefs, maxPrepMinutes: lim.value })}
                    className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap ${
                      draftPrefs.maxPrepMinutes === lim.value
                        ? 'bg-[#2E7D5B] text-white'
                        : 'bg-[#F8F9F6] text-[#202923] hover:bg-[#E8F3EC]'
                    }`}
                  >
                    {lim.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#202923]">
                Niveau de difficulté
              </label>
              <div className="flex flex-wrap gap-2">
                {difficulties.map((d) => (
                  <button
                    key={d.value}
                    type="button"
                    onClick={() => setDraftPrefs({ ...draftPrefs, difficulty: d.value })}
                    className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap ${
                      draftPrefs.difficulty === d.value
                        ? 'bg-[#2E7D5B] text-white'
                        : 'bg-[#F8F9F6] text-[#202923] hover:bg-[#E8F3EC]'
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Allergies */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[#202923]">
              Allergies & intolérances à exclure
            </label>
            <div className="flex flex-wrap gap-2">
              {COMMON_ALLERGIES.map((allergy) => {
                const selected = draftPrefs.allergies.some(
                  (a) => a.toLowerCase() === allergy.toLowerCase()
                );
                return (
                  <button
                    key={allergy}
                    type="button"
                    onClick={() => toggleAllergy(allergy)}
                    className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap ${
                      selected
                        ? 'bg-[#FDECEC] text-[#C53030] border border-[#E45C5C]/40'
                        : 'bg-[#F8F9F6] text-[#202923] hover:bg-[#FDECEC]/60'
                    }`}
                  >
                    {allergy}
                  </button>
                );
              })}
              {draftPrefs.allergies
                .filter(
                  (a) => !COMMON_ALLERGIES.some((c) => c.toLowerCase() === a.toLowerCase())
                )
                .map((custom) => (
                  <button
                    key={custom}
                    type="button"
                    onClick={() => toggleAllergy(custom)}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium bg-[#FDECEC] text-[#C53030] border border-[#E45C5C]/40 whitespace-nowrap"
                  >
                    {custom} ×
                  </button>
                ))}
            </div>
            <div className="flex gap-2 pt-1 max-w-sm">
              <input
                type="text"
                value={customAllergy}
                onChange={(e) => setCustomAllergy(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomAllergy();
                  }
                }}
                placeholder="Autre allergie (ex : sésame, moutarde)"
                className="flex-1 min-h-[40px] rounded-xl border border-[#202923]/12 bg-[#F8F9F6] px-3 text-xs text-[#202923] focus:outline-none focus:border-[#2E7D5B]"
              />
              <button
                type="button"
                onClick={handleAddCustomAllergy}
                className="min-h-[40px] px-3 rounded-xl bg-[#E8F3EC] text-[#2E7D5B] text-xs font-semibold hover:bg-[#2E7D5B]/15 whitespace-nowrap"
              >
                Ajouter
              </button>
            </div>
          </div>

          {/* Pantry staples */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[#202923]">
              Ingrédients de base déjà dans votre placard
            </label>
            <div className="flex flex-wrap gap-2">
              {COMMON_PANTRY_STAPLES.map((staple) => {
                const selected = draftPrefs.pantryStaples.includes(staple);
                return (
                  <button
                    key={staple}
                    type="button"
                    onClick={() => toggleStaple(staple)}
                    className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap ${
                      selected
                        ? 'bg-[#E8F3EC] text-[#2E7D5B] border border-[#2E7D5B]/35'
                        : 'bg-[#F8F9F6] text-[#7A847D] hover:text-[#202923]'
                    }`}
                  >
                    {staple}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-[#202923]/8">
            <label className="flex items-center gap-2.5 text-xs text-[#202923] cursor-pointer min-h-[40px]">
              <input
                type="checkbox"
                checked={draftPrefs.includeExpired}
                onChange={(e) =>
                  setDraftPrefs({ ...draftPrefs, includeExpired: e.target.checked })
                }
                className="h-4 w-4 accent-[#2E7D5B] rounded"
              />
              Inclure les produits DDM dépassés vérifiés manuellement (DLC et dates inconnues restent exclues)
            </label>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowPrefs(false)}
                className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold text-[#7A847D] hover:text-[#202923]"
              >
                Fermer
              </button>
              <button
                type="button"
                onClick={handleApplyPreferences}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-[#2E7D5B] text-white text-xs font-semibold hover:bg-[#25664A] whitespace-nowrap"
              >
                Appliquer et actualiser
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Unreviewed Expired DDM Callout (Manual Review Required) */}
      {unreviewedDdmProducts.length > 0 && (
        <section
          aria-label="Produits DDM à vérifier manuellement"
          className="rounded-2xl bg-[#FEF5E7] border border-[#F2A541]/35 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 text-xs text-[#202923]">
            <ShieldAlert className="w-4 h-4 text-[#B4690E] shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-[#9C5700]">
                {unreviewedDdmProducts.length} produit{unreviewedDdmProducts.length > 1 ? 's' : ''} DDM dépassé{unreviewedDdmProducts.length > 1 ? 's' : ''} exclu{unreviewedDdmProducts.length > 1 ? 's' : ''} par défaut
              </p>
              <p className="text-[#202923]/80 mt-0.5">
                Inspectez chaque emballage avant toute inclusion dans vos recettes (les produits DLC dépassés ou abîmés ne sont jamais proposés).
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 shrink-0">
            {unreviewedDdmProducts.slice(0, 3).map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectProduct(p)}
                className="min-h-[36px] px-3 rounded-xl bg-white border border-[#F2A541]/40 text-xs font-semibold text-[#202923] hover:border-[#2E7D5B] transition-colors"
              >
                Vérifier {p.name}
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Priority Ingredients Strip */}
      {prioritizedIngredients.length > 0 && (
        <section aria-label="Ingrédients à utiliser en priorité" className="space-y-3">
          <div className="flex items-baseline justify-between gap-4">
            <h3 className="font-display text-base font-semibold text-[#202923]">
              À utiliser en priorité
            </h3>
            <span className="text-xs text-[#7A847D] tabular-nums">
              {urgentCount} produit{urgentCount > 1 ? 's' : ''} sous 3 jours
            </span>
          </div>

          <div className="flex gap-3 overflow-x-auto pb-2 -mx-1 px-1">
            {prioritizedIngredients.slice(0, 10).map((item) => {
              const category = getCategoryById(item.product.categoryId);
              const urgencyColor =
                item.daysRemaining <= 1
                  ? 'text-[#C53030]'
                  : item.daysRemaining <= 3
                    ? 'text-[#B4690E]'
                    : 'text-[#2E7D5B]';

              return (
                <button
                  key={item.product.id}
                  type="button"
                  onClick={() => onSelectProduct(item.product)}
                  className="shrink-0 w-48 flex items-center gap-3 rounded-2xl bg-white p-2.5 border border-[#202923]/8 hover:border-[#2E7D5B]/35 transition-colors text-left"
                >
                  <div
                    className="h-12 w-12 shrink-0 rounded-xl overflow-hidden flex items-center justify-center"
                    style={{
                      backgroundColor: item.product.imageUrl ? '#F8F9F6' : category.softBg,
                      color: category.color,
                    }}
                  >
                    {item.product.imageUrl ? (
                      <img
                        src={item.product.imageUrl}
                        alt={item.product.name}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <CategoryIcon categoryId={item.product.categoryId} className="w-5 h-5" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-[#202923] truncate">
                      {item.product.name}
                    </div>
                    <div className={`text-[11px] font-semibold mt-0.5 truncate ${urgencyColor}`}>
                      {item.urgencyLabel}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Segmented Tabs: Suggestions vs Favoris */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white border border-[#202923]/8">
          <button
            type="button"
            onClick={() => setActiveTab('suggestions')}
            className={`min-h-[40px] px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'suggestions'
                ? 'bg-[#2E7D5B] text-white'
                : 'text-[#7A847D] hover:text-[#202923]'
            }`}
          >
            Suggestions ({recipes.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('favorites')}
            className={`min-h-[40px] px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'favorites'
                ? 'bg-[#2E7D5B] text-white'
                : 'text-[#7A847D] hover:text-[#202923]'
            }`}
          >
            Favoris ({favorites.length})
          </button>
        </div>

        {loading && activeTab === 'suggestions' && recipes.length > 0 ? (
          <p className="text-xs text-[#2E7D5B] flex items-center gap-1.5" role="status">
            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
            Le chef IA prépare vos recettes, voici déjà des idées de votre stock.
          </p>
        ) : infoMessage ? (
          <p className="text-xs text-[#7A847D]">{infoMessage}</p>
        ) : null}
      </div>

      {/* Main Content States */}
      {activeCount === 0 && activeTab === 'suggestions' ? (
        <section className="rounded-3xl bg-white border border-[#202923]/8 p-6 sm:p-8 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#E8F3EC] text-[#2E7D5B]">
            <ChefHat className="w-6 h-6" />
          </div>
          <div className="max-w-md mx-auto space-y-1.5">
            <h3 className="font-display text-lg font-bold text-[#202923]">
              Votre cuisine attend ses premiers ingrédients
            </h3>
            <p className="text-sm text-[#7A847D]">
              Ajoutez des aliments à votre stock pour que Freshy vous propose des recettes anti-gaspi sur mesure.
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={onAddProduct}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#2E7D5B] text-white text-sm font-semibold hover:bg-[#25664A] flex items-center gap-2 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Ajouter un produit
            </button>
            <button
              type="button"
              onClick={onLoadSampleBasket}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#E8F3EC] text-[#2E7D5B] text-sm font-semibold hover:bg-[#2E7D5B]/15 flex items-center gap-2 whitespace-nowrap"
            >
              <ShoppingBasket className="w-4 h-4" />
              Charger un panier Baya exemple
            </button>
          </div>
        </section>
      ) : loading && activeTab === 'suggestions' && recipes.length === 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 animate-pulse">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-3xl bg-white border border-[#202923]/8 overflow-hidden"
            >
              <div className="aspect-[4/3] bg-[#E8F3EC]/60" />
              <div className="p-5 space-y-3">
                <div className="h-5 w-3/4 rounded-lg bg-[#202923]/8" />
                <div className="h-4 w-full rounded-lg bg-[#202923]/6" />
                <div className="h-10 w-full rounded-xl bg-[#202923]/8" />
              </div>
            </div>
          ))}
        </div>
      ) : displayedRecipes.length === 0 ? (
        <section className="rounded-3xl bg-white border border-[#202923]/8 p-8 text-center space-y-3">
          <h3 className="font-display text-base font-bold text-[#202923]">
            {activeTab === 'favorites'
              ? 'Aucune recette favorite enregistrée'
              : 'Aucune recette ne correspond à vos filtres actuels'}
          </h3>
          <p className="text-sm text-[#7A847D] max-w-md mx-auto">
            {activeTab === 'favorites'
              ? 'Enregistrez vos recettes préférées depuis les suggestions pour les retrouver ici.'
              : 'Essayez d’assouplir le temps de préparation ou vos filtres de cuisine dans les préférences.'}
          </p>
          {activeTab === 'suggestions' && (
            <button
              type="button"
              onClick={() => setShowPrefs(true)}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-[#E8F3EC] text-[#2E7D5B] text-sm font-semibold hover:bg-[#2E7D5B]/15"
            >
              Modifier mes préférences
            </button>
          )}
        </section>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {displayedRecipes.map((recipe) => {
            const totalMinutes = recipe.prepTimeMinutes + recipe.cookTimeMinutes;
            const fav = isFavorite(recipe);

            return (
              <article
                key={recipe.id}
                className="group flex flex-col rounded-3xl bg-white border border-[#202923]/8 shadow-[0_2px_10px_rgba(32,41,35,0.04)] overflow-hidden hover:border-[#2E7D5B]/35 transition-colors"
              >
                <div className="relative aspect-[4/3] bg-[#F8F9F6] overflow-hidden">
                  <div
                    onClick={() => onSelectRecipe(recipe)}
                    className="block h-full w-full cursor-pointer text-left"
                  >
                    <RecipeCardImage recipe={recipe} products={products} />
                  </div>

                  <button
                    type="button"
                    onClick={() => onToggleFavorite(recipe)}
                    aria-label={fav ? 'Retirer des favoris' : 'Ajouter aux favoris'}
                    className="absolute top-3 right-3 h-10 w-10 flex items-center justify-center rounded-xl bg-white/92 backdrop-blur-sm text-[#202923] shadow-sm hover:scale-105 transition-transform"
                  >
                    <Heart
                      className={`w-4 h-4 ${
                        fav ? 'fill-[#E45C5C] text-[#E45C5C]' : 'text-[#202923]'
                      }`}
                    />
                  </button>
                </div>

                <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                  <div className="space-y-2.5">
                    <div className="text-xs font-medium text-[#7A847D] flex items-center gap-1.5 flex-wrap">
                      <span>{recipe.cuisine}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 tabular-nums">
                        <Clock className="w-3.5 h-3.5" />
                        {totalMinutes} min
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{recipe.difficulty}</span>
                    </div>

                    <h3 className="font-display text-lg font-bold text-[#202923] leading-snug">
                      <button
                        type="button"
                        onClick={() => onSelectRecipe(recipe)}
                        className="text-left hover:text-[#2E7D5B] transition-colors"
                      >
                        {recipe.title}
                      </button>
                    </h3>

                    <p className="text-sm text-[#7A847D] line-clamp-2 leading-relaxed">
                      {recipe.description}
                    </p>
                  </div>

                  <div className="space-y-3 pt-3 border-t border-[#202923]/8">
                    <div className="text-xs space-y-1">
                      <div className="font-semibold text-[#2E7D5B] tabular-nums">
                        {recipe.urgentItemsCount > 0
                          ? `${recipe.urgentItemsCount} ingrédient${
                              recipe.urgentItemsCount > 1 ? 's' : ''
                            } sauvé${recipe.urgentItemsCount > 1 ? 's' : ''} avant expiration`
                          : `${recipe.availableIngredients.length} ingrédient${
                              recipe.availableIngredients.length > 1 ? 's' : ''
                            } disponible${recipe.availableIngredients.length > 1 ? 's' : ''} chez vous`}
                      </div>
                      <div className="text-[#7A847D] tabular-nums">
                        {recipe.missingIngredients.length === 0
                          ? 'Tous les ingrédients sont déjà dans votre cuisine'
                          : `À acheter (assaisonnement) : ${recipe.missingIngredients.map((i) => i.name).join(', ')}`}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => onSelectRecipe(recipe)}
                      className="w-full min-h-[44px] rounded-xl bg-[#E8F3EC] text-[#2E7D5B] text-sm font-semibold hover:bg-[#2E7D5B] hover:text-white transition-colors"
                    >
                      Voir la recette
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
