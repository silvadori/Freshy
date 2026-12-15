import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  ChefHat,
  Clock,
  Heart,
  Minus,
  Plus,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import type {
  IngredientConsumptionSelection,
  Product,
  Recipe,
  RecipePreferences,
} from '../types/freshy.ts';
import { UNIT_LABELS } from '../lib/categories.ts';
import { assessProductSafety, calculateDaysRemaining } from '../lib/expiration.ts';
import {
  buildInitialConsumptionSelections,
  scaleIngredientQuantity,
} from '../lib/recipes-engine.ts';
import {
  requestIngredientSubstitution,
  type SubstitutionResult,
} from '../lib/recipes-service.ts';
import { getRecipeProductImages, RECIPE_THEME_GRADIENTS } from '../lib/recipe-images.ts';
import { AI_DISH_PHOTO_LABEL } from '../lib/recipe-image-service.ts';
import { useRecipeDishImage } from '../hooks/useRecipeDishImage.ts';

interface RecipeDetailModalProps {
  recipe: Recipe | null;
  products: Product[];
  preferences: RecipePreferences;
  isFavorite: boolean;
  onClose: () => void;
  onToggleFavorite: (recipe: Recipe) => void;
  onUpdateRecipe: (updated: Recipe) => void;
  onConfirmPrepared: (
    recipe: Recipe,
    selections: IngredientConsumptionSelection[],
    submissionKey: string
  ) => Promise<void>;
}

export function RecipeDetailModal({
  recipe,
  products,
  preferences,
  isFavorite,
  onClose,
  onToggleFavorite,
  onUpdateRecipe,
  onConfirmPrepared,
}: RecipeDetailModalProps) {
  const [servings, setServings] = useState(2);
  const [imgFailed, setImgFailed] = useState(false);
  const [dishFailed, setDishFailed] = useState(false);
  const { url: dishImage, pending: dishPending, failed: dishPhotoFailed, retry: retryDishPhoto } = useRecipeDishImage(recipe);

  // Ingredient substitution UI state
  const [substitutingTarget, setSubstitutingTarget] = useState<{
    list: 'available' | 'missing';
    index: number;
    name: string;
  } | null>(null);
  const [subLoading, setSubLoading] = useState(false);
  const [subOptions, setSubOptions] = useState<SubstitutionResult[]>([]);

  // Preparation confirmation modal state + synchronous double-submit guard
  const [showConfirmPrep, setShowConfirmPrep] = useState(false);
  const [selections, setSelections] = useState<IngredientConsumptionSelection[]>([]);
  const [savingPrep, setSavingPrep] = useState(false);
  const [prepError, setPrepError] = useState<string | null>(null);
  const submittingRef = useRef(false);
  const submissionKeyRef = useRef<string>('');

  useEffect(() => {
    if (!recipe) return;
    setServings(recipe.servings || 2);
    setImgFailed(false);
    setDishFailed(false);
    setSubstitutingTarget(null);
    setSubOptions([]);
    setShowConfirmPrep(false);
    setPrepError(null);
    submittingRef.current = false;
    submissionKeyRef.current = '';
    setSelections(buildInitialConsumptionSelections(recipe));
  }, [recipe]);

  if (!recipe) return null;

  const baseServings = recipe.servings || 2;

  const handleOpenConfirmPrep = () => {
    const initial = buildInitialConsumptionSelections(recipe).map((sel) => {
      const scaled = scaleIngredientQuantity(sel.consumedQuantity, baseServings, servings);
      const matchedProduct = products.find((p) => p.id === sel.productId);
      const capped = matchedProduct ? Math.min(matchedProduct.quantity, scaled) : scaled;
      return {
        ...sel,
        consumedQuantity: Math.max(0.1, Math.round(capped * 10) / 10),
      };
    });
    submissionKeyRef.current = `prep_${recipe.id}_${Date.now()}_${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    setPrepError(null);
    setSelections(initial);
    setShowConfirmPrep(true);
  };

  const handleRequestSubstitution = async (
    list: 'available' | 'missing',
    index: number,
    name: string
  ) => {
    if (
      substitutingTarget &&
      substitutingTarget.list === list &&
      substitutingTarget.index === index
    ) {
      setSubstitutingTarget(null);
      return;
    }

    setSubstitutingTarget({ list, index, name });
    setSubLoading(true);
    setSubOptions([]);

    try {
      const opts = await requestIngredientSubstitution(
        recipe.title,
        name,
        products,
        preferences
      );
      setSubOptions(opts);
    } finally {
      setSubLoading(false);
    }
  };

  const handleApplySubstitution = (option: SubstitutionResult) => {
    if (!substitutingTarget) return;
    const nextAvailable = [...recipe.availableIngredients];
    const nextMissing = [...recipe.missingIngredients];

    if (substitutingTarget.list === 'available') {
      nextAvailable.splice(substitutingTarget.index, 1);
    } else {
      nextMissing.splice(substitutingTarget.index, 1);
    }

    const candidateProduct = option.productId
      ? products.find((p) => p.id === option.productId && p.status === 'active')
      : undefined;
    const candidateSafety = candidateProduct ? assessProductSafety(candidateProduct) : null;
    const isEligibleProduct =
      Boolean(candidateProduct) &&
      Boolean(candidateSafety?.canUseInRecipes) &&
      (!candidateSafety?.isExpired || preferences.includeExpired);
    const matchedProduct = isEligibleProduct ? candidateProduct : undefined;

    let matchedDays: number | undefined;
    if (matchedProduct) {
      try {
        matchedDays = calculateDaysRemaining(matchedProduct.expirationDate);
      } catch {
        matchedDays = undefined;
      }
    }

    const baseQty =
      servings !== baseServings && servings > 0
        ? Math.max(0.1, Math.round(((option.quantity * baseServings) / servings) * 10) / 10)
        : option.quantity;

    const replacementItem = {
      name: option.name,
      quantity: baseQty,
      unit: option.unit,
      productId: matchedProduct?.id,
      daysRemaining: matchedDays,
      isUrgent: typeof matchedDays === 'number' ? matchedDays <= 3 : false,
    };

    if (option.inInventory && replacementItem.productId) {
      nextAvailable.push(replacementItem);
    } else {
      nextMissing.push({
        name: option.name,
        quantity: baseQty,
        unit: option.unit,
      });
    }

    // Recompute urgent items count and prioritized ingredient list after substitution
    const seenProductIds = new Set<string>();
    const urgentNames: string[] = [];
    for (const ing of nextAvailable) {
      if (!ing.productId || seenProductIds.has(ing.productId)) continue;
      seenProductIds.add(ing.productId);
      const prod = products.find((p) => p.id === ing.productId);
      if (prod && typeof ing.daysRemaining === 'number' && ing.daysRemaining <= 3) {
        urgentNames.push(prod.name);
      }
    }

    const updatedRecipe: Recipe = {
      ...recipe,
      availableIngredients: nextAvailable,
      missingIngredients: nextMissing,
      ingredientsToPrioritize: urgentNames,
      urgentItemsCount: urgentNames.length,
    };
    onUpdateRecipe(updatedRecipe);
    setSubstitutingTarget(null);
    setSubOptions([]);
  };

  const handleConfirmSubmit = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSavingPrep(true);
    setPrepError(null);
    try {
      const key =
        submissionKeyRef.current ||
        `prep_${recipe.id}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      submissionKeyRef.current = key;
      await onConfirmPrepared(recipe, selections, key);
      setShowConfirmPrep(false);
      onClose();
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Impossible de mettre à jour le stock pour le moment.';
      setPrepError(msg);
    } finally {
      submittingRef.current = false;
      setSavingPrep(false);
    }
  };

  const productImages = getRecipeProductImages(recipe, products);
  const gradient = RECIPE_THEME_GRADIENTS[recipe.imageTheme] ?? RECIPE_THEME_GRADIENTS.gratin;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={recipe.title}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs sm:p-4"
    >
      <div className="relative w-full sm:max-w-2xl max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl overflow-hidden">
        {/* Top Hero Photo */}
        <div className="relative h-52 sm:h-64 shrink-0 bg-[#F8F9F6] overflow-hidden">
          {dishImage && !dishFailed ? (
            <img
              src={dishImage}
              alt={`Photo du plat : ${recipe.title}`}
              onError={() => setDishFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : productImages.length > 0 && !imgFailed ? (
            <div className={`grid h-full w-full ${productImages.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
              {productImages.slice(0, 2).map((img) => (
                <img
                  key={img.productId}
                  src={img.imageUrl}
                  alt={img.name}
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="h-full w-full object-cover"
                />
              ))}
            </div>
          ) : (
            <div
              className={`h-full w-full bg-gradient-to-br ${gradient} flex flex-col items-center justify-center gap-2 p-6 text-center`}
            >
              <UtensilsCrossed className="w-10 h-10 text-[#2E7D5B]/70" />
              <span className="text-xs text-[#202923]/65">
                Avec : {recipe.availableIngredients.filter((i) => i.productId).map((i) => i.name).slice(0, 4).join(' · ')}
              </span>
            </div>
          )}
          {(dishImage && !dishFailed) || (productImages.length > 0 && !imgFailed) ? (
            <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
          ) : null}

          <div className="absolute top-3 right-3 flex items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleFavorite(recipe)}
              aria-label={isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris'}
              className="h-11 w-11 flex items-center justify-center rounded-xl bg-white/92 text-[#202923] shadow-sm hover:scale-105 transition-transform"
            >
              <Heart
                className={`w-5 h-5 ${
                  isFavorite ? 'fill-[#E45C5C] text-[#E45C5C]' : 'text-[#202923]'
                }`}
              />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fermer la recette"
              className="h-11 w-11 flex items-center justify-center rounded-xl bg-white/92 text-[#202923] shadow-sm hover:bg-white transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {dishImage && !dishFailed ? (
            <span className="absolute top-3 left-3 rounded-lg bg-black/55 px-2 py-1 text-[11px] font-medium text-white">
              {AI_DISH_PHOTO_LABEL}
            </span>
          ) : dishPending ? (
            <span className="absolute top-3 left-3 rounded-lg bg-black/55 px-2 py-1 text-[11px] font-medium text-white">
              Photo du plat en préparation...
            </span>
          ) : dishPhotoFailed ? (
            <button
              type="button"
              onClick={retryDishPhoto}
              className="absolute top-3 left-3 min-h-[36px] rounded-lg bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-[#202923] shadow-sm"
            >
              Photo indisponible · Réessayer
            </button>
          ) : null}

          <div className={`absolute bottom-4 left-5 right-5 ${(dishImage && !dishFailed) || (productImages.length > 0 && !imgFailed) ? 'text-white' : 'text-[#202923]'}`}>
            <div className={`text-xs font-medium flex items-center gap-2 ${(dishImage && !dishFailed) || (productImages.length > 0 && !imgFailed) ? 'text-white/85' : 'text-[#202923]/70'}`}>
              <span>{recipe.cuisine}</span>
              <span aria-hidden="true">·</span>
              <span>{recipe.difficulty}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                Prépa {recipe.prepTimeMinutes} min · Cuisson {recipe.cookTimeMinutes} min
              </span>
            </div>
            <h2 className="mt-1 font-display text-xl sm:text-2xl font-bold leading-tight text-balance">
              {recipe.title}
            </h2>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6">
          <p className="text-sm text-[#7A847D] leading-relaxed">{recipe.description}</p>

          {/* Expiration Waste Prevention Banner */}
          {recipe.urgentItemsCount > 0 && (
            <div className="rounded-2xl bg-[#E8F3EC] px-4 py-3.5 space-y-1">
              <div className="text-sm font-semibold text-[#2E7D5B] tabular-nums">
                Cette recette vous permet d'utiliser {recipe.urgentItemsCount} produit
                {recipe.urgentItemsCount > 1 ? 's' : ''} avant{' '}
                {recipe.urgentItemsCount > 1 ? 'leur' : 'sa'} date d'expiration.
              </div>
              {recipe.ingredientsToPrioritize.length > 0 && (
                <div className="text-xs text-[#202923]/80">
                  Prioritaires : {recipe.ingredientsToPrioritize.join(' · ')}
                </div>
              )}
            </div>
          )}

          {/* Servings Scaler */}
          <div className="flex items-center justify-between border-y border-[#202923]/8 py-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#202923]">
              <Clock className="w-4 h-4 text-[#2E7D5B]" />
              <span>Nombre de portions</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Réduire les portions"
                onClick={() => setServings((s) => Math.max(1, s - 1))}
                className="h-10 w-10 flex items-center justify-center rounded-xl bg-[#F8F9F6] border border-[#202923]/10 text-[#202923] hover:bg-[#E8F3EC]"
              >
                <Minus className="w-4 h-4" />
              </button>
              <span className="w-16 text-center font-mono text-sm font-bold tabular-nums text-[#202923]">
                {servings} pers.
              </span>
              <button
                type="button"
                aria-label="Augmenter les portions"
                onClick={() => setServings((s) => Math.min(12, s + 1))}
                className="h-10 w-10 flex items-center justify-center rounded-xl bg-[#F8F9F6] border border-[#202923]/10 text-[#202923] hover:bg-[#E8F3EC]"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Ingredients Split: Disponibles chez vous vs À acheter */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            {/* Available */}
            <section className="space-y-3">
              <h3 className="font-display text-base font-bold text-[#202923]">
                Disponibles chez vous ({recipe.availableIngredients.length})
              </h3>
              {recipe.availableIngredients.length === 0 ? (
                <p className="text-xs text-[#7A847D]">Aucun ingrédient identifié en stock.</p>
              ) : (
                <ul className="divide-y divide-[#202923]/8">
                  {recipe.availableIngredients.map((ing, idx) => {
                    const scaledQty = scaleIngredientQuantity(
                      ing.quantity,
                      baseServings,
                      servings
                    );
                    const isSubOpen =
                      substitutingTarget?.list === 'available' &&
                      substitutingTarget.index === idx;

                    return (
                      <li key={`${ing.name}-${idx}`} className="py-2.5 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-[#202923]">
                              {ing.name}
                            </div>
                            <div className="text-xs text-[#7A847D] tabular-nums">
                              {scaledQty} {ing.unit}
                              {ing.isPantryStaple && ' · Placard'}
                              {typeof ing.daysRemaining === 'number' &&
                                (ing.daysRemaining <= 0
                                  ? " · Aujourd'hui"
                                  : ing.daysRemaining === 1
                                    ? ' · Demain'
                                    : ing.daysRemaining <= 3
                                      ? ` · J-${ing.daysRemaining}`
                                      : '')}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              void handleRequestSubstitution('available', idx, ing.name)
                            }
                            className="shrink-0 min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-medium text-[#2E7D5B] hover:bg-[#E8F3EC] flex items-center gap-1 whitespace-nowrap"
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5" />
                            Remplacer
                          </button>
                        </div>

                        {isSubOpen && (
                          <div className="rounded-xl bg-[#F8F9F6] p-3 space-y-2">
                            <div className="text-[11px] font-semibold text-[#7A847D]">
                              Remplacements proposés :
                            </div>
                            {subLoading ? (
                              <div className="text-xs text-[#7A847D]">Recherche en cours...</div>
                            ) : (
                              <div className="space-y-1.5">
                                {subOptions.map((opt, oIdx) => (
                                  <button
                                    key={oIdx}
                                    type="button"
                                    onClick={() => handleApplySubstitution(opt)}
                                    className="w-full text-left rounded-lg bg-white p-2 border border-[#202923]/8 hover:border-[#2E7D5B] transition-colors"
                                  >
                                    <div className="flex items-center justify-between text-xs font-semibold text-[#202923]">
                                      <span>{opt.name}</span>
                                      {opt.inInventory && (
                                        <span className="text-[#2E7D5B]">En stock</span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-[#7A847D] mt-0.5">
                                      {opt.reason}
                                    </div>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* Missing */}
            <section className="space-y-3">
              <h3 className="font-display text-base font-bold text-[#202923]">
                À acheter ou compléter ({recipe.missingIngredients.length})
              </h3>
              {recipe.missingIngredients.length === 0 ? (
                <p className="text-xs text-[#2E7D5B] font-medium">
                  Vous avez déjà tout le nécessaire chez vous.
                </p>
              ) : (
                <ul className="divide-y divide-[#202923]/8">
                  {recipe.missingIngredients.map((ing, idx) => {
                    const scaledQty = scaleIngredientQuantity(
                      ing.quantity,
                      baseServings,
                      servings
                    );
                    const isSubOpen =
                      substitutingTarget?.list === 'missing' &&
                      substitutingTarget.index === idx;

                    return (
                      <li key={`${ing.name}-${idx}`} className="py-2.5 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-[#202923]">
                              {ing.name}
                            </div>
                            <div className="text-xs text-[#7A847D] tabular-nums">
                              {scaledQty} {ing.unit}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              void handleRequestSubstitution('missing', idx, ing.name)
                            }
                            className="shrink-0 min-h-[36px] px-2.5 py-1 rounded-lg text-xs font-medium text-[#2E7D5B] hover:bg-[#E8F3EC] flex items-center gap-1 whitespace-nowrap"
                          >
                            <ArrowLeftRight className="w-3.5 h-3.5" />
                            Remplacer
                          </button>
                        </div>

                        {isSubOpen && (
                          <div className="rounded-xl bg-[#F8F9F6] p-3 space-y-2">
                            <div className="text-[11px] font-semibold text-[#7A847D]">
                              Remplacements proposés :
                            </div>
                            {subLoading ? (
                              <div className="text-xs text-[#7A847D]">Recherche en cours...</div>
                            ) : (
                              <div className="space-y-1.5">
                                {subOptions.map((opt, oIdx) => (
                                  <button
                                    key={oIdx}
                                    type="button"
                                    onClick={() => handleApplySubstitution(opt)}
                                    className="w-full text-left rounded-lg bg-white p-2 border border-[#202923]/8 hover:border-[#2E7D5B] transition-colors"
                                  >
                                    <div className="flex items-center justify-between text-xs font-semibold text-[#202923]">
                                      <span>{opt.name}</span>
                                      {opt.inInventory && (
                                        <span className="text-[#2E7D5B]">En stock</span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-[#7A847D] mt-0.5">
                                      {opt.reason}
                                    </div>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>

          {/* Step-by-step instructions */}
          <section className="space-y-3 pt-2 border-t border-[#202923]/8">
            <h3 className="font-display text-base font-bold text-[#202923]">
              Étapes de préparation
            </h3>
            <ol className="space-y-3">
              {recipe.instructions.map((step, index) => (
                <li key={index} className="flex gap-3 text-sm leading-relaxed text-[#202923]">
                  <span className="font-mono text-xs font-bold text-[#2E7D5B] tabular-nums pt-0.5 shrink-0">
                    {String(index + 1).padStart(2, '0')}.
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </section>

          {/* Preparation Inventory Confirmation Box */}
          {showConfirmPrep && (
            <section
              aria-label="Confirmer la consommation des ingrédients"
              className="rounded-2xl bg-[#F8F9F6] border border-[#2E7D5B]/30 p-4 sm:p-5 space-y-4"
            >
              <div>
                <h4 className="font-display text-base font-bold text-[#202923]">
                  Mettre à jour votre inventaire
                </h4>
                <p className="text-xs text-[#7A847D] mt-0.5">
                  Vérifiez et ajustez les quantités réellement utilisées avant de valider.
                </p>
              </div>

              {selections.length === 0 ? (
                <p className="text-xs text-[#7A847D]">
                  Aucun produit lié à votre stock actif n'est à déduire pour cette recette.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {selections.map((sel) => {
                    const product = products.find((p) => p.id === sel.productId);
                    if (!product) return null;
                    const unitLabel = UNIT_LABELS[product.unit]?.short ?? product.unit;
                    const remainingAfter = Math.max(
                      0,
                      Math.round((product.quantity - sel.consumedQuantity) * 100) / 100
                    );

                    return (
                      <div
                        key={sel.productId}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white p-3 border border-[#202923]/8"
                      >
                        <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={sel.selected}
                            onChange={(e) =>
                              setSelections((prev) =>
                                prev.map((item) =>
                                  item.productId === sel.productId
                                    ? { ...item, selected: e.target.checked }
                                    : item
                                )
                              )
                            }
                            className="h-4 w-4 accent-[#2E7D5B] rounded shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-[#202923] truncate">
                              {product.name}
                            </div>
                            <div className="text-[11px] text-[#7A847D] tabular-nums">
                              En stock : {product.quantity} {unitLabel}
                              {sel.selected &&
                                (remainingAfter <= 0
                                  ? ' → Marqué consommé'
                                  : ` → Restera ${remainingAfter} ${unitLabel}`)}
                            </div>
                          </div>
                        </label>

                        {sel.selected && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <input
                              type="number"
                              min={0.1}
                              max={product.quantity}
                              step="any"
                              value={sel.consumedQuantity}
                              onChange={(e) => {
                                const val = Number(e.target.value);
                                setSelections((prev) =>
                                  prev.map((item) =>
                                    item.productId === sel.productId
                                      ? {
                                          ...item,
                                          consumedQuantity:
                                            Number.isFinite(val) && val > 0
                                              ? Math.min(product.quantity, val)
                                              : 0.1,
                                        }
                                      : item
                                  )
                                );
                              }}
                              aria-label={`Quantité consommée pour ${product.name}`}
                              className="w-20 min-h-[38px] rounded-lg border border-[#202923]/15 bg-[#F8F9F6] px-2 text-right font-mono text-xs font-semibold text-[#202923] tabular-nums"
                            />
                            <span className="text-xs text-[#7A847D] min-w-[40px]">
                              {unitLabel}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {prepError && (
                <div
                  role="alert"
                  className="rounded-xl bg-[#FDECEC] border border-[#E45C5C]/30 px-3 py-2 text-xs text-[#C53030]"
                >
                  {prepError}
                </div>
              )}

              <div className="flex flex-wrap justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={savingPrep}
                  onClick={() => setShowConfirmPrep(false)}
                  className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold text-[#7A847D] hover:text-[#202923] disabled:opacity-50"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  disabled={savingPrep}
                  onClick={() => void handleConfirmSubmit()}
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-[#2E7D5B] text-white text-xs font-semibold hover:bg-[#25664A] disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Check className="w-4 h-4" />
                  {savingPrep ? 'Mise à jour...' : 'Confirmer et déduire du stock'}
                </button>
              </div>
            </section>
          )}
        </div>

        {/* Sticky Footer CTA Bar */}
        {!showConfirmPrep && (
          <div className="shrink-0 border-t border-[#202923]/8 bg-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => onToggleFavorite(recipe)}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-[#202923]/12 text-sm font-semibold text-[#202923] hover:border-[#2E7D5B]/40 flex items-center gap-2 whitespace-nowrap"
            >
              <Heart
                className={`w-4 h-4 ${
                  isFavorite ? 'fill-[#E45C5C] text-[#E45C5C]' : 'text-[#7A847D]'
                }`}
              />
              {isFavorite ? 'Dans mes favoris' : 'Ajouter aux favoris'}
            </button>

            <button
              type="button"
              onClick={handleOpenConfirmPrep}
              className="flex-1 sm:flex-none min-h-[44px] px-6 py-2.5 rounded-xl bg-[#2E7D5B] text-white text-sm font-semibold hover:bg-[#25664A] flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <ChefHat className="w-4 h-4" />
              J'ai préparé cette recette
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
