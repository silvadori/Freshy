import { useEffect, useMemo, useState } from 'react';
import { LayoutGrid, List, Plus, Search, X } from 'lucide-react';
import type { CategoryId, Product, StorageLocation } from '../types/freshy.ts';
import { FRESHY_CATEGORIES, STORAGE_LABELS } from '../lib/categories.ts';
import { calculateDaysRemaining } from '../lib/expiration.ts';
import { ProductCard } from './ProductCard.tsx';
import { STORAGE_THEME, StorageIcon } from './StorageIcon.tsx';

export type StatusFilter =
  | 'active'
  | 'today'
  | 'tomorrow'
  | 'today_tomorrow'
  | 'soon'
  | 'fresh'
  | 'expired'
  | 'archived';

interface InventoryViewProps {
  products: Product[];
  initialCategoryFilter: CategoryId | 'all';
  initialStorageFilter: StorageLocation | 'all';
  initialStatusFilter: StatusFilter;
  onClearInitialCategory: () => void;
  onClearInitialStorage: () => void;
  onClearInitialStatus: () => void;
  onAddProduct: () => void;
  onSelectProduct: (product: Product) => void;
  onMarkConsumed: (product: Product) => void;
}

export function InventoryView({
  products,
  initialCategoryFilter,
  initialStorageFilter,
  initialStatusFilter,
  onClearInitialCategory,
  onClearInitialStorage,
  onClearInitialStatus,
  onAddProduct,
  onSelectProduct,
  onMarkConsumed,
}: InventoryViewProps) {
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryId | 'all'>(
    initialCategoryFilter
  );
  const [storageFilter, setStorageFilter] = useState<StorageLocation | 'all'>(
    initialStorageFilter
  );
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(initialStatusFilter);
  const [sortOrder, setSortOrder] = useState<'exp_asc' | 'exp_desc' | 'recent'>('exp_asc');

  useEffect(() => {
    setCategoryFilter(initialCategoryFilter);
  }, [initialCategoryFilter]);

  useEffect(() => {
    setStorageFilter(initialStorageFilter);
  }, [initialStorageFilter]);

  useEffect(() => {
    setStatusFilter(initialStatusFilter);
  }, [initialStatusFilter]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();

    return products
      .filter((p) => {
        if (query && !p.name.toLowerCase().includes(query)) return false;
        if (categoryFilter !== 'all' && p.categoryId !== categoryFilter) return false;
        if (storageFilter !== 'all' && p.storageLocation !== storageFilter) return false;

        if (statusFilter === 'archived') {
          return p.status === 'consumed' || p.status === 'discarded';
        }
        if (p.status !== 'active') return false;

        if (statusFilter === 'active') return true;
        const days = calculateDaysRemaining(p.expirationDate);
        if (statusFilter === 'expired') return days < 0;
        if (statusFilter === 'today') return days === 0;
        if (statusFilter === 'tomorrow') return days === 1;
        if (statusFilter === 'today_tomorrow') return days === 0 || days === 1;
        if (statusFilter === 'soon') return days >= 0 && days <= 3;
        if (statusFilter === 'fresh') return days > 3;
        return true;
      })
      .sort((a, b) => {
        if (sortOrder === 'exp_asc') return a.expirationDate.localeCompare(b.expirationDate);
        if (sortOrder === 'exp_desc') return b.expirationDate.localeCompare(a.expirationDate);
        return b.createdAt.localeCompare(a.createdAt);
      });
  }, [products, search, categoryFilter, storageFilter, statusFilter, sortOrder]);

  const handleCategoryChange = (value: CategoryId | 'all') => {
    if (initialCategoryFilter !== 'all') {
      onClearInitialCategory();
    }
    setCategoryFilter(value);
  };

  const handleStorageChange = (value: StorageLocation | 'all') => {
    if (initialStorageFilter !== 'all') {
      onClearInitialStorage();
    }
    setStorageFilter(value);
  };

  const handleStatusChange = (value: StatusFilter) => {
    if (initialStatusFilter !== 'active') {
      onClearInitialStatus();
    }
    setStatusFilter(value);
  };

  const storageChips: Array<{ id: StorageLocation | 'all'; label: string }> = [
    { id: 'all', label: 'Tous' },
    { id: 'refrigerator', label: STORAGE_LABELS.refrigerator },
    { id: 'freezer', label: STORAGE_LABELS.freezer },
    { id: 'pantry', label: STORAGE_LABELS.pantry },
  ];

  return (
    <div className="space-y-4">
      {/* Quick Storage Selector with Icons */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {storageChips.map((chip) => {
          const active = storageFilter === chip.id;
          const theme = chip.id !== 'all' ? STORAGE_THEME[chip.id] : null;
          return (
            <button
              key={chip.id}
              type="button"
              onClick={() => handleStorageChange(chip.id)}
              className={`min-h-[40px] px-3.5 rounded-xl text-xs font-medium flex items-center gap-2 border transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-white border-[#2E7D5B] text-[#202923] shadow-xs font-semibold'
                  : 'bg-white/70 border-[#202923]/10 text-[#7A847D] hover:text-[#202923]'
              }`}
            >
              {chip.id !== 'all' && theme && (
                <span
                  className="flex h-5 w-5 items-center justify-center rounded-md"
                  style={{ backgroundColor: theme.bgColor, color: theme.iconColor }}
                >
                  <StorageIcon location={chip.id} className="w-3.5 h-3.5" />
                </span>
              )}
              <span>{chip.label}</span>
            </button>
          );
        })}
      </div>

      {/* Search + View Toggle */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#7A847D] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Rechercher un produit..."
            className="w-full min-h-[44px] rounded-xl bg-white border border-[#202923]/12 pl-10 pr-9 text-sm text-[#202923] placeholder:text-[#7A847D] focus:border-[#2E7D5B] focus:outline-none focus:ring-2 focus:ring-[#2E7D5B]/20"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Effacer la recherche"
              className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[32px] min-w-[32px] flex items-center justify-center text-[#7A847D]"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center rounded-xl bg-white border border-[#202923]/12 p-1">
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              aria-label="Vue grille"
              className={`min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg transition-colors ${
                viewMode === 'grid'
                  ? 'bg-[#E8F3EC] text-[#2E7D5B]'
                  : 'text-[#7A847D] hover:text-[#202923]'
              }`}
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              aria-label="Vue liste"
              className={`min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg transition-colors ${
                viewMode === 'list'
                  ? 'bg-[#E8F3EC] text-[#2E7D5B]'
                  : 'text-[#7A847D] hover:text-[#202923]'
              }`}
            >
              <List className="w-4 h-4" />
            </button>
          </div>

          <select
            aria-label="Trier par"
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value as typeof sortOrder)}
            className="min-h-[44px] rounded-xl bg-white border border-[#202923]/12 px-3 text-xs font-medium text-[#202923] focus:border-[#2E7D5B] focus:outline-none"
          >
            <option value="exp_asc">Péremption (plus proche)</option>
            <option value="exp_desc">Péremption (plus lointaine)</option>
            <option value="recent">Ajouts récents</option>
          </select>
        </div>
      </div>

      {/* Category & Status Filters Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <select
          aria-label="Filtrer par catégorie"
          value={categoryFilter}
          onChange={(e) => handleCategoryChange(e.target.value as CategoryId | 'all')}
          className="min-h-[42px] rounded-xl bg-white border border-[#202923]/12 px-3 text-xs font-medium text-[#202923] focus:border-[#2E7D5B] focus:outline-none"
        >
          <option value="all">Toutes les catégories</option>
          {FRESHY_CATEGORIES.map((cat) => (
            <option key={cat.id} value={cat.id}>
              {cat.name}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrer par statut d'expiration"
          value={statusFilter}
          onChange={(e) => handleStatusChange(e.target.value as StatusFilter)}
          className="min-h-[42px] rounded-xl bg-white border border-[#202923]/12 px-3 text-xs font-medium text-[#202923] focus:border-[#2E7D5B] focus:outline-none"
        >
          <option value="active">En stock (actifs)</option>
          <option value="today">Expire aujourd'hui</option>
          <option value="tomorrow">Expire demain (J-1)</option>
          <option value="today_tomorrow">Aujourd'hui et demain</option>
          <option value="soon">Sous 3 jours (J-3)</option>
          <option value="fresh">Frais (&gt; 3 jours)</option>
          <option value="expired">Expirés</option>
          <option value="archived">Consommés / Jetés</option>
        </select>
      </div>

      {/* Results count */}
      <div className="flex items-center justify-between text-xs text-[#7A847D]">
        <span className="font-mono tabular-nums">
          {filtered.length} produit{filtered.length > 1 ? 's' : ''} affiché{filtered.length > 1 ? 's' : ''}
        </span>
        {(categoryFilter !== 'all' || storageFilter !== 'all' || statusFilter !== 'active' || search) && (
          <button
            type="button"
            onClick={() => {
              setSearch('');
              handleCategoryChange('all');
              handleStorageChange('all');
              handleStatusChange('active');
            }}
            className="font-medium text-[#2E7D5B] hover:underline"
          >
            Réinitialiser les filtres
          </button>
        )}
      </div>

      {/* Products Grid or List */}
      {filtered.length === 0 ? (
        <div className="rounded-3xl bg-white border border-[#202923]/8 p-8 text-center">
          <p className="font-display text-base font-semibold text-[#202923]">
            Aucun produit ne correspond à ces critères
          </p>
          <p className="mt-1 text-sm text-[#7A847D]">
            Ajustez vos filtres ou ajoutez un nouvel aliment à votre suivi.
          </p>
          <button
            type="button"
            onClick={onAddProduct}
            className="mt-4 inline-flex items-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#2E7D5B] text-white text-sm font-semibold hover:bg-[#25664A] transition-colors"
          >
            <Plus className="w-4 h-4" />
            Ajouter un produit
          </button>
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((product) => (
            <ProductCard
              key={product.id}
              product={product}
              variant="grid"
              onSelect={onSelectProduct}
              onMarkConsumed={onMarkConsumed}
            />
          ))}
        </div>
      ) : (
        <div className="space-y-2.5">
          {filtered.map((product) => (
            <ProductCard
              key={product.id}
              product={product}
              variant="list"
              onSelect={onSelectProduct}
              onMarkConsumed={onMarkConsumed}
            />
          ))}
        </div>
      )}
    </div>
  );
}
