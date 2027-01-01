'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '../../../lib/supabase/client';
import { invalidateStockSummariesCache, useStockSummaries } from '../_hooks/useStockSummaries';
import { fetchAllPaged, getCachedDepartments } from '../_lib/adminLookupCache';
import { formatInt, StockItemSummary } from '../_lib/stockRegisterHelpers';
import { buildKadStokCsvFilename } from '../../../lib/downloadFilenames';
import {
  buildKewps3BulkHtml,
  computeKewps3CardData,
  printHtmlViaHiddenIframe,
  type Kewps3TimelineFilter,
  type Kewps3TimelineMode,
  type Kewps3TxInput,
} from '../../../lib/kewps3Html';
import { CatalogItemModal } from './kad_stok/CatalogItemModal';
import { FilterBar } from './kad_stok/FilterBar';
import { ItemCard, ItemCardSkeleton } from './kad_stok/ItemCard';
import { KadStokItemDetail } from './kad_stok/KadStokItemDetail';

type ActiveStatusFilter = 'ACTIVE' | 'ALL' | 'INACTIVE';

type ArchivedItemSummary = StockItemSummary & {
  archived_reason?: string | null;
  archived_at?: string | null;
};

type KadStokPageProps = {
  controlledYear?: number;
  onCreateItem?: () => void;
  onExport?: (items: StockItemSummary[], year: number) => void;
  onCatalogChanged?: () => void;
};

const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;
const KAD_PAGE_SIZE = 24;

function getCurrentMytYear(): number {
  return new Date(Date.now() + MYT_OFFSET_MS).getUTCFullYear();
}

export default function KadStokPage({
  controlledYear,
  onExport,
  onCatalogChanged,
}: KadStokPageProps) {
  const [currentYear, setCurrentYear] = useState<number>(() => getCurrentMytYear());
  const [selectedYear, setSelectedYear] = useState<number>(
    () => controlledYear ?? getCurrentMytYear()
  );
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedAlmari, setSelectedAlmari] = useState<string>('Semua');
  const [statusFilter, setStatusFilter] = useState<ActiveStatusFilter>('ACTIVE');
  const [inactiveItems, setInactiveItems] = useState<ArchivedItemSummary[]>([]);
  const [page, setPage] = useState<number>(1);
  const [selectedItem, setSelectedItem] = useState<StockItemSummary | null>(null);
  const [modalItemId, setModalItemId] = useState<number | string | null | undefined>(undefined);
  const [notice, setNotice] = useState<string>('');

  // Hybrid Delete / Archive modal state
  const [deleteTarget, setDeleteTarget] = useState<StockItemSummary | null>(null);
  const [deleteHistoryLoading, setDeleteHistoryLoading] = useState(false);
  const [deleteHasHistory, setDeleteHasHistory] = useState<boolean>(true);
  const [deleteHistoryMeta, setDeleteHistoryMeta] = useState<{ tx: number; req: number; closing: number }>({
    tx: 0,
    req: 0,
    closing: 0,
  });
  const [deleteReason, setDeleteReason] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [deletingItem, setDeletingItem] = useState(false);
  const [restoringId, setRestoringId] = useState<string | number | null>(null);

  // 1-Click Combined Bulk KEW.PS-3 Print Modal state
  const [showBulkPrintModal, setShowBulkPrintModal] = useState(false);
  const [bulkMode, setBulkMode] = useState<Kewps3TimelineMode>('FULL_YEAR');
  const [bulkQuarter, setBulkQuarter] = useState<1 | 2 | 3 | 4>(1);
  const [bulkStartDate, setBulkStartDate] = useState(`${selectedYear}-01-01`);
  const [bulkEndDate, setBulkEndDate] = useState(`${selectedYear}-12-31`);
  const [bulkOnlyMoved, setBulkOnlyMoved] = useState(true);
  const [bulkPrinting, setBulkPrinting] = useState(false);
  const [bulkProgress, setBulkProgress] = useState('');
  const [bulkError, setBulkError] = useState('');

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
    const end = Math.max(currentYear, getCurrentMytYear());
    const list: number[] = [];
    for (let y = start; y <= end; y++) list.push(y);
    return list;
  }, [currentYear]);

  const { items, almariOptions, loading, error, refetch } = useStockSummaries(selectedYear);

  const loadInactiveItems = useCallback(async () => {
    const supabase = createClient();
    const { data } = await supabase
      .from('v_items_officer')
      .select('id, item_code, name, unit, unit_price, current_stock, minimum_stock, archived_reason, archived_at, cabinet_name, category_name')
      .eq('is_active', false)
      .order('item_code', { ascending: true });

    const mapped: ArchivedItemSummary[] = (data ?? []).map((row: any) => {
      const qty = Number(row.current_stock ?? 0);
      const price = Number(row.unit_price ?? 0);
      const min = Number(row.minimum_stock ?? 1);
      return {
        id: row.id,
        no_kod: String(row.item_code ?? '').trim(),
        perihal_stok: String(row.name ?? '—').trim(),
        almari: String(row.cabinet_name ?? 'TIADA ALMARI').trim().toUpperCase(),
        kategori: String(row.category_name ?? 'Umum').trim(),
        unit: String(row.unit ?? 'UNIT').trim().toUpperCase(),
        harga_seunit: price,
        baki_semasa: qty,
        nilai_stok: Number((qty * price).toFixed(2)),
        paras_min: min,
        paras_menokok: min * 2,
        paras_maks: min * 3,
        quarter_closes: [qty, qty, qty, qty],
        has_year_data: false,
        archived_reason: row.archived_reason ?? null,
        archived_at: row.archived_at ?? null,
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
        const esc = (v: string) => {
          const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
          return `"${safe.replace(/"/g, '""')}"`;
        };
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
    a.download = buildKadStokCsvFilename(selectedYear);
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleBulkPrintKewps3 = async () => {
    setBulkError('');
    setBulkPrinting(true);
    setBulkProgress('Memuatkan rekod transaksi lejar...');
    try {
      const supabase = createClient();
      const targetItems = items.filter(
        (it) => selectedAlmari === 'Semua' || it.almari === selectedAlmari
      );
      if (targetItems.length === 0) {
        setBulkError('Tiada item aktif dalam skop yang dipilih.');
        setBulkPrinting(false);
        setBulkProgress('');
        return;
      }

      const [allTxs, deptList] = await Promise.all([
        fetchAllPaged((from, to) =>
          supabase
            .from('inventory_transactions')
            .select(
              'id, item_id, transaction_type, quantity, unit_price, balance_after, supplier_name, remarks, reference_no, transaction_date, department_id, model_label'
            )
            .order('transaction_date', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to)
        ),
        getCachedDepartments(supabase),
      ]);

      const deptMap = new Map<any, string>();
      for (const d of deptList) deptMap.set(d.id, d.name);

      const txByItem = new Map<string, Kewps3TxInput[]>();
      for (const t of allTxs as any[]) {
        const key = String(t.item_id);
        const arr = txByItem.get(key) ?? [];
        arr.push({
          id: t.id,
          transaction_type: t.transaction_type,
          quantity: Number(t.quantity ?? 0),
          unit_price: Number(t.unit_price ?? 0),
          balance_after: t.balance_after !== null ? Number(t.balance_after) : null,
          supplier_name: t.supplier_name ?? null,
          remarks: t.remarks ?? null,
          reference_no: t.reference_no ?? null,
          transaction_date: t.transaction_date,
          department_name: deptMap.get(t.department_id) ?? null,
          model_label: t.model_label === 'Model Baru' ? 'Model Baru' : 'Model Lama',
        });
        txByItem.set(key, arr);
      }

      const timeline: Kewps3TimelineFilter = {
        mode: bulkMode,
        year: selectedYear,
        quarter: bulkQuarter,
        startDate: bulkStartDate,
        endDate: bulkEndDate,
      };

      const computed = targetItems.map((it) =>
        computeKewps3CardData(it, txByItem.get(String(it.id)) ?? [], timeline)
      );
      const cardsToPrint = bulkOnlyMoved
        ? computed.filter((c) => c.hasMovement)
        : computed;

      if (cardsToPrint.length === 0) {
        setBulkError(
          'Tiada item mempunyai pergerakan dalam tempoh yang dipilih. Pilih "Semua item aktif" jika ingin mencetak semua kad.'
        );
        setBulkPrinting(false);
        setBulkProgress('');
        return;
      }

      setBulkProgress(`Menjana ${cardsToPrint.length} kad stok KEW.PS-3...`);
      const html = buildKewps3BulkHtml(cardsToPrint, timeline, selectedAlmari);
      setShowBulkPrintModal(false);
      setBulkPrinting(false);
      setBulkProgress('');
      printHtmlViaHiddenIframe(html);
    } catch (err: unknown) {
      setBulkError(
        err instanceof Error ? err.message : 'Gagal menjana cetakan gabungan KEW.PS-3.'
      );
      setBulkPrinting(false);
      setBulkProgress('');
    }
  };

  const openDeleteOrArchiveModal = async (target: StockItemSummary) => {
    setDeleteTarget(target);
    setDeleteReason('');
    setDeleteError('');
    setDeleteHistoryLoading(true);
    const supabase = createClient();
    const { data, error: histErr } = await supabase.rpc('get_item_history_status', {
      p_item_id: Number(target.id),
    });
    setDeleteHistoryLoading(false);
    if (histErr || !data) {
      setDeleteHasHistory(true);
      setDeleteHistoryMeta({ tx: 0, req: 0, closing: 0 });
      return;
    }
    const res = data as { has_history?: boolean; tx_count?: number; request_count?: number; closing_count?: number };
    setDeleteHasHistory(Boolean(res.has_history));
    setDeleteHistoryMeta({
      tx: res.tx_count ?? 0,
      req: res.request_count ?? 0,
      closing: res.closing_count ?? 0,
    });
  };

  const handleConfirmDeleteOrArchive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteTarget) return;
    setDeleteError('');
    if (deleteHasHistory && !deleteReason.trim()) {
      setDeleteError('Sebab pengarkiban wajib diisi.');
      return;
    }

    setDeletingItem(true);
    const supabase = createClient();
    const { data, error: delErr } = await supabase.rpc('delete_or_archive_item', {
      p_item_id: Number(deleteTarget.id),
      p_reason: deleteReason.trim() || null,
    });
    setDeletingItem(false);

    if (delErr) {
      setDeleteError(delErr.message);
      return;
    }

    const mode = (data as { mode?: string } | null)?.mode;
    invalidateStockSummariesCache();
    setDeleteTarget(null);
    setSelectedItem(null);
    setNotice(
      mode === 'HARD_DELETED'
        ? `Item "${deleteTarget.no_kod}" telah dipadam kekal daripada pangkalan data.`
        : `Item "${deleteTarget.no_kod}" telah diarkibkan dan disembunyikan daripada katalog staf.`
    );
    await Promise.all([refetch(), loadInactiveItems()]);
    onCatalogChanged?.();
  };

  const handleRestoreItem = async (target: StockItemSummary) => {
    setRestoringId(target.id);
    const supabase = createClient();
    const { error: resErr } = await supabase.rpc('restore_archived_item', {
      p_item_id: Number(target.id),
      p_reason: 'Dipulihkan oleh Admin daripada senarai arkib',
    });
    setRestoringId(null);

    if (resErr) {
      setNotice(`Gagal memulihkan item: ${resErr.message}`);
      return;
    }

    invalidateStockSummariesCache();
    setSelectedItem(null);
    setNotice(`Item "${target.no_kod} — ${target.perihal_stok}" berjaya dipulihkan ke katalog aktif.`);
    await Promise.all([refetch(), loadInactiveItems()]);
    onCatalogChanged?.();
  };

  const archivedIdSet = useMemo(
    () => new Set(inactiveItems.map((i) => String(i.id))),
    [inactiveItems]
  );

  if (selectedItem) {
    const isSelArchived = archivedIdSet.has(String(selectedItem.id));
    return (
      <>
        <KadStokItemDetail
          item={selectedItem}
          year={selectedYear}
          currentYear={currentYear}
          isArchived={isSelArchived}
          onBack={() => setSelectedItem(null)}
          onEditItem={() => setModalItemId(selectedItem.id)}
          onDeleteOrArchiveItem={() => openDeleteOrArchiveModal(selectedItem)}
          onRestoreItem={() => handleRestoreItem(selectedItem)}
          onLedgerMutated={async () => {
            await Promise.all([refetch(), loadInactiveItems()]);
            onCatalogChanged?.();
          }}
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
        {deleteTarget && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#5138a1]/60 p-4 backdrop-blur-xs"
            role="dialog"
            aria-modal="true"
            aria-label="Padam atau Arkib Item"
          >
            <form
              onSubmit={handleConfirmDeleteOrArchive}
              className="w-full max-w-md space-y-4 rounded-2xl border border-rose-200 bg-white p-6 shadow-2xl"
            >
              <h3 className="text-base font-bold text-[#5138a1]">
                {deleteHistoryLoading
                  ? 'Menyemak Sejarah Item...'
                  : deleteHasHistory
                  ? 'Arkibkan Item'
                  : 'Padam Kekal Item'}
              </h3>
              <p className="text-xs font-semibold text-slate-700">
                {deleteTarget.no_kod} — {deleteTarget.perihal_stok}
              </p>

              {!deleteHistoryLoading && (
                <div
                  className={`rounded-xl border p-3 text-xs ${
                    deleteHasHistory
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-rose-200 bg-rose-50 text-rose-800'
                  }`}
                >
                  {deleteHasHistory ? (
                    <>
                      Item ini mempunyai sejarah rekod ({deleteHistoryMeta.tx} transaksi lejar,{' '}
                      {deleteHistoryMeta.req} rekod permohonan
                      {deleteHistoryMeta.closing > 0
                        ? `, ${deleteHistoryMeta.closing} rekod penutupan tahunan`
                        : ''}
                      ). Bagi menjaga integriti audit KEW.PS-3,
                      item ini akan <strong>diarkibkan</strong> (disembunyikan daripada staf) dan boleh
                      dipulihkan semula bila-bila masa.
                    </>
                  ) : (
                    <>
                      Item ini <strong>tiada sejarah transaksi atau permohonan</strong>. Item akan
                      dipadam secara kekal daripada sistem.
                    </>
                  )}
                </div>
              )}

              {deleteError && (
                <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-700">
                  {deleteError}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-bold text-[#5138a1]">
                  {deleteHasHistory ? 'Sebab Pengarkiban *' : 'Sebab Padam (Pilihan)'}
                </label>
                <textarea
                  rows={2}
                  required={deleteHasHistory}
                  value={deleteReason}
                  onChange={(e) => setDeleteReason(e.target.value)}
                  placeholder={
                    deleteHasHistory
                      ? 'Cth: Item tidak lagi dibekalkan / diganti model baharu...'
                      : 'Cth: Item didaftarkan secara tersilap...'
                  }
                  className="w-full rounded-xl border border-[#e9d5ff] px-3 py-2 text-xs text-slate-800 focus:border-[#6d55b8] focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setDeleteTarget(null)}
                  className="rounded-xl bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={deletingItem || deleteHistoryLoading}
                  className={`rounded-xl px-4 py-2 text-xs font-bold text-white disabled:opacity-50 ${
                    deleteHasHistory
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-rose-600 hover:bg-rose-700'
                  }`}
                >
                  {deletingItem
                    ? 'Memproses...'
                    : deleteHasHistory
                    ? 'Arkibkan Item'
                    : 'Padam Kekal'}
                </button>
              </div>
            </form>
          </div>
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
            onClick={() => {
              setBulkMode('FULL_YEAR');
              setBulkStartDate(`${selectedYear}-01-01`);
              setBulkEndDate(`${selectedYear}-12-31`);
              setBulkError('');
              setBulkProgress('');
              setShowBulkPrintModal(true);
            }}
            disabled={loading || error || items.length === 0}
            className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-[#d8b4fe] bg-[#f5f3ff] px-3.5 py-2 text-xs font-bold text-[#5138a1] shadow-sm transition hover:bg-[#ede9fe] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span>Cetak Semua KEW.PS-3</span>
          </button>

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

      {/* Active / All / Archived Status Filter Chips */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'ACTIVE', label: `Aktif (${items.length})` },
            { id: 'ALL', label: `Semua Item (${items.length + inactiveItems.length})` },
            { id: 'INACTIVE', label: `Lihat Item Arkib (${inactiveItems.length})` },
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
            {pagedItems.map((item) => {
              const isItemArchived = archivedIdSet.has(String(item.id));
              const archivedMeta = isItemArchived
                ? inactiveItems.find((x) => String(x.id) === String(item.id))
                : null;
              return (
                <div key={item.no_kod} className="flex flex-col gap-1.5">
                  <ItemCard item={item} onSelect={setSelectedItem} />
                  {isItemArchived && (
                    <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/90 px-3 py-2 text-[11px]">
                      <span className="truncate font-medium text-amber-900" title={archivedMeta?.archived_reason || 'Diarkibkan'}>
                        Arkib{archivedMeta?.archived_reason ? `: ${archivedMeta.archived_reason}` : ''}
                      </span>
                      <button
                        type="button"
                        disabled={restoringId === item.id}
                        onClick={() => handleRestoreItem(item)}
                        className="shrink-0 cursor-pointer rounded-lg bg-[#5138a1] px-2.5 py-1 text-[10px] font-bold text-white hover:bg-[#432b85] disabled:opacity-50"
                      >
                        {restoringId === item.id ? 'Memulih...' : 'Pulihkan'}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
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

      {/* Modal: Cetak Semua KEW.PS-3 (1 PDF Gabungan) */}
      {showBulkPrintModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#5138a1]/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Cetak Semua KEW.PS-3"
        >
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-[#ede9fe] bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#5138a1]">
                  Cetak Semua KEW.PS-3 (PDF Gabungan)
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Skop Almari: <strong>{selectedAlmari === 'Semua' ? 'Semua Almari' : selectedAlmari}</strong>
                </p>
              </div>
              <button
                type="button"
                disabled={bulkPrinting}
                onClick={() => setShowBulkPrintModal(false)}
                className="rounded-lg px-2 py-1 text-xs font-bold text-slate-400 hover:bg-slate-100"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="mb-1.5 block text-xs font-bold text-[#5138a1]">
                  1. Pilih Tempoh
                </label>
                <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-[#e9d5ff] bg-[#f5f3ff] p-1">
                  {(
                    [
                      { id: 'FULL_YEAR', label: `Tahun Penuh (${selectedYear})` },
                      { id: 'QUARTER', label: 'Suku Tahun' },
                      { id: 'DATE_RANGE', label: 'Julat Tarikh' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={bulkPrinting}
                      onClick={() => setBulkMode(opt.id)}
                      className={`cursor-pointer rounded-lg px-2 py-1.5 text-[11px] font-bold transition ${
                        bulkMode === opt.id
                          ? 'bg-[#5138a1] text-white shadow-xs'
                          : 'text-[#5138a1] hover:bg-white/70'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {bulkMode === 'QUARTER' && (
                <div className="grid grid-cols-4 gap-1.5">
                  {([1, 2, 3, 4] as const).map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={bulkPrinting}
                      onClick={() => setBulkQuarter(q)}
                      className={`cursor-pointer rounded-xl border py-2 text-xs font-bold transition ${
                        bulkQuarter === q
                          ? 'border-[#5138a1] bg-[#5138a1] text-white'
                          : 'border-[#e9d5ff] bg-white text-[#5138a1] hover:bg-[#f5f3ff]'
                      }`}
                    >
                      Suku {q}
                    </button>
                  ))}
                </div>
              )}

              {bulkMode === 'DATE_RANGE' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-bold text-[#5138a1]">Tarikh Mula</label>
                    <input
                      type="date"
                      value={bulkStartDate}
                      onChange={(e) => setBulkStartDate(e.target.value)}
                      className="w-full rounded-xl border border-[#e9d5ff] px-3 py-2 text-xs font-semibold text-[#5138a1]"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-bold text-[#5138a1]">Tarikh Tamat</label>
                    <input
                      type="date"
                      value={bulkEndDate}
                      onChange={(e) => setBulkEndDate(e.target.value)}
                      className="w-full rounded-xl border border-[#e9d5ff] px-3 py-2 text-xs font-semibold text-[#5138a1]"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-xs font-bold text-[#5138a1]">
                  2. Skop Item
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={bulkPrinting}
                    onClick={() => setBulkOnlyMoved(true)}
                    className={`cursor-pointer rounded-xl border px-3 py-2 text-left text-xs font-bold transition ${
                      bulkOnlyMoved
                        ? 'border-[#5138a1] bg-[#f5f3ff] text-[#5138a1]'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    Hanya item ada pergerakan
                  </button>
                  <button
                    type="button"
                    disabled={bulkPrinting}
                    onClick={() => setBulkOnlyMoved(false)}
                    className={`cursor-pointer rounded-xl border px-3 py-2 text-left text-xs font-bold transition ${
                      !bulkOnlyMoved
                        ? 'border-[#5138a1] bg-[#f5f3ff] text-[#5138a1]'
                        : 'border-slate-200 bg-white text-slate-600'
                    }`}
                  >
                    Semua item aktif ({items.length})
                  </button>
                </div>
              </div>

              {bulkProgress && (
                <p className="rounded-xl border border-[#e9d5ff] bg-[#f5f3ff] px-3 py-2 text-xs font-bold text-[#5138a1]">
                  {bulkProgress}
                </p>
              )}

              {bulkError && (
                <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">
                  {bulkError}
                </p>
              )}

              <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                Setiap kad stok bermula pada halaman A4 Landskap baharu dalam satu fail PDF gabungan. Nyah-tanda <strong>&lsquo;Headers and footers&rsquo;</strong> dalam tetingkap cetak jika tarikh/URL pelayar kelihatan.
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={bulkPrinting}
                onClick={() => setShowBulkPrintModal(false)}
                className="rounded-xl bg-[#f5f3ff] px-4 py-2 text-xs font-bold text-[#5138a1]"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={bulkPrinting}
                onClick={handleBulkPrintKewps3}
                className="cursor-pointer rounded-xl bg-[#5138a1] px-4 py-2 text-xs font-bold text-white hover:bg-[#432b85] disabled:opacity-50"
              >
                {bulkPrinting ? 'Menjana...' : 'Cetak / Simpan PDF'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}