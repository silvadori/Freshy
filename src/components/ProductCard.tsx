import { useState } from 'react';
import { AlertTriangle, Check } from 'lucide-react';
import type { Product } from '../types/freshy.ts';
import { getCategoryById, STORAGE_LABELS, UNIT_LABELS } from '../lib/categories.ts';
import {
  assessProductSafety,
  EXPIRATION_TYPE_SHORT_LABELS,
  formatFrenchDate,
  getExpirationBadgeInfo,
  PACKAGE_STATUS_LABELS,
  STORAGE_CONDITION_LABELS,
} from '../lib/expiration.ts';
import { CategoryIcon } from './CategoryIcon.tsx';
import { STORAGE_THEME, StorageIcon } from './StorageIcon.tsx';

interface ProductCardProps {
  product: Product;
  variant?: 'grid' | 'list';
  onSelect: (product: Product) => void;
  onMarkConsumed: (product: Product) => void;
}

export function ProductCard({
  product,
  variant = 'grid',
  onSelect,
  onMarkConsumed,
}: ProductCardProps) {
  const [imgError, setImgError] = useState(false);
  const category = getCategoryById(product.categoryId);
  const expiry = getExpirationBadgeInfo(product.expirationDate);
  const safety = assessProductSafety(product);
  const unitText = UNIT_LABELS[product.unit]?.short ?? product.unit;
  const storageText = STORAGE_LABELS[product.storageLocation];
  const expTypeLabel = EXPIRATION_TYPE_SHORT_LABELS[safety.expirationType];
  const conditionLabel = STORAGE_CONDITION_LABELS[safety.storageCondition];
  const pkgLabel = PACKAGE_STATUS_LABELS[safety.packageStatus];
  const isArchived = product.status !== 'active';

  const statusLabel =
    product.status === 'consumed'
      ? 'Consommé'
      : product.status === 'discarded'
        ? 'Jeté'
        : expiry.shortLabel;

  const statusColor = isArchived ? '#7A847D' : expiry.textColor;
  const showCardWarning =
    !isArchived &&
    (safety.isExpired || safety.hasIntegrityWarning) &&
    Boolean(safety.warningMessage);

  if (variant === 'list') {
    return (
      <div className="group flex items-center gap-3.5 rounded-2xl bg-white p-3 border border-[#202923]/8 shadow-[0_1px_3px_rgba(32,41,35,0.04)] hover:border-[#2E7D5B]/30 transition-colors">
        <button
          type="button"
          onClick={() => onSelect(product)}
          className="flex flex-1 items-center gap-3.5 text-left min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2E7D5B] rounded-xl"
        >
          <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl bg-[#F8F9F6] border border-[#202923]/6 flex items-center justify-center">
            {product.imageUrl && !imgError ? (
              <img
                src={product.imageUrl}
                alt={product.name}
                referrerPolicy="no-referrer"
                onError={() => setImgError(true)}
                className="h-full w-full object-cover"
              />
            ) : (
              <div
                className="flex h-full w-full items-center justify-center"
                style={{ backgroundColor: category.softBg, color: category.color }}
              >
                <CategoryIcon categoryId={product.categoryId} className="w-6 h-6" />
              </div>
            )}
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-display text-[15px] font-semibold text-[#202923] truncate">
                {product.name}
              </h3>
              <span
                className="font-mono text-xs font-semibold tabular-nums whitespace-nowrap shrink-0"
                style={{ color: statusColor }}
              >
                {statusLabel}
              </span>
            </div>

            <p className="mt-0.5 text-xs text-[#7A847D] truncate">
              <span>{category.name}</span>
              <span aria-hidden="true" className="mx-1.5">·</span>
              <span className="tabular-nums">
                {product.quantity} {unitText}
              </span>
              <span aria-hidden="true" className="mx-1.5">·</span>
              <span>{storageText}</span>
            </p>

            <p className="mt-1 text-xs text-[#7A847D] truncate">
              <span className="font-mono tabular-nums">
                {expTypeLabel} {formatFrenchDate(product.expirationDate)}
              </span>
              <span aria-hidden="true" className="mx-1.5">·</span>
              <span>{conditionLabel}</span>
              <span aria-hidden="true" className="mx-1.5">·</span>
              <span>{pkgLabel}</span>
            </p>

            {showCardWarning && (
              <p
                className={`mt-1 text-[11px] font-medium line-clamp-1 ${
                  safety.warningSeverity === 'danger'
                    ? 'text-[#C53030]'
                    : safety.warningSeverity === 'warning'
                      ? 'text-[#B4690E]'
                      : 'text-[#2E7D5B]'
                }`}
              >
                {safety.postExpiryCategoryLabel ?? safety.warningMessage}
              </p>
            )}
          </div>
        </button>

        {!isArchived && !safety.mustDiscardRecommended && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onMarkConsumed(product);
            }}
            aria-label={`Marquer ${product.name} comme consommé`}
            title="Marquer comme consommé"
            className="min-h-[44px] min-w-[44px] shrink-0 flex items-center justify-center rounded-xl bg-[#E8F3EC] text-[#2E7D5B] hover:bg-[#2E7D5B] hover:text-white transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2E7D5B]"
          >
            <Check className="w-4 h-4" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="group flex flex-col rounded-2xl bg-white border border-[#202923]/8 shadow-[0_2px_8px_rgba(32,41,35,0.04)] overflow-hidden hover:border-[#2E7D5B]/30 transition-colors">
      <button
        type="button"
        onClick={() => onSelect(product)}
        className="flex flex-col flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#2E7D5B]"
      >
        <div className="relative aspect-[4/3] w-full overflow-hidden bg-[#F8F9F6]">
          {product.imageUrl && !imgError ? (
            <img
              src={product.imageUrl}
              alt={product.name}
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
            />
          ) : (
            <div
              className="flex h-full w-full flex-col items-center justify-center gap-2"
              style={{ backgroundColor: category.softBg, color: category.color }}
            >
              <CategoryIcon categoryId={product.categoryId} className="w-9 h-9" />
              <span className="text-xs font-medium opacity-80">{category.name}</span>
            </div>
          )}
        </div>

        <div className="flex flex-1 flex-col p-3.5">
          <div className="flex items-start justify-between gap-2">
            <h3 className="font-display text-[15px] font-semibold text-[#202923] leading-snug line-clamp-1">
              {product.name}
            </h3>
          </div>

          <p className="mt-1 text-xs text-[#7A847D] truncate">
            <span>{category.name}</span>
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span className="tabular-nums">
              {product.quantity} {unitText}
            </span>
          </p>

          <p className="mt-1 text-[11px] text-[#7A847D] truncate">
            <span>{expTypeLabel}</span>
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span>{conditionLabel}</span>
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span>{pkgLabel}</span>
          </p>

          {showCardWarning && (
            <div
              className={`mt-2 rounded-xl px-2.5 py-2 text-[11px] leading-snug flex items-start gap-1.5 ${
                safety.warningSeverity === 'danger'
                  ? 'bg-[#FDECEC] text-[#9B2C2C]'
                  : safety.warningSeverity === 'warning'
                    ? 'bg-[#FEF5E7] text-[#9C5700]'
                    : 'bg-[#E8F3EC]/70 text-[#2E7D5B]'
              }`}
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span className="line-clamp-2">{safety.warningMessage}</span>
            </div>
          )}

          <div className="mt-auto pt-3 border-t border-[#202923]/6 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div
                className="font-mono text-xs font-semibold tabular-nums truncate"
                style={{ color: statusColor }}
              >
                {statusLabel}
              </div>
              <div className="text-[11px] text-[#7A847D] font-mono tabular-nums mt-0.5">
                {formatFrenchDate(product.expirationDate)}
              </div>
            </div>

            <div className="flex items-center gap-1.5 text-[11px] text-[#7A847D] shrink-0">
              <span style={{ color: STORAGE_THEME[product.storageLocation].iconColor }}>
                <StorageIcon location={product.storageLocation} className="w-3.5 h-3.5 shrink-0" />
              </span>
              <span className="truncate max-w-[84px]">{storageText}</span>
            </div>
          </div>
        </div>
      </button>

      {!isArchived && !safety.mustDiscardRecommended && (
        <div className="px-3.5 pb-3.5">
          <button
            type="button"
            onClick={() => onMarkConsumed(product)}
            className="w-full min-h-[40px] flex items-center justify-center gap-1.5 rounded-xl bg-[#E8F3EC] text-[#2E7D5B] text-xs font-semibold hover:bg-[#2E7D5B] hover:text-white transition-colors whitespace-nowrap"
          >
            <Check className="w-3.5 h-3.5" />
            Consommé
          </button>
        </div>
      )}
    </div>
  );
}
