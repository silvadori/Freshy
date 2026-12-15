import { Check, CheckCheck } from 'lucide-react';
import type { AppNotification } from '../types/freshy.ts';

interface NotificationsViewProps {
  notifications: AppNotification[];
  onMarkNotificationRead: (notif: AppNotification) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
}

export function NotificationsView({
  notifications,
  onMarkNotificationRead,
  onMarkAllRead,
}: NotificationsViewProps) {
  const unreadCount = notifications.filter((n) => n.status !== 'read').length;

  return (
    <div className="space-y-6 max-w-4xl">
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
