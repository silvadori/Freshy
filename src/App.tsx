import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Bell,
  ChefHat,
  LayoutGrid,
  Home,
  Package,
  Plus,
  User as UserIcon,
} from 'lucide-react';
import type {
  AppNotification,
  AppView,
  CategoryId,
  IngredientConsumptionSelection,
  Product,
  ProductInput,
  Recipe,
  RecipePreferences,
  StorageLocation,
  UserPreferences,
} from './types/freshy.ts';
import {
  auth,
  completeGoogleRedirectSignIn,
  describeAuthError,
  logOut,
  signInWithGoogle,
  testConnection,
} from './lib/firebase.ts';
import { syncExistingPushSubscription } from './lib/push-client.ts';
import {
  createProduct,
  flushPendingMutations,
  generateAndPersistDueNotifications,
  loadNotifications,
  loadPreferences,
  loadProducts,
  LOCAL_GUEST_UID,
  markNotificationRead,
  migrateGuestProductsToUser,
  removeProduct,
  saveUserPreferences,
  syncScheduleWithServer,
  updateProductDetails,
  updateProductStatus,
} from './lib/data-service.ts';
import { DEFAULT_USER_PREFERENCES } from './lib/notifications-engine.ts';
import {
  DEFAULT_RECIPE_PREFERENCES,
  generateFallbackRecipes,
  prioritizeActiveIngredients,
} from './lib/recipes-engine.ts';
import {
  applyRecipePreparationToInventory,
  fetchRecipeSuggestions,
  InventoryConsumptionError,
  loadFavoriteRecipes,
  loadRecipePreferences,
  loadRecipeProfile,
  saveRecipePreferencesCloud,
  toggleFavoriteRecipeCloud,
} from './lib/recipes-service.ts';
import { buildSampleBayaBasket } from './lib/sample-basket.ts';
import { AddProductModal } from './components/AddProductModal.tsx';
import { CategoriesView } from './components/CategoriesView.tsx';
import { CookTodayView } from './components/CookTodayView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { InventoryView, type StatusFilter } from './components/InventoryView.tsx';
import { ProductDetailModal } from './components/ProductDetailModal.tsx';
import { NotificationsView } from './components/NotificationsView.tsx';
import { ProfileSettingsView } from './components/ProfileSettingsView.tsx';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton.tsx';
import { PWAInstallBanner } from './components/PWAInstallBanner.tsx';
import { RecipeDetailModal } from './components/RecipeDetailModal.tsx';
import { AuthLoadingScreen, SignInScreen } from './components/SignInScreen.tsx';
import { firstNameFromUser } from './lib/greeting.ts';

function FreshyAppShell() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [activeView, setActiveView] = useState<AppView>('dashboard');
  const notificationsButtonRef = useRef<HTMLButtonElement>(null);
  const profileButtonRef = useRef<HTMLButtonElement>(null);

  // Échap ferme les écrans notifications et profil et rend le focus au
  // bouton qui les a ouverts, cloche ou profil.
  useEffect(() => {
    if (activeView !== 'notifications' && activeView !== 'profile') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const opener =
        activeView === 'notifications'
          ? notificationsButtonRef.current
          : profileButtonRef.current;
      setActiveView('dashboard');
      opener?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeView]);
  const [inventoryCategoryFilter, setInventoryCategoryFilter] = useState<CategoryId | 'all'>(
    'all'
  );
  const [inventoryStorageFilter, setInventoryStorageFilter] = useState<StorageLocation | 'all'>(
    'all'
  );
  const [inventoryStatusFilter, setInventoryStatusFilter] = useState<StatusFilter>('active');

  const [products, setProducts] = useState<Product[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [preferences, setPreferences] = useState<UserPreferences>({
    userId: LOCAL_GUEST_UID,
    ...DEFAULT_USER_PREFERENCES,
    updatedAt: new Date().toISOString(),
  });
  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);

  const [recipePrefs, setRecipePrefs] = useState<RecipePreferences>(DEFAULT_RECIPE_PREFERENCES);
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [favoriteRecipes, setFavoriteRecipes] = useState<Recipe[]>([]);
  const [recipesLoading, setRecipesLoading] = useState(false);
  const [recipeSource, setRecipeSource] = useState<'ai' | 'fallback'>('fallback');
  const [recipeInfoMessage, setRecipeInfoMessage] = useState<string | undefined>(undefined);
  const [selectedRecipe, setSelectedRecipe] = useState<Recipe | null>(null);

  const activeUid = user?.uid ?? LOCAL_GUEST_UID;

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  const refreshData = useCallback(async (uid: string) => {
    setLoading(true);
    setErrorBanner(null);
    try {
      const [loadedProducts, loadedPrefs, loadedNotifs] = await Promise.all([
        loadProducts(uid),
        loadPreferences(uid),
        loadNotifications(uid),
      ]);

      const updatedNotifs = await generateAndPersistDueNotifications(
        uid,
        loadedProducts,
        loadedNotifs,
        loadedPrefs
      );

      setProducts(loadedProducts);
      setPreferences(loadedPrefs);
      setNotifications(updatedNotifs);

      if (uid !== LOCAL_GUEST_UID) {
        void syncScheduleWithServer(uid, loadedProducts, loadedPrefs);
      }
    } catch (error) {
      console.error('Failed to load Freshy data:', error);
      setErrorBanner(
        'Impossible de charger vos données pour le moment. Vérifiez votre connexion.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void testConnection();
    void completeGoogleRedirectSignIn()
      .then((signedInUser) => {
        if (signedInUser) showToast('Connexion réussie.');
      })
      .catch((err) => {
        console.error('Google redirect sign in failed:', err);
        setErrorBanner(describeAuthError(err));
      });
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      if (nextUser) {
        // Migration des produits locaux éventuels avant l'affichage, pour
        // ne jamais perdre silencieusement les données de cet appareil.
        try {
          const migrated = await migrateGuestProductsToUser(nextUser.uid);
          if (migrated > 0) {
            showToast(
              `${migrated} produit${migrated > 1 ? 's' : ''} de cet appareil rattaché${migrated > 1 ? 's' : ''} à votre compte.`
            );
          }
        } catch {
          // Non bloquant : les produits locaux restent sur l'appareil et
          // la migration sera retentée à la prochaine connexion.
        }
        // Réenregistre l'abonnement push existant côté serveur : il a pu
        // être perdu avec l'état éphémère Vercel.
        void syncExistingPushSubscription().catch(() => undefined);
      } else {
        // Déconnexion : on vide l'état affiché, l'écran de connexion prend
        // le relais. Les données en cache restent liées au compte.
        setProducts([]);
        setNotifications([]);
        setRecipes([]);
        setFavoriteRecipes([]);
        setActiveView('dashboard');
      }
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  useEffect(() => {
    // Connexion obligatoire : aucune donnée n'est chargée sans compte.
    // Une session existante restaurée hors ligne charge le cache local.
    if (!authReady || !user) return;
    setRecipePrefs(loadRecipePreferences(activeUid));
    setFavoriteRecipes(loadFavoriteRecipes(activeUid));
    void loadRecipeProfile(activeUid)
      .then((profile) => {
        setRecipePrefs(profile.preferences);
        setFavoriteRecipes(profile.favorites);
      })
      .catch((err) => {
        console.warn('Cloud recipe profile fallback to local cache:', err);
      });
    void refreshData(activeUid);
  }, [authReady, user, activeUid, refreshData]);

  const prioritizedIngredients = useMemo(
    () =>
      prioritizeActiveIngredients(products, {
        includeExpired: recipePrefs.includeExpired,
      }),
    [products, recipePrefs.includeExpired]
  );

  const loadCookSuggestions = useCallback(
    async (
      nextProducts: Product[],
      nextPrefs: RecipePreferences,
      excludeTitles: string[] = [],
      forceRefresh = false
    ) => {
      setRecipesLoading(true);
      // Affichage immédiat : recettes locales pendant que le chef IA répond,
      // jamais d'écran bloqué sur des squelettes.
      setRecipes((prev) => {
        if (prev.length > 0 && !forceRefresh) return prev;
        const prioritized = prioritizeActiveIngredients(nextProducts, {
          includeExpired: nextPrefs.includeExpired,
        });
        return prioritized.length > 0
          ? generateFallbackRecipes(prioritized, nextPrefs)
          : prev;
      });
      try {
        const res = await fetchRecipeSuggestions(nextProducts, nextPrefs, excludeTitles, {
          forceRefresh,
        });
        setRecipes(res.recipes);
        setRecipeSource(res.source);
        setRecipeInfoMessage(res.message);
      } finally {
        setRecipesLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!authReady || !user || loading) return;
    if (prioritizedIngredients.length === 0) {
      setRecipes([]);
      return;
    }
    if (activeView === 'cook' && recipes.length === 0 && !recipesLoading) {
      void loadCookSuggestions(products, recipePrefs);
    }
  }, [
    authReady,
    user,
    loading,
    activeView,
    prioritizedIngredients.length,
    recipes.length,
    recipesLoading,
    products,
    recipePrefs,
    loadCookSuggestions,
  ]);

  const preparableRecipesCount = useMemo(() => {
    if (recipes.length > 0) return recipes.length;
    if (prioritizedIngredients.length === 0) return 0;
    return generateFallbackRecipes(prioritizedIngredients, recipePrefs).length;
  }, [recipes.length, prioritizedIngredients, recipePrefs]);

  // Flush offline queue automatically when connectivity returns or Service Worker signals sync
  useEffect(() => {
    const handleOnline = async () => {
      if (activeUid !== LOCAL_GUEST_UID) {
        const count = await flushPendingMutations(activeUid);
        if (count > 0) {
          showToast(`${count} modification(s) hors ligne synchronisée(s).`);
          void refreshData(activeUid);
        }
      }
    };

    const handleSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'FRESHY_SYNC_REQUESTED') {
        void handleOnline();
      }
    };

    window.addEventListener('online', handleOnline);
    navigator.serviceWorker?.addEventListener('message', handleSwMessage);

    return () => {
      window.removeEventListener('online', handleOnline);
      navigator.serviceWorker?.removeEventListener('message', handleSwMessage);
    };
  }, [activeUid, refreshData, showToast]);

  const handleSaveProduct = async (input: ProductInput, existingId?: string) => {
    if (existingId) {
      const target = products.find((p) => p.id === existingId);
      if (!target) return;
      const updated = await updateProductDetails(activeUid, target, input);
      const nextProducts = products.map((p) => (p.id === updated.id ? updated : p));
      setProducts(nextProducts);
      const nextNotifs = await generateAndPersistDueNotifications(
        activeUid,
        nextProducts,
        notifications,
        preferences
      );
      setNotifications(nextNotifs);
      void syncScheduleWithServer(activeUid, nextProducts, preferences);
      showToast('Produit mis à jour.');
    } else {
      const created = await createProduct(activeUid, input);
      const nextProducts = [created, ...products];
      setProducts(nextProducts);
      const nextNotifs = await generateAndPersistDueNotifications(
        activeUid,
        nextProducts,
        notifications,
        preferences
      );
      setNotifications(nextNotifs);
      void syncScheduleWithServer(activeUid, nextProducts, preferences);
      showToast(`${created.name} ajouté à votre stock.`);
    }
  };

  const handleReviewExpiredDdm = async (product: Product, usable: boolean) => {
    const updated = await updateProductDetails(activeUid, product, {
      ddmReviewedUsable: usable,
      ddmReviewedAt: usable ? new Date().toISOString() : undefined,
    });
    const nextProducts = products.map((p) => (p.id === updated.id ? updated : p));
    setProducts(nextProducts);
    setSelectedProduct((prev) => (prev?.id === updated.id ? updated : prev));
    void syncScheduleWithServer(activeUid, nextProducts, preferences);
    if (activeView === 'cook') {
      void loadCookSuggestions(nextProducts, recipePrefs);
    } else {
      setRecipes([]);
    }
    showToast(
      usable
        ? `Vérification DDM enregistrée pour ${product.name}.`
        : `Validation DDM retirée pour ${product.name}.`
    );
  };

  const handleLoadSampleBasket = async () => {
    const samples = buildSampleBayaBasket();
    const createdList: Product[] = [];
    for (const item of samples) {
      const created = await createProduct(activeUid, item);
      createdList.push(created);
    }
    const nextProducts = [...createdList, ...products];
    setProducts(nextProducts);
    const nextNotifs = await generateAndPersistDueNotifications(
      activeUid,
      nextProducts,
      notifications,
      preferences
    );
    setNotifications(nextNotifs);
    void syncScheduleWithServer(activeUid, nextProducts, preferences);
    showToast('Panier Baya exemple chargé.');
  };

  const handleStatusChange = async (
    product: Product,
    status: 'active' | 'consumed' | 'discarded'
  ) => {
    const updated = await updateProductStatus(activeUid, product, status);
    const nextProducts = products.map((p) => (p.id === updated.id ? updated : p));
    setProducts(nextProducts);
    void syncScheduleWithServer(activeUid, nextProducts, preferences);
    if (status === 'consumed') showToast(`${product.name} marqué comme consommé.`);
    else if (status === 'discarded') showToast(`${product.name} marqué comme jeté.`);
    else showToast(`${product.name} remis en stock.`);
  };

  const handleDeleteProduct = async (product: Product) => {
    await removeProduct(activeUid, product.id);
    const nextProducts = products.filter((p) => p.id !== product.id);
    setProducts(nextProducts);
    void syncScheduleWithServer(activeUid, nextProducts, preferences);
    showToast(`${product.name} supprimé.`);
  };

  const handleUpdatePreferences = async (next: UserPreferences) => {
    const saved = await saveUserPreferences(next);
    setPreferences(saved);
    void syncScheduleWithServer(activeUid, products, saved);
    showToast('Préférences enregistrées.');
  };

  const handleMarkNotificationRead = async (notif: AppNotification) => {
    const updated = await markNotificationRead(activeUid, notif);
    setNotifications((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
  };

  const handleMarkAllRead = async () => {
    const unread = notifications.filter((n) => n.status !== 'read');
    for (const n of unread) {
      await markNotificationRead(activeUid, n);
    }
    setNotifications((prev) => prev.map((n) => ({ ...n, status: 'read' })));
  };

  const handleRunDailyCheck = async () => {
    const next = await generateAndPersistDueNotifications(
      activeUid,
      products,
      notifications,
      preferences
    );
    const diff = next.length - notifications.length;
    setNotifications(next);
    return diff;
  };

  const handleSignIn = async () => {
    try {
      // Redirection vers Google : la page quitte Freshy, le retour
      // est traité au chargement par completeGoogleRedirectSignIn.
      await signInWithGoogle();
    } catch (err) {
      console.error('Sign in failed:', err);
      setErrorBanner(describeAuthError(err));
    }
  };

  const handleSignOut = async () => {
    await logOut();
    showToast('Vous êtes déconnecté.');
  };

  const handleUpdateRecipePreferences = (next: RecipePreferences, regenerate = true) => {
    setRecipePrefs(next);
    void saveRecipePreferencesCloud(activeUid, next, favoriteRecipes).catch((err) => {
      console.warn('Failed to sync recipe preferences to cloud:', err);
    });
    if (regenerate) {
      void loadCookSuggestions(products, next, [], true);
    }
  };

  const handleToggleFavoriteRecipe = (recipe: Recipe) => {
    const exists = favoriteRecipes.some(
      (r) => r.id === recipe.id || r.title === recipe.title
    );
    const optimisticNext = exists
      ? favoriteRecipes.filter((r) => r.id !== recipe.id && r.title !== recipe.title)
      : [recipe, ...favoriteRecipes].slice(0, 30);
    setFavoriteRecipes(optimisticNext);

    void toggleFavoriteRecipeCloud(activeUid, recipe, recipePrefs, favoriteRecipes)
      .then((res) => {
        setFavoriteRecipes(res.favorites);
        showToast(res.isFavorite ? 'Recette ajoutée aux favoris.' : 'Recette retirée des favoris.');
      })
      .catch((err) => {
        console.warn('Failed to sync favorite recipe to cloud:', err);
        showToast(!exists ? 'Recette ajoutée aux favoris.' : 'Recette retirée des favoris.');
      });
  };

  const handleConfirmRecipePrepared = async (
    recipe: Recipe,
    selections: IngredientConsumptionSelection[],
    submissionKey: string
  ) => {
    try {
      const { nextProducts, consumedCount, updatedCount } =
        await applyRecipePreparationToInventory(activeUid, products, selections, {
          submissionKey,
        });

      setProducts(nextProducts);
      const nextNotifs = await generateAndPersistDueNotifications(
        activeUid,
        nextProducts,
        notifications,
        preferences
      );
      setNotifications(nextNotifs);
      void syncScheduleWithServer(activeUid, nextProducts, preferences);

      const totalTouched = consumedCount + updatedCount;
      showToast(
        totalTouched > 0
          ? `Stock mis à jour (${totalTouched} ingrédient${totalTouched > 1 ? 's' : ''}) après "${recipe.title}".`
          : `"${recipe.title}" notée comme préparée.`
      );

      if (activeView === 'cook') {
        void loadCookSuggestions(nextProducts, recipePrefs);
      } else {
        setRecipes([]);
      }
    } catch (err) {
      if (err instanceof InventoryConsumptionError && err.reconciledProducts) {
        setProducts(err.reconciledProducts);
      }
      throw err;
    }
  };

  const unreadNotifications = notifications.filter((n) => n.status !== 'read').length;

  const pageTitles: Record<AppView, string> = {
    dashboard: 'Tableau de bord',
    inventory: 'Mes produits',
    cook: 'À cuisiner',
    categories: 'Catégories',
    notifications: 'Notifications',
    profile: 'Profil et paramètres',
  };

  const navItems: Array<{ id: AppView; label: string; icon: typeof Home }> = [
    { id: 'dashboard', label: 'Accueil', icon: Home },
    { id: 'inventory', label: 'Mes produits', icon: Package },
    { id: 'cook', label: 'À cuisiner', icon: ChefHat },
    { id: 'categories', label: 'Catégories', icon: LayoutGrid },
    { id: 'notifications', label: 'Notifications', icon: Bell },
    { id: 'profile', label: 'Profil', icon: UserIcon },
  ];

  // Garde d'authentification : session en cours de restauration, écran
  // d'attente sans flash ; sans compte, écran de connexion uniquement.
  // Une session existante est restaurée par Firebase même hors ligne,
  // les données en cache restent donc accessibles sans réseau.
  if (!authReady) {
    return <AuthLoadingScreen />;
  }
  if (!user) {
    return (
      <>
        <SignInScreen errorBanner={errorBanner} onSignIn={handleSignIn} />
        {toast && (
          <div
            role="status"
            className="fixed bottom-6 right-4 z-50 rounded-xl bg-[#202923] px-4 py-2.5 text-xs font-medium text-white shadow-lg"
          >
            {toast}
          </div>
        )}
      </>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8F9F6] text-[#202923] flex">
      <OfflineIndicator />
      <PWAInstallBanner />

      {/* Desktop Sidebar Navigation */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white border-r border-[#202923]/8 px-4 py-6 justify-between">
        <div className="space-y-6">
          <div className="flex items-center gap-2.5 px-2">
            <div className="h-9 w-9 overflow-hidden rounded-xl"><img src="/pwa-192x192.png" alt="" aria-hidden="true" className="h-full w-full object-cover rounded-[inherit]" /></div>
            <span className="font-display text-xl font-bold tracking-tight text-[#202923]">
              Freshy
            </span>
          </div>

          <button
            type="button"
            onClick={() => {
              setEditingProduct(null);
              setIsAddOpen(true);
            }}
            className="w-full min-h-[44px] flex items-center justify-center gap-2 rounded-xl bg-[#2E7D5B] text-white text-sm font-semibold hover:bg-[#25664A] transition-colors shadow-xs"
          >
            <Plus className="w-4 h-4" />
            Ajouter un produit
          </button>

          <nav className="space-y-1" aria-label="Navigation principale">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveView(item.id)}
                  className={`w-full min-h-[44px] flex items-center justify-between px-3 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-[#E8F3EC] text-[#2E7D5B] font-semibold'
                      : 'text-[#7A847D] hover:bg-[#F8F9F6] hover:text-[#202923]'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {item.id === 'notifications' && unreadNotifications > 0 && (
                    <span className="font-mono text-xs font-semibold tabular-nums text-[#E45C5C]">
                      {unreadNotifications}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-3 pt-4 border-t border-[#202923]/8 px-1">
          <PWAInstallButton compact />
          <div className="text-xs text-[#7A847D] truncate">
            {user?.email ?? ''}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0">
        {/* Compact Top Header (<= 56px on mobile) */}
        <header className="sticky top-0 z-30 h-14 bg-[#F8F9F6]/90 backdrop-blur-md border-b border-[#202923]/8 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="lg:hidden h-8 w-8 overflow-hidden rounded-lg shrink-0"><img src="/pwa-192x192.png" alt="" aria-hidden="true" className="h-full w-full object-cover rounded-[inherit]" /></div>
            <h1 className="font-display text-base sm:text-lg font-bold text-[#202923] truncate">
              <span className="lg:hidden">Freshy · </span>
              {pageTitles[activeView]}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              ref={notificationsButtonRef}
              type="button"
              onClick={() => setActiveView('notifications')}
              aria-label={
                unreadNotifications > 0
                  ? `Ouvrir les notifications, ${unreadNotifications} non lue${unreadNotifications > 1 ? 's' : ''}`
                  : 'Ouvrir les notifications'
              }
              aria-current={activeView === 'notifications' ? 'page' : undefined}
              className="relative min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl bg-white border border-[#202923]/10 text-[#202923] hover:border-[#2E7D5B]/40 transition-colors"
            >
              <Bell className="w-4 h-4" />
              {unreadNotifications > 0 && (
                <span className="absolute -top-1 -right-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#E45C5C] px-1 font-mono text-[10px] font-bold text-white tabular-nums">
                  {unreadNotifications}
                </span>
              )}
            </button>
            {/* Profil en haut à droite, à côté de la cloche notifications :
                la cloche ouvre les notifications, le profil ouvre les
                paramètres. Sur mobile, cela centre aussi le bouton plus
                dans la barre du bas. */}
            <button
              ref={profileButtonRef}
              type="button"
              onClick={() => setActiveView('profile')}
              aria-label="Ouvrir le profil et les paramètres"
              aria-current={activeView === 'profile' ? 'page' : undefined}
              className={`min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border transition-colors ${
                activeView === 'profile'
                  ? 'bg-[#E8F3EC] border-[#2E7D5B]/40 text-[#2E7D5B]'
                  : 'bg-white border-[#202923]/10 text-[#202923] hover:border-[#2E7D5B]/40'
              }`}
            >
              <UserIcon className="w-4 h-4" />
            </button>
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-10 max-w-6xl w-full mx-auto">
          {errorBanner && (
            <div className="mb-5 rounded-2xl bg-[#FDECEC] border border-[#E45C5C]/30 px-4 py-3 text-sm text-[#C53030]">
              {errorBanner}
            </div>
          )}

          {activeView === 'dashboard' && (
            <DashboardView
              firstName={firstNameFromUser(user)}
              products={products}
              loading={loading}
              preparableRecipesCount={preparableRecipesCount}
              onAddProduct={() => {
                setEditingProduct(null);
                setIsAddOpen(true);
              }}
              onLoadSampleBasket={handleLoadSampleBasket}
              onSelectProduct={(p) => setSelectedProduct(p)}
              onMarkConsumed={(p) => void handleStatusChange(p, 'consumed')}
              onOpenInventory={() => {
                setInventoryCategoryFilter('all');
                setInventoryStorageFilter('all');
                setInventoryStatusFilter('active');
                setActiveView('inventory');
              }}
              onOpenUrgentInventory={() => {
                setInventoryCategoryFilter('all');
                setInventoryStorageFilter('all');
                setInventoryStatusFilter('soon');
                setActiveView('inventory');
              }}
              onOpenTodayTomorrowInventory={() => {
                setInventoryCategoryFilter('all');
                setInventoryStorageFilter('all');
                setInventoryStatusFilter('today_tomorrow');
                setActiveView('inventory');
              }}
              onOpenCookToday={() => {
                setActiveView('cook');
                if (recipes.length === 0 && prioritizedIngredients.length > 0) {
                  void loadCookSuggestions(products, recipePrefs);
                }
              }}
              onOpenStorageLocation={(loc) => {
                setInventoryCategoryFilter('all');
                setInventoryStatusFilter('active');
                setInventoryStorageFilter(loc);
                setActiveView('inventory');
              }}
            />
          )}

          {activeView === 'inventory' && (
            <InventoryView
              products={products}
              initialCategoryFilter={inventoryCategoryFilter}
              initialStorageFilter={inventoryStorageFilter}
              initialStatusFilter={inventoryStatusFilter}
              onClearInitialCategory={() => setInventoryCategoryFilter('all')}
              onClearInitialStorage={() => setInventoryStorageFilter('all')}
              onClearInitialStatus={() => setInventoryStatusFilter('active')}
              onAddProduct={() => {
                setEditingProduct(null);
                setIsAddOpen(true);
              }}
              onSelectProduct={(p) => setSelectedProduct(p)}
              onMarkConsumed={(p) => void handleStatusChange(p, 'consumed')}
            />
          )}

          {activeView === 'cook' && (
            <CookTodayView
              products={products}
              prioritizedIngredients={prioritizedIngredients}
              recipes={recipes}
              favorites={favoriteRecipes}
              preferences={recipePrefs}
              loading={recipesLoading}
              source={recipeSource}
              infoMessage={recipeInfoMessage}
              onUpdatePreferences={handleUpdateRecipePreferences}
              onRegenerate={() =>
                void loadCookSuggestions(
                  products,
                  recipePrefs,
                  recipes.map((r) => r.title),
                  true
                )
              }
              onSelectRecipe={(rec) => setSelectedRecipe(rec)}
              onToggleFavorite={handleToggleFavoriteRecipe}
              onSelectProduct={(p) => setSelectedProduct(p)}
              onAddProduct={() => {
                setEditingProduct(null);
                setIsAddOpen(true);
              }}
              onLoadSampleBasket={handleLoadSampleBasket}
            />
          )}

          {activeView === 'categories' && (
            <CategoriesView
              products={products}
              onSelectCategory={(catId) => {
                setInventoryCategoryFilter(catId);
                setActiveView('inventory');
              }}
            />
          )}

          {activeView === 'notifications' && (
            <NotificationsView
              notifications={notifications}
              onMarkNotificationRead={handleMarkNotificationRead}
              onMarkAllRead={handleMarkAllRead}
            />
          )}

          {activeView === 'profile' && (
            <ProfileSettingsView
              user={user}
              preferences={preferences}
              onSignIn={handleSignIn}
              onSignOut={handleSignOut}
              onUpdatePreferences={handleUpdatePreferences}
              onRunDailyCheck={handleRunDailyCheck}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation (compact single-row bar with Add button & À cuisiner) */}
      <nav
        aria-label="Navigation mobile"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-[#202923]/10 pb-safe"
      >
        {/* 5 colonnes : le bouton plus est exactement au centre. */}
        <div className="grid grid-cols-5 items-center h-16 px-0.5">
          <button
            type="button"
            onClick={() => setActiveView('dashboard')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors px-0.5 ${
              activeView === 'dashboard' ? 'text-[#2E7D5B]' : 'text-[#7A847D]'
            }`}
          >
            <Home className="w-5 h-5" />
            <span className="truncate w-full text-center">Accueil</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveView('inventory')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors px-0.5 ${
              activeView === 'inventory' ? 'text-[#2E7D5B]' : 'text-[#7A847D]'
            }`}
          >
            <Package className="w-5 h-5" />
            <span className="truncate w-full text-center">Produits</span>
          </button>

          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={() => {
                setEditingProduct(null);
                setIsAddOpen(true);
              }}
              aria-label="Ajouter un produit"
              className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[#2E7D5B] text-white shadow-md shadow-[#2E7D5B]/25 active:scale-95 transition-transform"
            >
              <Plus className="w-5 h-5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setActiveView('cook')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors px-0.5 ${
              activeView === 'cook' ? 'text-[#2E7D5B]' : 'text-[#7A847D]'
            }`}
          >
            <ChefHat className="w-5 h-5" />
            <span className="truncate w-full text-center">À cuisiner</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveView('categories')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition-colors px-0.5 ${
              activeView === 'categories' ? 'text-[#2E7D5B]' : 'text-[#7A847D]'
            }`}
          >
            <LayoutGrid className="w-5 h-5" />
            <span className="truncate w-full text-center">Rayons</span>
          </button>
        </div>
      </nav>

      {/* Add / Edit Product Modal */}
      <AddProductModal
        isOpen={isAddOpen}
        editingProduct={editingProduct}
        onClose={() => {
          setIsAddOpen(false);
          setEditingProduct(null);
        }}
        onSave={handleSaveProduct}
      />

      {/* Product Details Modal */}
      <ProductDetailModal
        product={selectedProduct}
        onClose={() => setSelectedProduct(null)}
        onEdit={(prod) => {
          setEditingProduct(prod);
          setIsAddOpen(true);
        }}
        onMarkConsumed={(p) => handleStatusChange(p, 'consumed')}
        onMarkDiscarded={(p) => handleStatusChange(p, 'discarded')}
        onReactivate={(p) => handleStatusChange(p, 'active')}
        onReviewExpiredDdm={handleReviewExpiredDdm}
        onDelete={handleDeleteProduct}
      />

      {/* Recipe Details Modal */}
      <RecipeDetailModal
        recipe={selectedRecipe}
        products={products}
        preferences={recipePrefs}
        isFavorite={
          selectedRecipe
            ? favoriteRecipes.some(
                (f) => f.id === selectedRecipe.id || f.title === selectedRecipe.title
              )
            : false
        }
        onClose={() => setSelectedRecipe(null)}
        onToggleFavorite={handleToggleFavoriteRecipe}
        onUpdateRecipe={(updated) => {
          setSelectedRecipe(updated);
          setRecipes((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
        }}
        onConfirmPrepared={handleConfirmRecipePrepared}
      />

      {/* Feedback Toast */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-20 lg:bottom-6 right-4 z-50 rounded-xl bg-[#202923] px-4 py-2.5 text-xs font-medium text-white shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <FreshyAppShell />
    </ErrorBoundary>
  );
}
