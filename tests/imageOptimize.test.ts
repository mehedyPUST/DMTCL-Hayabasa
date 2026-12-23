import { describe, expect, it } from 'vitest';
import {
  buildOptimizedJpegName,
  computeScaledDimensions,
  formatFileSizeCompact,
  MAX_IDENTITY_DOC_BYTES,
} from '../src/utils/imageOptimize.ts';

describe('Identity document resolution optimization helpers', () => {
  it('enforces 2 MB max limit constant', () => {
    expect(MAX_IDENTITY_DOC_BYTES).toBe(2 * 1024 * 1024);
  });

  it('scales large landscape and portrait dimensions proportionally without upscaling', () => {
    expect(computeScaledDimensions(4000, 3000, 1600)).toEqual({
      width: 1600,
      height: 1200,
    });
    expect(computeScaledDimensions(3000, 4000, 1600)).toEqual({
      width: 1200,
      height: 1600,
    });
    // Does not upscale images already smaller than target maxDimension
    expect(computeScaledDimensions(1200, 900, 1600)).toEqual({
      width: 1200,
      height: 900,
    });
  });

  it('formats file sizes and builds clean optimized JPEG filenames', () => {
    expect(formatFileSizeCompact(512 * 1024)).toBe('512 KB');
    expect(formatFileSizeCompact(2.5 * 1024 * 1024)).toBe('2.50 MB');
    expect(buildOptimizedJpegName('nid-front.png')).toBe('nid-front-optimized.jpg');
    expect(buildOptimizedJpegName('nid-front-optimized.jpg')).toBe('nid-front-optimized.jpg');
  });
});
