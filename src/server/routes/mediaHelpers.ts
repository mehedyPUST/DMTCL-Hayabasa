import {
  decryptSensitiveObject,
  deleteImageKitFile,
  fs,
  getImageKitConfig,
  isImageKitUrl,
  os,
  path,
  type DatabaseState,
  type ProfileChangePayload,
  type UserRegistrationDetails,
} from './shared.ts';

export const UPLOADS_DIR = process.env.VERCEL
  ? path.join(os.tmpdir(), 'amanah-data', 'uploads')
  : path.resolve(process.cwd(), 'data', 'uploads');

export const ALLOWED_LOCAL_UPLOAD_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

export function normalizeMediaUrlKey(raw?: string | null): string {
  const val = String(raw || '').trim();
  if (!val) return '';
  if (val.startsWith('/api/uploads/')) return val.split('?')[0];
  try {
    const parsed = new URL(val);
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return val.split('?')[0];
  }
}

export function collectRegistrationMediaUrls(
  reg?: Partial<UserRegistrationDetails> | null,
  extraPhotoUrl?: string
): string[] {
  const urls: string[] = [];
  const push = (val?: string | null) => {
    const trimmed = String(val || '').trim();
    if (trimmed) urls.push(trimmed);
  };
  push(extraPhotoUrl);
  if (reg) {
    push(reg.photoUrl);
    push(reg.nidFrontUrl);
    push(reg.nidBackUrl);
    push(reg.signatureUrl);
    push(reg.agreementPhotoUrl);
    if (Array.isArray(reg.nominees)) {
      for (const n of reg.nominees) {
        push(n?.photoUrl);
        push(n?.identityFrontUrl);
        push(n?.identityBackUrl);
      }
    }
  }
  return Array.from(new Set(urls));
}

export function collectProfileChangeMediaUrls(ch?: ProfileChangePayload | null): string[] {
  if (!ch) return [];
  const urls: string[] = [];
  const push = (val?: string | null) => {
    const trimmed = String(val || '').trim();
    if (trimmed) urls.push(trimmed);
  };
  push(ch.photoUrl);
  push(ch.nidFrontUrl);
  push(ch.nidBackUrl);
  push(ch.signatureUrl);
  if (Array.isArray(ch.nominees)) {
    for (const n of ch.nominees) {
      push(n?.photoUrl);
      push(n?.identityFrontUrl);
      push(n?.identityBackUrl);
    }
  }
  return Array.from(new Set(urls));
}

export function collectVaultMediaUrls(state: DatabaseState): {
  rawUrls: string[];
  normalizedKeys: Set<string>;
} {
  const rawSet = new Set<string>();
  const keySet = new Set<string>();
  const add = (val?: string | null) => {
    const trimmed = String(val || '').trim();
    if (!trimmed) return;
    rawSet.add(trimmed);
    const key = normalizeMediaUrlKey(trimmed);
    if (key) keySet.add(key);
  };

  add(state.fundConfig?.constitutionPdfUrl);

  for (const u of state.users || []) {
    add(u.photoUrl);
    if (u.encryptedRegistrationDetails) {
      try {
        const reg = decryptSensitiveObject<UserRegistrationDetails>(u.encryptedRegistrationDetails);
        for (const url of collectRegistrationMediaUrls(reg)) {
          add(url);
        }
      } catch {
        // skip corrupted envelope
      }
    }
  }

  for (const reqItem of state.profileChangeRequests || []) {
    if (reqItem.status === 'pending') {
      for (const url of collectProfileChangeMediaUrls(reqItem.requestedChanges)) {
        add(url);
      }
    }
  }

  for (const c of state.contributions || []) {
    add(c.receiptPhotoUrl);
  }

  for (const l of state.loans || []) {
    add(l.accountsDisbursement?.receiptPhotoUrl);
    for (const inst of l.installments || []) {
      add(inst.receiptPhotoUrl);
    }
  }

  for (const m of state.meetings || []) {
    add(m.agendaPdfUrl);
  }

  return { rawUrls: Array.from(rawSet), normalizedKeys: keySet };
}

export function summarizeVaultMediaUrls(state: DatabaseState, configuredEndpoint?: string) {
  const { rawUrls } = collectVaultMediaUrls(state);
  let imagekitCount = 0;
  let localVaultCount = 0;
  let imgbbCount = 0;

  for (const url of rawUrls) {
    if (url.startsWith('/api/uploads/')) {
      localVaultCount += 1;
    } else if (isImageKitUrl(url, configuredEndpoint)) {
      imagekitCount += 1;
    } else if (url.includes('ibb.co')) {
      imgbbCount += 1;
    }
  }

  return {
    totalReferences: rawUrls.length,
    imagekitCount,
    localVaultCount,
    imgbbCount,
  };
}

export async function cleanupOrphanedMediaAssets(
  candidates: Array<{ url?: string | null; fileId?: string | null }>,
  latestState: DatabaseState
): Promise<void> {
  if (candidates.length === 0) return;
  const { normalizedKeys } = collectVaultMediaUrls(latestState);
  const cfg = getImageKitConfig();

  const seen = new Set<string>();
  const tasks: Array<Promise<unknown>> = [];

  for (const item of candidates) {
    const rawUrl = String(item.url || '').trim();
    const rawFileId = String(item.fileId || '').trim();
    if (!rawUrl && !rawFileId) continue;

    const key = normalizeMediaUrlKey(rawUrl);
    if (key && normalizedKeys.has(key)) continue;

    const dedupeKey = `${rawFileId}|${key}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    if (rawUrl.startsWith('/api/uploads/')) {
      const safeName = path.basename(rawUrl);
      if (safeName && /^[a-zA-Z0-9._-]+$/.test(safeName)) {
        const uploadsRoot = path.resolve(UPLOADS_DIR);
        const filePath = path.resolve(uploadsRoot, safeName);
        if (filePath.startsWith(uploadsRoot + path.sep) && fs.existsSync(filePath)) {
          try {
            fs.unlinkSync(filePath);
          } catch {
            // ignore local disk cleanup failure
          }
        }
      }
      continue;
    }

    if (cfg && (rawFileId || isImageKitUrl(rawUrl, cfg.urlEndpoint))) {
      tasks.push(
        deleteImageKitFile({
          fileId: rawFileId || undefined,
          url: rawUrl || undefined,
          config: cfg,
        }).catch((err) => {
          console.warn('[ImageKit] Best-effort media cleanup failed:', err);
        })
      );
    }
  }

  if (tasks.length > 0) {
    await Promise.allSettled(tasks);
  }
}
