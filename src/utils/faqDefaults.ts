import type { AppLocale } from '../i18n/config.ts';
import type { FaqCategory, FaqItem } from '../types/cooperative.ts';

export type FaqFilterCategory = 'all' | FaqCategory;
type FaqCardHue = 'emerald' | 'violet' | 'teal' | 'amber' | 'sky';

export const FAQ_CATEGORIES: Array<{ key: FaqFilterCategory; label: string }> = [
  { key: 'all', label: 'All Questions' },
  { key: 'membership', label: 'Membership' },
  { key: 'fund', label: 'Fund & Savings' },
  { key: 'qardHasans', label: 'Qard Hasan' },
  { key: 'governance', label: 'Governance & Halal' },
];

export const FAQ_CATEGORY_META: Record<
  FaqCategory,
  { label: string; hue: FaqCardHue }
> = {
  membership: { label: 'Membership', hue: 'emerald' },
  fund: { label: 'Fund & Savings', hue: 'sky' },
  qardHasans: { label: 'Qard Hasan', hue: 'amber' },
  governance: { label: 'Governance & Halal', hue: 'violet' },
};

export function getLocalizedFaqText(
  item: FaqItem,
  locale: AppLocale
): { question: string; answer: string; articleRef: string } {
  if (locale === 'bn') {
    return {
      question: item.questionBn?.trim() || item.question,
      answer: item.answerBn?.trim() || item.answer,
      articleRef: item.articleRefBn?.trim() || item.articleRef || '',
    };
  }
  return {
    question: item.question,
    answer: item.answer,
    articleRef: item.articleRef || '',
  };
}

export function sortFaqItems(items: FaqItem[]): FaqItem[] {
  return [...items].sort((a, b) => {
    const orderA = typeof a.sortOrder === 'number' ? a.sortOrder : Number.MAX_SAFE_INTEGER;
    const orderB = typeof b.sortOrder === 'number' ? b.sortOrder : Number.MAX_SAFE_INTEGER;
    if (orderA !== orderB) return orderA - orderB;
    return (a.createdAt || '').localeCompare(b.createdAt || '');
  });
}
