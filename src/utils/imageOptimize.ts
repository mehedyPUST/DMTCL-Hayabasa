export const MAX_IDENTITY_DOC_BYTES = 2 * 1024 * 1024;

export interface ScaledImageDimensions {
  width: number;
  height: number;
}

export interface OptimizedImageResult {
  blob: Blob;
  file: File;
  width: number;
  height: number;
  sizeBytes: number;
  previewUrl: string;
}

export function computeScaledDimensions(
  srcWidth: number,
  srcHeight: number,
  maxDimension: number
): ScaledImageDimensions {
  const safeW = Math.max(1, Math.round(srcWidth));
  const safeH = Math.max(1, Math.round(srcHeight));
  const safeMax = Math.max(64, Math.round(maxDimension));
  const longest = Math.max(safeW, safeH);
  if (longest <= safeMax) {
    return { width: safeW, height: safeH };
  }
  const scale = safeMax / longest;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  };
}

export function formatFileSizeCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function buildOptimizedJpegName(originalName: string): string {
  const trimmed = originalName.trim() || 'identity-document';
  const dotIdx = trimmed.lastIndexOf('.');
  const base = dotIdx > 0 ? trimmed.slice(0, dotIdx) : trimmed;
  const cleanBase = base.replace(/-optimized$/i, '');
  return `${cleanBase}-optimized.jpg`;
}

const IMAGE_DECODE_TIMEOUT_MS = 12_000;
const CANVAS_BLOB_TIMEOUT_MS = 8_000;
const AUTO_FIT_TOTAL_TIMEOUT_MS = 22_000;
const MAX_FIRST_PASS_DIMENSION = 2400;
export const PHOTO_AUTO_OPTIMIZE_THRESHOLD_BYTES = 1.8 * 1024 * 1024;

function createAbortError(): Error {
  const err = new Error('Image optimization cancelled.');
  err.name = 'AbortError';
  return err;
}

function releaseCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

export function loadImageElementFromFile(
  file: File,
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<{
  img: HTMLImageElement;
  objectUrl: string;
  width: number;
  height: number;
}> {
  const timeoutMs = options?.timeoutMs ?? IMAGE_DECODE_TIMEOUT_MS;
  const signal = options?.signal;

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.decoding = 'async';
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      signal?.removeEventListener('abort', handleAbort);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      URL.revokeObjectURL(objectUrl);
      reject(err);
    };

    const handleAbort = () => fail(createAbortError());
    const timer = setTimeout(() => {
      fail(new Error('Timed out while decoding image file.'));
    }, timeoutMs);

    signal?.addEventListener('abort', handleAbort, { once: true });

    img.onload = () => {
      if (settled) return;
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      if (!width || !height) {
        fail(new Error('Image has invalid dimensions.'));
        return;
      }
      settled = true;
      cleanup();
      resolve({
        img,
        objectUrl,
        width,
        height,
      });
    };

    img.onerror = () => {
      fail(new Error('Failed to decode image file.'));
    };

    img.src = objectUrl;
  });
}

function applySubtleDocumentClarity(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const imageData = ctx.getImageData(0, 0, width, height);
  const src = imageData.data;
  const copy = new Uint8ClampedArray(src);
  const rowStride = width * 4;

  // Mild 3x3 unsharp kernel (center boost + subtle local contrast) to preserve NID text legibility
  const amount = 0.28;
  for (let y = 1; y < height - 1; y += 1) {
    const rowOffset = y * rowStride;
    for (let x = 1; x < width - 1; x += 1) {
      const idx = rowOffset + x * 4;
      for (let c = 0; c < 3; c += 1) {
        const center = copy[idx + c];
        const neighbors =
          copy[idx - 4 + c] +
          copy[idx + 4 + c] +
          copy[idx - rowStride + c] +
          copy[idx + rowStride + c];
        const sharpened = center + amount * (4 * center - neighbors);
        // Very gentle contrast around midpoint 128 for printed card text clarity
        const contrasted = 128 + (sharpened - 128) * 1.05;
        src[idx + c] = contrasted < 0 ? 0 : contrasted > 255 ? 255 : contrasted;
      }
    }
  }
  ctx.putImageData(imageData, 0, 0);
}

function getSourceSize(src: HTMLImageElement | HTMLCanvasElement): { width: number; height: number } {
  if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement) {
    return {
      width: src.naturalWidth || src.width,
      height: src.naturalHeight || src.height,
    };
  }
  return { width: src.width, height: src.height };
}

function drawProgressiveScaledCanvas(
  source: HTMLImageElement | HTMLCanvasElement,
  targetWidth: number,
  targetHeight: number,
  enhanceClarity: boolean
): HTMLCanvasElement {
  const { width: srcW, height: srcH } = getSourceSize(source);

  // Progressive 2x downsampling prevents blurry/aliased small text on high-res camera photos.
  // Release every intermediate canvas immediately to stay well within mobile GPU/RAM limits.
  let currentSource: HTMLCanvasElement | HTMLImageElement = source;
  let tempCanvasToRelease: HTMLCanvasElement | null = null;
  let currW = srcW;
  let currH = srcH;

  try {
    // Cap ultra-high-megapixel (e.g. 48MP/108MP) phone photos before progressive halving
    if (
      Math.max(currW, currH) > MAX_FIRST_PASS_DIMENSION &&
      Math.max(currW, currH) > Math.max(targetWidth, targetHeight) * 1.25
    ) {
      const capped = computeScaledDimensions(currW, currH, MAX_FIRST_PASS_DIMENSION);
      const capCanvas = document.createElement('canvas');
      capCanvas.width = capped.width;
      capCanvas.height = capped.height;
      const capCtx = capCanvas.getContext('2d');
      if (capCtx) {
        capCtx.imageSmoothingEnabled = true;
        capCtx.imageSmoothingQuality = 'high';
        capCtx.drawImage(currentSource, 0, 0, capped.width, capped.height);
        currentSource = capCanvas;
        tempCanvasToRelease = capCanvas;
        currW = capped.width;
        currH = capped.height;
      } else {
        releaseCanvas(capCanvas);
      }
    }

    let safetySteps = 0;
    while (
      safetySteps < 6 &&
      currW * 0.5 > targetWidth * 1.15 &&
      currH * 0.5 > targetHeight * 1.15
    ) {
      safetySteps += 1;
      const stepW = Math.max(targetWidth, Math.round(currW * 0.5));
      const stepH = Math.max(targetHeight, Math.round(currH * 0.5));
      const stepCanvas = document.createElement('canvas');
      stepCanvas.width = stepW;
      stepCanvas.height = stepH;
      const stepCtx = stepCanvas.getContext('2d');
      if (!stepCtx) {
        releaseCanvas(stepCanvas);
        break;
      }
      stepCtx.imageSmoothingEnabled = true;
      stepCtx.imageSmoothingQuality = 'high';
      stepCtx.drawImage(currentSource, 0, 0, stepW, stepH);
      if (tempCanvasToRelease) {
        releaseCanvas(tempCanvasToRelease);
      }
      currentSource = stepCanvas;
      tempCanvasToRelease = stepCanvas;
      currW = stepW;
      currH = stepH;
    }

    const outCanvas = document.createElement('canvas');
    outCanvas.width = targetWidth;
    outCanvas.height = targetHeight;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) {
      releaseCanvas(outCanvas);
      throw new Error('Canvas 2D context is unavailable.');
    }

    outCtx.fillStyle = '#ffffff';
    outCtx.fillRect(0, 0, targetWidth, targetHeight);
    outCtx.imageSmoothingEnabled = true;
    outCtx.imageSmoothingQuality = 'high';
    outCtx.drawImage(currentSource, 0, 0, targetWidth, targetHeight);

    if (enhanceClarity && targetWidth >= 16 && targetHeight >= 16) {
      applySubtleDocumentClarity(outCtx, targetWidth, targetHeight);
    }

    return outCanvas;
  } finally {
    if (tempCanvasToRelease) {
      releaseCanvas(tempCanvasToRelease);
    }
  }
}

function canvasToJpegBlob(
  canvas: HTMLCanvasElement,
  quality: number,
  options?: { timeoutMs?: number; signal?: AbortSignal }
): Promise<Blob> {
  const timeoutMs = options?.timeoutMs ?? CANVAS_BLOB_TIMEOUT_MS;
  const signal = options?.signal;

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }

    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', handleAbort);
    };
    const handleAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Timed out while encoding compressed image.'));
    }, timeoutMs);

    signal?.addEventListener('abort', handleAbort, { once: true });

    try {
      canvas.toBlob(
        (blob) => {
          if (settled) return;
          settled = true;
          cleanup();
          if (!blob) {
            reject(new Error('Failed to encode compressed image.'));
            return;
          }
          resolve(blob);
        },
        'image/jpeg',
        Math.max(0.4, Math.min(0.98, quality))
      );
    } catch (err) {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err instanceof Error ? err : new Error('Failed to encode compressed image.'));
    }
  });
}

async function encodeCanvasAsOptimizedResult(params: {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  originalName: string;
  quality: number;
  signal?: AbortSignal;
}): Promise<OptimizedImageResult> {
  const blob = await canvasToJpegBlob(params.canvas, params.quality, { signal: params.signal });
  if (params.signal?.aborted) {
    throw createAbortError();
  }
  const file = new File([blob], buildOptimizedJpegName(params.originalName), {
    type: 'image/jpeg',
    lastModified: Date.now(),
  });
  const previewUrl = URL.createObjectURL(blob);
  return {
    blob,
    file,
    width: params.width,
    height: params.height,
    sizeBytes: blob.size,
    previewUrl,
  };
}

export async function renderOptimizedIdentityImage(params: {
  img: HTMLImageElement;
  originalName: string;
  maxDimension: number;
  quality: number;
  enhanceClarity?: boolean;
  signal?: AbortSignal;
}): Promise<OptimizedImageResult> {
  if (params.signal?.aborted) {
    throw createAbortError();
  }
  const srcW = params.img.naturalWidth || params.img.width;
  const srcH = params.img.naturalHeight || params.img.height;
  const { width, height } = computeScaledDimensions(srcW, srcH, params.maxDimension);
  const canvas = drawProgressiveScaledCanvas(
    params.img,
    width,
    height,
    Boolean(params.enhanceClarity)
  );
  try {
    return await encodeCanvasAsOptimizedResult({
      canvas,
      width,
      height,
      originalName: params.originalName,
      quality: params.quality,
      signal: params.signal,
    });
  } finally {
    releaseCanvas(canvas);
  }
}

export async function autoFitIdentityDocument(params: {
  img: HTMLImageElement;
  originalName: string;
  maxBytes?: number;
  enhanceClarity?: boolean;
  signal?: AbortSignal;
}): Promise<{
  maxDimension: number;
  quality: number;
  result: OptimizedImageResult;
}> {
  const maxBytes = params.maxBytes ?? MAX_IDENTITY_DOC_BYTES;
  const safeTargetBytes = Math.floor(maxBytes * 0.95);
  const srcW = params.img.naturalWidth || params.img.width;
  const srcH = params.img.naturalHeight || params.img.height;
  const srcLongest = Math.max(srcW, srcH);

  // Favor high resolution and crisp text clarity first, stepping down quickly only as needed.
  const rawDimensionSteps = [2200, 1800, 1440, 1120, 880, 720];
  const dimensionSteps = Array.from(
    new Set(
      rawDimensionSteps
        .map((d) => Math.min(srcLongest, d))
        .filter((d) => d >= 480)
    )
  ).sort((a, b) => b - a);
  if (dimensionSteps.length === 0) {
    dimensionSteps.push(srcLongest);
  }

  // Quality tiers from sharpest to smallest; reuse a single scaled canvas per dimension and binary-search quality.
  const qualitySteps = [0.9, 0.84, 0.78, 0.72, 0.65, 0.58];
  const lowestIdx = qualitySteps.length - 1;
  const deadline = Date.now() + AUTO_FIT_TOTAL_TIMEOUT_MS;
  const state: {
    fallback: { maxDimension: number; quality: number; result: OptimizedImageResult } | null;
  } = { fallback: null };

  const revokeFallback = () => {
    if (state.fallback) {
      URL.revokeObjectURL(state.fallback.result.previewUrl);
      state.fallback = null;
    }
  };

  const replaceFallback = (next: {
    maxDimension: number;
    quality: number;
    result: OptimizedImageResult;
  }) => {
    if (state.fallback) {
      URL.revokeObjectURL(state.fallback.result.previewUrl);
    }
    state.fallback = next;
  };

  // Pre-scale the high-megapixel source once to the largest target dimension to keep mobile RAM & CPU low.
  let baseCanvas: HTMLCanvasElement | null = null;

  try {
    const baseDims = computeScaledDimensions(srcW, srcH, dimensionSteps[0]);
    baseCanvas = drawProgressiveScaledCanvas(
      params.img,
      baseDims.width,
      baseDims.height,
      Boolean(params.enhanceClarity)
    );

    for (let dIdx = 0; dIdx < dimensionSteps.length; dIdx += 1) {
      const dim = dimensionSteps[dIdx];
      if (params.signal?.aborted) {
        revokeFallback();
        throw createAbortError();
      }
      if (dIdx > 0 && Date.now() >= deadline && state.fallback) {
        const chosen = state.fallback;
        state.fallback = null;
        return chosen;
      }

      const targetDims = computeScaledDimensions(srcW, srcH, dim);
      const isBaseCanvas = dIdx === 0 && baseCanvas !== null;
      const dimCanvas = isBaseCanvas
        ? baseCanvas
        : drawProgressiveScaledCanvas(
            baseCanvas || params.img,
            targetDims.width,
            targetDims.height,
            false
          );

      try {
        const high = await encodeCanvasAsOptimizedResult({
          canvas: dimCanvas,
          width: targetDims.width,
          height: targetDims.height,
          originalName: params.originalName,
          quality: qualitySteps[0],
          signal: params.signal,
        });
        if (high.sizeBytes <= safeTargetBytes) {
          revokeFallback();
          return { maxDimension: dim, quality: qualitySteps[0], result: high };
        }
        replaceFallback({ maxDimension: dim, quality: qualitySteps[0], result: high });
        await yieldToMainThread();

        if (params.signal?.aborted) {
          revokeFallback();
          throw createAbortError();
        }
        if (Date.now() >= deadline && state.fallback) {
          const chosen = state.fallback;
          state.fallback = null;
          return chosen;
        }

        // Quickly test lowest quality for this dimension so oversized dimensions are skipped in 2 encodes
        const low = await encodeCanvasAsOptimizedResult({
          canvas: dimCanvas,
          width: targetDims.width,
          height: targetDims.height,
          originalName: params.originalName,
          quality: qualitySteps[lowestIdx],
          signal: params.signal,
        });
        if (low.sizeBytes > safeTargetBytes) {
          replaceFallback({ maxDimension: dim, quality: qualitySteps[lowestIdx], result: low });
          await yieldToMainThread();
          continue;
        }

        // Binary-search between indices [1 .. lowestIdx - 1] for the highest quality under safeTargetBytes
        let bestFit = { maxDimension: dim, quality: qualitySteps[lowestIdx], result: low };
        let lo = 1;
        let hi = lowestIdx - 1;
        try {
          while (lo <= hi) {
            if (params.signal?.aborted) {
              throw createAbortError();
            }
            if (Date.now() >= deadline) {
              break;
            }
            await yieldToMainThread();
            const mid = (lo + hi) >> 1;
            const q = qualitySteps[mid];
            const candidate = await encodeCanvasAsOptimizedResult({
              canvas: dimCanvas,
              width: targetDims.width,
              height: targetDims.height,
              originalName: params.originalName,
              quality: q,
              signal: params.signal,
            });
            if (candidate.sizeBytes <= safeTargetBytes) {
              URL.revokeObjectURL(bestFit.result.previewUrl);
              bestFit = { maxDimension: dim, quality: q, result: candidate };
              hi = mid - 1; // try even higher quality (smaller index)
            } else {
              URL.revokeObjectURL(candidate.previewUrl);
              lo = mid + 1; // need lower quality (larger index)
            }
          }
        } catch (err) {
          URL.revokeObjectURL(bestFit.result.previewUrl);
          throw err;
        }

        revokeFallback();
        return bestFit;
      } finally {
        if (!isBaseCanvas) {
          releaseCanvas(dimCanvas);
        }
      }
    }

    if (state.fallback) {
      const chosen = state.fallback;
      state.fallback = null;
      return chosen;
    }
    throw new Error('Failed to optimize identity document.');
  } catch (err) {
    revokeFallback();
    throw err;
  } finally {
    if (baseCanvas) {
      releaseCanvas(baseCanvas);
      baseCanvas = null;
    }
  }
}

/**
 * Safely downscales oversized raster photos (e.g., 4-10 MB phone camera images)
 * before upload so mobile connections do not time out or stall.
 * Returns the original file unchanged if already compact, animated (GIF), or if decoding fails.
 */
export async function optimizePhotoForUpload(
  file: File,
  options?: {
    thresholdBytes?: number;
    maxDimension?: number;
    quality?: number;
    signal?: AbortSignal;
  }
): Promise<File> {
  const thresholdBytes = options?.thresholdBytes ?? PHOTO_AUTO_OPTIMIZE_THRESHOLD_BYTES;
  if (file.size <= thresholdBytes) return file;

  const mime = (file.type || '').toLowerCase();
  if (mime === 'image/gif' || /\.gif$/i.test(file.name)) {
    return file;
  }

  const maxDimension = options?.maxDimension ?? 1600;
  const quality = options?.quality ?? 0.85;
  let loadedObjectUrl: string | null = null;
  let canvas: HTMLCanvasElement | null = null;

  try {
    const loaded = await loadImageElementFromFile(file, {
      timeoutMs: 10_000,
      signal: options?.signal,
    });
    loadedObjectUrl = loaded.objectUrl;
    const { width, height } = computeScaledDimensions(loaded.width, loaded.height, maxDimension);
    canvas = drawProgressiveScaledCanvas(loaded.img, width, height, false);
    const blob = await canvasToJpegBlob(canvas, quality, {
      timeoutMs: 8_000,
      signal: options?.signal,
    });
    if (blob.size > 0 && blob.size < file.size) {
      return new File([blob], buildOptimizedJpegName(file.name), {
        type: 'image/jpeg',
        lastModified: Date.now(),
      });
    }
    return file;
  } catch {
    return file;
  } finally {
    if (canvas) releaseCanvas(canvas);
    if (loadedObjectUrl) URL.revokeObjectURL(loadedObjectUrl);
  }
}
