'use client';

import { useEffect, useId, useState } from 'react';
import { formatInt } from '../../_lib/stockRegisterHelpers';

export function FilterBar({
  searchValue,
  onSearchDebounced,
  almariOptions,
  selectedAlmari,
  onSelectAlmari,
  filteredCount,
  disabled = false,
}: {
  searchValue: string;
  onSearchDebounced: (value: string) => void;
  almariOptions: string[];
  selectedAlmari: string;
  onSelectAlmari: (almari: string) => void;
  filteredCount: number;
  disabled?: boolean;
}) {
  const inputId = useId();
  const [localInput, setLocalInput] = useState(searchValue);

  useEffect(() => {
    setLocalInput(searchValue);
  }, [searchValue]);

  // 250ms debounce for smooth client-side filtering & URL replace
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (localInput !== searchValue) {
        onSearchDebounced(localInput);
      }
    }, 250);
    return () => window.clearTimeout(timer);
  }, [localInput, searchValue, onSearchDebounced]);

  const segments = ['Semua', ...almariOptions];

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
      {/* Search Input */}
      <div className="relative w-full sm:max-w-xs sm:flex-1">
        <label htmlFor={inputId} className="sr-only">
          Cari kod atau perihal stok
        </label>
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#6d55b8]"
        >
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input
          id={inputId}
          type="search"
          disabled={disabled}
          value={localInput}
          onChange={(e) => setLocalInput(e.target.value)}
          placeholder="Cari kod atau perihal stok…"
          className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-3.5 text-sm text-[#5138a1] placeholder:text-slate-400 focus:border-[#6d55b8] focus:outline-none focus:ring-2 focus:ring-[#6d55b8]/25 disabled:cursor-not-allowed disabled:bg-[#f5f3ff]/60 disabled:opacity-70"
        />
      </div>

      {/* Almari Segmented Control */}
      <div
        role="group"
        aria-label="Penapis lokasi almari"
        className="flex flex-wrap items-center gap-1 rounded-xl border border-[#e9d5ff]/80 bg-[#f5f3ff] p-1"
      >
        {segments.map((seg) => {
          const isActive = selectedAlmari === seg;
          return (
            <button
              key={seg}
              type="button"
              disabled={disabled}
              aria-pressed={isActive}
              onClick={() => onSelectAlmari(seg)}
              className={`rounded-lg px-3 py-1.5 text-xs font-bold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5138a1] disabled:cursor-not-allowed disabled:opacity-60 ${
                isActive
                  ? 'bg-white text-[#5138a1] shadow-sm'
                  : 'text-slate-600 hover:text-[#5138a1]'
              }`}
            >
              {seg}
            </button>
          );
        })}
      </div>

      {/* Right-aligned Result Count */}
      <p
        aria-live="polite"
        className="text-xs font-medium text-slate-500 tabular-nums sm:ml-auto"
      >
        {disabled ? 'Memuatkan…' : `${formatInt(filteredCount)} item dipaparkan`}
      </p>
    </div>
  );
}