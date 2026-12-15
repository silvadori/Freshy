import { ChevronRight } from 'lucide-react';
import type { CategoryId, Product } from '../types/freshy.ts';
import { FRESHY_CATEGORIES } from '../lib/categories.ts';
import { calculateDaysRemaining } from '../lib/expiration.ts';
import { CategoryIcon } from './CategoryIcon.tsx';

interface CategoriesViewProps {
  products: Product[];
  onSelectCategory: (categoryId: CategoryId) => void;
}

export function CategoriesView({ products, onSelectCategory }: CategoriesViewProps) {
  const activeProducts = products.filter((p) => p.status === 'active');

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {FRESHY_CATEGORIES.map((category) => {
          const items = activeProducts.filter((p) => p.categoryId === category.id);
          const expiringSoon = items.filter(
            (p) => calculateDaysRemaining(p.expirationDate) <= 3
          ).length;

          return (
            <button
              key={category.id}
              type="button"
              onClick={() => onSelectCategory(category.id)}
              className="group flex items-center gap-4 rounded-2xl bg-white p-4 text-left border border-[#202923]/8 shadow-[0_1px_4px_rgba(32,41,35,0.03)] hover:border-[#2E7D5B]/35 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2E7D5B]"
            >
              <div
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl"
                style={{ backgroundColor: category.softBg, color: category.color }}
              >
                <CategoryIcon categoryId={category.id} className="w-6 h-6" />
              </div>

              <div className="flex-1 min-w-0">
                <h3 className="font-display text-[15px] font-semibold text-[#202923] truncate">
                  {category.name}
                </h3>
                <p className="mt-0.5 text-xs text-[#7A847D] font-mono tabular-nums truncate">
                  <span>
                    {items.length} produit{items.length > 1 ? 's' : ''}
                  </span>
                  {expiringSoon > 0 && (
                    <>
                      <span aria-hidden="true" className="mx-1.5">·</span>
                      <span className="font-semibold text-[#E45C5C]">
                        {expiringSoon} urgent{expiringSoon > 1 ? 's' : ''}
                      </span>
                    </>
                  )}
                </p>
              </div>

              <ChevronRight className="w-4 h-4 text-[#7A847D] group-hover:text-[#2E7D5B] shrink-0 transition-colors" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
