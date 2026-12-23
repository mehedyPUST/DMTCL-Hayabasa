import crypto from 'node:crypto';
import type { UploadDocumentCategory } from '../types/cooperative.ts';

export interface ImageKitConfig {
  privateKey: string;
  publicKey?: string;
  urlEndpoint?: string;
  folder: string;
}

export interface ImageKitEnvDiagnostics {
  hasPrivateKey: boolean;
  hasPublicKey: boolean;
  hasUrlEndpoint: boolean;
  partialConfig: boolean;
  urlEndpoint: string | null;
  folder: string;
}

export interface ImageKitUploadResult {
  fileId: string;
  filePath: string;
  url: string;
  provider: 'imagekit';
  contentType: string;
}

export interface ImageKitMediaFile {
  fileId: string;
  name: string;
  filePath: string;
  url: string;
  size?: number;
  mime?: string;
  fileType?: string;
  createdAt?: string;
  updatedAt?: string;
}

export type ImageKitHealthState =
  | 'connected'
  | 'auth_failed'
  | 'partial_config'
  | 'unconfigured'
  | 'unreachable';

export interface ImageKitHealthCheckResult {
  status: ImageKitHealthState;
  error?: string;
  endpointMismatch?: boolean;
  detectedEndpointOrigin?: string;
  checkedAt: string;
}

export interface ImageKitDirectUploadAuth {
  token: string;
  expire: number;
  signature: string;
  publicKey: string;
  urlEndpoint?: string;
  folder: string;
  fileName: string;
  uploadUrl: string;
}

const MIME_TO_EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const CATEGORY_DEFAULT_SLUG: Record<UploadDocumentCategory, string> = {
  'cooperative-constitution': 'cooperative-constitution',
  'member-kyc-photo': 'member-kyc-photo',
  'member-nid-front': 'member-nid-front',
  'member-nid-back': 'member-nid-back',
  'member-signature': 'member-signature',
  'member-signed-agreement': 'member-signed-agreement',
  'nominee-kyc-photo': 'nominee-kyc-photo',
  'nominee-identity-front': 'nominee-identity-front',
  'nominee-identity-back': 'nominee-identity-back',
  'saving-receipt': 'saving-receipt',
  'qard-hasan-repayment-slip': 'qard-hasan-repayment-slip',
  'meeting-agenda': 'meeting-agenda',
  document: 'cooperative-document',
};

const CATEGORY_SUBFOLDER: Record<UploadDocumentCategory, string> = {
  'cooperative-constitution': 'governance',
  'member-kyc-photo': 'kyc',
  'member-nid-front': 'kyc',
  'member-nid-back': 'kyc',
  'member-signature': 'kyc',
  'member-signed-agreement': 'kyc',
  'nominee-kyc-photo': 'kyc',
  'nominee-identity-front': 'kyc',
  'nominee-identity-back': 'kyc',
  'saving-receipt': 'receipts',
  'qard-hasan-repayment-slip': 'receipts',
  'meeting-agenda': 'meetings',
  document: 'documents',
};

export const IDENTITY_DOC_CATEGORIES = new Set<UploadDocumentCategory>([
  'member-nid-front',
  'member-nid-back',
  'nominee-identity-front',
  'nominee-identity-back',
]);

export const MAX_IDENTITY_DOC_BYTES = 2 * 1024 * 1024;

function stripWrappingQuotes(raw?: string): string {
  const trimmed = String(raw || '').trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function normalizeImageKitUrlEndpoint(raw?: string): string | undefined {
  const cleaned = stripWrappingQuotes(raw);
  if (!cleaned) return undefined;
  const candidate = /^https?:\/\//i.test(cleaned)
    ? cleaned
    : cleaned.startsWith('//')
      ? `https:${cleaned}`
      : `https://${cleaned}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return undefined;
    }
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      return undefined;
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return undefined;
  }
}

function hasValidRasterSignature(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 6) return false;
  if (mimeType === 'image/png') {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  if (mimeType === 'image/gif') {
    const header = buffer.subarray(0, 6).toString('ascii');
    return header === 'GIF87a' || header === 'GIF89a';
  }
  return false;
}

let warnedPartialImageKitConfig = false;

export function normalizeImageKitFolder(rawFolder?: string): string {
  const cleaned = stripWrappingQuotes(rawFolder || '/jiran')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\/+|\/+$/g, '');
  return cleaned ? `/${cleaned}` : '/jiran';
}

export function buildImageKitTargetFolder(
  baseFolder: string,
  category?: UploadDocumentCategory,
  ownerSubject?: string
): string {
  const root = normalizeImageKitFolder(baseFolder);
  if (!category) return root;
  const sub = CATEGORY_SUBFOLDER[category] || 'documents';
  if (sub === 'kyc' && ownerSubject) {
    const ownerSlug = slugifySemanticSegment(ownerSubject, 48);
    if (ownerSlug) {
      return `${root}/kyc/${ownerSlug}`;
    }
  }
  return `${root}/${sub}`;
}

export function slugifySemanticSegment(value?: string, maxLength = 42): string {
  if (!value) return '';
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, maxLength)
    .replace(/-$/g, '');
}

export function buildSemanticFileName(params: {
  category?: UploadDocumentCategory;
  subject?: string;
  rawName?: string;
  ext: string;
  isPdf: boolean;
  dateStr?: string;
  uniqueSuffix?: string;
}): string {
  const categorySlug = params.category
    ? CATEGORY_DEFAULT_SLUG[params.category]
    : slugifySemanticSegment(params.rawName, 36) ||
      (params.isPdf ? 'cooperative-document' : 'cooperative-photo');

  const subjectSlug = slugifySemanticSegment(params.subject, 36);
  const dateToken = params.dateStr || new Date().toISOString().slice(0, 10);
  const suffix = params.uniqueSuffix || crypto.randomBytes(3).toString('hex');

  const parts = [categorySlug, subjectSlug, dateToken, suffix].filter(Boolean);
  return `${parts.join('-')}.${params.ext}`;
}

export function getImageKitEnvDiagnostics(
  env: NodeJS.ProcessEnv = process.env
): ImageKitEnvDiagnostics {
  const privateKey = stripWrappingQuotes(env.IMAGEKIT_PRIVATE_KEY);
  const publicKey = stripWrappingQuotes(env.IMAGEKIT_PUBLIC_KEY);
  const urlEndpoint = normalizeImageKitUrlEndpoint(env.IMAGEKIT_URL_ENDPOINT);
  const rawEndpointSet = Boolean(stripWrappingQuotes(env.IMAGEKIT_URL_ENDPOINT));
  const folder = normalizeImageKitFolder(env.IMAGEKIT_FOLDER);

  return {
    hasPrivateKey: Boolean(privateKey),
    hasPublicKey: Boolean(publicKey),
    hasUrlEndpoint: Boolean(urlEndpoint || rawEndpointSet),
    partialConfig: !privateKey && Boolean(publicKey || rawEndpointSet),
    urlEndpoint: urlEndpoint || null,
    folder,
  };
}

export function getImageKitConfig(
  env: NodeJS.ProcessEnv = process.env
): ImageKitConfig | null {
  const privateKey = stripWrappingQuotes(env.IMAGEKIT_PRIVATE_KEY);
  const publicKey = stripWrappingQuotes(env.IMAGEKIT_PUBLIC_KEY);
  const urlEndpoint = normalizeImageKitUrlEndpoint(env.IMAGEKIT_URL_ENDPOINT);
  const folder = normalizeImageKitFolder(env.IMAGEKIT_FOLDER);

  if (privateKey) {
    return {
      privateKey,
      publicKey: publicKey || undefined,
      urlEndpoint,
      folder,
    };
  }

  if ((publicKey || stripWrappingQuotes(env.IMAGEKIT_URL_ENDPOINT)) && !warnedPartialImageKitConfig) {
    warnedPartialImageKitConfig = true;
    console.warn(
      '[ImageKit] Partial ImageKit.io settings detected. Set IMAGEKIT_PRIVATE_KEY to enable server-side ImageKit.io uploads.'
    );
  }

  return null;
}

export function buildImageKitAuthHeader(privateKey: string): string {
  return `Basic ${Buffer.from(`${privateKey}:`, 'utf8').toString('base64')}`;
}

export function isImageKitUrl(rawUrl?: string | null, configuredEndpoint?: string): boolean {
  const val = String(rawUrl || '').trim();
  if (!val) return false;
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    if (host === 'ik.imagekit.io' || host.endsWith('.imagekit.io')) {
      return true;
    }
    if (configuredEndpoint) {
      const ep = new URL(configuredEndpoint);
      if (parsed.origin.toLowerCase() === ep.origin.toLowerCase()) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

export function extractImageKitFileName(rawUrl?: string | null): string | null {
  const val = String(rawUrl || '').trim();
  if (!val) return null;
  try {
    const parsed = new URL(val);
    const segments = parsed.pathname.split('/').filter(Boolean);
    const last = segments[segments.length - 1];
    return last ? decodeURIComponent(last) : null;
  } catch {
    return null;
  }
}

export function createImageKitClientUploadAuth(params: {
  category?: UploadDocumentCategory;
  subject?: string;
  folderOwner?: string;
  rawName?: string;
  ext: string;
  isPdf: boolean;
  config?: ImageKitConfig | null;
  ttlSeconds?: number;
}): ImageKitDirectUploadAuth {
  const cfg = params.config ?? getImageKitConfig();
  if (!cfg || !cfg.privateKey || !cfg.publicKey) {
    throw new Error(
      'IMAGEKIT_PRIVATE_KEY and IMAGEKIT_PUBLIC_KEY are required for direct ImageKit.io uploads.'
    );
  }

  const token = crypto.randomUUID();
  const ttl = Math.max(60, Math.min(3500, params.ttlSeconds ?? 600));
  const expire = Math.floor(Date.now() / 1000) + ttl;
  const signature = crypto
    .createHmac('sha1', cfg.privateKey)
    .update(`${token}${expire}`)
    .digest('hex');

  const folder = buildImageKitTargetFolder(
    cfg.folder,
    params.category,
    params.folderOwner ?? params.subject
  );
  const fileName = buildSemanticFileName({
    category: params.category,
    subject: params.subject?.slice(0, 80),
    rawName: params.rawName,
    ext: params.ext,
    isPdf: params.isPdf,
  });

  return {
    token,
    expire,
    signature,
    publicKey: cfg.publicKey,
    urlEndpoint: cfg.urlEndpoint,
    folder,
    fileName,
    uploadUrl: 'https://upload.imagekit.io/api/v1/files/upload',
  };
}

export async function uploadToImageKit(params: {
  fileName: string;
  base64Payload: string;
  mimeType: string;
  category?: UploadDocumentCategory;
  folderOwner?: string;
  config?: ImageKitConfig;
  fetchImpl?: typeof fetch;
}): Promise<ImageKitUploadResult> {
  const cfg = params.config || getImageKitConfig();
  if (!cfg) {
    throw new Error('IMAGEKIT_PRIVATE_KEY is not configured in the server environment.');
  }

  const targetFolder = buildImageKitTargetFolder(cfg.folder, params.category, params.folderOwner);

  const form = new FormData();
  form.set('file', `data:${params.mimeType};base64,${params.base64Payload}`);
  form.set('fileName', params.fileName);
  form.set('folder', targetFolder);
  form.set('useUniqueFileName', 'false');

  const fetcher = params.fetchImpl || fetch;
  const res = await fetcher('https://upload.imagekit.io/api/v1/files/upload', {
    method: 'POST',
    headers: {
      Authorization: buildImageKitAuthHeader(cfg.privateKey),
    },
    body: form,
    signal: AbortSignal.timeout(20_000),
  });

  const payload = (await res.json().catch(() => ({}))) as {
    fileId?: string;
    filePath?: string;
    url?: string;
    message?: string;
  };

  if (!res.ok || !payload.url) {
    throw new Error(
      `ImageKit.io upload failed (${res.status}): ${payload.message || res.statusText || 'Unknown error'}`
    );
  }

  return {
    fileId: payload.fileId || '',
    filePath: payload.filePath || `${targetFolder}/${params.fileName}`,
    url: payload.url,
    provider: 'imagekit',
    contentType: params.mimeType,
  };
}

export async function checkImageKitHealth(params?: {
  config?: ImageKitConfig | null;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}): Promise<ImageKitHealthCheckResult> {
  const env = params?.env ?? process.env;
  const diag = getImageKitEnvDiagnostics(env);
  const cfg = params?.config !== undefined ? params.config : getImageKitConfig(env);
  const checkedAt = new Date().toISOString();

  if (!cfg) {
    return {
      status: diag.partialConfig ? 'partial_config' : 'unconfigured',
      error: diag.partialConfig
        ? 'IMAGEKIT_PRIVATE_KEY is missing while public key or URL endpoint is set.'
        : undefined,
      checkedAt,
    };
  }

  const fetcher = params?.fetchImpl || fetch;
  try {
    const res = await fetcher('https://api.imagekit.io/v1/files?limit=1', {
      method: 'GET',
      headers: {
        Authorization: buildImageKitAuthHeader(cfg.privateKey),
      },
      signal: AbortSignal.timeout(6_000),
    });

    if (res.status === 401 || res.status === 403) {
      return {
        status: 'auth_failed',
        error: `ImageKit authentication rejected (${res.status}). Check IMAGEKIT_PRIVATE_KEY.`,
        checkedAt,
      };
    }

    if (!res.ok) {
      return {
        status: 'unreachable',
        error: `ImageKit API returned HTTP ${res.status}`,
        checkedAt,
      };
    }

    const items = (await res.json().catch(() => [])) as Array<{ url?: string }>;
    let endpointMismatch = false;
    let detectedEndpointOrigin: string | undefined;

    if (Array.isArray(items) && items.length > 0 && items[0]?.url) {
      try {
        const sampleParsed = new URL(items[0].url);
        const sampleAccount = sampleParsed.pathname.split('/').filter(Boolean)[0] || '';
        detectedEndpointOrigin =
          sampleParsed.hostname.toLowerCase() === 'ik.imagekit.io' && sampleAccount
            ? `${sampleParsed.origin}/${sampleAccount}`
            : sampleParsed.origin;
        if (cfg.urlEndpoint) {
          const epParsed = new URL(cfg.urlEndpoint);
          const epHost = epParsed.hostname.toLowerCase();
          const sampleHost = sampleParsed.hostname.toLowerCase();
          if (epHost === 'ik.imagekit.io' && sampleHost === 'ik.imagekit.io') {
            const epAccount = epParsed.pathname.split('/').filter(Boolean)[0] || '';
            if (epAccount && sampleAccount && epAccount !== sampleAccount) {
              endpointMismatch = true;
            }
          } else if (epHost === 'ik.imagekit.io' && sampleHost !== 'ik.imagekit.io') {
            endpointMismatch = true;
          }
        }
      } catch {
        // ignore URL parse issues on sample
      }
    }

    return {
      status: 'connected',
      endpointMismatch: endpointMismatch || undefined,
      detectedEndpointOrigin,
      checkedAt,
    };
  } catch (err) {
    return {
      status: 'unreachable',
      error: err instanceof Error ? err.message : 'Unable to reach ImageKit.io API.',
      checkedAt,
    };
  }
}

export async function listImageKitFilesInFolder(params?: {
  folder?: string;
  maxFiles?: number;
  config?: ImageKitConfig | null;
  fetchImpl?: typeof fetch;
}): Promise<ImageKitMediaFile[]> {
  const cfg = params?.config !== undefined ? params.config : getImageKitConfig();
  if (!cfg) return [];

  const rootFolder = normalizeImageKitFolder(params?.folder || cfg.folder);
  const maxFiles = Math.max(1, Math.min(1000, params?.maxFiles ?? 500));
  const fetcher = params?.fetchImpl || fetch;
  const collected: ImageKitMediaFile[] = [];
  const queue: Array<{ path: string; depth: number }> = [{ path: rootFolder, depth: 0 }];
  const visited = new Set<string>([rootFolder.toLowerCase()]);
  const pageLimit = 100;
  const maxDepth = 4;

  while (queue.length > 0 && collected.length < maxFiles) {
    const current = queue.shift()!;
    let skip = 0;

    while (collected.length < maxFiles) {
      const query = new URLSearchParams({
        path: current.path,
        limit: String(Math.min(pageLimit, maxFiles - collected.length)),
        skip: String(skip),
        fileType: 'all',
      });

      const res = await fetcher(`https://api.imagekit.io/v1/files?${query.toString()}`, {
        method: 'GET',
        headers: {
          Authorization: buildImageKitAuthHeader(cfg.privateKey),
        },
        signal: AbortSignal.timeout(12_000),
      });

      if (!res.ok) {
        throw new Error(`Failed to list ImageKit.io files (${res.status}).`);
      }

      const batch = (await res.json().catch(() => [])) as Array<
        ImageKitMediaFile & { type?: string; folderPath?: string }
      >;
      if (!Array.isArray(batch) || batch.length === 0) break;

      for (const entry of batch) {
        if (!entry) continue;
        if (entry.type === 'folder' && entry.folderPath && current.depth < maxDepth) {
          const childPath = normalizeImageKitFolder(entry.folderPath);
          const childKey = childPath.toLowerCase();
          if (!visited.has(childKey)) {
            visited.add(childKey);
            queue.push({ path: childPath, depth: current.depth + 1 });
          }
          continue;
        }
        if (entry.fileId && entry.url) {
          collected.push(entry);
        }
      }

      if (batch.length < pageLimit) break;
      skip += batch.length;
    }
  }

  return collected;
}

export async function findImageKitFileByUrl(params: {
  url: string;
  config?: ImageKitConfig | null;
  fetchImpl?: typeof fetch;
}): Promise<ImageKitMediaFile | null> {
  const cfg = params.config !== undefined ? params.config : getImageKitConfig();
  if (!cfg || !isImageKitUrl(params.url, cfg.urlEndpoint)) return null;

  const fileName = extractImageKitFileName(params.url);
  if (!fileName || /["\\]/.test(fileName)) return null;

  const fetcher = params.fetchImpl || fetch;
  const query = new URLSearchParams({
    searchQuery: `name = "${fileName}"`,
    limit: '20',
  });

  try {
    const res = await fetcher(`https://api.imagekit.io/v1/files?${query.toString()}`, {
      method: 'GET',
      headers: {
        Authorization: buildImageKitAuthHeader(cfg.privateKey),
      },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return null;

    const candidates = (await res.json().catch(() => [])) as ImageKitMediaFile[];
    if (!Array.isArray(candidates) || candidates.length === 0) return null;

    const cleanTarget = params.url.split('?')[0].toLowerCase();
    return (
      candidates.find((item) => String(item.url || '').split('?')[0].toLowerCase() === cleanTarget) ||
      candidates.find((item) => item.filePath && cleanTarget.endsWith(item.filePath.toLowerCase())) ||
      (candidates.length === 1 && candidates[0].name === fileName ? candidates[0] : null)
    );
  } catch {
    return null;
  }
}

export async function deleteImageKitFile(params: {
  fileId?: string;
  url?: string;
  config?: ImageKitConfig | null;
  fetchImpl?: typeof fetch;
}): Promise<{ deleted: boolean; fileId?: string; reason?: string }> {
  const cfg = params.config !== undefined ? params.config : getImageKitConfig();
  if (!cfg) return { deleted: false, reason: 'unconfigured' };

  const fetcher = params.fetchImpl || fetch;
  let targetFileId = params.fileId?.trim() || '';

  if (!targetFileId && params.url) {
    if (!isImageKitUrl(params.url, cfg.urlEndpoint)) {
      return { deleted: false, reason: 'not_imagekit_url' };
    }
    const found = await findImageKitFileByUrl({
      url: params.url,
      config: cfg,
      fetchImpl: fetcher,
    });
    targetFileId = found?.fileId || '';
  }

  if (!targetFileId) {
    return { deleted: false, reason: 'not_found' };
  }

  try {
    const res = await fetcher(
      `https://api.imagekit.io/v1/files/${encodeURIComponent(targetFileId)}`,
      {
        method: 'DELETE',
        headers: {
          Authorization: buildImageKitAuthHeader(cfg.privateKey),
        },
        signal: AbortSignal.timeout(10_000),
      }
    );
    if (res.ok || res.status === 204 || res.status === 404) {
      return { deleted: res.status !== 404, fileId: targetFileId };
    }
    return {
      deleted: false,
      fileId: targetFileId,
      reason: `http_${res.status}`,
    };
  } catch (err) {
    return {
      deleted: false,
      fileId: targetFileId,
      reason: err instanceof Error ? err.message : 'delete_failed',
    };
  }
}

export async function deleteImageKitFilesBatch(
  fileIds: string[],
  config?: ImageKitConfig | null,
  fetchImpl?: typeof fetch
): Promise<{ deletedCount: number; failedCount: number }> {
  const cfg = config !== undefined ? config : getImageKitConfig();
  const uniqueIds = Array.from(new Set(fileIds.map((id) => id.trim()).filter(Boolean)));
  if (!cfg || uniqueIds.length === 0) {
    return { deletedCount: 0, failedCount: 0 };
  }

  const fetcher = fetchImpl || fetch;
  let deletedCount = 0;
  let failedCount = 0;

  for (let i = 0; i < uniqueIds.length; i += 100) {
    const chunk = uniqueIds.slice(i, i + 100);
    try {
      const res = await fetcher('https://api.imagekit.io/v1/files/batch/deleteByFileIds', {
        method: 'POST',
        headers: {
          Authorization: buildImageKitAuthHeader(cfg.privateKey),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ fileIds: chunk }),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) {
        const body = (await res.json().catch(() => ({}))) as {
          successfullyDeletedFileIds?: string[];
        };
        const count = Array.isArray(body.successfullyDeletedFileIds)
          ? body.successfullyDeletedFileIds.length
          : chunk.length;
        deletedCount += count;
        failedCount += Math.max(0, chunk.length - count);
      } else {
        failedCount += chunk.length;
      }
    } catch {
      failedCount += chunk.length;
    }
  }

  return { deletedCount, failedCount };
}

export function validateAndDecodeUpload(params: {
  rawData: string;
  rawName?: string;
  category?: UploadDocumentCategory;
  subject?: string;
  fallbackMimeType?: string;
}): {
  buffer: Buffer;
  base64Payload: string;
  mimeType: string;
  ext: string;
  filename: string;
  isPdf: boolean;
  category: UploadDocumentCategory;
} {
  const trimmed = params.rawData.trim();
  if (!trimmed) {
    throw new Error('File payload is required.');
  }

  const inferMimeFromName = (name?: string): string | undefined => {
    const lower = String(name || '').trim().toLowerCase();
    if (lower.endsWith('.pdf')) return 'application/pdf';
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.gif')) return 'image/gif';
    return undefined;
  };

  let mimeType = (params.fallbackMimeType || inferMimeFromName(params.rawName) || 'image/jpeg').toLowerCase();
  if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
  let base64Payload = trimmed;

  const dataUrlMatch = trimmed.match(
    /^data:(application\/pdf|image\/(?:png|jpeg|jpg|webp|gif));base64,(.+)$/i
  );
  const genericDataUrlMatch = !dataUrlMatch
    ? trimmed.match(/^data:(application\/octet-stream)?;base64,(.+)$/i)
    : null;

  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1].toLowerCase();
    if (mimeType === 'image/jpg') mimeType = 'image/jpeg';
    base64Payload = dataUrlMatch[2];
  } else if (genericDataUrlMatch) {
    const inferred =
      (params.fallbackMimeType && MIME_TO_EXT[params.fallbackMimeType.toLowerCase()]
        ? params.fallbackMimeType.toLowerCase()
        : undefined) || inferMimeFromName(params.rawName);
    if (!inferred) {
      throw new Error('Only PDF documents and PNG/JPG/WEBP/GIF images are allowed.');
    }
    mimeType = inferred === 'image/jpg' ? 'image/jpeg' : inferred;
    base64Payload = genericDataUrlMatch[2];
  } else if (trimmed.startsWith('data:')) {
    throw new Error('Only PDF documents and PNG/JPG/WEBP/GIF images are allowed.');
  }

  const ext = MIME_TO_EXT[mimeType];
  if (!ext) {
    throw new Error('Only PDF documents and PNG/JPG/WEBP/GIF images are allowed.');
  }

  const category: UploadDocumentCategory =
    params.category && CATEGORY_DEFAULT_SLUG[params.category] ? params.category : 'document';
  const isIdentityDoc = IDENTITY_DOC_CATEGORIES.has(category);

  const buffer = Buffer.from(base64Payload, 'base64');
  const maxBytes = isIdentityDoc ? MAX_IDENTITY_DOC_BYTES : 10 * 1024 * 1024;
  if (buffer.length === 0 || buffer.length > maxBytes) {
    throw new Error(
      isIdentityDoc
        ? 'Identity document image must be valid and must not exceed 2 MB.'
        : 'Uploaded file must be a valid PDF or photo under 10 MB.'
    );
  }

  if (
    isIdentityDoc &&
    mimeType !== 'image/png' &&
    mimeType !== 'image/jpeg' &&
    mimeType !== 'image/webp'
  ) {
    throw new Error('Identity documents must be uploaded as PNG, JPG, or WEBP images (max 2 MB).');
  }

  const isPdf = mimeType === 'application/pdf';
  if (isPdf) {
    const headerSlice = buffer.subarray(0, 1024).toString('latin1');
    if (!headerSlice.includes('%PDF-')) {
      throw new Error('Invalid PDF file signature. Please upload a genuine PDF document.');
    }
  } else {
    if (!hasValidRasterSignature(buffer, mimeType)) {
      throw new Error(
        'Invalid image file signature. Please upload a genuine PNG, JPG, WEBP, or GIF image.'
      );
    }
  }

  const filename = buildSemanticFileName({
    category: params.category,
    subject: params.subject?.slice(0, 80),
    rawName: params.rawName,
    ext,
    isPdf,
  });

  return {
    buffer,
    base64Payload,
    mimeType,
    ext,
    filename,
    isPdf,
    category,
  };
}
