import { describe, expect, it } from 'vitest';
import {
  addDaysToDateString,
  calculateDaysRemaining,
  getExpirationBadgeInfo,
  getExpirationStatus,
  groupProductsForDashboard,
} from '../src/lib/expiration.ts';
import type { Product } from '../src/types/freshy.ts';

function makeProduct(overrides: Partial<Product>): Product {
  return {
    id: 'prd_1',
    userId: 'user_1',
    name: 'Produit test',
    categoryId: 'dairy',
    expirationDate: '2026-12-15',
    purchaseDate: '2026-12-10',
    quantity: 1,
    unit: 'piece',
    storageLocation: 'refrigerator',
    status: 'active',
    createdAt: '2026-12-10T09:00:00.000Z',
    updatedAt: '2026-12-10T09:00:00.000Z',
    ...overrides,
  };
}

describe('Expiration calculations', () => {
  const today = '2026-12-14';

  it('computes exact calendar days remaining across months and leap years', () => {
    expect(calculateDaysRemaining('2026-12-14', today)).toBe(0);
    expect(calculateDaysRemaining('2026-12-15', today)).toBe(1);
    expect(calculateDaysRemaining('2026-12-17', today)).toBe(3);
    expect(calculateDaysRemaining('2026-12-12', today)).toBe(-2);
    expect(addDaysToDateString('2028-02-28', 1)).toBe('2028-02-29');
  });

  it('maps days remaining to accurate status and color indicators', () => {
    expect(getExpirationStatus(5)).toBe('fresh');
    expect(getExpirationStatus(3)).toBe('soon');
    expect(getExpirationStatus(2)).toBe('soon');
    expect(getExpirationStatus(1)).toBe('tomorrow');
    expect(getExpirationStatus(0)).toBe('today');
    expect(getExpirationStatus(-1)).toBe('expired');

    expect(getExpirationBadgeInfo('2026-12-20', today).textColor).toBe('#2E7D5B');
    expect(getExpirationBadgeInfo('2026-12-17', today).textColor).toBe('#B4690E');
    expect(getExpirationBadgeInfo('2026-12-15', today).textColor).toBe('#C53030');
    expect(getExpirationBadgeInfo('2026-12-14', today).textColor).toBe('#C53030');
    expect(getExpirationBadgeInfo('2026-12-10', today).textColor).toBe('#9B2C2C');
  });

  it('groups active products into dashboard sections and excludes consumed/discarded', () => {
    const products: Product[] = [
      makeProduct({ id: 'p_today', expirationDate: today }),
      makeProduct({ id: 'p_tomorrow', expirationDate: '2026-12-15' }),
      makeProduct({ id: 'p_j3', expirationDate: '2026-12-17' }),
      makeProduct({ id: 'p_expired', expirationDate: '2026-12-12' }),
      makeProduct({ id: 'p_fresh', expirationDate: '2026-12-22' }),
      makeProduct({ id: 'p_consumed', expirationDate: today, status: 'consumed' }),
      makeProduct({ id: 'p_discarded', expirationDate: '2026-12-11', status: 'discarded' }),
    ];

    const groups = groupProductsForDashboard(products, today);
    expect(groups.totalActive).toBe(5);
    expect(groups.today.map((p) => p.id)).toEqual(['p_today']);
    expect(groups.tomorrow.map((p) => p.id)).toEqual(['p_tomorrow']);
    expect(groups.within3Days.map((p) => p.id)).toEqual(['p_j3']);
    expect(groups.expired.map((p) => p.id)).toEqual(['p_expired']);
    expect(groups.fresh.map((p) => p.id)).toEqual(['p_fresh']);
  });
});
