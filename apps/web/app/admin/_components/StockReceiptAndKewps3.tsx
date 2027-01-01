'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '../../../lib/supabase/client';
import CurrencyInput from '../../../components/CurrencyInput';
import { invalidateStockSummariesCache } from '../_hooks/useStockSummaries';

type ItemOption = {
  id: number;
  item_code: string;
  name: string;
  unit: string;
  current_stock: number;
  unit_price: number | null;
  is_active?: boolean | null;
};

type ModelLabel = 'Model Lama' | 'Model Baru';

type ReceiptDraftRow = {
  rowKey: string;
  itemId: string;
  supplier: string;
  quantity: string;
  unitPrice: string;
  modelLabel: ModelLabel;
};

function formatPriceInput(val: number | null | undefined): string {
  const n = Number(val ?? 0);
  if (!Number.isFinite(n)) return '0.00';
  const s = n.toFixed(4).replace(/\.?0+$/, '');
  const dec = s.includes('.') ? s.split('.')[1].length : 0;
  return dec < 2 ? n.toFixed(2) : s;
}

const fmtMoney = (n: number) =>
  n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const createEmptyRow = (defaultSupplier = ''): ReceiptDraftRow => ({
  rowKey: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
  itemId: '',
  supplier: defaultSupplier,
  quantity: '',
  unitPrice: '',
  modelLabel: 'Model Lama',
});

// ---------------------------------------------------------------------------
// Searchable Item Combobox (Shows all 202 items, filterable by KOD or Name)
// ---------------------------------------------------------------------------
function SearchableItemSelect({
  items,
  value,
  onSelect,
  placeholder = 'Taip KOD atau nama item...',
}: {
  items: ItemOption[];
  value: string;
  onSelect: (itemId: string) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const selectedItem = useMemo(
    () => items.find((i) => String(i.id) === String(value)) ?? null,
    [items, value]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (it) =>
        it.item_code.toLowerCase().includes(q) ||
        it.name.toLowerCase().includes(q) ||
        it.unit.toLowerCase().includes(q)
    );
  }, [items, query]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [query, open]);

  useEffect(() => {
    const onClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onClickOutside);
    return () => document.removeEventListener('mousedown', onClickOutside);
  }, []);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open && (e.key === 'ArrowDown' || e.key === 'Enter')) {
      setOpen(true);
      return;
    }
    if (!open) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(filtered.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && filtered[highlightIdx]) {
      e.preventDefault();
      onSelect(String(filtered[highlightIdx].id));
      setQuery('');
      setOpen(false);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="relative flex items-center">
        <input
          type="text"
          autoComplete="off"
          value={
            open
              ? query
              : selectedItem
              ? `${selectedItem.item_code} — ${selectedItem.name}`
              : query
          }
          onFocus={() => {
            setQuery('');
            setOpen(true);
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!open) setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-3.5 pr-8 text-xs font-semibold text-[#5138a1] placeholder:font-normal placeholder:text-slate-400 focus:border-[#6d55b8] focus:outline-none focus:ring-2 focus:ring-[#6d55b8]/30"
        />
        {selectedItem && !open ? (
          <button
            type="button"
            onClick={() => {
              onSelect('');
              setQuery('');
              setOpen(true);
            }}
            title="Tukar item"
            className="absolute right-2 rounded px-1 text-xs font-bold text-[#6d55b8] hover:bg-[#f5f3ff] hover:text-[#5138a1]"
          >
            ✕
          </button>
        ) : (
          <span className="pointer-events-none absolute right-2.5 text-[10px] text-[#6d55b8]">
            ▼
          </span>
        )}
      </div>

      {open && (
        <div className="absolute left-0 right-0 z-50 mt-1 max-h-72 overflow-y-auto rounded-2xl border border-[#6d55b8] bg-white shadow-xl">
          <div className="sticky top-0 border-b border-[#f5f3ff] bg-[#f5f3ff]/90 px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-[#5138a1]">
            Menunjukkan {filtered.length} daripada {items.length} item (Susunan KOD)
          </div>
          {filtered.length === 0 ? (
            <p className="px-3.5 py-3 text-xs text-slate-400">
              Tiada item sepadan dengan &ldquo;{query}&rdquo;.
            </p>
          ) : (
            filtered.map((it, idx) => {
              const isSelected = String(it.id) === String(value);
              const isHighlighted = idx === highlightIdx;
              return (
                <button
                  key={it.id}
                  type="button"
                  onMouseEnter={() => setHighlightIdx(idx)}
                  onClick={() => {
                    onSelect(String(it.id));
                    setQuery('');
                    setOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs transition ${
                    isHighlighted
                      ? 'bg-[#5138a1] text-white'
                      : isSelected
                      ? 'bg-[#e9d5ff]/35 font-bold text-[#5138a1]'
                      : 'text-[#5138a1] hover:bg-[#e9d5ff]/20'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <span className="font-mono font-extrabold">{it.item_code}</span>
                    <span className="mx-1.5 opacity-60">·</span>
                    <span className="font-medium">{it.name}</span>
                  </div>
                  <span
                    className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-bold ${
                      isHighlighted
                        ? 'bg-white/20 text-white'
                        : 'bg-[#f5f3ff] text-[#5138a1]'
                    }`}
                  >
                    Baki: {it.current_stock} {it.unit}
                  </span>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Exclusive Borang Rekod Terimaan Baharu Page
// ---------------------------------------------------------------------------
export default function StockReceiptForm() {
  const [items, setItems] = useState<ItemOption[]>([]);
  const [loadingItems, setLoadingItems] = useState(true);
  const [todayLabel, setTodayLabel] = useState('');

  const [sharedSupplier, setSharedSupplier] = useState('');
  const [draftRows, setDraftRows] = useState<ReceiptDraftRow[]>([
    createEmptyRow(),
    createEmptyRow(),
    createEmptyRow(),
    createEmptyRow(),
    createEmptyRow(),
  ]);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setTodayLabel(
      new Intl.DateTimeFormat('ms-MY', {
        timeZone: 'Asia/Kuala_Lumpur',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      }).format(new Date())
    );
  }, []);

  const loadCatalog = useCallback(async () => {
    setLoadingItems(true);
    const supabase = createClient();

    const { data } = await supabase
      .from('v_items_officer')
      .select('id, item_code, name, unit, current_stock, unit_price, is_active')
      .neq('is_active', false)
      .order('item_code', { ascending: true })
      .limit(1000);

    setItems((data as ItemOption[]) ?? []);
    setLoadingItems(false);
  }, []);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  const itemMap = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const applySharedSupplier = (val: string) => {
    setSharedSupplier(val);
    setDraftRows((prev) => prev.map((r) => ({ ...r, supplier: val })));
  };

  const updateDraftRow = (rowKey: string, patch: Partial<ReceiptDraftRow>) => {
    setDraftRows((prev) =>
      prev.map((r) => {
        if (r.rowKey !== rowKey) return r;
        const next = { ...r, ...patch };
        if (patch.itemId && !next.unitPrice) {
          const found = itemMap.get(Number(patch.itemId));
          if (found?.unit_price && Number(found.unit_price) > 0) {
            next.unitPrice = formatPriceInput(found.unit_price);
          }
        }
        return next;
      })
    );
  };

  const addDraftRows = (count = 1) => {
    setDraftRows((prev) => [
      ...prev,
      ...Array.from({ length: count }, () => createEmptyRow(sharedSupplier)),
    ]);
  };

  const removeDraftRow = (rowKey: string) => {
    setDraftRows((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.rowKey !== rowKey)));
  };

  const handleClearAll = () => {
    setSharedSupplier('');
    setDraftRows([
      createEmptyRow(),
      createEmptyRow(),
      createEmptyRow(),
      createEmptyRow(),
      createEmptyRow(),
    ]);
    setFeedback(null);
  };

  const { validRowCount, totalUnits, draftGrandTotal } = useMemo(() => {
    let count = 0;
    let units = 0;
    let total = 0;
    for (const r of draftRows) {
      const q = Number(r.quantity);
      const p = Number(r.unitPrice);
      if (r.itemId && !isNaN(q) && q > 0) {
        count += 1;
        units += q;
        if (!isNaN(p) && p >= 0) {
          total += q * p;
        }
      }
    }
    return { validRowCount: count, totalUnits: units, draftGrandTotal: total };
  }, [draftRows]);

  const handleSaveBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const filledRows = draftRows.filter(
      (r) => r.itemId || r.quantity.trim() || r.unitPrice.trim()
    );

    if (filledRows.length === 0) {
      setFeedback({ type: 'err', text: 'Sila isi sekurang-kurangnya satu baris item terimaan.' });
      return;
    }

    const payload: {
      item_id: number;
      supplier: string;
      quantity: number;
      unit_price: number;
      model_label: ModelLabel;
    }[] = [];

    for (let idx = 0; idx < filledRows.length; idx++) {
      const r = filledRows[idx];
      const supplier = (r.supplier || sharedSupplier).trim().toUpperCase();
      const qty = Number(r.quantity);
      const price = Number(r.unitPrice);

      if (!r.itemId) {
        setFeedback({ type: 'err', text: `Baris #${idx + 1}: Sila pilih item stok.` });
        return;
      }
      if (!supplier) {
        setFeedback({
          type: 'err',
          text: `Baris #${idx + 1}: Sila masukkan nama pembekal (Terima Daripada).`,
        });
        return;
      }
      if (!Number.isInteger(qty) || qty <= 0) {
        setFeedback({
          type: 'err',
          text: `Baris #${idx + 1}: Kuantiti mestilah nombor bulat lebih daripada 0.`,
        });
        return;
      }
      if (isNaN(price) || price < 0) {
        setFeedback({
          type: 'err',
          text: `Baris #${idx + 1}: Harga seunit (RM) tidak sah.`,
        });
        return;
      }

      payload.push({
        item_id: Number(r.itemId),
        supplier,
        quantity: qty,
        unit_price: Number(price.toFixed(4)),
        model_label: r.modelLabel,
      });
    }

    setSaving(true);
    const supabase = createClient();
    const { error } = await supabase.rpc('record_stock_receipt_batch', {
      p_rows: payload,
    });

    if (error) {
      setFeedback({
        type: 'err',
        text: `Gagal merekod terimaan: ${error.message}`,
      });
      setSaving(false);
      return;
    }

    invalidateStockSummariesCache();
    setSaving(false);
    setFeedback({
      type: 'ok',
      text: `Berjaya menyimpan ${payload.length} item terimaan (${totalUnits} unit · Jumlah RM ${fmtMoney(
        draftGrandTotal
      )}). Rekod telah dikemas kini ke Kad Stok & Senarai Penerimaan.`,
    });
    setDraftRows([
      createEmptyRow(sharedSupplier),
      createEmptyRow(sharedSupplier),
      createEmptyRow(sharedSupplier),
      createEmptyRow(sharedSupplier),
      createEmptyRow(sharedSupplier),
    ]);
    await loadCatalog();
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#ede9fe] bg-white p-6 shadow-sm">
        <div>
          <h2 className="text-xl font-bold text-[#5138a1]">
            Terimaan Stok Baharu
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Masukkan senarai item yang diterima daripada pembekal — data akan dikemas kini terus ke Kad Stok &amp; Senarai Penerimaan.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="rounded-2xl border border-[#e9d5ff] bg-[#f5f3ff]/70 px-4 py-2 text-right">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#6d55b8]">
              Tarikh Rekod (Auto MYT)
            </p>
            <p className="text-sm font-extrabold text-[#5138a1]">{todayLabel || '-'}</p>
          </div>
        </div>
      </div>

      {/* Main Entry Form */}
      <form
        onSubmit={handleSaveBatch}
        className="space-y-5 rounded-2xl border border-[#ede9fe] bg-white p-6 shadow-sm"
      >
        {/* Shared Supplier Quick-Fill Bar */}
        <div className="grid gap-4 rounded-2xl border border-[#e9d5ff]/80 bg-[#f5f3ff]/50 p-4 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#6d55b8]">
              Tarikh Terimaan (Auto)
            </label>
            <div className="rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-extrabold text-[#5138a1]">
              {todayLabel || 'Auto (Hari Ini)'}
            </div>
          </div>

          <div className="md:col-span-2">
            <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#6d55b8]">
              Terima Daripada / Nama Pembekal (Isi Sekali Untuk Semua Baris)
            </label>
            <input
              type="text"
              autoComplete="off"
              value={sharedSupplier}
              onChange={(e) => applySharedSupplier(e.target.value)}
              placeholder="Contoh: BAN SENG HENG"
              className="w-full rounded-xl border border-[#6d55b8] bg-white px-3.5 py-2.5 text-sm font-bold uppercase text-[#5138a1] placeholder:font-normal placeholder:normal-case placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#6d55b8]"
            />
          </div>
        </div>

        {feedback && (
          <div
            className={`rounded-2xl border p-4 text-xs font-bold ${
              feedback.type === 'ok'
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-700'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* Helper note for Model Lama vs Model Baru */}
        <div className="rounded-xl border border-[#e9d5ff] bg-[#faf8ff] px-3.5 py-2.5 text-[11px] text-slate-600">
          <strong className="text-[#5138a1]">Nota Model:</strong> Pilih{' '}
          <strong className="text-[#5138a1]">Model Lama</strong> jika hanya harga berubah; pilih{' '}
          <strong className="text-[#5138a1]">Model Baru</strong> jika versi/rekaan berbeza. FIFO
          berjalan automatik di dalam setiap model.
        </div>

        {/* Multi-Row Data Entry Table (responsive horizontal scroll on tablet/mobile) */}
        <div className="overflow-x-auto pb-24 rounded-2xl border border-[#e9d5ff]">
          <table className="w-full min-w-[920px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#e9d5ff] bg-[#f5f3ff] text-[11px] font-bold uppercase tracking-wider text-[#5138a1]">
                <th className="w-10 rounded-tl-2xl px-3 py-3.5 text-center">#</th>
                <th className="min-w-[260px] px-3 py-3.5">
                  Cari &amp; Pilih Item ({items.length} Item)
                </th>
                <th className="min-w-[180px] px-3 py-3.5">Terima Daripada (Pembekal)</th>
                <th className="w-40 px-3 py-3.5 text-center">Model</th>
                <th className="w-24 px-3 py-3.5 text-center">Kuantiti</th>
                <th className="w-32 px-3 py-3.5 text-right">Harga Seunit (RM)</th>
                <th className="w-32 px-3 py-3.5 text-right">Jumlah (RM)</th>
                <th className="w-12 rounded-tr-2xl px-3 py-3.5 text-center">Padam</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#f5f3ff]">
              {draftRows.map((row, index) => {
                const qtyNum = Number(row.quantity);
                const priceNum = Number(row.unitPrice);
                const lineTotal =
                  !isNaN(qtyNum) && qtyNum > 0 && !isNaN(priceNum) && priceNum >= 0
                    ? qtyNum * priceNum
                    : 0;

                return (
                  <tr key={row.rowKey} className="hover:bg-[#e9d5ff]/10">
                    <td className="px-3 py-3 text-center font-bold text-[#6d55b8]">
                      {index + 1}
                    </td>
                    <td className="px-3 py-3">
                      <SearchableItemSelect
                        items={items}
                        value={row.itemId}
                        placeholder={
                          loadingItems
                            ? 'Memuatkan katalog...'
                            : `Taip KOD atau nama (${items.length} item)...`
                        }
                        onSelect={(id) => updateDraftRow(row.rowKey, { itemId: id })}
                      />
                    </td>
                    <td className="px-3 py-3">
                      <input
                        type="text"
                        autoComplete="off"
                        value={row.supplier}
                        onChange={(e) => updateDraftRow(row.rowKey, { supplier: e.target.value })}
                        placeholder="Nama Pembekal"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-xs font-bold uppercase text-[#5138a1] placeholder:font-normal placeholder:normal-case focus:border-[#6d55b8] focus:outline-none"
                      />
                    </td>
                    <td className="px-3 py-3">
                      <div className="inline-flex w-full rounded-xl border border-[#e9d5ff] bg-[#f5f3ff] p-0.5">
                        {(['Model Lama', 'Model Baru'] as const).map((m) => {
                          const active = row.modelLabel === m;
                          return (
                            <button
                              key={m}
                              type="button"
                              onClick={() => updateDraftRow(row.rowKey, { modelLabel: m })}
                              className={`flex-1 cursor-pointer rounded-lg px-2 py-1.5 text-[10px] font-bold transition ${
                                active
                                  ? 'bg-[#5138a1] text-white shadow-xs'
                                  : 'text-[#5138a1] hover:bg-white/70'
                              }`}
                            >
                              {m === 'Model Lama' ? 'Lama' : 'Baru'}
                            </button>
                          );
                        })}
                      </div>
                    </td>
                    <td className="px-3 py-3">
                      <input
                        type="number"
                        min={1}
                        step={1}
                        value={row.quantity}
                        onChange={(e) => updateDraftRow(row.rowKey, { quantity: e.target.value })}
                        placeholder="0"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-center text-xs font-bold text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                      />
                    </td>
                    <td className="px-3 py-3">
                      <CurrencyInput
                        compact
                        allowEmpty
                        value={row.unitPrice}
                        onChange={(val) => updateDraftRow(row.rowKey, { unitPrice: val })}
                        placeholder="0.00"
                        aria-label="Harga Seunit (RM)"
                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-right font-mono text-xs font-bold text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                      />
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-xs font-extrabold text-[#5138a1]">
                      {fmtMoney(lineTotal)}
                    </td>
                    <td className="px-3 py-3 text-center">
                      <button
                        type="button"
                        onClick={() => removeDraftRow(row.rowKey)}
                        disabled={draftRows.length <= 1}
                        title="Padam baris"
                        className="rounded-lg px-2 py-1 text-xs font-bold text-rose-600 hover:bg-rose-50 disabled:opacity-30"
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-[#5138a1] bg-[#f5f3ff]/70">
                <td colSpan={4} className="rounded-bl-2xl px-4 py-3.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => addDraftRows(1)}
                      className="rounded-xl border border-[#6d55b8] bg-white px-3.5 py-2 text-xs font-bold text-[#5138a1] shadow-sm transition hover:bg-[#e9d5ff]/25"
                    >
                      + Tambah 1 Baris
                    </button>
                    <button
                      type="button"
                      onClick={() => addDraftRows(5)}
                      className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-[#6d55b8] transition hover:bg-[#e9d5ff]/25 hover:text-[#5138a1]"
                    >
                      + Tambah 5 Baris
                    </button>
                    <button
                      type="button"
                      onClick={handleClearAll}
                      className="rounded-xl px-3 py-2 text-xs font-semibold text-slate-500 hover:bg-white/70 hover:text-rose-600"
                    >
                      Kosongkan Semua
                    </button>
                  </div>
                </td>
                <td className="px-3 py-3.5 text-center text-xs font-extrabold text-[#5138a1]">
                  {totalUnits} unit
                </td>
                <td className="px-3 py-3.5 text-right text-xs font-extrabold uppercase text-[#5138a1]">
                  Jumlah ({validRowCount} item):
                </td>
                <td className="px-3 py-3.5 text-right font-mono text-sm font-extrabold text-[#5138a1]">
                  RM {fmtMoney(draftGrandTotal)}
                </td>
                <td className="rounded-br-2xl" />
              </tr>
            </tfoot>
          </table>
        </div>

        {/* Submit Action */}
        <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-slate-500">
            Petua: Gunakan kekunci <kbd className="rounded border bg-[#f5f3ff] px-1.5 py-0.5 text-[10px] font-bold">↑</kbd> <kbd className="rounded border bg-[#f5f3ff] px-1.5 py-0.5 text-[10px] font-bold">↓</kbd> dan <kbd className="rounded border bg-[#f5f3ff] px-1.5 py-0.5 text-[10px] font-bold">Enter</kbd> untuk memilih item dengan pantas.
          </p>
          <button
            type="submit"
            disabled={saving}
            className="rounded-2xl bg-[#5138a1] px-7 py-3 text-sm font-bold text-white shadow-lg transition hover:bg-[#432b85] disabled:opacity-50"
          >
            {saving ? 'Menyimpan Rekod...' : 'Simpan Rekod Terimaan'}
          </button>
        </div>
      </form>
    </div>
  );
}