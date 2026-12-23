import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isSafeUploadedUrl } from '../src/server/cooperativeService.ts';
import {
  buildImageKitAuthHeader,
  buildImageKitTargetFolder,
  checkImageKitHealth,
  createImageKitClientUploadAuth,
  deleteImageKitFile,
  deleteImageKitFilesBatch,
  extractImageKitFileName,
  getImageKitConfig,
  getImageKitEnvDiagnostics,
  isImageKitUrl,
  listImageKitFilesInFolder,
  normalizeImageKitUrlEndpoint,
} from '../src/server/mediaStorageService.ts';

describe('ImageKit.io configuration, health, lifecycle & SSRF safeguards', () => {
  it('strips wrapping quotes, normalizes URL endpoints, and flags partial config', () => {
    const cfg = getImageKitConfig({
      NODE_ENV: 'test',
      IMAGEKIT_PRIVATE_KEY: ' "private_abc_123" ',
      IMAGEKIT_PUBLIC_KEY: " 'public_xyz_789' ",
      IMAGEKIT_URL_ENDPOINT: '"ik.imagekit.io/jirancoop/"',
      IMAGEKIT_FOLDER: ' "/jiran-vault/" ',
    });

    expect(cfg).toEqual({
      privateKey: 'private_abc_123',
      publicKey: 'public_xyz_789',
      urlEndpoint: 'https://ik.imagekit.io/jirancoop',
      folder: '/jiran-vault',
    });

    expect(normalizeImageKitUrlEndpoint('http://localhost:3000/ik')).toBeUndefined();
    expect(normalizeImageKitUrlEndpoint('https://cdn.example.com/media///')).toBe(
      'https://cdn.example.com/media'
    );

    const partial = getImageKitEnvDiagnostics({
      NODE_ENV: 'test',
      IMAGEKIT_PUBLIC_KEY: 'public_only',
      IMAGEKIT_URL_ENDPOINT: 'https://ik.imagekit.io/jirancoop',
    });
    expect(partial.partialConfig).toBe(true);
    expect(partial.hasPrivateKey).toBe(false);
    expect(getImageKitConfig({ NODE_ENV: 'test', IMAGEKIT_PUBLIC_KEY: 'public_only' })).toBeNull();
  });

  it('creates valid HMAC-SHA1 direct upload auth payloads for client-side large uploads', () => {
    const cfg = {
      privateKey: 'private_secret_for_hmac',
      publicKey: 'public_key_for_client',
      urlEndpoint: 'https://ik.imagekit.io/jirancoop',
      folder: '/jiran',
    };

    const auth = createImageKitClientUploadAuth({
      category: 'cooperative-constitution',
      subject: 'Charter 2027',
      rawName: 'charter.pdf',
      ext: 'pdf',
      isPdf: true,
      config: cfg,
      ttlSeconds: 300,
    });

    expect(auth.publicKey).toBe('public_key_for_client');
    expect(auth.folder).toBe('/jiran/governance');
    expect(auth.fileName).toMatch(/^cooperative-constitution-charter-2027-\d{4}-\d{2}-\d{2}-[a-f0-9]+\.pdf$/);
    expect(auth.uploadUrl).toBe('https://upload.imagekit.io/api/v1/files/upload');

    const expectedSig = crypto
      .createHmac('sha1', cfg.privateKey)
      .update(`${auth.token}${auth.expire}`)
      .digest('hex');
    expect(auth.signature).toBe(expectedSig);

    expect(() =>
      createImageKitClientUploadAuth({
        category: 'member-kyc-photo',
        ext: 'jpg',
        isPdf: false,
        config: { privateKey: 'private_only', folder: '/jiran' },
      })
    ).toThrow(/IMAGEKIT_PUBLIC_KEY/);
  });

  it('checks ImageKit health for connected, auth_failed, endpointMismatch, and partial states', async () => {
    const cfg = {
      privateKey: 'private_test_1',
      publicKey: 'public_test_1',
      urlEndpoint: 'https://ik.imagekit.io/expectedacct',
      folder: '/jiran',
    };

    const mismatchHealth = await checkImageKitHealth({
      config: cfg,
      env: {
        NODE_ENV: 'test',
        IMAGEKIT_PRIVATE_KEY: cfg.privateKey,
        IMAGEKIT_PUBLIC_KEY: cfg.publicKey,
        IMAGEKIT_URL_ENDPOINT: cfg.urlEndpoint,
      },
      fetchImpl: async (input, init) => {
        expect(String(input)).toBe('https://api.imagekit.io/v1/files?limit=1');
        expect((init?.headers as Record<string, string>)?.Authorization).toBe(
          buildImageKitAuthHeader(cfg.privateKey)
        );
        return new Response(
          JSON.stringify([
            { url: 'https://ik.imagekit.io/otheracct/jiran/kyc/sample.jpg' },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });
    expect(mismatchHealth.status).toBe('connected');
    expect(mismatchHealth.endpointMismatch).toBe(true);
    expect(mismatchHealth.detectedEndpointOrigin).toBe('https://ik.imagekit.io/otheracct');

    const authFailed = await checkImageKitHealth({
      config: cfg,
      env: {
        NODE_ENV: 'test',
        IMAGEKIT_PRIVATE_KEY: cfg.privateKey,
      },
      fetchImpl: async () => new Response(JSON.stringify({ message: 'Unauthorized' }), { status: 401 }),
    });
    expect(authFailed.status).toBe('auth_failed');

    const partialHealth = await checkImageKitHealth({
      config: null,
      env: {
        NODE_ENV: 'test',
        IMAGEKIT_PUBLIC_KEY: 'public_only',
      },
    });
    expect(partialHealth.status).toBe('partial_config');
  });

  it('identifies ImageKit URLs and deletes orphaned files by fileId or URL lookup', async () => {
    const cfg = {
      privateKey: 'private_del_1',
      urlEndpoint: 'https://media.jirancoop.org',
      folder: '/jiran',
    };

    expect(isImageKitUrl('https://ik.imagekit.io/demo/jiran/kyc/a.jpg')).toBe(true);
    expect(isImageKitUrl('https://media.jirancoop.org/jiran/kyc/a.pdf', cfg.urlEndpoint)).toBe(true);
    expect(isImageKitUrl('/api/uploads/local-doc.pdf', cfg.urlEndpoint)).toBe(false);
    expect(extractImageKitFileName('https://ik.imagekit.io/demo/jiran/kyc/photo%201.jpg?tr=w-200')).toBe(
      'photo 1.jpg'
    );

    const deletedRequests: Array<{ url: string; method: string }> = [];
    const resByUrl = await deleteImageKitFile({
      url: 'https://ik.imagekit.io/demo/jiran/kyc/old-photo.jpg',
      config: cfg,
      fetchImpl: async (input, init) => {
        const reqUrl = String(input);
        const method = init?.method || 'GET';
        deletedRequests.push({ url: reqUrl, method });
        if (method === 'GET') {
          return new Response(
            JSON.stringify([
              {
                fileId: 'ik_found_99',
                name: 'old-photo.jpg',
                filePath: '/jiran/kyc/old-photo.jpg',
                url: 'https://ik.imagekit.io/demo/jiran/kyc/old-photo.jpg',
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(null, { status: 204 });
      },
    });

    expect(resByUrl).toEqual({ deleted: true, fileId: 'ik_found_99' });
    expect(deletedRequests.map((r) => r.method)).toEqual(['GET', 'DELETE']);
    expect(deletedRequests[1]?.url).toBe('https://api.imagekit.io/v1/files/ik_found_99');

    const batchRes = await deleteImageKitFilesBatch(
      ['f1', 'f2', 'f1'],
      cfg,
      async (_input, init) => {
        const parsed = JSON.parse(String(init?.body || '{}')) as { fileIds: string[] };
        expect(parsed.fileIds).toEqual(['f1', 'f2']);
        return new Response(JSON.stringify({ successfullyDeletedFileIds: ['f1', 'f2'] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    );
    expect(batchRes).toEqual({ deletedCount: 2, failedCount: 0 });
  });

  it('blocks SSRF internal/loopback URLs while permitting ImageKit CDN and local upload paths', () => {
    expect(isSafeUploadedUrl('/api/uploads/member-kyc-photo-123.jpg')).toBe(true);
    expect(isSafeUploadedUrl('https://ik.imagekit.io/jiran/kyc/member-kyc-photo.jpg')).toBe(true);

    expect(isSafeUploadedUrl('http://localhost:3000/secret')).toBe(false);
    expect(isSafeUploadedUrl('http://127.0.0.1:8080/admin')).toBe(false);
    expect(isSafeUploadedUrl('http://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isSafeUploadedUrl('http://10.0.0.5/internal')).toBe(false);
    expect(isSafeUploadedUrl('http://192.168.1.1/router')).toBe(false);
    expect(isSafeUploadedUrl('http://172.16.0.10/service')).toBe(false);
    expect(isSafeUploadedUrl('https://user:pass@ik.imagekit.io/test.jpg')).toBe(false);
    expect(isSafeUploadedUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeUploadedUrl('/api/uploads/../../etc/passwd')).toBe(false);
  });

  it('creates per-user subfolders only under /kyc/ and lists nested KYC folders recursively', async () => {
    expect(buildImageKitTargetFolder('/jiran', 'member-kyc-photo', 'AC001-Rahim Uddin')).toBe(
      '/jiran/kyc/ac001-rahim-uddin'
    );
    expect(buildImageKitTargetFolder('/jiran', 'nominee-identity-front', 'AC001-Rahim Uddin')).toBe(
      '/jiran/kyc/ac001-rahim-uddin'
    );
    expect(buildImageKitTargetFolder('/jiran', 'member-kyc-photo')).toBe('/jiran/kyc');
    expect(buildImageKitTargetFolder('/jiran', 'saving-receipt', 'AC001-Rahim Uddin')).toBe(
      '/jiran/receipts'
    );
    expect(buildImageKitTargetFolder('/jiran', 'meeting-agenda', 'AC001-Rahim Uddin')).toBe(
      '/jiran/meetings'
    );
    expect(buildImageKitTargetFolder('/jiran', 'member-kyc-photo', '../../etc/passwd')).toBe(
      '/jiran/kyc/etc-passwd'
    );

    const auth = createImageKitClientUploadAuth({
      category: 'nominee-kyc-photo',
      subject: 'Fatema',
      folderOwner: 'AC001-Rahim Uddin',
      rawName: 'nominee.jpg',
      ext: 'jpg',
      isPdf: false,
      config: {
        privateKey: 'private_secret',
        publicKey: 'public_key',
        urlEndpoint: 'https://ik.imagekit.io/demo',
        folder: '/jiran',
      },
    });
    expect(auth.folder).toBe('/jiran/kyc/ac001-rahim-uddin');
    expect(auth.fileName).toMatch(/^nominee-kyc-photo-fatema-/);

    const requestedPaths: string[] = [];
    const files = await listImageKitFilesInFolder({
      folder: '/jiran',
      config: { privateKey: 'private_list_1', folder: '/jiran' },
      fetchImpl: async (input) => {
        const parsed = new URL(String(input));
        const p = parsed.searchParams.get('path') || '';
        requestedPaths.push(p);
        if (p === '/jiran') {
          return new Response(
            JSON.stringify([{ type: 'folder', folderPath: '/jiran/kyc' }]),
            { status: 200 }
          );
        }
        if (p === '/jiran/kyc') {
          return new Response(
            JSON.stringify([{ type: 'folder', folderPath: '/jiran/kyc/ac001-rahim-uddin' }]),
            { status: 200 }
          );
        }
        if (p === '/jiran/kyc/ac001-rahim-uddin') {
          return new Response(
            JSON.stringify([
              {
                fileId: 'ik_user_kyc_1',
                name: 'member-kyc-photo-rahim.jpg',
                filePath: '/jiran/kyc/ac001-rahim-uddin/member-kyc-photo-rahim.jpg',
                url: 'https://ik.imagekit.io/demo/jiran/kyc/ac001-rahim-uddin/member-kyc-photo-rahim.jpg',
              },
            ]),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      },
    });

    expect(requestedPaths).toEqual(['/jiran', '/jiran/kyc', '/jiran/kyc/ac001-rahim-uddin']);
    expect(files).toHaveLength(1);
    expect(files[0]?.fileId).toBe('ik_user_kyc_1');
  });
});
