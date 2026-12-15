import { describe, expect, it } from 'vitest';
import {
  buildNotificationMessage,
  computeDueNotifications,
} from '../src/lib/notifications-engine.ts';

describe('Notification scheduling and deduplication', () => {
  const today = '2026-12-14';
  const prefs = { notifyJ3: true, notifyJ1: true, notifyJ0: true };

  it('formats exact French messages for J-3, J-1, and J-0', () => {
    expect(buildNotificationMessage('Lait entier', 'J-3').body).toBe(
      'Attention ! Lait entier expire dans 3 jours.'
    );
    expect(buildNotificationMessage('Fraises', 'J-1').body).toBe(
      'Rappel : Fraises expire demain. Pensez à le consommer !'
    );
    expect(buildNotificationMessage('Saumon frais', 'J-0').body).toBe(
      "Saumon frais arrive à expiration aujourd'hui !"
    );
  });

  it('schedules due notifications only for active items matching enabled thresholds', () => {
    const products = [
      { id: 'p1', userId: 'u1', name: 'Pain', expirationDate: '2026-12-17', status: 'active' as const },
      { id: 'p2', userId: 'u1', name: 'Fraises', expirationDate: '2026-12-15', status: 'active' as const },
      { id: 'p3', userId: 'u1', name: 'Saumon', expirationDate: '2026-12-14', status: 'active' as const },
      { id: 'p4', userId: 'u1', name: 'Yaourt', expirationDate: '2026-12-14', status: 'consumed' as const },
      { id: 'p5', userId: 'u1', name: 'Pâtes', expirationDate: '2026-12-25', status: 'active' as const },
    ];

    const due = computeDueNotifications(products, [], prefs, today);
    expect(due).toHaveLength(3);
    expect(due.map((d) => `${d.productId}:${d.notificationType}`)).toEqual([
      'p1:J-3',
      'p2:J-1',
      'p3:J-0',
    ]);
  });

  it('prevents duplicate notifications on repeated daily runs', () => {
    const products = [
      { id: 'p1', userId: 'u1', name: 'Saumon', expirationDate: today, status: 'active' as const },
    ];

    const firstRun = computeDueNotifications(products, [], prefs, today);
    expect(firstRun).toHaveLength(1);

    const secondRun = computeDueNotifications(products, firstRun, prefs, today);
    expect(secondRun).toHaveLength(0);
  });

  it('respects user notification preferences when a threshold is disabled', () => {
    const products = [
      { id: 'p1', userId: 'u1', name: 'Pain', expirationDate: '2026-12-17', status: 'active' as const },
      { id: 'p2', userId: 'u1', name: 'Saumon', expirationDate: today, status: 'active' as const },
    ];

    const due = computeDueNotifications(
      products,
      [],
      { notifyJ3: false, notifyJ1: true, notifyJ0: true },
      today
    );
    expect(due).toHaveLength(1);
    expect(due[0].productId).toBe('p2');
  });
});
