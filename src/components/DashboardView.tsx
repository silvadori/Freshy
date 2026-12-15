import { AlertTriangle, ArrowRight, ChefHat, Plus, ShoppingBasket } from 'lucide-react';
import type { Product, StorageLocation } from '../types/freshy.ts';
import {
  assessProductSafety,
  calculateDaysRemaining,
  groupProductsForDashboard,
} from '../lib/expiration.ts';
import { FRESHY_HERO_BASKET_IMAGE } from '../lib/sample-basket.ts';
import { ProductCard } from './ProductCard.tsx';
import { STORAGE_THEME, StorageIconBadge } from './StorageIcon.tsx';

interface DashboardViewProps {
  products: Product[];
  loading: boolean;
  preparableRecipesCount: number;
  onAddProduct: () => void;
  onLoadSampleBasket: () => Promise<void>;
  onSelectProduct: (product: Product) => void;
  onMarkConsumed: (product: Product) => void;
  onOpenInventory: () => void;
  onOpenUrgentInventory: () => void;
  onOpenTodayTomorrowInventory: () => void;
  onOpenCookToday: () => void;
  onOpenStorageLocation: (location: StorageLocation) => void;
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour >= 18 || hour < 5) return 'Bonsoir';
  return 'Bonjour';
}

function formatNextExpiryShort(expirationDate: string): string {
  const days = calculateDaysRemaining(expirationDate);
  if (days < 0) return `date dépassée (-${Math.abs(days)}j)`;
  if (days === 0) return "aujourd'hui";
  if (days === 1) return 'demain';
  return `dans ${days} jours`;
}

export function DashboardView({
  products,
  loading,
  preparableRecipesCount,
  onAddProduct,
  onLoadSampleBasket,
  onSelectProduct,
  onMarkConsumed,
  onOpenInventory,
  onOpenUrgentInventory,
  onOpenTodayTomorrowInventory,
  onOpenCookToday,
  onOpenStorageLocation,
}: DashboardViewProps) {
  const groups = groupProductsForDashboard(products);
  const consumedCount = products.filter((p) => p.status === 'consumed').length;

  if (loading) {
    return (
      <div className="space-y-5 animate-pulse">
        <div className="h-14 w-64 rounded-2xl bg-white/80" />
        <div className="grid grid-cols-3 gap-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-24 rounded-2xl bg-white border border-[#202923]/6" />
          ))}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-32 rounded-3xl bg-white border border-[#202923]/6" />
          ))}
        </div>
      </div>
    );
  }

  const urgentNowCount = groups.today.length + groups.expired.length;
  const soonTotalCount = groups.tomorrow.length + groups.within3Days.length;
  const expiringWithin3DaysCount =
    groups.today.length + groups.tomorrow.length + groups.within3Days.length;
  const safeTodayForBanner = groups.today.filter((p) => !assessProductSafety(p).mustDiscardRecommended);
  const safeTomorrowForBanner = groups.tomorrow.filter(
    (p) => !assessProductSafety(p).mustDiscardRecommended
  );
  const urgentTodayTomorrowProducts = [...safeTodayForBanner, ...safeTomorrowForBanner];
  const totalExpiringBanner = urgentTodayTomorrowProducts.length;

  const storageLocations: StorageLocation[] = ['refrigerator', 'freezer', 'pantry'];
  const activeProducts = products.filter((p) => p.status === 'active');

  const urgencySections = [
    {
      id: 'today',
      title: "À consommer aujourd'hui",
      subtitle: 'Priorité immédiate',
      accent: '#E45C5C',
      items: groups.today,
    },
    {
      id: 'tomorrow',
      title: 'Expire demain',
      subtitle: 'Rappel J-1',
      accent: '#E45C5C',
      items: groups.tomorrow,
    },
    {
      id: 'soon',
      title: 'À consommer dans 3 jours',
      subtitle: 'À planifier rapidement',
      accent: '#F2A541',
      items: groups.within3Days,
    },
  ];

  const postExpirationGroups = [
    {
      id: 'expired_dlc',
      title: 'DLC dépassée — Ne pas consommer',
      subtitle: 'Produits périssables à ne pas consommer après la date limite',
      accent: '#9B2C2C',
      items: groups.expiredDlc,
    },
    {
      id: 'expired_ddm',
      title: 'DDM dépassée — Vérification nécessaire',
      subtitle: 'La DDM concerne la durabilité minimale ; vérifiez avant toute utilisation',
      accent: '#B4690E',
      items: groups.expiredDdm,
    },
    {
      id: 'expired_unknown',
      title: 'Date dépassée',
      subtitle: 'Type de date non précisé — ne pas supposer sûr après la date',
      accent: '#9B2C2C',
      items: groups.expiredUnknown,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Greeting Header */}
      <section className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#202923] tracking-tight">
            {getGreeting()}
          </h2>
          <p className="mt-0.5 text-sm text-[#7A847D]">
            Voici l'état actuel de votre cuisine
          </p>
        </div>

        {consumedCount > 0 && (
          <div className="text-right shrink-0">
            <div className="font-mono text-xs font-semibold text-[#2E7D5B] tabular-nums">
              {consumedCount} sauvé{consumedCount > 1 ? 's' : ''}
            </div>
            <div className="text-[11px] text-[#7A847D]">anti-gaspi</div>
          </div>
        )}
      </section>

      {/* Soft Alert Banner when today/tomorrow expiring items exist */}
      {totalExpiringBanner > 0 && (
        <button
          type="button"
          onClick={onOpenTodayTomorrowInventory}
          className="w-full text-left flex items-center gap-3.5 rounded-2xl bg-[#FDECEC] border border-[#E45C5C]/25 px-4 py-3.5 hover:bg-[#FBDADA] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E45C5C]"
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/80 text-[#F2A541]">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-[#C53030]">
              {totalExpiringBanner} produit{totalExpiringBanner > 1 ? 's' : ''} à consommer très vite
            </div>
            <div className="text-xs text-[#202923]/80 mt-0.5 line-clamp-2">
              {safeTodayForBanner.length > 0 && (
                <span>
                  Aujourd'hui :{' '}
                  {safeTodayForBanner.map((p, idx) => (
                    <span key={p.id}>
                      {idx > 0 && ', '}
                      <strong className="font-bold text-[#202923]">{p.name}</strong>
                    </span>
                  ))}
                </span>
              )}
              {safeTodayForBanner.length > 0 && safeTomorrowForBanner.length > 0 && (
                <span aria-hidden="true"> · </span>
              )}
              {safeTomorrowForBanner.length > 0 && (
                <span>
                  Demain :{' '}
                  {safeTomorrowForBanner.map((p, idx) => (
                    <span key={p.id}>
                      {idx > 0 && ', '}
                      <strong className="font-bold text-[#202923]">{p.name}</strong>
                    </span>
                  ))}
                </span>
              )}
            </div>
          </div>
        </button>
      )}

      {/* 3 Main KPI Cards */}
      <section aria-label="Indicateurs clés">
        <div className="grid grid-cols-3 gap-2.5 sm:gap-4">
          <button
            type="button"
            onClick={onOpenInventory}
            className="rounded-2xl bg-white p-3.5 sm:p-4 text-center border border-[#202923]/8 shadow-[0_2px_8px_rgba(32,41,35,0.03)] hover:border-[#2E7D5B]/35 transition-colors"
          >
            <div className="font-display text-2xl sm:text-3xl font-bold text-[#2E7D5B] tabular-nums">
              {groups.totalActive}
            </div>
            <div className="mt-1 text-[11px] sm:text-xs font-semibold tracking-wide text-[#7A847D] truncate">
              Total produits
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenUrgentInventory}
            className="rounded-2xl bg-white p-3.5 sm:p-4 text-center border border-[#202923]/8 shadow-[0_2px_8px_rgba(32,41,35,0.03)] hover:border-[#E45C5C]/35 transition-colors"
          >
            <div className="font-display text-2xl sm:text-3xl font-bold text-[#E45C5C] tabular-nums">
              {urgentNowCount}
            </div>
            <div className="mt-1 text-[11px] sm:text-xs font-semibold tracking-wide text-[#7A847D] truncate">
              Urgent / Dépassé
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenUrgentInventory}
            className="rounded-2xl bg-white p-3.5 sm:p-4 text-center border border-[#202923]/8 shadow-[0_2px_8px_rgba(32,41,35,0.03)] hover:border-[#F2A541]/45 transition-colors"
          >
            <div className="font-display text-2xl sm:text-3xl font-bold text-[#F2A541] tabular-nums">
              {soonTotalCount}
            </div>
            <div className="mt-1 text-[11px] sm:text-xs font-semibold tracking-wide text-[#7A847D] truncate">
              Demain & J-3
            </div>
          </button>
        </div>
      </section>

      {/* Prominent "Que cuisiner aujourd'hui ?" Assistant Card */}
      <section
        aria-label="Assistant cuisine anti-gaspi"
        className="rounded-3xl bg-white border border-[#202923]/8 shadow-[0_2px_10px_rgba(32,41,35,0.04)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div className="flex items-start gap-4 min-w-0">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-[#E8F3EC] text-[#2E7D5B]">
            <ChefHat className="w-6 h-6" />
          </div>
          <div className="min-w-0 space-y-1">
            <h3 className="font-display text-lg font-bold text-[#202923] leading-tight">
              Que cuisiner aujourd'hui ?
            </h3>
            <p className="text-sm text-[#7A847D]">
              Utilisez vos ingrédients avant qu'ils ne périment.
            </p>
            <div className="pt-0.5 text-xs font-medium text-[#202923] flex flex-wrap items-center gap-2 tabular-nums">
              <span className={expiringWithin3DaysCount > 0 ? 'text-[#C53030] font-semibold' : 'text-[#7A847D]'}>
                {expiringWithin3DaysCount} ingrédient{expiringWithin3DaysCount > 1 ? 's' : ''} expirent sous 3 jours
              </span>
              <span aria-hidden="true" className="text-[#7A847D]">·</span>
              <span className="text-[#2E7D5B] font-semibold">
                {preparableRecipesCount} recette{preparableRecipesCount > 1 ? 's' : ''} possible{preparableRecipesCount > 1 ? 's' : ''}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenCookToday}
          className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#2E7D5B] text-white text-sm font-semibold hover:bg-[#25664A] transition-colors flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
        >
          <span>Trouver des recettes</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </section>

      {/* Storage Location Summary Cards */}
      <section aria-label="Emplacements de stockage" className="space-y-3">
        <div className="flex items-baseline justify-between">
          <h3 className="font-display text-base font-semibold text-[#202923]">
            Vos emplacements
          </h3>
          <span className="text-xs text-[#7A847D]">Touchez pour filtrer</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {storageLocations.map((loc) => {
            const locItems = activeProducts
              .filter((p) => p.storageLocation === loc)
              .sort((a, b) => a.expirationDate.localeCompare(b.expirationDate));
            const nextItem = locItems[0];
            const theme = STORAGE_THEME[loc];

            return (
              <button
                key={loc}
                type="button"
                onClick={() => onOpenStorageLocation(loc)}
                className="flex flex-col justify-between rounded-3xl bg-white p-4 text-left border border-[#202923]/8 shadow-[0_2px_8px_rgba(32,41,35,0.03)] hover:border-[#2E7D5B]/35 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2E7D5B]"
              >
                <div className="flex items-start justify-between gap-3 w-full">
                  <StorageIconBadge location={loc} size="md" />
                  <span className="font-display text-2xl font-bold text-[#202923] tabular-nums leading-none">
                    {locItems.length}
                  </span>
                </div>

                <div className="mt-4">
                  <div className="font-display text-base font-bold text-[#202923]">
                    {theme.label}
                  </div>
                  <p className="mt-1 text-xs text-[#7A847D] line-clamp-2 min-h-[32px]">
                    {nextItem ? (
                      <>
                        Prochain : <strong className="font-bold text-[#202923]">{nextItem.name}</strong>,{' '}
                        {formatNextExpiryShort(nextItem.expirationDate)}
                      </>
                    ) : (
                      'Aucun produit suivi ici'
                    )}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Empty State / Anti-Waste Basket Onboarding */}
      {groups.totalActive === 0 ? (
        <section className="overflow-hidden rounded-3xl bg-white border border-[#202923]/8 shadow-[0_2px_12px_rgba(32,41,35,0.05)]">
          <div className="grid grid-cols-1 lg:grid-cols-2 items-stretch">
            <div className="p-6 sm:p-8 flex flex-col justify-center">
              <h3 className="font-display text-xl sm:text-2xl font-bold text-[#202923] text-balance">
                Démarrez avec votre panier anti-gaspi
              </h3>
              <p className="mt-2.5 text-sm text-[#7A847D] leading-relaxed">
                Enregistrez votre panier Baya ou vos courses en moins de 30 secondes pour recevoir
                des rappels avant chaque date limite.
              </p>
              <div className="mt-5 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={onAddProduct}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#2E7D5B] text-white text-sm font-semibold hover:bg-[#25664A] transition-colors flex items-center gap-2 whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  Ajouter un produit
                </button>
                <button
                  type="button"
                  onClick={onLoadSampleBasket}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#E8F3EC] text-[#2E7D5B] text-sm font-semibold hover:bg-[#2E7D5B]/15 transition-colors flex items-center gap-2 whitespace-nowrap"
                >
                  <ShoppingBasket className="w-4 h-4" />
                  Charger un panier Baya exemple
                </button>
              </div>
            </div>
            <div className="relative min-h-[210px] lg:min-h-[270px] bg-[#E8F3EC]">
              <img
                src={FRESHY_HERO_BASKET_IMAGE}
                alt="Panier de courses fraîches sur un plan de travail lumineux"
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
            </div>
          </div>
        </section>
      ) : (
        <>
          {/* Upcoming Expiration Urgency Sections */}
          {urgencySections.map((sec) => (
            <section key={sec.id} className="space-y-3.5">
              <div className="flex items-baseline justify-between gap-4 border-b border-[#202923]/8 pb-2">
                <div className="flex items-baseline gap-2.5 min-w-0">
                  <h3 className="font-display text-lg font-semibold text-[#202923] truncate">
                    {sec.title}
                  </h3>
                  <span className="text-xs text-[#7A847D] hidden sm:inline">{sec.subtitle}</span>
                </div>
                <span
                  className="font-mono text-xs font-semibold tabular-nums shrink-0"
                  style={{ color: sec.items.length > 0 ? sec.accent : '#7A847D' }}
                >
                  {sec.items.length} produit{sec.items.length > 1 ? 's' : ''}
                </span>
              </div>

              {sec.items.length === 0 ? (
                <p className="rounded-2xl bg-white/70 border border-[#202923]/6 px-4 py-3 text-sm text-[#7A847D]">
                  Aucun produit dans cette section.
                </p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {sec.items.map((product) => (
                    <ProductCard
                      key={product.id}
                      product={product}
                      variant="grid"
                      onSelect={onSelectProduct}
                      onMarkConsumed={onMarkConsumed}
                    />
                  ))}
                </div>
              )}
            </section>
          ))}

          {/* Dedicated Post-Expiration Management Section */}
          <section aria-label="Suivi des dates dépassées" className="space-y-4">
            <div className="flex items-baseline justify-between gap-4 border-b border-[#202923]/8 pb-2">
              <div className="flex items-baseline gap-2.5 min-w-0">
                <h3 className="font-display text-lg font-semibold text-[#202923] truncate">
                  Dates dépassées (DLC / DDM)
                </h3>
                <span className="text-xs text-[#7A847D] hidden sm:inline">
                  Gestion prudente après la date indiquée
                </span>
              </div>
              <span
                className="font-mono text-xs font-semibold tabular-nums shrink-0"
                style={{ color: groups.expired.length > 0 ? '#9B2C2C' : '#7A847D' }}
              >
                {groups.expired.length} produit{groups.expired.length > 1 ? 's' : ''}
              </span>
            </div>

            {groups.expired.length === 0 ? (
              <div className="rounded-2xl bg-white/70 border border-[#202923]/6 px-4 py-3.5 text-xs text-[#7A847D] flex flex-wrap items-center gap-x-4 gap-y-1">
                <span>DLC dépassée — Ne pas consommer : 0</span>
                <span aria-hidden="true">·</span>
                <span>DDM dépassée — Vérification nécessaire : 0</span>
                <span aria-hidden="true">·</span>
                <span>Date dépassée : 0</span>
              </div>
            ) : (
              <div className="space-y-5">
                {postExpirationGroups
                  .filter((sub) => sub.items.length > 0)
                  .map((sub) => (
                    <div key={sub.id} className="space-y-3">
                      <div className="flex items-baseline justify-between gap-3">
                        <div className="min-w-0">
                          <h4
                            className="font-display text-sm font-bold"
                            style={{ color: sub.accent }}
                          >
                            {sub.title}
                          </h4>
                          <p className="text-xs text-[#7A847D] mt-0.5">{sub.subtitle}</p>
                        </div>
                        <span
                          className="font-mono text-xs font-semibold tabular-nums shrink-0"
                          style={{ color: sub.accent }}
                        >
                          {sub.items.length}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                        {sub.items.map((product) => (
                          <ProductCard
                            key={product.id}
                            product={product}
                            variant="grid"
                            onSelect={onSelectProduct}
                            onMarkConsumed={onMarkConsumed}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
              </div>
            )}
          </section>

          {/* Recently Added Section */}
          <section className="space-y-3.5">
            <div className="flex items-baseline justify-between gap-4 border-b border-[#202923]/8 pb-2">
              <h3 className="font-display text-lg font-semibold text-[#202923]">
                Récemment ajoutés
              </h3>
              <button
                type="button"
                onClick={onOpenInventory}
                className="text-xs font-semibold text-[#2E7D5B] hover:underline whitespace-nowrap"
              >
                Voir tout l'inventaire
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {groups.recentlyAdded.map((product) => (
                <ProductCard
                  key={product.id}
                  product={product}
                  variant="list"
                  onSelect={onSelectProduct}
                  onMarkConsumed={onMarkConsumed}
                />
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
