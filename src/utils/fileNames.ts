/**
 * Shared semantic file naming and safe Content-Disposition helpers
 * used by both client-side exports (PDF/CSV/JSON) and Express download routes.
 */

export function sanitizeFileSegment(value: unknown, maxLength = 48): string {
  const raw = String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, maxLength)
    .replace(/-$/g, '');
  return raw;
}

export function getIsoDateStamp(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function sanitizeExtension(ext: string): string {
  const cleaned = ext
    .trim()
    .toLowerCase()
    .replace(/^\.+/, '')
    .replace(/[^a-z0-9]+/g, '');
  return cleaned || 'bin';
}

export function buildSemanticDownloadFileName(params: {
  prefix?: string;
  category: string;
  scope?: string;
  dateStamp?: string;
  ext: string;
}): string {
  const prefix = sanitizeFileSegment(params.prefix || 'amanah', 20) || 'amanah';
  const category = sanitizeFileSegment(params.category, 40) || 'document';
  const scope = sanitizeFileSegment(params.scope, 36);
  const dateStamp = sanitizeFileSegment(params.dateStamp || getIsoDateStamp(), 16);
  const ext = sanitizeExtension(params.ext);

  const segments = [prefix, category, scope, dateStamp].filter(Boolean);
  return `${segments.join('-')}.${ext}`;
}

/**
 * Strips path separators, quotes, CR/LF, and control characters so a filename
 * is always safe inside an HTTP Content-Disposition header.
 */
export function sanitizeHeaderFileName(filename: string, fallback = 'amanah-document'): string {
  const base = String(filename || '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .split(/[\\/]/)
    .pop() || '';
  const cleaned = base.replace(/["'<>|:*?;]/g, '-').trim();
  const safe = cleaned || fallback;
  return safe.slice(0, 140);
}

export function buildContentDispositionHeader(
  disposition: 'inline' | 'attachment',
  filename: string
): string {
  const safeName = sanitizeHeaderFileName(filename);
  const encoded = encodeURIComponent(safeName).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `${disposition}; filename="${safeName}"; filename*=UTF-8''${encoded}`;
}
