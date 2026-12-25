'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  Loader2,
  SlidersHorizontal,
  Sparkles,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslations } from 'next-intl';
import {
  autoFitIdentityDocument,
  formatFileSizeCompact,
  loadImageElementFromFile,
  MAX_IDENTITY_DOC_BYTES,
  renderOptimizedIdentityImage,
  type OptimizedImageResult,
} from '../../utils/imageOptimize.ts';
import { isTopModal, registerTopModal, useBodyScrollLock } from '../../utils/modalLock.ts';

export interface IdentityDocOptimizerModalProps {
  open: boolean;
  file: File | null;
  documentLabel?: string;
  maxBytes?: number;
  onCancel: () => void;
  onConfirm: (optimizedFile: File) => void | Promise<void>;
}

export function IdentityDocOptimizerModal({
  open,
  file,
  documentLabel = 'Identity Document',
  maxBytes = MAX_IDENTITY_DOC_BYTES,
  onCancel,
  onConfirm,
}: IdentityDocOptimizerModalProps) {
  const t = useTranslations('Auth.signUpPage.docOptimizer');
  const tRef = useRef(t);
  tRef.current = t;
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;
  const onConfirmRef = useRef(onConfirm);
  onConfirmRef.current = onConfirm;

  const [mounted, setMounted] = useState(false);
  const [decoding, setDecoding] = useState(false);
  const [rendering, setRendering] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [zoomed, setZoomed] = useState(false);

  const [sourceDims, setSourceDims] = useState<{ width: number; height: number } | null>(null);
  const [maxDimension, setMaxDimension] = useState(1680);
  const [quality, setQuality] = useState(0.86);
  const [enhanceClarity, setEnhanceClarity] = useState(false);
  const [optimized, setOptimized] = useState<OptimizedImageResult | null>(null);

  const loadedImgRef = useRef<{
    img: HTMLImageElement;
    objectUrl: string;
    fileName: string;
  } | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const renderSeqRef = useRef(0);
  const debounceTimerRef = useRef<number | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const modalTokenRef = useRef<symbol | null>(null);
  if (!modalTokenRef.current) {
    modalTokenRef.current = Symbol('IdentityDocOptimizerModal');
  }

  useEffect(() => {
    setMounted(true);
  }, []);

  const isActive = open && Boolean(file);
  useBodyScrollLock(isActive);

  const handleClose = useCallback(() => {
    if (uploading) return;
    onCancelRef.current();
  }, [uploading]);

  useEffect(() => {
    if (!isActive || typeof window === 'undefined' || !modalTokenRef.current) return;
    const token = modalTokenRef.current;
    const unregister = registerTopModal(token);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopModal(token)) {
        e.preventDefault();
        e.stopPropagation();
        handleClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      unregister();
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [handleClose, isActive]);

  const replaceOptimizedPreview = useCallback((next: OptimizedImageResult | null) => {
    if (previewUrlRef.current && previewUrlRef.current !== next?.previewUrl) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    previewUrlRef.current = next?.previewUrl ?? null;
    setOptimized(next);
  }, []);

  // Load new file & run initial smart auto-fit under maxBytes
  useEffect(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
    if (!isActive || !file) {
      renderSeqRef.current += 1;
      if (loadedImgRef.current) {
        URL.revokeObjectURL(loadedImgRef.current.objectUrl);
        loadedImgRef.current = null;
      }
      replaceOptimizedPreview(null);
      setSourceDims(null);
      setDecoding(false);
      setRendering(false);
      setUploading(false);
      setError(null);
      setZoomed(false);
      return;
    }

    let cancelled = false;
    const seq = ++renderSeqRef.current;
    const controller = new AbortController();
    activeAbortRef.current = controller;
    setDecoding(true);
    setRendering(false);
    setUploading(false);
    setError(null);
    setZoomed(false);
    setEnhanceClarity(false);

    void (async () => {
      try {
        const loaded = await loadImageElementFromFile(file, { signal: controller.signal });
        if (cancelled || controller.signal.aborted || seq !== renderSeqRef.current) {
          URL.revokeObjectURL(loaded.objectUrl);
          return;
        }
        if (loadedImgRef.current) {
          URL.revokeObjectURL(loadedImgRef.current.objectUrl);
        }
        loadedImgRef.current = {
          img: loaded.img,
          objectUrl: loaded.objectUrl,
          fileName: file.name,
        };
        setSourceDims({ width: loaded.width, height: loaded.height });

        const fitted = await autoFitIdentityDocument({
          img: loaded.img,
          originalName: file.name,
          maxBytes,
          enhanceClarity: false,
          signal: controller.signal,
        });
        if (cancelled || controller.signal.aborted || seq !== renderSeqRef.current) {
          URL.revokeObjectURL(fitted.result.previewUrl);
          return;
        }
        setMaxDimension(fitted.maxDimension);
        setQuality(fitted.quality);
        replaceOptimizedPreview(fitted.result);
      } catch (err) {
        const isAbort =
          controller.signal.aborted || (err instanceof Error && err.name === 'AbortError');
        if (!cancelled && !isAbort && seq === renderSeqRef.current) {
          setError(tRef.current('decodeError'));
        }
      } finally {
        if (activeAbortRef.current === controller) {
          activeAbortRef.current = null;
        }
        if (!cancelled && seq === renderSeqRef.current) {
          setDecoding(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [file, isActive, maxBytes, replaceOptimizedPreview]);

  // Cleanup preview/source URLs, active abort controller, and timers on unmount
  useEffect(() => {
    return () => {
      if (activeAbortRef.current) {
        activeAbortRef.current.abort();
        activeAbortRef.current = null;
      }
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (loadedImgRef.current) {
        URL.revokeObjectURL(loadedImgRef.current.objectUrl);
        loadedImgRef.current = null;
      }
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  const scheduleRender = useCallback(
    (nextDim: number, nextQuality: number, nextEnhance: boolean) => {
      const loaded = loadedImgRef.current;
      if (!loaded) return;
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (activeAbortRef.current) {
        activeAbortRef.current.abort();
        activeAbortRef.current = null;
      }
      const seq = ++renderSeqRef.current;
      setRendering(true);
      setError(null);
      debounceTimerRef.current = window.setTimeout(async () => {
        debounceTimerRef.current = null;
        if (seq !== renderSeqRef.current) return;
        const controller = new AbortController();
        activeAbortRef.current = controller;
        try {
          const result = await renderOptimizedIdentityImage({
            img: loaded.img,
            originalName: loaded.fileName,
            maxDimension: nextDim,
            quality: nextQuality,
            enhanceClarity: nextEnhance,
            signal: controller.signal,
          });
          if (controller.signal.aborted || seq !== renderSeqRef.current) {
            URL.revokeObjectURL(result.previewUrl);
            return;
          }
          replaceOptimizedPreview(result);
        } catch (err) {
          const isAbort =
            controller.signal.aborted || (err instanceof Error && err.name === 'AbortError');
          if (!isAbort && seq === renderSeqRef.current) {
            setError(tRef.current('decodeError'));
          }
        } finally {
          if (activeAbortRef.current === controller) {
            activeAbortRef.current = null;
          }
          if (seq === renderSeqRef.current) {
            setRendering(false);
          }
        }
      }, 90);
    },
    [replaceOptimizedPreview]
  );

  const handleAutoFit = useCallback(async () => {
    const loaded = loadedImgRef.current;
    if (!loaded || decoding || uploading) return;
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (activeAbortRef.current) {
      activeAbortRef.current.abort();
      activeAbortRef.current = null;
    }
    const seq = ++renderSeqRef.current;
    const controller = new AbortController();
    activeAbortRef.current = controller;
    setRendering(true);
    setError(null);
    try {
      const fitted = await autoFitIdentityDocument({
        img: loaded.img,
        originalName: loaded.fileName,
        maxBytes,
        enhanceClarity,
        signal: controller.signal,
      });
      if (controller.signal.aborted || seq !== renderSeqRef.current) {
        URL.revokeObjectURL(fitted.result.previewUrl);
        return;
      }
      setMaxDimension(fitted.maxDimension);
      setQuality(fitted.quality);
      replaceOptimizedPreview(fitted.result);
    } catch (err) {
      const isAbort =
        controller.signal.aborted || (err instanceof Error && err.name === 'AbortError');
      if (!isAbort && seq === renderSeqRef.current) {
        setError(tRef.current('decodeError'));
      }
    } finally {
      if (activeAbortRef.current === controller) {
        activeAbortRef.current = null;
      }
      if (seq === renderSeqRef.current) {
        setRendering(false);
      }
    }
  }, [decoding, enhanceClarity, maxBytes, replaceOptimizedPreview, uploading]);

  const maxSourceDim = useMemo(() => {
    if (!sourceDims) return 2200;
    return Math.max(720, Math.min(2600, Math.max(sourceDims.width, sourceDims.height)));
  }, [sourceDims]);

  const minSliderDim = Math.min(640, maxSourceDim);

  const presets = useMemo(() => {
    const candidates = [
      { key: 'hd', target: 2000, labelKey: 'presetHd' as const },
      { key: 'crisp', target: 1600, labelKey: 'presetCrisp' as const },
      { key: 'balanced', target: 1280, labelKey: 'presetBalanced' as const },
      { key: 'compact', target: 960, labelKey: 'presetCompact' as const },
    ];
    const seen = new Set<number>();
    return candidates
      .map((c) => {
        const px = Math.min(maxSourceDim, c.target);
        return { ...c, px };
      })
      .filter((c) => {
        if (seen.has(c.px)) return false;
        seen.add(c.px);
        return true;
      });
  }, [maxSourceDim]);

  const isUnderLimit = Boolean(optimized && optimized.sizeBytes <= maxBytes);

  async function handleConfirmUpload() {
    if (!optimized || !isUnderLimit || uploading || rendering || decoding) return;
    setUploading(true);
    setError(null);
    try {
      await onConfirmRef.current(optimized.file);
    } catch (err) {
      setError(err instanceof Error ? err.message : tRef.current('decodeError'));
    } finally {
      setUploading(false);
    }
  }

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence>
      {isActive && file && (
        <motion.div
          key="identity-doc-optimizer-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={handleClose}
          className="fixed inset-0 z-[90] flex items-center justify-center overscroll-none pt-[max(0.75rem,env(safe-area-inset-top))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] sm:pt-[max(1rem,env(safe-area-inset-top))] sm:pb-[max(1rem,env(safe-area-inset-bottom))] sm:pl-[max(1rem,env(safe-area-inset-left))] sm:pr-[max(1rem,env(safe-area-inset-right))] bg-slate-950/65 backdrop-blur-xs"
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="identity-doc-optimizer-title"
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl max-h-[92dvh] overflow-y-auto overscroll-contain scrollbar-subtle rounded-2xl border border-slate-200/90 dark:border-[#163948] bg-white dark:bg-[#001E2B] shadow-2xl p-4 sm:p-6 space-y-4"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-emerald-50 dark:bg-[#00684A]/25 border border-emerald-200/80 dark:border-[#00ED64]/30 flex items-center justify-center text-emerald-700 dark:text-[#00ED64] shrink-0">
                  <SlidersHorizontal className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="space-y-1 min-w-0">
                  <div className="text-xs font-semibold text-emerald-700 dark:text-[#00ED64]">
                    {t('badge')}
                  </div>
                  <h2
                    id="identity-doc-optimizer-title"
                    className="text-lg font-bold tracking-tight text-slate-900 dark:text-white"
                  >
                    {t('title')}
                  </h2>
                  <p className="text-xs sm:text-[13px] text-slate-600 dark:text-slate-300 leading-relaxed">
                    {t('subtitle', {
                      docLabel: documentLabel,
                      originalSize: formatFileSizeCompact(file.size),
                    })}
                  </p>
                </div>
              </div>

              <button
                type="button"
                disabled={uploading}
                onClick={handleClose}
                aria-label={t('closeAria')}
                className="w-8 h-8 rounded-lg border border-slate-200/85 dark:border-[#163948] bg-white dark:bg-[#02232D] text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white flex items-center justify-center shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="p-3 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50 dark:bg-rose-950/40 text-xs sm:text-[13px] text-rose-700 dark:text-rose-300"
              >
                {error}
              </div>
            )}

            {/* Original vs Optimized Readout Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div className="rounded-xl border border-slate-200/85 dark:border-[#163948] bg-slate-50/75 dark:bg-[#00151F]/70 px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {t('originalLabel')}
                  </div>
                  <div className="text-xs font-mono text-slate-700 dark:text-slate-200 tabular-nums">
                    {sourceDims ? `${sourceDims.width} × ${sourceDims.height} px` : '—'}
                  </div>
                </div>
                <span className="text-xs font-mono font-semibold text-amber-700 dark:text-amber-300 tabular-nums">
                  {formatFileSizeCompact(file.size)}
                </span>
              </div>

              <div
                className={`rounded-xl border px-3.5 py-2.5 flex items-center justify-between gap-2 ${
                  isUnderLimit
                    ? 'border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/70 dark:bg-emerald-950/30'
                    : 'border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    {t('optimizedLabel')}
                  </div>
                  <div className="text-xs font-mono text-slate-900 dark:text-white tabular-nums">
                    {optimized ? `${optimized.width} × ${optimized.height} px` : '—'}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div
                    className={`text-xs font-mono font-bold tabular-nums ${
                      isUnderLimit
                        ? 'text-emerald-700 dark:text-[#00ED64]'
                        : 'text-rose-700 dark:text-rose-300'
                    }`}
                  >
                    {optimized ? formatFileSizeCompact(optimized.sizeBytes) : '—'}
                  </div>
                  <div
                    className={`text-xs font-semibold ${
                      isUnderLimit
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {rendering || decoding
                      ? t('calculating')
                      : isUnderLimit
                        ? t('readyBadge')
                        : t('overLimitBadge')}
                  </div>
                </div>
              </div>
            </div>

            {/* Document Readability Preview */}
            <div className="relative rounded-xl border border-slate-200/90 dark:border-[#163948] bg-slate-100/80 dark:bg-[#00151F] overflow-hidden">
              <div className="flex items-center justify-between px-3 py-2 border-b border-slate-200/80 dark:border-[#163948] bg-white/80 dark:bg-[#02232D]/80">
                <button
                  type="button"
                  disabled={!optimized}
                  onClick={() => setZoomed((z) => !z)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-[#00ED64] cursor-pointer disabled:opacity-50"
                >
                  {zoomed ? (
                    <ZoomOut className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <ZoomIn className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>{zoomed ? t('zoomOut') : t('zoomIn')}</span>
                </button>

                <button
                  type="button"
                  disabled={decoding || rendering || uploading}
                  onClick={() => void handleAutoFit()}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-[#00ED64] hover:underline cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t('autoFitBtn')}</span>
                </button>
              </div>

              <div
                className={`relative w-full ${
                  zoomed
                    ? 'max-h-72 overflow-auto p-2 cursor-zoom-out'
                    : 'h-52 sm:h-60 flex items-center justify-center p-2.5 cursor-zoom-in'
                }`}
                onClick={() => optimized && setZoomed((z) => !z)}
              >
                {decoding ? (
                  <div className="flex flex-col items-center justify-center gap-2 py-12 text-xs text-slate-500 dark:text-slate-400">
                    <Loader2 className="w-5 h-5 animate-spin text-emerald-600" aria-hidden="true" />
                    <span>{t('calculating')}</span>
                  </div>
                ) : !optimized ? (
                  <div className="flex flex-col items-center justify-center gap-2 py-12 px-4 text-center text-xs text-slate-500 dark:text-slate-400">
                    <span>{error || t('decodeError')}</span>
                  </div>
                ) : (
                  <img
                    src={optimized.previewUrl}
                    alt={documentLabel}
                    onError={() => setError(tRef.current('decodeError'))}
                    className={
                      zoomed
                        ? 'max-w-none rounded-md shadow-sm'
                        : 'max-h-full max-w-full object-contain rounded-md shadow-sm'
                    }
                  />
                )}
              </div>
            </div>

            {/* Interactive Resolution & Quality Controls */}
            <div className="space-y-3.5 rounded-xl border border-slate-200/85 dark:border-[#163948] bg-slate-50/70 dark:bg-[#00151F]/55 p-3.5 sm:p-4">
              {/* Quick Resolution Presets */}
              <div className="flex flex-wrap gap-1.5">
                {presets.map((preset) => {
                  const activePreset = Math.abs(maxDimension - preset.px) <= 20;
                  return (
                    <button
                      key={preset.key}
                      type="button"
                      disabled={decoding || uploading}
                      onClick={() => {
                        setMaxDimension(preset.px);
                        scheduleRender(preset.px, quality, enhanceClarity);
                      }}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                        activePreset
                          ? 'border-emerald-500/80 dark:border-[#00ED64]/60 bg-emerald-50 dark:bg-[#00684A]/35 text-emerald-800 dark:text-[#00ED64]'
                          : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {t(preset.labelKey, { px: preset.px })}
                    </button>
                  );
                })}
              </div>

              {/* Max Dimension Slider */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="doc-opt-resolution"
                    className="font-medium text-slate-700 dark:text-slate-200"
                  >
                    {t('resolutionLabel')}
                  </label>
                  <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                    {maxDimension} px
                  </span>
                </div>
                <input
                  id="doc-opt-resolution"
                  type="range"
                  min={minSliderDim}
                  max={maxSourceDim}
                  step={40}
                  disabled={decoding || uploading}
                  value={Math.min(maxSourceDim, Math.max(minSliderDim, maxDimension))}
                  onChange={(e) => {
                    const nextDim = Number(e.target.value);
                    setMaxDimension(nextDim);
                    scheduleRender(nextDim, quality, enhanceClarity);
                  }}
                  className="w-full accent-emerald-600 cursor-pointer"
                />
              </div>

              {/* Quality Slider */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label
                    htmlFor="doc-opt-quality"
                    className="font-medium text-slate-700 dark:text-slate-200"
                  >
                    {t('qualityLabel')}
                  </label>
                  <span className="font-mono font-semibold text-slate-900 dark:text-white tabular-nums">
                    {Math.round(quality * 100)}%
                  </span>
                </div>
                <input
                  id="doc-opt-quality"
                  type="range"
                  min={55}
                  max={94}
                  step={1}
                  disabled={decoding || uploading}
                  value={Math.round(quality * 100)}
                  onChange={(e) => {
                    const nextQ = Number(e.target.value) / 100;
                    setQuality(nextQ);
                    scheduleRender(maxDimension, nextQ, enhanceClarity);
                  }}
                  className="w-full accent-emerald-600 cursor-pointer"
                />
              </div>

              {/* Enhance Text Clarity Toggle */}
              <label className="flex items-start gap-2.5 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={enhanceClarity}
                  disabled={decoding || uploading}
                  onChange={(e) => {
                    const nextEnhance = e.target.checked;
                    setEnhanceClarity(nextEnhance);
                    scheduleRender(maxDimension, quality, nextEnhance);
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 text-emerald-700 focus:ring-emerald-600"
                />
                <span className="text-xs leading-snug">
                  <span className="block font-semibold text-slate-800 dark:text-slate-100">
                    {t('enhanceClarityLabel')}
                  </span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    {t('enhanceClarityHint')}
                  </span>
                </span>
              </label>
            </div>

            {!decoding && optimized && !isUnderLimit && (
              <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-900/60 bg-amber-50/85 dark:bg-amber-950/35 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                {t('overLimitWarning', { size: formatFileSizeCompact(optimized.sizeBytes) })}
              </div>
            )}

            {/* Footer */}
            <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={uploading}
                onClick={handleClose}
                className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm font-medium cursor-pointer disabled:opacity-50 transition-colors"
              >
                {t('cancelBtn')}
              </button>
              <button
                type="button"
                disabled={!optimized || !isUnderLimit || decoding || rendering || uploading}
                onClick={() => void handleConfirmUpload()}
                className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-emerald-700 hover:from-emerald-700 hover:to-emerald-800 disabled:opacity-55 text-white text-xs sm:text-sm font-semibold shadow-sm shadow-emerald-600/20 inline-flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap transition-all"
              >
                {uploading ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : isUnderLimit ? (
                  <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                ) : (
                  <Upload className="w-4 h-4" aria-hidden="true" />
                )}
                <span>
                  {uploading
                    ? t('uploadingBtn')
                    : t('applyUploadBtn', {
                        size: optimized ? formatFileSizeCompact(optimized.sizeBytes) : '—',
                      })}
                </span>
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body
  );
}
