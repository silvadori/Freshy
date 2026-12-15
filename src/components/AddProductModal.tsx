import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type ReactNode,
} from 'react';
import {
  AlertTriangle,
  CalendarSearch,
  Camera,
  ImagePlus,
  Loader2,
  ScanBarcode,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CategoryId,
  ExpirationType,
  PackageStatus,
  PostExpirationPolicy,
  Product,
  ProductInput,
  ProductUnit,
  StorageCondition,
  StorageLocation,
} from '../types/freshy.ts';
import { FRESHY_CATEGORIES, STORAGE_LABELS, UNIT_LABELS } from '../lib/categories.ts';
import {
  addDaysToDateString,
  DLC_VS_DDM_EXPLANATION,
  EXPIRATION_TYPE_LABELS,
  getTodayDateString,
  hasStorageConditionMismatch,
  inferStorageConditionFromLocation,
  PACKAGE_STATUS_LABELS,
  POST_EXPIRATION_POLICY_LABELS,
  reconcileProductSafetyUpdates,
  resolveExpirationType,
  resolvePackageStatus,
  resolvePostExpirationPolicy,
  resolveStorageCondition,
  STORAGE_CONDITION_LABELS,
} from '../lib/expiration.ts';
import { compressProductImage } from '../lib/image-utils.ts';
import { STORAGE_THEME, StorageIcon } from './StorageIcon.tsx';
import type { CameraScannerMode } from './CameraScanner.tsx';

const CameraScanner = lazy(() =>
  import('./CameraScanner.tsx').then((module) => ({ default: module.CameraScanner }))
);

/**
 * Keeps a scanner chunk load failure local to the camera block: the
 * add-product form must stay usable even if the lazy scanner cannot load.
 */
class ScannerErrorBoundary extends Component<
  { onClose: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        role="alert"
        className="fixed inset-0 z-[60] flex items-center justify-center bg-[#202923]/45 p-5"
      >
        <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl space-y-3">
          <p className="text-sm font-semibold text-[#202923]">
            Le scanner n'a pas pu se charger
          </p>
          <p className="text-xs text-[#7A847D] leading-relaxed">
            Vérifiez votre connexion, puis réessayez. Vous pouvez aussi remplir le
            formulaire à la main, il reste entièrement utilisable.
          </p>
          <button
            type="button"
            onClick={this.props.onClose}
            className="w-full min-h-[44px] rounded-xl bg-[#2E7D5B] text-white text-sm font-semibold hover:bg-[#25664A] transition-colors"
          >
            Revenir au formulaire
          </button>
        </div>
      </div>
    );
  }
}

interface AddProductModalProps {
  isOpen: boolean;
  editingProduct: Product | null;
  onClose: () => void;
  onSave: (data: ProductInput, existingId?: string) => Promise<void>;
}

const UNITS: ProductUnit[] = ['piece', 'g', 'kg', 'ml', 'L', 'package'];
const STORAGES: StorageLocation[] = ['refrigerator', 'freezer', 'pantry'];
const EXPIRATION_TYPES: ExpirationType[] = ['use_by', 'best_before', 'unknown'];
const STORAGE_CONDITIONS: StorageCondition[] = [
  'refrigerator',
  'freezer',
  'room_temperature',
  'unknown',
];
const PACKAGE_STATUSES: PackageStatus[] = ['unopened', 'opened', 'unknown'];

export function AddProductModal({
  isOpen,
  editingProduct,
  onClose,
  onSave,
}: AddProductModalProps) {
  const today = getTodayDateString();
  const [name, setName] = useState('');
  const [imageUrl, setImageUrl] = useState<string | undefined>(undefined);
  const [categoryId, setCategoryId] = useState<CategoryId>('dairy');
  const [expirationDate, setExpirationDate] = useState(addDaysToDateString(today, 3));
  const [purchaseDate, setPurchaseDate] = useState(today);
  const [quantity, setQuantity] = useState('1');
  const [unit, setUnit] = useState<ProductUnit>('piece');
  const [storageLocation, setStorageLocation] = useState<StorageLocation>('refrigerator');
  const [expirationType, setExpirationType] = useState<ExpirationType>('unknown');
  const [postExpirationPolicy, setPostExpirationPolicy] =
    useState<PostExpirationPolicy>('not_applicable');
  const [storageCondition, setStorageCondition] = useState<StorageCondition>('refrigerator');
  const [storageConditionTouched, setStorageConditionTouched] = useState(false);
  const [packageStatus, setPackageStatus] = useState<PackageStatus>('unknown');
  const [packagingDamaged, setPackagingDamaged] = useState(false);
  const [coldChainBroken, setColdChainBroken] = useState(false);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [scannerMode, setScannerMode] = useState<CameraScannerMode | null>(null);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [scanBusy, setScanBusy] = useState<string | null>(null);
  const [scannedBarcode, setScannedBarcode] = useState('');

  const cameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    if (editingProduct) {
      const resolvedExpType = resolveExpirationType(editingProduct);
      const resolvedPolicy = resolvePostExpirationPolicy(
        resolvedExpType,
        editingProduct.postExpirationPolicy
      );
      setName(editingProduct.name);
      setImageUrl(editingProduct.imageUrl);
      setCategoryId(editingProduct.categoryId);
      setExpirationDate(editingProduct.expirationDate);
      setPurchaseDate(editingProduct.purchaseDate);
      setQuantity(String(editingProduct.quantity));
      setUnit(editingProduct.unit);
      setStorageLocation(editingProduct.storageLocation);
      setExpirationType(resolvedExpType);
      setPostExpirationPolicy(resolvedPolicy);
      setStorageCondition(resolveStorageCondition(editingProduct));
      setStorageConditionTouched(Boolean(editingProduct.storageCondition));
      setPackageStatus(resolvePackageStatus(editingProduct));
      setPackagingDamaged(editingProduct.packagingDamaged === true);
      setColdChainBroken(editingProduct.coldChainBroken === true);
      setNotes(editingProduct.notes || '');
    } else {
      const t = getTodayDateString();
      setName('');
      setImageUrl(undefined);
      setCategoryId('dairy');
      setExpirationDate(addDaysToDateString(t, 3));
      setPurchaseDate(t);
      setQuantity('1');
      setUnit('piece');
      setStorageLocation('refrigerator');
      setExpirationType('unknown');
      setPostExpirationPolicy('not_applicable');
      setStorageCondition('refrigerator');
      setStorageConditionTouched(false);
      setPackageStatus('unknown');
      setPackagingDamaged(false);
      setColdChainBroken(false);
      setNotes('');
    }
    setError(null);
    setScannerMode(null);
    setScanMessage(null);
    setScanBusy(null);
    setScannedBarcode('');
  }, [isOpen, editingProduct]);

  const handleExpirationTypeChange = (nextType: ExpirationType) => {
    setExpirationType(nextType);
    if (nextType === 'use_by') {
      setPostExpirationPolicy('never');
    } else if (nextType === 'best_before') {
      setPostExpirationPolicy('check_before_consumption');
    } else {
      setPostExpirationPolicy('not_applicable');
    }
  };

  const handleStorageLocationChange = (loc: StorageLocation) => {
    setStorageLocation(loc);
    if (!storageConditionTouched) {
      setStorageCondition(inferStorageConditionFromLocation(loc));
    }
  };

  const handleImageSelect = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    try {
      const compressed = await compressProductImage(file);
      setImageUrl(compressed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Impossible d'importer la photo.");
    } finally {
      e.target.value = '';
    }
  };


  const lookupBarcode = useCallback(
    async (code: string) => {
      setScannedBarcode(code);
      setScanBusy('Recherche du produit dans Open Food Facts...');
      setScanMessage(null);
      try {
        const { fetchOpenFoodFactsProduct } = await import('../lib/open-food-facts.ts');
        const info = await fetchOpenFoodFactsProduct(code);
        if (!info || !info.name) {
          setScanMessage(
            `Code ${code} lu, mais ce produit est inconnu dans Open Food Facts. Complétez le nom et la catégorie à la main, le code est conservé ci-dessus.`
          );
          return;
        }
        const displayName =
          info.brand && !info.name.toLowerCase().includes(info.brand.toLowerCase())
            ? `${info.name} ${info.brand}`
            : info.name;
        setName(displayName.slice(0, 120));
        setCategoryId(info.categoryId);
        if (info.imageUrl) setImageUrl(info.imageUrl);
        setScanMessage(
          `Produit trouvé : ${displayName}${info.quantity ? ` (${info.quantity})` : ''}. Vérifiez les informations, puis lisez ou saisissez la date de péremption.`
        );
      } catch (err) {
        setScanMessage(
          err instanceof Error
            ? `${err.message} Code conservé : ${code}.`
            : `Recherche impossible. Code conservé : ${code}, complétez à la main.`
        );
      } finally {
        setScanBusy(null);
      }
    },
    []
  );

  const handleBarcodeScanned = useCallback(
    (code: string) => {
      setScannerMode(null);
      void lookupBarcode(code);
    },
    [lookupBarcode]
  );

  const handleDatePhoto = useCallback(
    async (photo: Blob) => {
      setScannerMode(null);
      setScanMessage(null);
      setScanBusy('Lecture de la date sur votre appareil...');
      try {
        const { readExpirationDateFromImage } = await import('../lib/ocr-date.ts');
        const result = await readExpirationDateFromImage(photo, (percent) => {
          setScanBusy(`Lecture de la date sur votre appareil... ${percent} %`);
        });
        if (!result.expiration) {
          setScanMessage(
            "Aucune date lisible n'a été trouvée sur la photo. Reprenez la photo de plus près, bien à plat et sans reflet, ou saisissez la date à la main."
          );
          return;
        }
        setExpirationDate(result.expiration.date);
        if (result.expiration.expirationType !== 'unknown') {
          handleExpirationTypeChange(result.expiration.expirationType);
        }
        const typeLabel =
          result.expiration.expirationType === 'use_by'
            ? 'DLC, à consommer jusqu’au'
            : result.expiration.expirationType === 'best_before'
              ? 'DDM, de préférence avant'
              : 'type de date à confirmer';
        setScanMessage(
          `Date lue : ${result.expiration.date} (${typeLabel}). Vérifiez-la sur l'emballage avant d'enregistrer, la lecture peut se tromper.`
        );
      } catch {
        setScanMessage(
          "La lecture de la date a échoué sur cet appareil. Saisissez la date à la main."
        );
      } finally {
        setScanBusy(null);
      }
    },
    []
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!name.trim()) {
      setError('Veuillez saisir le nom du produit.');
      return;
    }
    if (!expirationDate) {
      setError('Veuillez indiquer la date de péremption.');
      return;
    }
    const parsedQty = Number(quantity);
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
      setError('La quantité doit être supérieure à 0.');
      return;
    }

    const effectivePolicy = resolvePostExpirationPolicy(
      expirationType,
      postExpirationPolicy
    );

    const draftInput: ProductInput = {
      name: name.trim(),
      imageUrl,
      categoryId,
      expirationDate,
      purchaseDate: purchaseDate || today,
      quantity: parsedQty,
      unit,
      storageLocation,
      expirationType,
      postExpirationPolicy: effectivePolicy,
      storageCondition,
      packageStatus,
      packagingDamaged,
      coldChainBroken,
      ddmReviewedUsable: editingProduct?.ddmReviewedUsable,
      ddmReviewedAt: editingProduct?.ddmReviewedAt,
      notes:
        [notes.trim(), scannedBarcode ? `Code-barres : ${scannedBarcode}` : '']
          .filter(Boolean)
          .join(' · ') || undefined,
    };

    const reconciled = editingProduct
      ? reconcileProductSafetyUpdates(editingProduct, draftInput)
      : draftInput;

    setSaving(true);
    try {
      await onSave(
        {
          ...draftInput,
          ddmReviewedUsable: reconciled.ddmReviewedUsable ?? false,
          ddmReviewedAt: reconciled.ddmReviewedAt,
        },
        editingProduct?.id
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur lors de l'enregistrement.");
    } finally {
      setSaving(false);
    }
  };

  // Early return AFTER every hook: returning before the useCallback calls
  // above changed the hook count between closed and open renders and
  // crashed the whole app through the ErrorBoundary.
  if (!isOpen) return null;

  const quickDates = [
    { label: "Aujourd'hui", value: today },
    { label: 'Demain', value: addDaysToDateString(today, 1) },
    { label: '+3 jours', value: addDaysToDateString(today, 3) },
    { label: '+7 jours', value: addDaysToDateString(today, 7) },
  ];

  const availablePolicies: PostExpirationPolicy[] =
    expirationType === 'use_by'
      ? ['never']
      : expirationType === 'best_before'
        ? ['check_before_consumption', 'never']
        : ['not_applicable', 'never'];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#202923]/45 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-product-title"
    >
      <div className="w-full sm:max-w-lg max-h-[92dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white shadow-2xl border border-[#202923]/8 overflow-hidden">
        {/* Grab handle on mobile */}
        <div className="sm:hidden flex justify-center pt-3">
          <div className="h-1.5 w-10 rounded-full bg-[#202923]/15" />
        </div>

        <div className="flex items-center justify-between px-5 py-4 border-b border-[#202923]/8">
          <h2 id="add-product-title" className="font-display text-lg font-semibold text-[#202923]">
            {editingProduct ? 'Modifier le produit' : 'Ajouter un produit'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#7A847D] hover:bg-[#F8F9F6] hover:text-[#202923] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {error && (
            <div className="rounded-xl bg-[#FDECEC] border border-[#E45C5C]/30 px-3.5 py-2.5 text-xs font-medium text-[#C53030]">
              {error}
            </div>
          )}


          {/* Remplissage rapide par caméra */}
          <div className="rounded-2xl border border-[#2E7D5B]/25 bg-[#E8F3EC]/50 p-3.5 space-y-2.5">
            <span className="block text-xs font-semibold text-[#202923]">
              Remplissage rapide par caméra
            </span>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setScannerMode('barcode')}
                disabled={scanBusy !== null}
                aria-label="Scanner le code-barres du produit"
                className="min-h-[52px] flex items-center justify-center gap-2 rounded-xl bg-[#2E7D5B] px-2 text-white text-sm font-semibold hover:bg-[#25664A] disabled:opacity-60 transition-colors"
              >
                <ScanBarcode className="w-5 h-5 shrink-0" aria-hidden="true" />
                <span>Code-barres</span>
              </button>
              <button
                type="button"
                onClick={() => setScannerMode('date')}
                disabled={scanBusy !== null}
                aria-label="Photographier et lire la date de péremption"
                className="min-h-[52px] flex items-center justify-center gap-2 rounded-xl border border-[#2E7D5B]/45 bg-white px-2 text-[#2E7D5B] text-sm font-semibold hover:bg-[#E8F3EC] disabled:opacity-60 transition-colors"
              >
                <CalendarSearch className="w-5 h-5 shrink-0" aria-hidden="true" />
                <span>Lire la date</span>
              </button>
            </div>
            <p className="text-[11px] text-[#7A847D] leading-relaxed">
              Le code-barres cherche le produit dans Open Food Facts. La date est lue sur
              votre appareil, aucune photo n'est envoyée à un serveur. Rien n'est
              enregistré sans votre validation.
            </p>
            {scannedBarcode && (
              <div className="flex items-center gap-2">
                <label htmlFor="scanned-barcode" className="text-[11px] font-medium text-[#7A847D]">
                  Code lu
                </label>
                <input
                  id="scanned-barcode"
                  type="text"
                  inputMode="numeric"
                  value={scannedBarcode}
                  onChange={(e) => setScannedBarcode(e.target.value.replace(/[^\d]/g, ''))}
                  className="min-h-[36px] flex-1 rounded-lg border border-[#202923]/14 bg-white px-2.5 font-mono text-xs text-[#202923] focus:border-[#2E7D5B] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void lookupBarcode(scannedBarcode)}
                  disabled={scanBusy !== null || scannedBarcode.length < 8}
                  className="min-h-[36px] px-3 rounded-lg bg-white border border-[#2E7D5B]/45 text-[#2E7D5B] text-xs font-semibold disabled:opacity-60"
                >
                  Rechercher
                </button>
              </div>
            )}
            {scanBusy && (
              <p role="status" className="flex items-center gap-2 text-xs font-medium text-[#2E7D5B]">
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                {scanBusy}
              </p>
            )}
            {scanMessage && (
              <p role="status" className="rounded-xl bg-white border border-[#2E7D5B]/25 px-3 py-2.5 text-xs text-[#202923] leading-relaxed">
                {scanMessage}
              </p>
            )}
          </div>

          {/* Photo Capture / Upload */}
          <div>
            <span className="block text-xs font-medium text-[#7A847D] mb-2">
              Photo du produit
            </span>
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleImageSelect}
              className="hidden"
            />
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/*"
              onChange={handleImageSelect}
              className="hidden"
            />

            {imageUrl ? (
              <div className="relative h-40 w-full overflow-hidden rounded-2xl bg-[#F8F9F6] border border-[#202923]/10">
                <img
                  src={imageUrl}
                  alt={name || 'Aperçu du produit'}
                  className="h-full w-full object-cover"
                />
                <div className="absolute bottom-2.5 right-2.5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="min-h-[40px] px-3 rounded-xl bg-white/95 text-[#202923] text-xs font-medium shadow-sm hover:bg-white flex items-center gap-1.5"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    Reprendre
                  </button>
                  <button
                    type="button"
                    onClick={() => setImageUrl(undefined)}
                    aria-label="Supprimer la photo"
                    className="min-h-[40px] min-w-[40px] rounded-xl bg-white/95 text-[#E45C5C] shadow-sm hover:bg-white flex items-center justify-center"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="min-h-[56px] flex items-center justify-center gap-2 rounded-2xl border border-dashed border-[#2E7D5B]/45 bg-[#E8F3EC]/55 text-[#2E7D5B] text-sm font-medium hover:bg-[#E8F3EC] transition-colors"
                >
                  <Camera className="w-4 h-4 shrink-0" />
                  <span>Prendre photo</span>
                </button>
                <button
                  type="button"
                  onClick={() => galleryInputRef.current?.click()}
                  className="min-h-[56px] flex items-center justify-center gap-2 rounded-2xl border border-[#202923]/12 bg-[#F8F9F6] text-[#202923] text-sm font-medium hover:bg-[#202923]/5 transition-colors"
                >
                  <ImagePlus className="w-4 h-4 shrink-0" />
                  <span>Galerie</span>
                </button>
              </div>
            )}
          </div>

          {/* Product Name */}
          <div>
            <label htmlFor="product-name" className="block text-xs font-medium text-[#7A847D] mb-1.5">
              Nom du produit *
            </label>
            <input
              id="product-name"
              type="text"
              required
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ex : Yaourts nature, Fraises, Pain complet..."
              className="w-full min-h-[44px] rounded-xl border border-[#202923]/14 bg-white px-3.5 text-sm text-[#202923] placeholder:text-[#7A847D]/60 focus:border-[#2E7D5B] focus:outline-none focus:ring-2 focus:ring-[#2E7D5B]/20"
            />
          </div>

          {/* Expiration Date + 1-tap shortcuts */}
          <div>
            <label
              htmlFor="product-expiry"
              className="block text-xs font-medium text-[#7A847D] mb-1.5"
            >
              Date indiquée (DLC / DDM) *
            </label>
            <input
              id="product-expiry"
              type="date"
              required
              value={expirationDate}
              onChange={(e) => setExpirationDate(e.target.value)}
              className="w-full min-h-[44px] rounded-xl border border-[#202923]/14 bg-white px-3.5 font-mono text-sm text-[#202923] focus:border-[#2E7D5B] focus:outline-none focus:ring-2 focus:ring-[#2E7D5B]/20"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {quickDates.map((qd) => (
                <button
                  key={qd.label}
                  type="button"
                  onClick={() => setExpirationDate(qd.value)}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    expirationDate === qd.value
                      ? 'bg-[#2E7D5B] text-white'
                      : 'bg-[#F8F9F6] text-[#202923] hover:bg-[#E8F3EC] hover:text-[#2E7D5B]'
                  }`}
                >
                  {qd.label}
                </button>
              ))}
            </div>
          </div>

          {/* Expiration Type (DLC / DDM / Unknown) */}
          <div className="space-y-2 rounded-2xl bg-[#F8F9F6] p-3.5 border border-[#202923]/8">
            <span className="block text-xs font-semibold text-[#202923]">
              Type de date sur l'emballage
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {EXPIRATION_TYPES.map((type) => {
                const selected = expirationType === type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => handleExpirationTypeChange(type)}
                    className={`min-h-[44px] rounded-xl px-2.5 py-2 text-xs font-medium border text-center transition-colors ${
                      selected
                        ? 'bg-white border-[#2E7D5B] text-[#202923] font-semibold shadow-xs'
                        : 'bg-white/60 border-transparent text-[#7A847D] hover:text-[#202923]'
                    }`}
                  >
                    {type === 'use_by'
                      ? 'DLC (À consommer jusqu’au)'
                      : type === 'best_before'
                        ? 'DDM (De préférence avant)'
                        : EXPIRATION_TYPE_LABELS.unknown}
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-[#7A847D] leading-relaxed">
              {expirationType === 'use_by'
                ? DLC_VS_DDM_EXPLANATION.dlcBody
                : expirationType === 'best_before'
                  ? DLC_VS_DDM_EXPLANATION.ddmBody
                  : "En cas de doute, choisissez « Je ne sais pas » : par précaution, aucun dépassement ne sera considéré comme sûr."}
            </p>

            {/* Post-Expiration Policy */}
            <div className="pt-1">
              <label
                htmlFor="post-expiration-policy"
                className="block text-[11px] font-medium text-[#7A847D] mb-1"
              >
                Règle après la date indiquée
              </label>
              <select
                id="post-expiration-policy"
                value={resolvePostExpirationPolicy(expirationType, postExpirationPolicy)}
                disabled={expirationType === 'use_by'}
                onChange={(e) =>
                  setPostExpirationPolicy(e.target.value as PostExpirationPolicy)
                }
                className="w-full min-h-[42px] rounded-xl border border-[#202923]/14 bg-white px-3 text-xs text-[#202923] disabled:bg-[#F8F9F6] disabled:text-[#7A847D] focus:border-[#2E7D5B] focus:outline-none"
              >
                {availablePolicies.map((pol) => (
                  <option key={pol} value={pol}>
                    {POST_EXPIRATION_POLICY_LABELS[pol]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Storage Location */}
          <div>
            <span className="block text-xs font-medium text-[#7A847D] mb-1.5">
              Emplacement de stockage
            </span>
            <div className="grid grid-cols-3 gap-2">
              {STORAGES.map((loc) => {
                const theme = STORAGE_THEME[loc];
                const isSelected = storageLocation === loc;
                return (
                  <button
                    key={loc}
                    type="button"
                    onClick={() => handleStorageLocationChange(loc)}
                    className={`min-h-[52px] flex flex-col items-center justify-center gap-1 rounded-xl px-2 py-2 text-xs font-medium transition-colors border ${
                      isSelected
                        ? 'bg-white text-[#202923] border-[#2E7D5B] shadow-xs font-semibold'
                        : 'bg-[#F8F9F6] text-[#7A847D] border-transparent hover:text-[#202923]'
                    }`}
                  >
                    <span
                      className="flex h-6 w-6 items-center justify-center rounded-lg"
                      style={{ backgroundColor: theme.bgColor, color: theme.iconColor }}
                    >
                      <StorageIcon location={loc} className="w-3.5 h-3.5" />
                    </span>
                    <span className="truncate max-w-full">{STORAGE_LABELS[loc]}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Storage Condition + Package Status */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="storage-condition"
                className="block text-xs font-medium text-[#7A847D] mb-1.5"
              >
                Condition de conservation
              </label>
              <select
                id="storage-condition"
                value={storageCondition}
                onChange={(e) => {
                  setStorageConditionTouched(true);
                  setStorageCondition(e.target.value as StorageCondition);
                }}
                className="w-full min-h-[44px] rounded-xl border border-[#202923]/14 bg-white px-3 text-sm text-[#202923] focus:border-[#2E7D5B] focus:outline-none focus:ring-2 focus:ring-[#2E7D5B]/20"
              >
                {STORAGE_CONDITIONS.map((cond) => (
                  <option key={cond} value={cond}>
                    {STORAGE_CONDITION_LABELS[cond]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="package-status"
                className="block text-xs font-medium text-[#7A847D] mb-1.5"
              >
                État de l'emballage
              </label>
              <select
                id="package-status"
                value={packageStatus}
                onChange={(e) => setPackageStatus(e.target.value as PackageStatus)}
                className="w-full min-h-[44px] rounded-xl border border-[#202923]/14 bg-white px-3 text-sm text-[#202923] focus:border-[#2E7D5B] focus:outline-none focus:ring-2 focus:ring-[#2E7D5B]/20"
              >
                {PACKAGE_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {PACKAGE_STATUS_LABELS[st]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {packageStatus === 'opened' && (
            <p className="text-[11px] text-[#7A847D] rounded-xl bg-[#F8F9F6] px-3 py-2 border border-[#202923]/8">
              L'ouverture d'un emballage ne prolonge jamais sa durée de consommation sûre.
            </p>
          )}

          {hasStorageConditionMismatch({ storageCondition, storageLocation }) && (
            <div className="flex items-start gap-2 rounded-xl bg-[#FDECEC] border border-[#E45C5C]/30 px-3 py-2.5 text-xs text-[#C53030]">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Attention : l'emplacement choisi ne correspond pas à la conservation requise ({STORAGE_CONDITION_LABELS[storageCondition]}). Un produit conservé hors du froid nécessaire peut présenter un risque sanitaire.
              </span>
            </div>
          )}

          {/* Safety Integrity Flags */}
          <div className="space-y-2 rounded-2xl border border-[#202923]/10 p-3.5">
            <span className="block text-xs font-semibold text-[#202923]">
              Vérification de sécurité (optionnel)
            </span>
            <label className="flex items-center gap-2.5 text-xs text-[#202923] cursor-pointer min-h-[36px]">
              <input
                type="checkbox"
                checked={packagingDamaged}
                onChange={(e) => setPackagingDamaged(e.target.checked)}
                className="h-4 w-4 accent-[#C53030] rounded"
              />
              Emballage abîmé, gonflé ou qui fuit
            </label>
            <label className="flex items-center gap-2.5 text-xs text-[#202923] cursor-pointer min-h-[36px]">
              <input
                type="checkbox"
                checked={coldChainBroken}
                onChange={(e) => setColdChainBroken(e.target.checked)}
                className="h-4 w-4 accent-[#C53030] rounded"
              />
              Rupture de la chaîne du froid constatée
            </label>

            {(packagingDamaged || coldChainBroken) && (
              <div className="flex items-start gap-2 rounded-xl bg-[#FDECEC] border border-[#E45C5C]/30 px-3 py-2.5 text-xs text-[#C53030]">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Alerte sécurité : en cas d'emballage abîmé, gonflé, qui fuit ou de rupture de la chaîne du froid, il est recommandé de jeter ce produit par précaution.
                </span>
              </div>
            )}
          </div>

          {/* Category + Quantity/Unit */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="product-category"
                className="block text-xs font-medium text-[#7A847D] mb-1.5"
              >
                Catégorie
              </label>
              <select
                id="product-category"
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value as CategoryId)}
                className="w-full min-h-[44px] rounded-xl border border-[#202923]/14 bg-white px-3 text-sm text-[#202923] focus:border-[#2E7D5B] focus:outline-none focus:ring-2 focus:ring-[#2E7D5B]/20"
              >
                {FRESHY_CATEGORIES.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="product-quantity"
                className="block text-xs font-medium text-[#7A847D] mb-1.5"
              >
                Quantité et unité
              </label>
              <div className="flex gap-2">
                <input
                  id="product-quantity"
                  type="number"
                  step="any"
                  min="0.01"
                  max="100000"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-24 min-h-[44px] rounded-xl border border-[#202923]/14 bg-white px-3 font-mono text-sm tabular-nums text-[#202923] focus:border-[#2E7D5B] focus:outline-none focus:ring-2 focus:ring-[#2E7D5B]/20"
                />
                <select
                  aria-label="Unité"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value as ProductUnit)}
                  className="flex-1 min-h-[44px] rounded-xl border border-[#202923]/14 bg-white px-2.5 text-sm text-[#202923] focus:border-[#2E7D5B] focus:outline-none focus:ring-2 focus:ring-[#2E7D5B]/20"
                >
                  {UNITS.map((u) => (
                    <option key={u} value={u}>
                      {UNIT_LABELS[u].label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Purchase Date + Notes */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="product-purchase"
                className="block text-xs font-medium text-[#7A847D] mb-1.5"
              >
                Date d'achat
              </label>
              <input
                id="product-purchase"
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                className="w-full min-h-[44px] rounded-xl border border-[#202923]/14 bg-white px-3.5 font-mono text-sm text-[#202923] focus:border-[#2E7D5B] focus:outline-none focus:ring-2 focus:ring-[#2E7D5B]/20"
              />
            </div>

            <div>
              <label
                htmlFor="product-notes"
                className="block text-xs font-medium text-[#7A847D] mb-1.5"
              >
                Notes (optionnel)
              </label>
              <input
                id="product-notes"
                type="text"
                maxLength={500}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Ex : Panier Baya, ouvert le..."
                className="w-full min-h-[44px] rounded-xl border border-[#202923]/14 bg-white px-3.5 text-sm text-[#202923] placeholder:text-[#7A847D]/60 focus:border-[#2E7D5B] focus:outline-none focus:ring-2 focus:ring-[#2E7D5B]/20"
              />
            </div>
          </div>

          <div className="pt-2 pb-safe">
            <button
              type="submit"
              disabled={saving}
              className="w-full min-h-[48px] rounded-xl bg-[#2E7D5B] text-white text-sm font-semibold hover:bg-[#25664A] disabled:opacity-60 transition-colors"
            >
              {saving
                ? 'Enregistrement...'
                : editingProduct
                  ? 'Enregistrer les modifications'
                  : 'Ajouter à mon stock'}
            </button>
          </div>
        </form>
      </div>
      {scannerMode && (
        <ScannerErrorBoundary onClose={() => setScannerMode(null)}>
          <Suspense fallback={null}>
            <CameraScanner
              mode={scannerMode}
              onClose={() => setScannerMode(null)}
              onBarcode={handleBarcodeScanned}
              onPhoto={(photo) => void handleDatePhoto(photo)}
            />
          </Suspense>
        </ScannerErrorBoundary>
      )}
    </div>
  );
}
