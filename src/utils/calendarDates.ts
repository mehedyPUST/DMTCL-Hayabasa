const DHAKA_TIME_ZONE = 'Asia/Dhaka';

const BENGALI_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'] as const;

const BN_WEEKDAYS = [
  'রবিবার',
  'সোমবার',
  'মঙ্গলবার',
  'বুধবার',
  'বৃহস্পতিবার',
  'শুক্রবার',
  'শনিবার',
] as const;

const EN_WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const BN_GREGORIAN_MONTHS = [
  'জানুয়ারি',
  'ফেব্রুয়ারি',
  'মার্চ',
  'এপ্রিল',
  'মে',
  'জুন',
  'জুলাই',
  'আগস্ট',
  'সেপ্টেম্বর',
  'অক্টোবর',
  'নভেম্বর',
  'ডিসেম্বর',
] as const;

const EN_GREGORIAN_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

const BN_HIJRI_MONTHS = [
  'মুহাররম',
  'সফর',
  'রবিউল আউয়াল',
  'রবিউস সানি',
  'জুমাদাল উলা',
  'জুমাদাল আখিরা',
  'রজব',
  'শাবান',
  'রমজান',
  'শাওয়াল',
  'জিলকদ',
  'জিলহজ',
] as const;

const EN_HIJRI_MONTHS = [
  'Muharram',
  'Safar',
  "Rabi' al-Awwal",
  "Rabi' al-Thani",
  'Jumada al-Ula',
  'Jumada al-Akhirah',
  'Rajab',
  "Sha'ban",
  'Ramadan',
  'Shawwal',
  "Dhu al-Qa'dah",
  'Dhu al-Hijjah',
] as const;

const BN_BANGLA_MONTHS = [
  'বৈশাখ',
  'জ্যৈষ্ঠ',
  'আষাঢ়',
  'শ্রাবণ',
  'ভাদ্র',
  'আশ্বিন',
  'কার্তিক',
  'অগ্রহায়ণ',
  'পৌষ',
  'মাঘ',
  'ফাল্গুন',
  'চৈত্র',
] as const;

const EN_BANGLA_MONTHS = [
  'Boishakh',
  'Joishtho',
  'Asharh',
  'Srabon',
  'Bhadro',
  'Ashwin',
  'Kartik',
  'Ogrohayon',
  'Poush',
  'Magh',
  'Falgun',
  'Chaitra',
] as const;

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export type CalendarLocale = 'bn' | 'en';

export interface MultiCalendarDate {
  todayLabel: string;
  weekday: string;
  gregorian: string;
  hijri: string;
  bangla: string;
  headline: string;
  secondaryLine: string;
}

function toBengaliDigits(value: number | string): string {
  return String(value).replace(/\d/g, (digit) => BENGALI_DIGITS[Number(digit)] ?? digit);
}

function formatNum(value: number, locale: CalendarLocale): string {
  return locale === 'bn' ? toBengaliDigits(value) : String(value);
}

function isGregorianLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function getDhakaDateParts(date: Date): {
  year: number;
  month: number;
  day: number;
  weekdayIndex: number;
} {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: DHAKA_TIME_ZONE,
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    weekday: 'short',
  }).formatToParts(date);

  const year = Number(parts.find((p) => p.type === 'year')?.value ?? 1970);
  const month = Number(parts.find((p) => p.type === 'month')?.value ?? 1);
  const day = Number(parts.find((p) => p.type === 'day')?.value ?? 1);
  const weekdayShort = parts.find((p) => p.type === 'weekday')?.value ?? 'Thu';
  const weekdayIndex = WEEKDAY_MAP[weekdayShort] ?? 0;

  return { year, month, day, weekdayIndex };
}

/**
 * Converts a Gregorian calendar date to the official Bangladesh Bangabda date
 * following the 2019 Bangla Academy revised calendar (14 April = 1 Boishakh;
 * first 6 months have 31 days, Falgun has 29 days / 30 in Gregorian leap years,
 * and remaining 5 months have 30 days).
 */
export function getBanglaCalendarParts(
  year: number,
  month: number,
  day: number
): { year: number; monthIndex: number; day: number } {
  const isAfterPohelaBoishakh = month > 4 || (month === 4 && day >= 14);
  const banglaYear = isAfterPohelaBoishakh ? year - 593 : year - 594;

  const anchorYear = isAfterPohelaBoishakh ? year : year - 1;
  const currentUtc = Date.UTC(year, month - 1, day);
  const pohelaBoishakhUtc = Date.UTC(anchorYear, 3, 14);
  const diffDays = Math.floor((currentUtc - pohelaBoishakhUtc) / 86_400_000);

  // Falgun falls in Feb–Mar of the year following Pohela Boishakh.
  const falgunYear = anchorYear + 1;
  const monthLengths = [
    31, // Boishakh
    31, // Joishtho
    31, // Asharh
    31, // Srabon
    31, // Bhadro
    31, // Ashwin
    30, // Kartik
    30, // Ogrohayon
    30, // Poush
    30, // Magh
    isGregorianLeapYear(falgunYear) ? 30 : 29, // Falgun
    30, // Chaitra
  ];

  let remaining = diffDays;
  for (let i = 0; i < monthLengths.length; i += 1) {
    if (remaining < monthLengths[i]) {
      return { year: banglaYear, monthIndex: i, day: remaining + 1 };
    }
    remaining -= monthLengths[i];
  }

  return { year: banglaYear, monthIndex: 11, day: 30 };
}

function getHijriCalendarParts(
  date: Date,
  explicitDayOffset?: number
): { year: number; monthIndex: number; day: number } | null {
  // Bangladesh local moon sighting (Islamic Foundation Bangladesh) typically observes
  // Hijri dates 1 day after Saudi Umm al-Qura tabular dates; civil already aligns closely.
  const calendars: Array<{ id: string; defaultOffset: number }> = [
    { id: 'en-u-ca-islamic-umalqura', defaultOffset: -1 },
    { id: 'en-u-ca-islamic-civil', defaultOffset: 0 },
    { id: 'en-u-ca-islamic', defaultOffset: -1 },
  ];

  for (const cal of calendars) {
    const dayOffset = explicitDayOffset !== undefined ? explicitDayOffset : cal.defaultOffset;
    const shifted = dayOffset === 0 ? date : new Date(date.getTime() + dayOffset * 86_400_000);
    try {
      const parts = new Intl.DateTimeFormat(cal.id, {
        timeZone: DHAKA_TIME_ZONE,
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
      }).formatToParts(shifted);

      const yearRaw = parts.find((p) => p.type === 'year')?.value;
      const monthRaw = parts.find((p) => p.type === 'month')?.value;
      const dayRaw = parts.find((p) => p.type === 'day')?.value;

      const year = Number(yearRaw);
      const month = Number(monthRaw);
      const day = Number(dayRaw);

      if (
        Number.isFinite(year) &&
        year > 1000 &&
        Number.isFinite(month) &&
        month >= 1 &&
        month <= 12 &&
        Number.isFinite(day) &&
        day >= 1 &&
        day <= 30
      ) {
        return { year, monthIndex: month - 1, day };
      }
    } catch {
      // Try next supported calendar variant
    }
  }

  return null;
}

/**
 * Returns today's dynamic weekday, Gregorian, Hijri, and Bangabda date strings
 * strictly computed in Asia/Dhaka timezone for the requested locale.
 */
export function getDhakaMultiCalendarDate(
  date: Date = new Date(),
  localeInput: string = 'bn',
  options?: { hijriDayOffset?: number }
): MultiCalendarDate {
  const locale: CalendarLocale = localeInput === 'bn' ? 'bn' : 'en';
  const { year, month, day, weekdayIndex } = getDhakaDateParts(date);

  const todayLabel = locale === 'bn' ? 'আজ' : 'Today';
  const weekday = locale === 'bn' ? BN_WEEKDAYS[weekdayIndex] : EN_WEEKDAYS[weekdayIndex];
  const gregMonth =
    locale === 'bn' ? BN_GREGORIAN_MONTHS[month - 1] : EN_GREGORIAN_MONTHS[month - 1];
  const gregorian =
    locale === 'bn'
      ? `${formatNum(day, locale)} ${gregMonth} ${formatNum(year, locale)}`
      : `${day} ${gregMonth} ${year}`;

  const banglaParts = getBanglaCalendarParts(year, month, day);
  const banglaMonth =
    locale === 'bn'
      ? BN_BANGLA_MONTHS[banglaParts.monthIndex]
      : EN_BANGLA_MONTHS[banglaParts.monthIndex];
  const bangla =
    locale === 'bn'
      ? `${formatNum(banglaParts.day, locale)} ${banglaMonth} ${formatNum(banglaParts.year, locale)} বঙ্গাব্দ`
      : `${banglaParts.day} ${banglaMonth} ${banglaParts.year} BS`;

  const hijriParts = getHijriCalendarParts(date, options?.hijriDayOffset);
  const hijri = hijriParts
    ? locale === 'bn'
      ? `${formatNum(hijriParts.day, locale)} ${BN_HIJRI_MONTHS[hijriParts.monthIndex]} ${formatNum(hijriParts.year, locale)} হিজরি`
      : `${hijriParts.day} ${EN_HIJRI_MONTHS[hijriParts.monthIndex]} ${hijriParts.year} AH`
    : '';

  const headline = `${weekday}, ${gregorian}`;
  const secondaryLine = hijri ? `${hijri} · ${bangla}` : bangla;

  return {
    todayLabel,
    weekday,
    gregorian,
    hijri,
    bangla,
    headline,
    secondaryLine,
  };
}
