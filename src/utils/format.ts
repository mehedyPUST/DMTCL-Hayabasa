import type { FundConfig } from '../types/cooperative.ts';

const CURRENCY_SYMBOLS: Record<FundConfig['currency'], string> = {
  BDT: '৳',
  USD: '$',
  MYR: 'RM ',
  GBP: '£',
};

export function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const rounded = Math.round(n * 100) / 100;
  return rounded === 0 ? 0 : rounded;
}

export function formatMoney(amount: number, currency: FundConfig['currency'] = 'BDT'): string {
  const symbol = CURRENCY_SYMBOLS[currency] || '৳';
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount);
  return `${symbol}${formatted}`;
}

export function getDhakaCurrentYearMonth(referenceDate: Date = new Date()): {
  year: number;
  month: number;
  monthKey: string;
} {
  const formatted = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
  }).format(referenceDate);
  const [yStr, mStr] = formatted.split('-');
  const year = Number(yStr) || referenceDate.getUTCFullYear();
  const month = Number(mStr) || referenceDate.getUTCMonth() + 1;
  return {
    year,
    month,
    monthKey: `${year}-${String(month).padStart(2, '0')}`,
  };
}

export function getDhakaTodayYmd(referenceDate: Date = new Date()): string {
  const formatted = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(referenceDate);
  return /^\d{4}-\d{2}-\d{2}$/.test(formatted)
    ? formatted
    : referenceDate.toISOString().slice(0, 10);
}

/**
 * Converts an ISO timestamp, YYYY-MM-DD date, or YYYY-MM key into its Asia/Dhaka (UTC+6) YYYY-MM month key.
 */
export function getDhakaYearMonthFromIso(iso?: string): string {
  const raw = String(iso || '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}$/.test(raw)) return raw;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw.slice(0, 7);
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw.slice(0, 7);
  return getDhakaCurrentYearMonth(parsed).monthKey;
}

export function formatShortDate(iso?: string): string {
  if (!iso) return '—';
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(iso.trim());
  const d = new Date(isDateOnly ? `${iso.trim()}T00:00:00Z` : iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: isDateOnly ? 'UTC' : 'Asia/Dhaka',
  });
}

export const formatDateOnly = formatShortDate;

export function formatDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Dhaka',
  });
}

export function formatBillingMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  if (!y || !m) return ym;
  const d = new Date(Date.UTC(y, m - 1, 1));
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
}

export function shortHash(hash?: string): string {
  if (!hash) return '—';
  if (hash.length <= 14) return hash;
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`;
}

export const MFS_PROVIDERS = [
  'bKash',
  'Nagad',
  'Rocket (DBBL)',
  'Upay',
  'CellFin (Islami Bank)',
  'Tap (Trust Axiata)',
  'OK Wallet (One Bank)',
  'mCash (Islami Bank)',
  'MyCash (Mercantile Bank)',
  'SureCash',
  'TeleCash (Southeast Bank)',
  'FirstPay (FSIB)',
] as const;

export const BANK_PROVIDERS = [
  // Shariah-Based Islami Commercial Banks
  'Islami Bank Bangladesh',
  'Al-Arafah Islami Bank',
  'Export Import Bank of Bangladesh (EXIM Bank)',
  'First Security Islami Bank',
  'Global Islami Bank',
  'ICB Islamic Bank',
  'Shahjalal Islami Bank',
  'Social Islami Bank (SIBL)',
  'Standard Bank',
  'Union Bank',
  // State-Owned Commercial & Specialized Banks
  'Sonali Bank',
  'Janata Bank',
  'Agrani Bank',
  'Rupali Bank',
  'Ansar-VDP Unnayan Bank',
  'BASIC Bank',
  'Bangladesh Development Bank (BDBL)',
  'Bangladesh Krishi Bank',
  'Grameen Bank',
  'Karmasangsthan Bank',
  'Palli Sanchay Bank',
  'Rajshahi Krishi Unnayan Bank (RAKUB)',
  'Probashi Kallyan Bank',
  // Private Commercial Banks (Conventional)
  'AB Bank',
  'Bangladesh Commerce Bank',
  'Bank Asia',
  'Bengal Commercial Bank',
  'BRAC Bank',
  'Citizens Bank',
  'City Bank',
  'Community Bank Bangladesh',
  'Dhaka Bank',
  'Dutch-Bangla Bank',
  'Eastern Bank (EBL)',
  'IFIC Bank',
  'Jamuna Bank',
  'Meghna Bank',
  'Mercantile Bank',
  'Midland Bank',
  'Modhumoti Bank',
  'Mutual Trust Bank (MTB)',
  'National Bank (NBL)',
  'National Credit & Commerce Bank (NCC Bank)',
  'NRB Bank',
  'NRBC Bank',
  'One Bank',
  'Padma Bank',
  'Premier Bank',
  'Prime Bank',
  'Pubali Bank',
  'Shimanto Bank',
  'South Bangla Agriculture & Commerce Bank (SBAC)',
  'Southeast Bank',
  'Trust Bank',
  'United Commercial Bank (UCB)',
  'Uttara Bank',
  // Foreign Commercial Banks Operating in Bangladesh
  'Bank Al-Falah',
  'Citibank N.A.',
  'Commercial Bank of Ceylon',
  'Habib Bank',
  'HSBC Bangladesh',
  'National Bank of Pakistan',
  'Standard Chartered',
  'State Bank of India',
  'Woori Bank',
] as const;

export function escapeCsvCell(value: string | number | undefined): string {
  const str = value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function computeInstallmentDueDate(
  anchor: Date | string,
  monthOffset: number,
  dueDay = 10
): string {
  const clampedDay = Math.min(28, Math.max(1, Math.floor(Number.isFinite(dueDay) ? dueDay : 10)));
  const base = anchor instanceof Date ? anchor : new Date(anchor);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
  }).format(base);
  const [yStr, mStr] = parts.split('-');
  const year = Number(yStr) || base.getUTCFullYear();
  const monthIdxZero = (Number(mStr) || base.getUTCMonth() + 1) - 1;
  const due = new Date(Date.UTC(year, monthIdxZero + monthOffset, clampedDay));
  return due.toISOString().slice(0, 10);
}

export function isPdfFileUrl(url?: string): boolean {
  if (!url) return false;
  const trimmed = url.trim().toLowerCase();
  if (trimmed.startsWith('data:application/pdf')) return true;
  const withoutQuery = trimmed.split('?')[0]?.split('#')[0] || '';
  return withoutQuery.endsWith('.pdf');
}
