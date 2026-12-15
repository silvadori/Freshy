import { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Bell,
  BellOff,
  Check,
  CheckCheck,
  Clock,
  Info,
  LogIn,
  LogOut,
  PlusSquare,
  Share,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import type { AppNotification, UserPreferences } from '../types/freshy.ts';
import { authFetch } from '../lib/firebase.ts';
import {
  getPushStatusInfo,
  showInstantLocalNotification,
  subscribeToWebPush,
  unsubscribeFromWebPush,
  type PushStatusInfo,
} from '../lib/push-client.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface ProfileNotificationsViewProps {
  user: User | null;
  notifications: AppNotification[];
  preferences: UserPreferences;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onUpdatePreferences: (next: UserPreferences) => Promise<void>;
  onMarkNotificationRead: (notif: AppNotification) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onRunDailyCheck: () => Promise<number>;
}

export function ProfileNotificationsView({
  user,
  notifications,
  preferences,
  onSignIn,
  onSignOut,
  onUpdatePreferences,
  onMarkNotificationRead,
  onMarkAllRead,
  onRunDailyCheck,
}: ProfileNotificationsViewProps) {
  const [pushStatus, setPushStatus] = useState<PushStatusInfo | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyPush, setBusyPush] = useState(false);

  useEffect(() => {
    void getPushStatusInfo().then(setPushStatus);
  }, []);

  const unreadCount = notifications.filter((n) => n.status !== 'read').length;

  const handleEnablePush = async () => {
    setBusyPush(true);
    setFeedback(null);
    try {
      const result = await subscribeToWebPush(pushStatus?.publicKey || null, Boolean(user));
      if (result.ok) {
        await onUpdatePreferences({ ...preferences, pushEnabled: true });
        setFeedback(
          result.reason ||
            'Notifications activées avec succès. Vous recevrez vos rappels à l’heure choisie.'
        );
      } else {
        setFeedback(result.reason || "Impossible d'activer les notifications.");
      }
      const refreshed = await getPushStatusInfo();
      setPushStatus(refreshed);
    } finally {
      setBusyPush(false);
    }
  };

  const handleDisablePush = async () => {
    setBusyPush(true);
    setFeedback(null);
    try {
      await unsubscribeFromWebPush(Boolean(user));
      await onUpdatePreferences({ ...preferences, pushEnabled: false });
      const refreshed = await getPushStatusInfo();
      setPushStatus(refreshed);
      setFeedback('Notifications Push désactivées sur cet appareil.');
    } finally {
      setBusyPush(false);
    }
  };

  const handleTestNotification = async () => {
    setFeedback(null);
    if (user && pushStatus?.serverConfigured && pushStatus.subscribed) {
      try {
        const res = await authFetch('/api/push/test', { method: 'POST' });
        const data = await res.json();
        if (data.delivered) {
          setFeedback('Notification Web Push envoyée via le serveur.');
          return;
        }
      } catch {
        // Fallback below
      }
    }

    if ('Notification' in window && Notification.permission === 'granted') {
      await showInstantLocalNotification(
        'Freshy — Aperçu du rappel',
        'Rappel : Yaourts nature expire demain. Pensez à le consommer !'
      );
      setFeedback('Notification locale affichée.');
    } else {
      const created = await onRunDailyCheck();
      setFeedback(
        created > 0
          ? `${created} nouvelle(s) alerte(s) générée(s) dans le centre in-app.`
          : "Vérification quotidienne effectuée : aucune nouvelle alerte à générer aujourd'hui."
      );
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Account & Sync Card */}
      <section className="rounded-3xl bg-white p-5 sm:p-6 border border-[#202923]/8 shadow-[0_1px_4px_rgba(32,41,35,0.04)]">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#202923]">
              Compte & Synchronisation
            </h2>
            {user ? (
              <p className="mt-1 text-sm text-[#7A847D]">
                Connecté en tant que{' '}
                <span className="font-medium text-[#202923]">{user.email}</span> · Stock
                synchronisé et protégé.
              </p>
            ) : (
              <p className="mt-1 text-sm text-[#7A847D]">
                Mode local hors ligne actif. Connectez votre compte Google pour sauvegarder et
                synchroniser vos produits entre appareils.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <PWAInstallButton />
            {user ? (
              <button
                type="button"
                onClick={onSignOut}
                className="min-h-[44px] px-4 rounded-xl border border-[#202923]/14 bg-white text-sm font-medium text-[#202923] hover:bg-[#F8F9F6] transition-colors flex items-center gap-2 whitespace-nowrap"
              >
                <LogOut className="w-4 h-4" />
                Se déconnecter
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                className="min-h-[44px] px-4 rounded-xl bg-[#202923] text-white text-sm font-medium hover:bg-[#202923]/90 transition-colors flex items-center gap-2 whitespace-nowrap"
              >
                <LogIn className="w-4 h-4" />
                Connexion Google
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Notification Preferences & Web Push */}
      <section className="rounded-3xl bg-white p-5 sm:p-6 border border-[#202923]/8 shadow-[0_1px_4px_rgba(32,41,35,0.04)] space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#202923]">
              Préférences de notifications
            </h2>
            <p className="mt-0.5 text-sm text-[#7A847D]">
              Planification quotidienne côté serveur et rappels in-app sans doublon.
            </p>
          </div>

          <button
            type="button"
            onClick={handleTestNotification}
            className="min-h-[40px] px-3.5 rounded-xl bg-[#E8F3EC] text-[#2E7D5B] text-xs font-semibold hover:bg-[#2E7D5B] hover:text-white transition-colors whitespace-nowrap self-start sm:self-auto"
          >
            Tester les rappels
          </button>
        </div>

        {feedback && (
          <div className="rounded-xl bg-[#E8F3EC] border border-[#2E7D5B]/20 px-4 py-3 text-xs font-medium text-[#202923]">
            {feedback}
          </div>
        )}

        {/* VAPID / Push Infrastructure Status Notice */}
        {pushStatus && !pushStatus.serverConfigured && (
          <div className="flex items-start gap-3 rounded-2xl bg-[#FEF5E7] border border-[#F2A541]/30 p-4 text-xs text-[#202923]">
            <Info className="w-4 h-4 text-[#B4690E] shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-[#B4690E]">
                Notifications Push navigateur en attente de configuration serveur
              </p>
              <p className="mt-1 text-[#7A847D] leading-relaxed">
                Les clés VAPID (<code className="font-mono">VAPID_PUBLIC_KEY</code> /{' '}
                <code className="font-mono">VAPID_PRIVATE_KEY</code>) ne sont pas encore définies
                sur le serveur. Les rappels in-app et la vérification quotidienne restent
                pleinement fonctionnels.
              </p>
            </div>
          </div>
        )}

        {/* Daily Reminder Time + Push Toggle */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="rounded-2xl bg-[#F8F9F6] p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <Clock className="w-5 h-5 text-[#2E7D5B]" />
              <div>
                <label
                  htmlFor="notif-time"
                  className="block text-sm font-semibold text-[#202923]"
                >
                  Heure des rappels
                </label>
                <span className="text-xs text-[#7A847D]">Par défaut à 09:00</span>
              </div>
            </div>
            <input
              id="notif-time"
              type="time"
              value={preferences.notificationTime}
              onChange={(e) =>
                onUpdatePreferences({
                  ...preferences,
                  notificationTime: e.target.value || '09:00',
                })
              }
              className="min-h-[40px] rounded-xl border border-[#202923]/14 bg-white px-3 font-mono text-sm font-semibold text-[#202923]"
            />
          </div>

          <div className="rounded-2xl bg-[#F8F9F6] p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {preferences.pushEnabled ? (
                <Bell className="w-5 h-5 text-[#2E7D5B] shrink-0" />
              ) : (
                <BellOff className="w-5 h-5 text-[#7A847D] shrink-0" />
              )}
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#202923]">Notifications Web Push</div>
                <div className="text-xs text-[#7A847D] truncate">
                  {pushStatus?.permission === 'granted'
                    ? 'Autorisées sur cet appareil'
                    : pushStatus?.permission === 'denied'
                      ? 'Bloquées dans le navigateur'
                      : 'Permission requise'}
                </div>
              </div>
            </div>

            {preferences.pushEnabled ? (
              <button
                type="button"
                disabled={busyPush}
                onClick={handleDisablePush}
                className="min-h-[40px] px-3.5 rounded-xl border border-[#202923]/15 bg-white text-xs font-semibold text-[#202923] hover:bg-[#FDECEC] hover:text-[#C53030] transition-colors whitespace-nowrap"
              >
                Désactiver
              </button>
            ) : (
              <button
                type="button"
                disabled={busyPush}
                onClick={handleEnablePush}
                className="min-h-[40px] px-3.5 rounded-xl bg-[#2E7D5B] text-white text-xs font-semibold hover:bg-[#25664A] transition-colors whitespace-nowrap"
              >
                Activer
              </button>
            )}
          </div>
        </div>

        {/* J-3 / J-1 / J-0 Schedule Toggles */}
        <div className="divide-y divide-[#202923]/8 rounded-2xl border border-[#202923]/8">
          {[
            {
              key: 'notifyJ3' as const,
              title: 'Rappel J-3 (3 jours avant)',
              example: '« Attention ! [Produit] expire dans 3 jours. »',
            },
            {
              key: 'notifyJ1' as const,
              title: 'Rappel J-1 (la veille)',
              example: '« Rappel : [Produit] expire demain. Pensez à le consommer ! »',
            },
            {
              key: 'notifyJ0' as const,
              title: "Rappel Jour J (aujourd'hui)",
              example: "« [Produit] arrive à expiration aujourd'hui ! »",
            },
          ].map((item) => {
            const enabled = preferences[item.key];
            return (
              <div key={item.key} className="flex items-center justify-between gap-4 p-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#202923]">{item.title}</div>
                  <div className="text-xs text-[#7A847D] truncate mt-0.5">{item.example}</div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  onClick={() =>
                    onUpdatePreferences({
                      ...preferences,
                      [item.key]: !enabled,
                    })
                  }
                  className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                    enabled ? 'bg-[#2E7D5B]' : 'bg-[#202923]/18'
                  }`}
                >
                  <span
                    className={`inline-block h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${
                      enabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            );
          })}
        </div>

        {/* iOS Installed PWA Workflow Guide */}
        <div className="rounded-2xl border border-[#202923]/10 bg-[#F8F9F6] p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#202923]">
            <Smartphone className="w-4 h-4 text-[#2E7D5B]" />
            <span>Procédure spécifique sur iPhone / iPad (iOS)</span>
          </div>
          <p className="text-xs text-[#7A847D] leading-relaxed">
            Sur iOS (Safari 16.4+), Apple autorise les notifications Web Push uniquement pour les
            applications installées sur l'écran d'accueil :
          </p>
          <ol className="text-xs text-[#202923] space-y-1.5 pl-1">
            <li>
              1. Dans Safari, touchez <Share className="inline w-3.5 h-3.5 text-[#2E7D5B]" />{' '}
              <strong>Partager</strong> puis{' '}
              <PlusSquare className="inline w-3.5 h-3.5 text-[#2E7D5B]" />{' '}
              <strong>Sur l'écran d'accueil</strong>.
            </li>
            <li>2. Lancez Freshy depuis l'icône installée (mode plein écran).</li>
            <li>
              3. Revenez ici et appuyez sur <strong>Activer</strong> pour valider l'autorisation
              iOS.
            </li>
          </ol>
          {pushStatus?.isIOS && (
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#2E7D5B] pt-1">
              <ShieldCheck className="w-4 h-4" />
              <span>
                {pushStatus.isStandalone
                  ? 'Application exécutée en mode installé (prête pour les notifications iOS).'
                  : "Exécutée dans Safari — ajoutez à l'écran d'accueil pour activer le Push iOS."}
              </span>
            </div>
          )}
        </div>
      </section>

      {/* In-App Notification Center */}
      <section className="rounded-3xl bg-white p-5 sm:p-6 border border-[#202923]/8 shadow-[0_1px_4px_rgba(32,41,35,0.04)] space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-baseline gap-2.5">
            <h2 className="font-display text-lg font-semibold text-[#202923]">
              Centre de notifications
            </h2>
            <span className="font-mono text-xs font-semibold tabular-nums text-[#7A847D]">
              {unreadCount} non lue{unreadCount > 1 ? 's' : ''}
            </span>
          </div>

          {unreadCount > 0 && (
            <button
              type="button"
              onClick={onMarkAllRead}
              className="flex items-center gap-1.5 text-xs font-semibold text-[#2E7D5B] hover:underline whitespace-nowrap"
            >
              <CheckCheck className="w-4 h-4" />
              Tout marquer lu
            </button>
          )}
        </div>

        {notifications.length === 0 ? (
          <div className="rounded-2xl bg-[#F8F9F6] p-6 text-center text-sm text-[#7A847D]">
            Aucune notification pour le moment. Freshy vous alertera à J-3, J-1 et le Jour J.
          </div>
        ) : (
          <div className="divide-y divide-[#202923]/8">
            {notifications.map((notif) => {
              const isRead = notif.status === 'read';
              const accent =
                notif.notificationType === 'J-3' || notif.notificationType === 'expired_ddm'
                  ? '#B4690E'
                  : notif.notificationType === 'J-1' || notif.notificationType === 'J-0'
                    ? '#C53030'
                    : '#9B2C2C';
              const typeBadge =
                notif.notificationType === 'expired_dlc'
                  ? 'DLC dépassée'
                  : notif.notificationType === 'expired_ddm'
                    ? 'DDM dépassée'
                    : notif.notificationType === 'expired'
                      ? 'Date dépassée'
                      : notif.notificationType;

              return (
                <div
                  key={notif.id}
                  className={`flex items-start justify-between gap-3 py-3.5 ${
                    isRead ? 'opacity-65' : ''
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      <span
                        className="font-mono font-semibold"
                        style={{ color: accent }}
                      >
                        {typeBadge}
                      </span>
                      <span aria-hidden="true" className="text-[#7A847D]">·</span>
                      <span className="font-mono text-[#7A847D] tabular-nums">
                        {notif.scheduledFor}
                      </span>
                    </div>
                    <p className="mt-1 text-sm font-medium text-[#202923]">{notif.body}</p>
                  </div>

                  {!isRead && (
                    <button
                      type="button"
                      onClick={() => onMarkNotificationRead(notif)}
                      aria-label="Marquer comme lue"
                      className="min-h-[40px] min-w-[40px] shrink-0 flex items-center justify-center rounded-xl bg-[#E8F3EC] text-[#2E7D5B] hover:bg-[#2E7D5B] hover:text-white transition-colors"
                    >
                      <Check className="w-4 h-4" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
