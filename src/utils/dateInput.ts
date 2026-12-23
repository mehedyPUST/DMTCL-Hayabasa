export function isValidIsoDate(iso?: string | null): boolean {
  if (!iso || typeof iso !== 'string') return false;
  const trimmed = iso.trim();
  const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

export function isoToDdMmYyyy(iso?: string | null): string {
  if (!iso || typeof iso !== 'string') return '';
  const trimmed = iso.trim();
  if (!isValidIsoDate(trimmed)) return '';
  const [yyyy, mm, dd] = trimmed.split('-');
  return `${dd}/${mm}/${yyyy}`;
}

export function ddMmYyyyToIso(display: string): string | null {
  const trimmed = display.trim();
  const match = trimmed.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return null;
  const day = Number(match[1]);
  const month = Number(match[2]);
  const year = Number(match[3]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return null;
  }
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function formatDdMmYyyyTyping(raw: string, prevDisplay: string): string {
  const isAdding = raw.length >= prevDisplay.length;

  if (isAdding) {
    const singleDaySlash = raw.match(/^(\d)\/$/);
    if (singleDaySlash) {
      return `0${singleDaySlash[1]}/`;
    }
    const singleMonthSlash = raw.match(/^(\d{2})\/(\d)\/$/);
    if (singleMonthSlash) {
      return `${singleMonthSlash[1]}/0${singleMonthSlash[2]}/`;
    }
  }

  const digits = raw.replace(/\D/g, '').slice(0, 8);
  if (digits.length === 0) return '';
  if (digits.length <= 2) {
    return digits.length === 2 && isAdding && raw.length > prevDisplay.length
      ? `${digits}/`
      : digits;
  }
  if (digits.length <= 4) {
    const base = `${digits.slice(0, 2)}/${digits.slice(2)}`;
    return digits.length === 4 && isAdding && raw.length > prevDisplay.length ? `${base}/` : base;
  }
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}
