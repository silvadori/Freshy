import type { ExpirationStatus, Product } from '../types/freshy.ts';

/**
 * Returns local calendar date as YYYY-MM-DD without UTC timezone drift.
 */
export function getTodayDateString(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Parses YYYY-MM-DD into UTC midnight epoch ms for exact calendar day arithmetic.
 */
function parseCalendarDateUtcMs(dateStr: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) {
    throw new Error(`Invalid calendar date format: ${dateStr}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  return Date.UTC(year, month, day);
}

export function addDaysToDateString(baseDateStr: string, days: number): string {
  const utcMs = parseCalendarDateUtcMs(baseDateStr) + days * 86_400_000;
  const d = new Date(utcMs);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function calculateDaysRemaining(
  expirationDateStr: string,
  todayDateStr: string = getTodayDateString()
): number {
  const expMs = parseCalendarDateUtcMs(expirationDateStr);
  const todayMs = parseCalendarDateUtcMs(todayDateStr);
  return Math.round((expMs - todayMs) / 86_400_000);
}

export function getExpirationStatus(daysRemaining: number): ExpirationStatus {
  if (daysRemaining < 0) return 'expired';
  if (daysRemaining === 0) return 'today';
  if (daysRemaining === 1) return 'tomorrow';
  if (daysRemaining <= 3) return 'soon';
  return 'fresh';
}

export interface ExpirationBadgeInfo {
  status: ExpirationStatus;
  daysRemaining: number;
  label: string;
  shortLabel: string;
  textColor: string;
  bgColor: string;
  borderColor: string;
  dotColor: string;
}

export function getExpirationBadgeInfo(
  expirationDateStr: string,
  todayDateStr: string = getTodayDateString()
): ExpirationBadgeInfo {
  const daysRemaining = calculateDaysRemaining(expirationDateStr, todayDateStr);
  const status = getExpirationStatus(daysRemaining);

  if (status === 'expired') {
    const overdue = Math.abs(daysRemaining);
    return {
      status,
      daysRemaining,
      label: overdue === 1 ? 'Expiré depuis 1 jour' : `Expiré depuis ${overdue} jours`,
      shortLabel: `Expiré (-${overdue}j)`,
      textColor: '#9B2C2C',
      bgColor: '#FEE2E2',
      borderColor: '#FCA5A5',
      dotColor: '#9B2C2C',
    };
  }

  if (status === 'today') {
    return {
      status,
      daysRemaining,
      label: "Expire aujourd'hui",
      shortLabel: "Aujourd'hui",
      textColor: '#C53030',
      bgColor: '#FDECEC',
      borderColor: '#F7B4B4',
      dotColor: '#E45C5C',
    };
  }

  if (status === 'tomorrow') {
    return {
      status,
      daysRemaining,
      label: 'Expire demain (J-1)',
      shortLabel: 'Demain',
      textColor: '#C53030',
      bgColor: '#FDECEC',
      borderColor: '#F7B4B4',
      dotColor: '#E45C5C',
    };
  }

  if (status === 'soon') {
    return {
      status,
      daysRemaining,
      label: `Expire dans ${daysRemaining} jours`,
      shortLabel: `J-${daysRemaining}`,
      textColor: '#B4690E',
      bgColor: '#FEF5E7',
      borderColor: '#F9D79F',
      dotColor: '#F2A541',
    };
  }

  return {
    status,
    daysRemaining,
    label: `Expire dans ${daysRemaining} jours`,
    shortLabel: `${daysRemaining} jours`,
    textColor: '#2E7D5B',
    bgColor: '#E8F3EC',
    borderColor: '#B8DEC9',
    dotColor: '#2E7D5B',
  };
}

export interface DashboardGroups {
  totalActive: number;
  today: Product[];
  tomorrow: Product[];
  within3Days: Product[];
  expired: Product[];
  fresh: Product[];
  recentlyAdded: Product[];
}

export function groupProductsForDashboard(
  products: Product[],
  todayDateStr: string = getTodayDateString()
): DashboardGroups {
  const active = products.filter((p) => p.status === 'active');

  const sortedByExpiry = [...active].sort((a, b) =>
    a.expirationDate.localeCompare(b.expirationDate)
  );

  const today: Product[] = [];
  const tomorrow: Product[] = [];
  const within3Days: Product[] = [];
  const expired: Product[] = [];
  const fresh: Product[] = [];

  for (const product of sortedByExpiry) {
    const days = calculateDaysRemaining(product.expirationDate, todayDateStr);
    if (days < 0) {
      expired.push(product);
    } else if (days === 0) {
      today.push(product);
    } else if (days === 1) {
      tomorrow.push(product);
    } else if (days <= 3) {
      within3Days.push(product);
    } else {
      fresh.push(product);
    }
  }

  const recentlyAdded = [...active]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, 6);

  return {
    totalActive: active.length,
    today,
    tomorrow,
    within3Days,
    expired,
    fresh,
    recentlyAdded,
  };
}

export function formatFrenchDate(dateStr: string): string {
  try {
    const [year, month, day] = dateStr.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    return new Intl.DateTimeFormat('fr-FR', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(date);
  } catch {
    return dateStr;
  }
}
