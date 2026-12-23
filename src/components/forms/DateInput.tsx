'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Calendar } from 'lucide-react';
import {
  ddMmYyyyToIso,
  formatDdMmYyyyTyping,
  isoToDdMmYyyy,
  isValidIsoDate,
} from '../../utils/dateInput.ts';

interface DateInputProps {
  id?: string;
  name?: string;
  value: string;
  onChange: (isoDate: string) => void;
  required?: boolean;
  disabled?: boolean;
  min?: string;
  max?: string;
  placeholder?: string;
  className?: string;
  'aria-label'?: string;
  title?: string;
}

export function DateInput({
  id,
  name,
  value,
  onChange,
  required = false,
  disabled = false,
  min,
  max,
  placeholder = 'dd/mm/yyyy',
  className = 'w-full px-3.5 py-2.5 text-sm font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 focus:outline-none focus:ring-2 focus:ring-emerald-600/30 focus:border-emerald-600',
  'aria-label': ariaLabel,
  title,
}: DateInputProps) {
  const [displayValue, setDisplayValue] = useState<string>(() => isoToDdMmYyyy(value));
  const lastEmittedRef = useRef<string>(value);
  const textInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (value === lastEmittedRef.current) return;
    lastEmittedRef.current = value;
    setDisplayValue(isoToDdMmYyyy(value));
  }, [value]);

  useEffect(() => {
    const el = textInputRef.current;
    if (!el) return;
    const trimmed = displayValue.trim();
    if (!trimmed) {
      el.setCustomValidity('');
      return;
    }
    const parsedIso = ddMmYyyyToIso(trimmed);
    if (!parsedIso) {
      el.setCustomValidity('Please enter a valid date in dd/mm/yyyy format.');
      return;
    }
    if (min && isValidIsoDate(min) && parsedIso < min) {
      el.setCustomValidity(`Date must be on or after ${isoToDdMmYyyy(min)}.`);
      return;
    }
    if (max && isValidIsoDate(max) && parsedIso > max) {
      el.setCustomValidity(`Date must be on or before ${isoToDdMmYyyy(max)}.`);
      return;
    }
    el.setCustomValidity('');
  }, [displayValue, min, max]);

  function handleTextChange(e: ChangeEvent<HTMLInputElement>) {
    const formatted = formatDdMmYyyyTyping(e.target.value, displayValue);
    setDisplayValue(formatted);

    if (!formatted.trim()) {
      if (lastEmittedRef.current !== '') {
        lastEmittedRef.current = '';
        onChange('');
      }
      return;
    }

    const parsedIso = ddMmYyyyToIso(formatted);
    if (parsedIso) {
      if (lastEmittedRef.current !== parsedIso) {
        lastEmittedRef.current = parsedIso;
        onChange(parsedIso);
      }
    } else if (lastEmittedRef.current !== '') {
      lastEmittedRef.current = '';
      onChange('');
    }
  }

  function handlePickerChange(e: ChangeEvent<HTMLInputElement>) {
    const nextIso = e.target.value;
    lastEmittedRef.current = nextIso;
    setDisplayValue(isoToDdMmYyyy(nextIso));
    onChange(nextIso);
  }

  const safePickerValue = isValidIsoDate(value) ? value : '';

  return (
    <div className="relative w-full">
      <input
        ref={textInputRef}
        id={id}
        name={name}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        maxLength={10}
        required={required}
        disabled={disabled}
        aria-label={ariaLabel}
        title={title}
        placeholder={placeholder}
        value={displayValue}
        onChange={handleTextChange}
        className={`${className} w-full pr-10 tabular-nums`}
      />
      <div
        className={`absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 flex items-center justify-center rounded-lg transition-colors ${
          disabled
            ? 'text-slate-300 dark:text-slate-600 cursor-not-allowed'
            : 'text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400'
        }`}
      >
        <Calendar className="w-4 h-4 pointer-events-none" aria-hidden="true" />
        <input
          type="date"
          tabIndex={-1}
          aria-label={ariaLabel || title || 'Choose date'}
          disabled={disabled}
          min={min}
          max={max}
          value={safePickerValue}
          onClick={(e) => {
            if (disabled) return;
            const el = e.currentTarget;
            if (typeof el.showPicker === 'function') {
              try {
                el.showPicker();
              } catch {
                // fallback to native behavior on browsers restricting showPicker
              }
            }
          }}
          onChange={handlePickerChange}
          className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
        />
      </div>
    </div>
  );
}
