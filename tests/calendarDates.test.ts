import { describe, expect, it } from 'vitest';
import {
  getBanglaCalendarParts,
  getDhakaMultiCalendarDate,
} from '../src/utils/calendarDates.ts';

describe('calendarDates', () => {
  it('computes Bangladesh revised Bangabda milestones accurately', () => {
    // 14 April 2026 = 1 Boishakh 1433
    expect(getBanglaCalendarParts(2026, 4, 14)).toEqual({
      year: 1433,
      monthIndex: 0,
      day: 1,
    });
    // 13 April 2026 = 30 Chaitra 1432
    expect(getBanglaCalendarParts(2026, 4, 13)).toEqual({
      year: 1432,
      monthIndex: 11,
      day: 30,
    });
    // 21 February 2026 = 8 Falgun 1432
    expect(getBanglaCalendarParts(2026, 2, 21)).toEqual({
      year: 1432,
      monthIndex: 10,
      day: 8,
    });
    // 26 March 2026 = 12 Chaitra 1432
    expect(getBanglaCalendarParts(2026, 3, 26)).toEqual({
      year: 1432,
      monthIndex: 11,
      day: 12,
    });
    // 16 December 2026 = 1 Poush 1433
    expect(getBanglaCalendarParts(2026, 12, 16)).toEqual({
      year: 1433,
      monthIndex: 8,
      day: 1,
    });
    // Leap year check: 2024 Feb 29 = 16 Falgun 1430; 2024 Mar 15 = 1 Chaitra 1430
    expect(getBanglaCalendarParts(2024, 2, 29)).toEqual({
      year: 1430,
      monthIndex: 10,
      day: 16,
    });
    expect(getBanglaCalendarParts(2024, 3, 15)).toEqual({
      year: 1430,
      monthIndex: 11,
      day: 1,
    });
  });

  it('rolls over weekday and dates strictly in Asia/Dhaka timezone', () => {
    // 2026-12-21T18:30:00Z is 2026-12-22 00:30:00 +06:00 (Tuesday in Dhaka)
    const dhakaTuesday = new Date('2026-12-21T18:30:00Z');
    const bn = getDhakaMultiCalendarDate(dhakaTuesday, 'bn');
    const en = getDhakaMultiCalendarDate(dhakaTuesday, 'en');

    expect(bn.todayLabel).toBe('আজ');
    expect(bn.weekday).toBe('মঙ্গলবার');
    expect(bn.gregorian).toBe('২২ ডিসেম্বর ২০২৬');
    expect(bn.bangla).toBe('৭ পৌষ ১৪৩৩ বঙ্গাব্দ');
    expect(bn.hijri).toBe('১২ রজব ১৪৪৮ হিজরি');
    expect(bn.secondaryLine).toBe('১২ রজব ১৪৪৮ হিজরি · ৭ পৌষ ১৪৩৩ বঙ্গাব্দ');

    expect(en.todayLabel).toBe('Today');
    expect(en.weekday).toBe('Tuesday');
    expect(en.gregorian).toBe('22 December 2026');
    expect(en.bangla).toBe('7 Poush 1433 BS');
    expect(en.hijri).toBe('12 Rajab 1448 AH');

    // Verify 1 Rajab 1448 AH = 11 Dec 2026 and 11 Rajab = 21 Dec 2026 (Islamic Foundation BD)
    expect(getDhakaMultiCalendarDate(new Date('2026-12-11T06:00:00Z'), 'bn').hijri).toBe(
      '১ রজব ১৪৪৮ হিজরি'
    );
    expect(getDhakaMultiCalendarDate(new Date('2026-12-21T06:00:00Z'), 'bn').hijri).toBe(
      '১১ রজব ১৪৪৮ হিজরি'
    );
  });

  it('supports optional Hijri day offset cleanly', () => {
    const sample = new Date('2026-12-21T06:00:00Z');
    const base = getDhakaMultiCalendarDate(sample, 'en');
    const zeroOffset = getDhakaMultiCalendarDate(sample, 'en', { hijriDayOffset: 0 });
    expect(base.hijri).toBe('11 Rajab 1448 AH');
    expect(zeroOffset.hijri).toBe('12 Rajab 1448 AH');
  });
});
