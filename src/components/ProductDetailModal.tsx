import { useState } from 'react';
import {
  Calendar,
  Check,
  Edit3,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type { Product } from '../types/freshy.ts';
import { getCategoryById, STORAGE_LABELS, UNIT_LABELS } from '../lib/categories.ts';
import { formatFrenchDate, getExpirationBadgeInfo } from '../lib/expiration.ts';
import { CategoryIcon } from './CategoryIcon.tsx';
import { STORAGE_THEME, StorageIcon } from './StorageIcon.tsx';

interface ProductDetailModalProps {
  product: Product | null;
  onClose: () => void;
  onEdit: (product: Product) => void;
  onMarkConsumed: (product: Product) => Promise<void>;
  onMarkDiscarded: (product: Product) => Promise<void>;
  onReactivate: (product: Product) => Promise<void>;
  onDelete: (product: Product) => Promise<void>;
}

export function ProductDetailModal({
  product,
  onClose,
  onEdit,
  onMarkConsumed,
  onMarkDiscarded,
  onReactivate,
  onDelete,
}: ProductDetailModalProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [imgError, setImgError] = useState(false);

  if (!product) return null;

  const category = getCategoryById(product.categoryId);
  const expiry = getExpirationBadgeInfo(product.expirationDate);
  const unitText = UNIT_LABELS[product.unit]?.short ?? product.unit;
  const storageText = STORAGE_LABELS[product.storageLocation];

  const statusText =
    product.status === 'consumed'
      ? 'Consommé'
      : product.status === 'discarded'
        ? 'Jeté'
        : 'En stock (actif)';

  const handleAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#202923]/50 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="detail-product-title"
    >
      <div className="w-full sm:max-w-lg max-h-[92dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl border border-[#202923]/8 overflow-hidden">
        <div className="relative h-56 w-full shrink-0 bg-[#F8F9F6]">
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
              className="flex h-full w-full flex-col items-center justify-center gap-2"
              style={{ backgroundColor: category.softBg, color: category.color }}
            >
              <CategoryIcon categoryId={product.categoryId} className="w-12 h-12" />
              <span className="text-sm font-medium">{category.name}</span>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer les détails"
            className="absolute top-3 right-3 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full bg-white/90 text-[#202923] shadow-sm hover:bg-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[#7A847D]">{category.name}</p>
                <h2
                  id="detail-product-title"
                  className="mt-0.5 font-display text-2xl font-bold text-[#202923]"
                >
                  {product.name}
                </h2>
              </div>
              <div
                className="rounded-xl px-3 py-1.5 text-right shrink-0"
                style={{
                  backgroundColor: product.status === 'active' ? expiry.bgColor : '#F8F9F6',
                  color: product.status === 'active' ? expiry.textColor : '#7A847D',
                }}
              >
                <div className="font-mono text-xs font-semibold tabular-nums">
                  {product.status === 'active' ? expiry.shortLabel : statusText}
                </div>
              </div>
            </div>

            {product.status === 'active' && (
              <p
                className="mt-2 text-sm font-medium"
                style={{ color: expiry.textColor }}
              >
                {expiry.label}
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-3 rounded-2xl bg-[#F8F9F6] p-4 text-sm">
            <div>
              <span className="block text-xs text-[#7A847D]">Date de péremption</span>
              <span className="mt-0.5 flex items-center gap-1.5 font-mono font-semibold tabular-nums text-[#202923]">
                <Calendar className="w-3.5 h-3.5 text-[#2E7D5B]" />
                {formatFrenchDate(product.expirationDate)}
              </span>
            </div>
            <div>
              <span className="block text-xs text-[#7A847D]">Date d'achat</span>
              <span className="mt-0.5 block font-mono font-medium tabular-nums text-[#202923]">
                {formatFrenchDate(product.purchaseDate)}
              </span>
            </div>
            <div>
              <span className="block text-xs text-[#7A847D]">Quantité</span>
              <span className="mt-0.5 block font-semibold tabular-nums text-[#202923]">
                {product.quantity} {unitText}
              </span>
            </div>
            <div>
              <span className="block text-xs text-[#7A847D]">Emplacement</span>
              <span className="mt-0.5 flex items-center gap-1.5 font-medium text-[#202923]">
                <span style={{ color: STORAGE_THEME[product.storageLocation].iconColor }}>
                  <StorageIcon location={product.storageLocation} className="w-4 h-4" />
                </span>
                {storageText}
              </span>
            </div>
            <div className="col-span-2 pt-2 border-t border-[#202923]/8 flex items-center justify-between">
              <span className="text-xs text-[#7A847D]">Statut de consommation</span>
              <span className="text-xs font-semibold text-[#202923]">{statusText}</span>
            </div>
          </div>

          {product.notes && (
            <div>
              <h3 className="text-xs font-medium text-[#7A847D] mb-1">Notes</h3>
              <p className="rounded-2xl border border-[#202923]/8 bg-white p-3.5 text-sm text-[#202923]">
                {product.notes}
              </p>
            </div>
          )}

          {/* Actions */}
          <div className="space-y-2.5 pt-1 pb-safe">
            {product.status === 'active' ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleAction(() => onMarkConsumed(product))}
                  className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-[#2E7D5B] text-white text-sm font-semibold hover:bg-[#25664A] transition-colors"
                >
                  <Check className="w-4 h-4" />
                  Marquer comme consommé
                </button>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      onClose();
                      onEdit(product);
                    }}
                    className="min-h-[44px] flex items-center justify-center gap-2 rounded-xl border border-[#202923]/14 bg-white text-[#202923] text-sm font-medium hover:bg-[#F8F9F6] transition-colors"
                  >
                    <Edit3 className="w-4 h-4" />
                    Modifier
                  </button>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleAction(() => onMarkDiscarded(product))}
                    className="min-h-[44px] flex items-center justify-center gap-2 rounded-xl border border-[#202923]/14 bg-white text-[#7A847D] text-sm font-medium hover:bg-[#FDECEC] hover:text-[#C53030] transition-colors"
                  >
                    Marquer jeté
                  </button>
                </div>
              </>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => handleAction(() => onReactivate(product))}
                className="w-full min-h-[48px] flex items-center justify-center gap-2 rounded-xl bg-[#E8F3EC] text-[#2E7D5B] text-sm font-semibold hover:bg-[#2E7D5B] hover:text-white transition-colors"
              >
                <RotateCcw className="w-4 h-4" />
                Remettre en stock actif
              </button>
            )}

            {!confirmDelete ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmDelete(true)}
                className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl text-[#E45C5C] text-sm font-medium hover:bg-[#FDECEC] transition-colors"
              >
                <Trash2 className="w-4 h-4" />
                Supprimer
              </button>
            ) : (
              <div className="flex items-center gap-2 rounded-xl bg-[#FDECEC] p-2">
                <span className="flex-1 text-xs font-medium text-[#C53030] px-2">
                  Supprimer définitivement ?
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmDelete(false)}
                  className="min-h-[36px] px-3 rounded-lg bg-white text-xs font-medium text-[#202923]"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleAction(() => onDelete(product))}
                  className="min-h-[36px] px-3 rounded-lg bg-[#E45C5C] text-xs font-semibold text-white"
                >
                  Confirmer
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
