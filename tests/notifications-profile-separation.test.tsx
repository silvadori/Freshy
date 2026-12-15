// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotificationsView } from '../src/components/NotificationsView.tsx';
import { ProfileSettingsView } from '../src/components/ProfileSettingsView.tsx';
import { DEFAULT_USER_PREFERENCES } from '../src/lib/notifications-engine.ts';
import type { AppNotification } from '../src/types/freshy.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../src/lib/push-client.ts', () => ({
  getPushStatusInfo: vi.fn(async () => null),
  showInstantLocalNotification: vi.fn(async () => {}),
  subscribeToWebPush: vi.fn(async () => ({ ok: true })),
  unsubscribeFromWebPush: vi.fn(async () => {}),
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
    root = null;
  }
  container?.remove();
  container = null;
});

function render(node: React.ReactNode) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root?.render(node);
  });
  return container;
}

const notification: AppNotification = {
  id: 'n1',
  userId: 'u1',
  productId: 'p1',
  productName: 'Yaourts nature',
  notificationType: 'J-1',
  scheduledFor: '2026-12-16',
  title: 'Rappel',
  body: 'Yaourts nature expire demain.',
  status: 'sent',
  sentAt: '2026-12-15T09:00:00.000Z',
};

describe('séparation notifications et profil', () => {
  it('la vue notifications ne contient que les alertes, aucun réglage', () => {
    const el = render(
      <NotificationsView
        notifications={[notification]}
        onMarkNotificationRead={vi.fn(async () => {})}
        onMarkAllRead={vi.fn(async () => {})}
      />
    );
    expect(el.textContent).toContain('Centre de notifications');
    expect(el.textContent).toContain('Yaourts nature expire demain.');
    expect(el.textContent).toContain('Tout marquer lu');
    expect(el.textContent).not.toContain('Préférences de notifications');
    expect(el.textContent).not.toContain('Heure des rappels');
    expect(el.textContent).not.toContain('Compte & Synchronisation');
    expect(el.textContent).not.toContain('Se déconnecter');
  });

  it('la vue profil contient les paramètres, aucune liste de notifications', () => {
    const el = render(
      <ProfileSettingsView
        user={null}
        preferences={{
          userId: 'u1',
          ...DEFAULT_USER_PREFERENCES,
          updatedAt: '2026-12-15T09:00:00.000Z',
        }}
        onSignIn={vi.fn(async () => {})}
        onSignOut={vi.fn(async () => {})}
        onUpdatePreferences={vi.fn(async () => {})}
        onRunDailyCheck={vi.fn(async () => 0)}
      />
    );
    expect(el.textContent).toContain('Compte & Synchronisation');
    expect(el.textContent).toContain('Installer l’application');
    expect(el.textContent).toContain('Préférences de notifications');
    expect(el.textContent).toContain('Heure des rappels');
    expect(el.textContent).not.toContain('Centre de notifications');
    expect(el.textContent).not.toContain('Tout marquer lu');
  });
});
