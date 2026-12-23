import { describe, expect, it } from 'vitest';
import type { FaqItem } from '../src/types/cooperative.ts';
import { getLocalizedFaqText, sortFaqItems } from '../src/utils/faqDefaults.ts';

describe('FAQ bilingual localization & sorting', () => {
  it('returns Bangla fields when locale is bn and preserves custom admin edits', () => {
    const customItem: FaqItem = {
      id: 'faq-custom-1',
      category: 'governance',
      articleRef: 'Article 22',
      articleRefBn: 'ধারা ২২',
      question: 'Who keeps digital records?',
      questionBn: 'ডিজিটাল নথি কে সংরক্ষণ করেন?',
      answer: 'The Accounting Committee maintains verified records.',
      answerBn: 'হিসাব কমিটি যাচাইকৃত নথি সংরক্ষণ করে।',
      createdAt: '2026-02-01T00:00:00.000Z',
    };

    expect(getLocalizedFaqText(customItem, 'bn')).toEqual({
      question: 'ডিজিটাল নথি কে সংরক্ষণ করেন?',
      answer: 'হিসাব কমিটি যাচাইকৃত নথি সংরক্ষণ করে।',
      articleRef: 'ধারা ২২',
    });

    expect(getLocalizedFaqText(customItem, 'en')).toEqual({
      question: 'Who keeps digital records?',
      answer: 'The Accounting Committee maintains verified records.',
      articleRef: 'Article 22',
    });
  });

  it('falls back cleanly to English when a custom FAQ has no Bangla translation yet', () => {
    const englishOnlyCustom: FaqItem = {
      id: 'faq-custom-en-only',
      category: 'fund',
      articleRef: 'Charter Policy',
      question: 'What is the custom policy?',
      answer: 'Custom policy answer here.',
      createdAt: '2026-02-01T00:00:00.000Z',
    };

    expect(getLocalizedFaqText(englishOnlyCustom, 'bn')).toEqual({
      question: 'What is the custom policy?',
      answer: 'Custom policy answer here.',
      articleRef: 'Charter Policy',
    });
  });

  it('sorts FAQ items by sortOrder ascending with createdAt tiebreaker', () => {
    const items: FaqItem[] = [
      {
        id: 'faq-3',
        category: 'qardHasans',
        articleRef: 'Art 9',
        question: 'Third',
        answer: 'Third answer',
        sortOrder: 3,
        createdAt: '2026-01-03T00:00:00.000Z',
      },
      {
        id: 'faq-1',
        category: 'membership',
        articleRef: 'Art 3',
        question: 'First',
        answer: 'First answer',
        sortOrder: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'faq-2',
        category: 'fund',
        articleRef: 'Art 5',
        question: 'Second',
        answer: 'Second answer',
        sortOrder: 2,
        createdAt: '2026-01-02T00:00:00.000Z',
      },
    ];

    expect(sortFaqItems(items).map((f) => f.id)).toEqual(['faq-1', 'faq-2', 'faq-3']);
  });
});
