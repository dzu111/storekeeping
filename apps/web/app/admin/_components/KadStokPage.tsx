'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '../../../lib/supabase/client';
import { useStockSummaries } from '../_hooks/useStockSummaries';
import { formatInt, StockItemSummary } from '../_lib/stockRegisterHelpers';
import { CatalogItemModal } from './kad_stok/CatalogItemModal';
import { FilterBar } from './kad_stok/FilterBar';
import { ItemCard, ItemCardSkeleton } from './kad_stok/ItemCard';
import { KadStokItemDetail } from './kad_stok/KadStokItemDetail';

type ActiveStatusFilter = 'ACTIVE' | 'ALL' | 'INACTIVE';

type KadStokPageProps = {
  controlledYear?: number;
  onCreateItem?: () => void;
  onExport?: (items: StockItemSummary[], year: number) => void;
  onCatalogChanged?: () => void;
};

const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;
const KAD_PAGE_SIZE = 24;

export default function KadStokPage({
  controlledYear,
  onExport,
  onCatalogChanged,
}: KadStokPageProps) {
  const [currentYear, setCurrentYear] = useState<number>(2026);
  const [selectedYear, setSelectedYear] = useState<number>(controlledYear ?? 2026);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedAlmari, setSelectedAlmari] = useState<string>('Semua');
  const [statusFilter, setStatusFilter] = useState<ActiveStatusFilter>('ACTIVE');
  const [inactiveItems, setInactiveItems] = useState<StockItemSummary[]>([]);
  const [page, setPage] = useState<number>(1);
  const [selectedItem, setSelectedItem] = useState<StockItemSummary | null>(null);
  const [modalItemId, setModalItemId] = useState<number | string | null | undefined>(undefined);
  const [notice, setNotice] = useState<string>('');

  useEffect(() => {
    const mytYear = new Date(Date.now() + MYT_OFFSET_MS).getUTCFullYear();
    setCurrentYear(mytYear);
    if (!controlledYear) {
      setSelectedYear(mytYear);
    }
  }, [controlledYear]);

  useEffect(() => {
    if (controlledYear && controlledYear !== selectedYear) {
      setSelectedYear(controlledYear);
    }
  }, [controlledYear, selectedYear]);

  const availableYears = useMemo(() => {
    const start = 2024;
    const end = Math.max(currentYear, 2026);
    const list: number[] = [];
    for (let y = start; y <= end; y++) list.push(y);
    return list;
  }, [currentYear]);

  const { items, almariOptions, loading, error, refetch } = useStockSummaries(selectedYear);

  const loadInactiveItems = useCallback(async () => {
    const supabase = createClient();
    const { data } = await supabase
      .from('items')
      .select('id, item_code, name, unit, unit_price, current_stock, minimum_stock, cabinets(name), categories(name)')
      .eq('is_active', false)
      .order('item_code', { ascending: true });

    const mapped: StockItemSummary[] = (data ?? []).map((row: any) => {
      const cab = Array.isArray(row.cabinets) ? row.cabinets[0] : row.cabinets;
      const cat = Array.isArray(row.categories) ? row.categories[0] : row.categories;
      const qty = Number(row.current_stock ?? 0);
      const price = Number(row.unit_price ?? 0);
      const min = Number(row.minimum_stock ?? 1);
      return {
        id: row.id,
        no_kod: String(row.item_code ?? '').trim(),
        perihal_stok: String(row.name ?? '—').trim(),
        almari: String(cab?.name ?? 'TIADA ALMARI').trim().toUpperCase(),
        kategori: String(cat?.name ?? 'Umum').trim(),
        unit: String(row.unit ?? 'UNIT').trim().toUpperCase(),
        harga_seunit: price,
        baki_semasa: qty,
        nilai_stok: Number((qty * price).toFixed(2)),
        paras_min: min,
        paras_menokok: min * 2,
        paras_maks: min * 3,
        quarter_closes: [qty, qty, qty, qty],
        has_year_data: false,
      };
    });
    setInactiveItems(mapped);
  }, []);

  useEffect(() => {
    loadInactiveItems();
  }, [loadInactiveItems]);

  const combinedItems = useMemo(() => {
    if (statusFilter === 'ACTIVE') return items;
    if (statusFilter === 'INACTIVE') return inactiveItems;
    const seen = new Set(items.map((i) => String(i.id)));
    return [...items, ...inactiveItems.filter((i) => !seen.has(String(i.id)))];
  }, [items, inactiveItems, statusFilter]);

  useEffect(() => {
    if (!loading && !error && selectedAlmari !== 'Semua' && !almariOptions.includes(selectedAlmari)) {
      setSelectedAlmari('Semua');
    }
  }, [loading, error, almariOptions, selectedAlmari]);

  const handleSearchDebounced = useCallback((nextQ: string) => {
    setSearchQuery(nextQ);
  }, []);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return combinedItems.filter((item) => {
      const matchesAlmari = selectedAlmari === 'Semua' || item.almari === selectedAlmari;
      if (!matchesAlmari) return false;
      if (!q) return true;
      return (
        item.no_kod.toLowerCase().includes(q) ||
        item.perihal_stok.toLowerCase().includes(q)
      );
    });
  }, [combinedItems, searchQuery, selectedAlmari]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / KAD_PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedItems = useMemo(
    () => filteredItems.slice((safePage - 1) * KAD_PAGE_SIZE, safePage * KAD_PAGE_SIZE),
    [filteredItems, safePage]
  );

  useEffect(() => {
    setPage(1);
  }, [searchQuery, selectedAlmari, selectedYear, statusFilter]);

  const handleCreateClick = () => {
    setModalItemId(null);
  };

  const handleCatalogSaved = async (msgText: string) => {
    setModalItemId(undefined);
    setNotice(msgText);
    await Promise.all([refetch(), loadInactiveItems()]);
    onCatalogChanged?.();
  };

  const handleExportClick = () => {
    if (onExport) {
      onExport(filteredItems, selectedYear);
      return;
    }

    const lines = [
      'No. Kod,Perihal Stok,Almari,Kategori,Unit,Harga Seunit (RM),Baki Semasa,Nilai Stok (RM),Paras Min,Paras Menokok,Paras Maks',
      ...filteredItems.map((it) => {
        const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
        return [
          esc(it.no_kod),
          esc(it.perihal_stok),
          esc(it.almari),
          esc(it.kategori),
          esc(it.unit),
          it.harga_seunit.toFixed(2),
          it.baki_semasa,
          it.nilai_stok.toFixed(2),
          it.paras_min,
          it.paras_menokok,
          it.paras_maks,
        ].join(',');
      }),
    ];

    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `MDR_Daftar_Kad_Stok_${selectedYear}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (selectedItem) {
    return (
      <>
        <KadStokItemDetail
          item={selectedItem}
          year={selectedYear}
          currentYear={currentYear}
          onBack={() => setSelectedItem(null)}
          onEditItem={() => setModalItemId(selectedItem.id)}
        />
        {modalItemId !== undefined && (
          <CatalogItemModal
            itemId={modalItemId}
            onClose={() => setModalItemId(undefined)}
            onSaved={async (msgText) => {
              setSelectedItem(null);
              await handleCatalogSaved(msgText);
            }}
          />
        )}
      </>
    );
  }

  return (
    <section aria-labelledby="kad-stok-heading" className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-widest text-[#6d55b8]">
            Pengurusan Stok
          </p>
          <h1
            id="kad-stok-heading"
            className="mt-1 text-2xl font-bold tracking-tight text-[#5138a1]"
          >
            Daftar Stok{' '}
            <span className="text-base font-medium text-slate-500">· Stor Pusat</span>
          </h1>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            {loading
              ? `Memuatkan senarai item · Tahun kewangan ${selectedYear}`
              : `${formatInt(items.length)} item berdaftar · Tahun kewangan ${selectedYear}`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!controlledYear && (
            <div
              role="group"
              aria-label="Pilih tahun kewangan"
              className="flex items-center rounded-xl border border-[#e9d5ff] bg-[#f5f3ff] p-1"
            >
              {availableYears.map((yr) => {
                const active = yr === selectedYear;
                return (
                  <button
                    key={yr}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedYear(yr)}
                    className={`cursor-pointer rounded-lg px-3 py-1.5 text-xs font-bold tabular-nums transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5138a1] ${
                      active
                        ? 'bg-white text-[#5138a1] shadow-sm'
                        : 'text-slate-600 hover:text-[#5138a1]'
                    }`}
                  >
                    {yr}
                  </button>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={handleExportClick}
            disabled={loading || error || filteredItems.length === 0}
            className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-[#5138a1] shadow-sm transition hover:bg-[#f5f3ff]/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5138a1] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-3.5 w-3.5"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <path d="M7 10l5 5 5-5" />
              <path d="M12 15V3" />
            </svg>
            <span>Eksport</span>
          </button>

          <button
            type="button"
            onClick={handleCreateClick}
            className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-[#5138a1] px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#432b85] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5138a1] focus-visible:ring-offset-2"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-3.5 w-3.5"
            >
              <path d="M12 5v14" />
              <path d="M5 12h14" />
            </svg>
            <span>Tambah Item</span>
          </button>
        </div>
      </div>

      {notice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-2xl border border-[#6d55b8] bg-[#e9d5ff]/30 px-4 py-3 text-xs font-bold text-[#5138a1]"
        >
          <span>{notice}</span>
          <button
            type="button"
            onClick={() => setNotice('')}
            className="rounded px-1.5 py-0.5 text-xs hover:bg-white/60"
          >
            ✕
          </button>
        </div>
      )}

      {/* Active / All / Inactive Status Filter Chips */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'ACTIVE', label: `Aktif (${items.length})` },
            { id: 'ALL', label: `Semua Item (${items.length + inactiveItems.length})` },
            { id: 'INACTIVE', label: `Tidak Aktif (${inactiveItems.length})` },
          ] as const
        ).map((chip) => (
          <button
            key={chip.id}
            type="button"
            onClick={() => setStatusFilter(chip.id)}
            className={`cursor-pointer rounded-xl border px-3.5 py-1.5 text-xs font-bold transition ${
              statusFilter === chip.id
                ? 'border-[#5138a1] bg-[#5138a1] text-white shadow-xs'
                : 'border-[#e9d5ff] bg-white text-[#5138a1] hover:bg-[#f5f3ff]/70'
            }`}
          >
            {chip.label}
          </button>
        ))}
      </div>

      <FilterBar
        searchValue={searchQuery}
        onSearchDebounced={handleSearchDebounced}
        almariOptions={almariOptions}
        selectedAlmari={selectedAlmari}
        onSelectAlmari={setSelectedAlmari}
        filteredCount={filteredItems.length}
        disabled={loading}
      />

      {loading ? (
        <div
          aria-busy="true"
          aria-label="Memuatkan kad stok"
          className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
        >
          {Array.from({ length: 8 }).map((_, idx) => (
            <ItemCardSkeleton key={idx} />
          ))}
        </div>
      ) : error ? (
        <div
          role="alert"
          className="flex flex-col items-center justify-center rounded-2xl border border-rose-200 bg-white px-6 py-14 text-center shadow-sm"
        >
          <h2 className="text-sm font-bold text-[#5138a1]">Gagal memuatkan senarai stok</h2>
          <p className="mt-1 max-w-sm text-xs text-slate-500">
            Sambungan ke pangkalan data terganggu buat sementara waktu.
          </p>
          <button
            type="button"
            onClick={refetch}
            className="mt-4 cursor-pointer rounded-xl bg-[#5138a1] px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#432b85]"
          >
            Cuba lagi
          </button>
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-[#e9d5ff] bg-white px-6 py-16 text-center shadow-sm">
          <h2 className="text-sm font-bold text-[#5138a1]">
            Tiada item berdaftar bagi tahun {selectedYear}
          </h2>
          <p className="mt-1 max-w-sm text-xs text-slate-500">
            Pilih tahun kewangan lain atau daftar item baharu untuk mula merekod kad stok.
          </p>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-[#e9d5ff] bg-white px-6 py-16 text-center shadow-sm">
          <h2 className="text-sm font-bold text-[#5138a1]">Tiada item dijumpai</h2>
          <p className="mt-1 max-w-sm text-xs text-slate-500">
            Cuba kata kunci lain atau tukar penapis almari.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setSelectedAlmari('Semua');
            }}
            className="mt-4 cursor-pointer rounded-xl border border-[#6d55b8] bg-white px-4 py-2 text-xs font-bold text-[#5138a1] transition hover:bg-[#f5f3ff]/70"
          >
            Set semula penapis
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {pagedItems.map((item) => (
              <ItemCard key={item.no_kod} item={item} onSelect={setSelectedItem} />
            ))}
          </div>
          {totalPages > 1 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#ede9fe] bg-white px-4 py-3 text-xs text-slate-600 shadow-sm">
              <span className="tabular-nums">
                Menunjukkan {formatInt((safePage - 1) * KAD_PAGE_SIZE + 1)}–
                {formatInt(Math.min(safePage * KAD_PAGE_SIZE, filteredItems.length))} daripada{' '}
                {formatInt(filteredItems.length)} kad stok
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="cursor-pointer rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-bold text-[#5138a1] transition hover:bg-[#f5f3ff] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  &larr; Sebelumnya
                </button>
                <span className="font-bold text-[#5138a1] tabular-nums">
                  Halaman {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="cursor-pointer rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-bold text-[#5138a1] transition hover:bg-[#f5f3ff] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Seterusnya &rarr;
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {modalItemId !== undefined && (
        <CatalogItemModal
          itemId={modalItemId}
          onClose={() => setModalItemId(undefined)}
          onSaved={handleCatalogSaved}
        />
      )}
    </section>
  );
}