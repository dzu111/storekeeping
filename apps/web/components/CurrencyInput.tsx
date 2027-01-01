'use client';

import { useEffect, useState } from 'react';

export type CurrencyInputProps = {
  value: string;
  onChange: (nextValue: string) => void;
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  required?: boolean;
  allowEmpty?: boolean;
  /** Render a tighter inline layout suited for table cells. */
  compact?: boolean;
  id?: string;
  'aria-label'?: string;
};

const MAX_CENTS = 999_999_999; // RM 9,999,999.99

function hasMoreThanTwoSignificantDecimals(raw: string): boolean {
  const s = (raw ?? '').trim();
  if (!s || !s.includes('.')) return false;
  const frac = (s.split('.')[1] || '').replace(/0+$/, '');
  return frac.length > 2;
}

function centsToFormatted(cents: number): string {
  const safe = Math.max(0, Math.min(MAX_CENTS, Math.trunc(cents)));
  return (safe / 100).toFixed(2);
}

function digitsToFormatted(rawDigits: string, allowEmpty: boolean): string {
  const cleaned = rawDigits.replace(/\D/g, '').replace(/^0+/, '');
  if (!cleaned) {
    return allowEmpty ? '' : '0.00';
  }
  const cents = Math.min(MAX_CENTS, Number(cleaned));
  if (!Number.isFinite(cents) || cents <= 0) {
    return allowEmpty ? '' : '0.00';
  }
  return centsToFormatted(cents);
}

function valueToCentsDigits(val: string): string {
  const trimmed = (val ?? '').trim();
  if (!trimmed) return '';
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return '';
  const cents = Math.round(num * 100);
  return cents > 0 ? String(Math.min(MAX_CENTS, cents)) : '';
}

function normalizeToTwoDecimals(val: string, allowEmpty: boolean): string {
  const trimmed = (val ?? '').trim();
  if (!trimmed) return allowEmpty ? '' : '0.00';
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0) return allowEmpty ? '' : '0.00';
  return num.toFixed(2);
}

/**
 * ATM-style right-to-left 2-decimal currency input (e.g. typing 2 -> 0.02, 1 -> 0.21, 9 -> 2.19, 9 -> 21.99)
 * with automatic 4-decimal preservation and an optional "4 perpuluhan" toggle.
 */
export default function CurrencyInput({
  value,
  onChange,
  placeholder = '0.00',
  className = '',
  disabled = false,
  required = false,
  allowEmpty = false,
  compact = false,
  id,
  'aria-label': ariaLabel,
}: CurrencyInputProps) {
  const [fourDecimalMode, setFourDecimalMode] = useState<boolean>(() =>
    hasMoreThanTwoSignificantDecimals(value)
  );

  // Auto-enable 4-decimal mode when parent loads an existing 4-dp price (e.g. 0.7874)
  useEffect(() => {
    if (hasMoreThanTwoSignificantDecimals(value)) {
      setFourDecimalMode(true);
    }
  }, [value]);

  const handleToggleMode = () => {
    const next = !fourDecimalMode;
    setFourDecimalMode(next);
    if (!next) {
      onChange(normalizeToTwoDecimals(value, allowEmpty));
    } else if (value.trim() === '0.00' && allowEmpty) {
      onChange('');
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (fourDecimalMode || disabled) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    if (/^[0-9]$/.test(e.key)) {
      e.preventDefault();
      const curDigits = valueToCentsDigits(value);
      onChange(digitsToFormatted(curDigits + e.key, false));
      return;
    }

    if (e.key === 'Backspace') {
      e.preventDefault();
      const curDigits = valueToCentsDigits(value);
      const nextDigits = curDigits.slice(0, -1);
      onChange(digitsToFormatted(nextDigits, allowEmpty));
      return;
    }

    if (e.key === 'Delete') {
      e.preventDefault();
      onChange(allowEmpty ? '' : '0.00');
      return;
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    const raw = (e.clipboardData.getData('text') || '').trim().replace(/,/g, '').replace(/^RM\s*/i, '');
    if (!raw) return;

    e.preventDefault();
    const num = Number(raw);
    if (!Number.isFinite(num) || num < 0) return;

    if (hasMoreThanTwoSignificantDecimals(raw)) {
      setFourDecimalMode(true);
      onChange(num.toFixed(4).replace(/\.?0+$/, '') || '0.00');
      return;
    }

    if (fourDecimalMode) {
      onChange(raw.replace(/[^0-9.]/g, ''));
      return;
    }

    onChange(num.toFixed(2));
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    if (fourDecimalMode) {
      const cleaned = raw.replace(/,/g, '.').replace(/[^0-9.]/g, '');
      const parts = cleaned.split('.');
      if (parts.length > 2) return;
      if (parts[1] && parts[1].length > 4) return;
      onChange(cleaned);
      return;
    }

    // Fallback for mobile virtual keyboards / IME that bypass keydown digit codes
    const onlyDigits = raw.replace(/\D/g, '');
    onChange(digitsToFormatted(onlyDigits, allowEmpty));
  };

  const baseInputCls =
    className ||
    'w-full rounded-xl border border-[#e9d5ff] bg-white px-3 py-2 text-right font-mono text-sm font-bold text-[#5138a1] focus:border-[#6d55b8] focus:outline-none';

  return (
    <div className={compact ? 'space-y-1' : 'space-y-1'}>
      <input
        id={id}
        type="text"
        inputMode={fourDecimalMode ? 'decimal' : 'numeric'}
        required={required}
        disabled={disabled}
        value={value}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        onChange={handleChange}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className={baseInputCls}
      />
      <div className="flex items-center justify-end">
        <button
          type="button"
          disabled={disabled}
          onClick={handleToggleMode}
          className={`cursor-pointer font-semibold transition hover:underline disabled:opacity-40 ${
            compact ? 'text-[10px]' : 'text-[11px]'
          } ${fourDecimalMode ? 'text-[#5138a1]' : 'text-slate-500'}`}
          title="Tukar mod antara 2 perpuluhan (ATM automatik) dan 4 perpuluhan"
        >
          {fourDecimalMode ? 'Guna 2 perpuluhan (ATM)' : '4 perpuluhan'}
        </button>
      </div>
    </div>
  );
}
