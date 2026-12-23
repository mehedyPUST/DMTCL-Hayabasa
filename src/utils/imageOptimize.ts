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

export function loadImageElementFromFile(file: File): Promise<{
  img: HTMLImageElement;
  objectUrl: string;
  width: number;
  height: number;
}> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        img,
        objectUrl,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Failed to decode image file.'));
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

function drawProgressiveScaledCanvas(
  img: HTMLImageElement,
  targetWidth: number,
  targetHeight: number,
  enhanceClarity: boolean
): HTMLCanvasElement {
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;

  // Progressive 2x downsampling prevents blurry/aliased small text on high-res camera photos
  let currentCanvas: HTMLCanvasElement | HTMLImageElement = img;
  let currW = srcW;
  let currH = srcH;

  while (currW * 0.5 > targetWidth * 1.15 && currH * 0.5 > targetHeight * 1.15) {
    const stepW = Math.max(targetWidth, Math.round(currW * 0.5));
    const stepH = Math.max(targetHeight, Math.round(currH * 0.5));
    const stepCanvas = document.createElement('canvas');
    stepCanvas.width = stepW;
    stepCanvas.height = stepH;
    const stepCtx = stepCanvas.getContext('2d');
    if (!stepCtx) break;
    stepCtx.imageSmoothingEnabled = true;
    stepCtx.imageSmoothingQuality = 'high';
    stepCtx.drawImage(currentCanvas, 0, 0, stepW, stepH);
    currentCanvas = stepCanvas;
    currW = stepW;
    currH = stepH;
  }

  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetWidth;
  outCanvas.height = targetHeight;
  const outCtx = outCanvas.getContext('2d');
  if (!outCtx) {
    throw new Error('Canvas 2D context is unavailable.');
  }

  outCtx.fillStyle = '#ffffff';
  outCtx.fillRect(0, 0, targetWidth, targetHeight);
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = 'high';
  outCtx.drawImage(currentCanvas, 0, 0, targetWidth, targetHeight);

  if (enhanceClarity && targetWidth >= 16 && targetHeight >= 16) {
    applySubtleDocumentClarity(outCtx, targetWidth, targetHeight);
  }

  return outCanvas;
}

function canvasToJpegBlob(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode compressed image.'));
          return;
        }
        resolve(blob);
      },
      'image/jpeg',
      Math.max(0.4, Math.min(0.98, quality))
    );
  });
}

export async function renderOptimizedIdentityImage(params: {
  img: HTMLImageElement;
  originalName: string;
  maxDimension: number;
  quality: number;
  enhanceClarity?: boolean;
}): Promise<OptimizedImageResult> {
  const srcW = params.img.naturalWidth || params.img.width;
  const srcH = params.img.naturalHeight || params.img.height;
  const { width, height } = computeScaledDimensions(srcW, srcH, params.maxDimension);
  const canvas = drawProgressiveScaledCanvas(
    params.img,
    width,
    height,
    Boolean(params.enhanceClarity)
  );
  const blob = await canvasToJpegBlob(canvas, params.quality);
  const file = new File([blob], buildOptimizedJpegName(params.originalName), {
    type: 'image/jpeg',
    lastModified: Date.now(),
  });
  const previewUrl = URL.createObjectURL(blob);
  return {
    blob,
    file,
    width,
    height,
    sizeBytes: blob.size,
    previewUrl,
  };
}

export async function autoFitIdentityDocument(params: {
  img: HTMLImageElement;
  originalName: string;
  maxBytes?: number;
  enhanceClarity?: boolean;
}): Promise<{
  maxDimension: number;
  quality: number;
  result: OptimizedImageResult;
}> {
  const maxBytes = params.maxBytes ?? MAX_IDENTITY_DOC_BYTES;
  const safeTargetBytes = Math.floor(maxBytes * 0.95);
  const srcLongest = Math.max(
    params.img.naturalWidth || params.img.width,
    params.img.naturalHeight || params.img.height
  );

  // Favor high resolution and crisp text clarity (>= 0.80) first, stepping down only as needed
  const rawDimensionSteps = [2200, 1920, 1680, 1440, 1240, 1040, 860, 720];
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

  const qualitySteps = [0.9, 0.84, 0.78, 0.72, 0.65, 0.58];
  let fallback: { maxDimension: number; quality: number; result: OptimizedImageResult } | null = null;

  for (const dim of dimensionSteps) {
    for (const quality of qualitySteps) {
      const candidate = await renderOptimizedIdentityImage({
        img: params.img,
        originalName: params.originalName,
        maxDimension: dim,
        quality,
        enhanceClarity: params.enhanceClarity,
      });

      if (fallback) {
        URL.revokeObjectURL(fallback.result.previewUrl);
      }
      fallback = { maxDimension: dim, quality, result: candidate };

      if (candidate.sizeBytes <= safeTargetBytes) {
        return fallback;
      }
    }
  }

  return fallback!;
}
