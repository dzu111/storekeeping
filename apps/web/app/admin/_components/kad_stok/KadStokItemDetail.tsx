'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '../../../../lib/supabase/client';
import { getCachedDepartments } from '../../_lib/adminLookupCache';
import {
  formatCurrencyRM,
  formatInt,
  getStockStatus,
  StockItemSummary,
} from '../../_lib/stockRegisterHelpers';

type LedgerRow = {
  id: number | string;
  transaction_type: string;
  quantity: number;
  unit_price: number;
  balance_after: number | null;
  supplier_name: string | null;
  remarks: string | null;
  reference_no: string | null;
  transaction_date: string;
  department_name: string | null;
};

type FifoLayer = {
  qty: number;
  price: number;
};

const txMemoryCache = new Map<string, LedgerRow[]>();
let cachedDeptMap: Map<any, string> | null = null;

export function invalidateKadStokDetailCache(itemId?: number | string) {
  if (itemId !== undefined) {
    txMemoryCache.delete(String(itemId));
    return;
  }
  txMemoryCache.clear();
}

const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;

const QUARTER_STYLES = [
  {
    name: 'Suku 1',
    range: 'Jan – Mac',
    dot: 'bg-emerald-600',
    badge: 'bg-emerald-100 text-emerald-800 border-emerald-200',
    section: 'border-emerald-200/80 bg-emerald-50/25',
    rowBorder: 'border-l-emerald-600 bg-white',
    emptyBorder: 'border-emerald-200/70 bg-white/70 text-emerald-800/70',
  },
  {
    name: 'Suku 2',
    range: 'Apr – Jun',
    dot: 'bg-sky-600',
    badge: 'bg-sky-100 text-sky-800 border-sky-200',
    section: 'border-sky-200/80 bg-sky-50/25',
    rowBorder: 'border-l-sky-600 bg-white',
    emptyBorder: 'border-sky-200/70 bg-white/70 text-sky-800/70',
  },
  {
    name: 'Suku 3',
    range: 'Jul – Sep',
    dot: 'bg-violet-600',
    badge: 'bg-violet-100 text-violet-800 border-violet-200',
    section: 'border-violet-200/80 bg-violet-50/25',
    rowBorder: 'border-l-violet-600 bg-white',
    emptyBorder: 'border-violet-200/70 bg-white/70 text-violet-800/70',
  },
  {
    name: 'Suku 4',
    range: 'Okt – Dis',
    dot: 'bg-rose-600',
    badge: 'bg-rose-100 text-rose-800 border-rose-200',
    section: 'border-rose-200/80 bg-rose-50/25',
    rowBorder: 'border-l-rose-600 bg-white',
    emptyBorder: 'border-rose-200/70 bg-white/70 text-rose-800/70',
  },
];

function parseMytDateFast(iso: string) {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return { year: 2026, quarter: 0, label: '—' };
  const d = new Date(ms + MYT_OFFSET_MS);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  return {
    year,
    quarter: Math.min(3, Math.max(0, Math.floor((month - 1) / 3))),
    label: `${String(day).padStart(2, '0')}.${String(month).padStart(2, '0')}.${year}`,
  };
}

function formatFifoBreakdown(layers: FifoLayer[], fallbackPrice: number): string {
  const nonEmpty = layers.filter((l) => l.qty > 0);
  if (nonEmpty.length === 0) {
    return `@ ${formatCurrencyRM(fallbackPrice)}`;
  }

  const grouped: FifoLayer[] = [];
  for (const l of nonEmpty) {
    const existing = grouped.find((g) => Math.abs(g.price - l.price) < 0.0001);
    if (existing) {
      existing.qty += l.qty;
    } else {
      grouped.push({ qty: l.qty, price: l.price });
    }
  }

  if (grouped.length === 1) {
    return `@ ${formatCurrencyRM(grouped[0].price)}`;
  }

  return grouped
    .map((g) => `(${formatInt(g.qty)} × ${formatCurrencyRM(g.price)})`)
    .join(' + ');
}

export function KadStokItemDetail({
  item,
  year,
  currentYear,
  onBack,
  onEditItem,
}: {
  item: StockItemSummary;
  year: number;
  currentYear: number;
  onBack: () => void;
  onEditItem?: () => void;
}) {
  const cacheKey = String(item.id);
  const [loading, setLoading] = useState(!txMemoryCache.has(cacheKey));
  const [txs, setTxs] = useState<LedgerRow[]>(txMemoryCache.get(cacheKey) ?? []);
  const [activeTab, setActiveTab] = useState<'ringkasan' | 'kad' | 'verifikasi'>('ringkasan');
  const [physicalCount, setPhysicalCount] = useState<number>(item.baki_semasa);

  const loadTransactions = useCallback(async () => {
    const cached = txMemoryCache.get(cacheKey);
    if (cached) {
      setTxs(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }

    try {
      const supabase = createClient();

      const [txRes, deptList] = await Promise.all([
        supabase
          .from('inventory_transactions')
          .select(
            'id, transaction_type, quantity, unit_price, balance_after, supplier_name, remarks, reference_no, transaction_date, department_id'
          )
          .eq('item_id', item.id)
          .order('transaction_date', { ascending: true })
          .order('id', { ascending: true }),
        cachedDeptMap ? Promise.resolve(null) : getCachedDepartments(supabase),
      ]);

      if (!cachedDeptMap && deptList) {
        const m = new Map<any, string>();
        for (const d of deptList) m.set(d.id, d.name);
        cachedDeptMap = m;
      }

      const mapped: LedgerRow[] = (txRes.data ?? []).map((t: any) => ({
        id: t.id,
        transaction_type: t.transaction_type,
        quantity: Number(t.quantity ?? 0),
        unit_price: Number(t.unit_price ?? item.harga_seunit),
        balance_after: t.balance_after !== null ? Number(t.balance_after) : null,
        supplier_name: t.supplier_name ?? null,
        remarks: t.remarks ?? null,
        reference_no: t.reference_no ?? null,
        transaction_date: t.transaction_date,
        department_name: cachedDeptMap?.get(t.department_id) ?? null,
      }));

      txMemoryCache.set(cacheKey, mapped);
      setTxs(mapped);
    } catch (err) {
      console.error('[KadStokDetail] Failed to load transactions:', err);
    } finally {
      setLoading(false);
    }
  }, [cacheKey, item.id, item.harga_seunit]);

  useEffect(() => {
    loadTransactions();
  }, [loadTransactions]);

  const summary = useMemo(() => {
    const layers: FifoLayer[] = [];
    let run = 0;

    const sumLayerVal = () =>
      Number(layers.reduce((s, l) => s + l.qty * l.price, 0).toFixed(2));

    const enriched = txs.map((t) => {
      const parsedDate = parseMytDateFast(t.transaction_date);
      let lineValue = 0;

      if (t.quantity > 0) {
        const px = t.unit_price > 0 ? t.unit_price : item.harga_seunit;
        lineValue = Number((t.quantity * px).toFixed(2));
        layers.push({ qty: t.quantity, price: px });
      } else if (t.quantity < 0) {
        let toDeduct = Math.abs(t.quantity);
        let deductedVal = 0;

        while (toDeduct > 0 && layers.length > 0) {
          const head = layers[0];
          if (head.qty <= toDeduct) {
            deductedVal += head.qty * head.price;
            toDeduct -= head.qty;
            layers.shift();
          } else {
            deductedVal += toDeduct * head.price;
            head.qty -= toDeduct;
            toDeduct = 0;
          }
        }

        if (toDeduct > 0) {
          const fallbackPx = t.unit_price > 0 ? t.unit_price : item.harga_seunit;
          deductedVal += toDeduct * fallbackPx;
        }

        lineValue = Number(deductedVal.toFixed(2));
      }

      run = t.balance_after !== null ? t.balance_after : run + t.quantity;

      return {
        ...t,
        runningBalance: run,
        lineValue,
        snapshotLayers: layers.map((l) => ({ ...l })),
        snapshotValue: sumLayerVal(),
        ...parsedDate,
      };
    });

    const prior = enriched.filter((t) => t.year < year);
    const upToSelectedYear = enriched.filter((t) => t.year <= year);
    const current = enriched.filter((t) => t.year === year);

    const lastPrior = prior.length > 0 ? prior[prior.length - 1] : null;
    const opening = lastPrior ? lastPrior.runningBalance : 0;
    const openingValue = lastPrior ? lastPrior.snapshotValue : 0;
    const openingLayers = lastPrior ? lastPrior.snapshotLayers : [];

    const totalIn = current.filter((t) => t.quantity > 0).reduce((s, t) => s + t.quantity, 0);
    const totalOut = current
      .filter((t) => t.quantity < 0)
      .reduce((s, t) => s + Math.abs(t.quantity), 0);
    const totalValIn = Number(
      current
        .filter((t) => t.quantity > 0)
        .reduce((s, t) => s + t.lineValue, 0)
        .toFixed(2)
    );
    const totalValOut = Number(
      current
        .filter((t) => t.quantity < 0)
        .reduce((s, t) => s + t.lineValue, 0)
        .toFixed(2)
    );

    const lastInYear =
      upToSelectedYear.length > 0 ? upToSelectedYear[upToSelectedYear.length - 1] : null;

    const close =
      current.length > 0
        ? current[current.length - 1].runningBalance
        : year === currentYear && enriched.length === 0
        ? item.baki_semasa
        : opening;

    const closingValue = lastInYear
      ? lastInYear.snapshotValue
      : year === currentYear && enriched.length === 0
      ? Number((item.baki_semasa * item.harga_seunit).toFixed(2))
      : openingValue;

    const activeLayers: FifoLayer[] = lastInYear
      ? lastInYear.snapshotLayers
      : year === currentYear && enriched.length === 0 && item.baki_semasa > 0
      ? [{ qty: item.baki_semasa, price: item.harga_seunit }]
      : openingLayers;

    let runningQuarterBal = opening;
    let runningQuarterVal = openingValue;
    const quarters = [0, 1, 2, 3].map((qIdx) => {
      const rows = current.filter((t) => t.quarter === qIdx);
      const inQty = rows.filter((t) => t.quantity > 0).reduce((s, t) => s + t.quantity, 0);
      const outQty = rows
        .filter((t) => t.quantity < 0)
        .reduce((s, t) => s + Math.abs(t.quantity), 0);
      if (rows.length > 0) {
        runningQuarterBal = rows[rows.length - 1].runningBalance;
        runningQuarterVal = rows[rows.length - 1].snapshotValue;
      }
      return {
        qIdx,
        rows,
        inQty,
        outQty,
        closeBal: runningQuarterBal,
        closeVal: runningQuarterVal,
      };
    });

    return {
      opening,
      openingValue,
      close,
      closingValue,
      activeLayers,
      totalIn,
      totalOut,
      totalValIn,
      totalValOut,
      yearTxs: current,
      quarters,
    };
  }, [txs, year, currentYear, item.baki_semasa, item.harga_seunit]);

  useEffect(() => {
    setPhysicalCount(summary.close);
  }, [summary.close]);

  const status = getStockStatus({
    baki_semasa: summary.close,
    paras_min: item.paras_min,
    paras_menokok: item.paras_menokok,
  });

  const maxQuarterQty = Math.max(
    1,
    ...summary.quarters.map((q) => Math.max(q.inQty, q.outQty))
  );

  const meterScale = Math.max(1, item.paras_maks * 1.35);
  const posCurrent = Math.max(0, Math.min(100, (summary.close / meterScale) * 100));
  const posMin = Math.max(0, Math.min(100, (item.paras_min / meterScale) * 100));
  const posReorder = Math.max(0, Math.min(100, (item.paras_menokok / meterScale) * 100));
  const diffVerif = physicalCount - summary.close;

  const priceBreakdownText = formatFifoBreakdown(summary.activeLayers, item.harga_seunit);

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {/* Back link */}
      <button
        type="button"
        onClick={onBack}
        className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-bold text-[#5138a1] transition hover:text-[#6d55b8]"
      >
        <span>&larr;</span>
        <span>Kembali ke Daftar Stok</span>
      </button>

      {/* Archive lock banner */}
      {year < currentYear && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <strong>Tahun {year} telah disahkan dan dikunci.</strong> Paparan adalah baca sahaja.
        </div>
      )}

      {/* Document Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-white px-2.5 py-1 font-mono text-xs font-extrabold text-[#5138a1] shadow-sm">
              {item.no_kod}
            </span>
            <span className="rounded-full bg-white px-3 py-0.5 text-xs font-semibold text-slate-600">
              {item.almari}
            </span>
            <span className="rounded-full bg-white px-3 py-0.5 text-xs font-semibold text-slate-600">
              {item.kategori}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-bold ${status.badgeClass}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${status.dotClass}`} />
              {status.label}
            </span>
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#5138a1]">
            {item.perihal_stok}
          </h1>
          <p className="text-xs text-slate-500">
            Kad Kawalan Stok KEW.PS-3 · Stor Pusat · Jabatan Perbendaharaan, Majlis Daerah Raub ({year})
          </p>
        </div>

        <div className="flex items-center gap-2 print:hidden">
          {onEditItem && (
            <button
              type="button"
              onClick={onEditItem}
              className="cursor-pointer rounded-xl border border-[#6d55b8] bg-white px-4 py-2 text-xs font-bold text-[#5138a1] shadow-sm transition hover:bg-[#f5f3ff]"
            >
              Edit Item
            </button>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="cursor-pointer rounded-xl bg-[#5138a1] px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#432b85]"
          >
            Cetak Kad
          </button>
        </div>
      </div>

      {/* 5 KPI Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-2xl border border-[#e9d5ff] bg-white p-4 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Baki Semasa</p>
          <p className="mt-1 text-xl font-extrabold text-[#5138a1] tabular-nums">
            {formatInt(summary.close)}{' '}
            <span className="text-xs font-semibold text-slate-400">{item.unit}</span>
          </p>
          <p className="mt-1 text-[11px] text-slate-500">Awal tahun {formatInt(summary.opening)}</p>
        </div>

        <div className="rounded-2xl border border-[#e9d5ff] bg-white p-4 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Nilai Stok</p>
          <p className="mt-1 text-xl font-extrabold text-[#5138a1] tabular-nums">
            {formatCurrencyRM(summary.closingValue)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {priceBreakdownText}
          </p>
        </div>

        <div className="rounded-2xl border border-[#e9d5ff] bg-white p-4 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Jumlah Terimaan</p>
          <p className="mt-1 text-xl font-extrabold text-emerald-700 tabular-nums">
            {loading ? '…' : formatInt(summary.totalIn)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">{formatCurrencyRM(summary.totalValIn)}</p>
        </div>

        <div className="rounded-2xl border border-[#e9d5ff] bg-white p-4 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Jumlah Keluaran</p>
          <p className="mt-1 text-xl font-extrabold text-rose-700 tabular-nums">
            {loading ? '…' : formatInt(summary.totalOut)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">{formatCurrencyRM(summary.totalValOut)}</p>
        </div>

        <div className="rounded-2xl border border-[#e9d5ff] bg-white p-4 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Paras Stok</p>
          <p className="mt-1 text-base font-extrabold text-[#5138a1] tabular-nums">
            {item.paras_min} / {item.paras_menokok} / {item.paras_maks}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">Min / Menokok / Maks</p>
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex gap-2 border-b border-[#e9d5ff]">
        {[
          { id: 'ringkasan', label: 'Ringkasan' },
          { id: 'kad', label: 'Bahagian B — Transaksi Stok' },
          { id: 'verifikasi', label: 'Verifikasi' },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setActiveTab(t.id as typeof activeTab)}
            className={`cursor-pointer border-b-2 px-4 py-2.5 text-xs font-bold transition ${
              activeTab === t.id
                ? 'border-[#5138a1] text-[#5138a1]'
                : 'border-transparent text-slate-500 hover:text-[#5138a1]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* TAB 1: RINGKASAN */}
      {activeTab === 'ringkasan' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <div className="rounded-2xl border border-[#e9d5ff] bg-white p-5 shadow-sm">
              <h2 className="text-sm font-bold text-[#5138a1]">Paras Stok</h2>
              <p className="text-xs text-slate-500">
                Kedudukan baki semasa berbanding paras minimum, menokok dan maksimum.
              </p>
              <div className="mt-4">
                <div className="relative h-2.5 rounded-full bg-gradient-to-r from-rose-200 via-amber-200 to-emerald-200">
                  <div
                    className="absolute -top-1 h-4 w-0.5 bg-slate-500"
                    style={{ left: `${posMin}%` }}
                  />
                  <div
                    className="absolute -top-1 h-4 w-0.5 bg-slate-500"
                    style={{ left: `${posReorder}%` }}
                  />
                  <div
                    className="absolute -top-1.5 h-5 w-1 rounded bg-[#5138a1]"
                    style={{ left: `calc(${posCurrent}% - 2px)` }}
                  />
                </div>
                <div className="mt-2 flex justify-between text-[11px] font-semibold text-slate-500">
                  <span>Min {item.paras_min}</span>
                  <span>Menokok {item.paras_menokok}</span>
                  <span>Maks {item.paras_maks}</span>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-[#e9d5ff] bg-white p-5 shadow-sm">
              <h2 className="text-sm font-bold text-[#5138a1]">
                Pergerakan Suku Tahunan {year}
              </h2>
              <p className="text-xs text-slate-500">Terimaan vs keluaran mengikut suku tahun.</p>
              <div className="mt-4 flex h-40 items-end gap-4 pt-4">
                {summary.quarters.map((q) => {
                  const hIn = Math.max(4, Math.round((q.inQty / maxQuarterQty) * 116));
                  const hOut = Math.max(4, Math.round((q.outQty / maxQuarterQty) * 116));
                  return (
                    <div key={q.qIdx} className="flex flex-1 flex-col items-center gap-2">
                      <div className="flex items-end gap-1.5">
                        <div
                          title={`Terimaan S${q.qIdx + 1}: ${q.inQty}`}
                          style={{ height: `${hIn}px` }}
                          className="w-4 rounded-t bg-emerald-600"
                        />
                        <div
                          title={`Keluaran S${q.qIdx + 1}: ${q.outQty}`}
                          style={{ height: `${hOut}px` }}
                          className="w-4 rounded-t bg-amber-500"
                        />
                      </div>
                      <span className="text-xs font-bold text-slate-500">S{q.qIdx + 1}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="rounded-2xl border border-[#e9d5ff] bg-white p-5 shadow-sm">
            <h2 className="text-sm font-bold text-[#5138a1]">Butiran Stok</h2>
            <div className="mt-3 divide-y divide-slate-100 text-xs">
              <div className="flex justify-between py-2.5">
                <span className="text-slate-500">No. Kad</span>
                <span className="font-mono font-bold text-[#5138a1]">{item.no_kod}</span>
              </div>
              <div className="flex justify-between py-2.5">
                <span className="text-slate-500">Unit Pengukuran</span>
                <span className="font-semibold">{item.unit}</span>
              </div>
              <div className="flex justify-between gap-3 py-2.5">
                <span className="text-slate-500">Harga Seunit (FIFO)</span>
                <span className="text-right font-semibold tabular-nums">
                  {priceBreakdownText.replace(/^@\s*/, '')}
                </span>
              </div>
              <div className="flex justify-between py-2.5">
                <span className="text-slate-500">Kategori</span>
                <span className="font-semibold">{item.kategori}</span>
              </div>
              <div className="flex justify-between py-2.5">
                <span className="text-slate-500">Lokasi</span>
                <span className="font-semibold">{item.almari}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: BAHAGIAN B — TRANSAKSI STOK (SEMUA 4 SUKU TAHUN) */}
      {activeTab === 'kad' && (
        <div className="overflow-hidden rounded-2xl border border-[#e9d5ff] bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-5">
            <div>
              <h2 className="text-sm font-bold text-[#5138a1]">
                Bahagian B — Transaksi Stok {year}
              </h2>
              <p className="text-xs text-slate-500">
                Setiap transaksi dibahagikan mengikut 4 suku tahun ({summary.yearTxs.length} transaksi)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {QUARTER_STYLES.map((qs) => (
                <span
                  key={qs.name}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${qs.badge}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${qs.dot}`} />
                  {qs.name}
                </span>
              ))}
            </div>
          </div>

          <div className="space-y-4 p-5">
            <div className="flex items-center justify-between rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3">
              <div>
                <p className="text-xs font-bold text-amber-900">Baki Dibawa Ke Hadapan</p>
                <p className="text-[11px] text-amber-700">
                  Stok awal tahun {year} · {formatCurrencyRM(summary.openingValue)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-lg font-extrabold text-amber-900 tabular-nums">
                  {formatInt(summary.opening)}
                </p>
                <p className="text-[10px] font-bold uppercase text-amber-700">{item.unit}</p>
              </div>
            </div>

            {loading ? (
              <p className="py-8 text-center text-xs text-slate-500">Memuatkan rekod transaksi…</p>
            ) : (
              <div className="space-y-3.5">
                {QUARTER_STYLES.map((qs, idx) => {
                  const qData = summary.quarters[idx];
                  const hasRows = qData && qData.rows.length > 0;
                  return (
                    <div
                      key={qs.name}
                      className={`rounded-2xl border p-3.5 transition ${qs.section}`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold ${qs.badge}`}
                          >
                            <span className={`h-2 w-2 rounded-full ${qs.dot}`} />
                            {qs.name}
                          </span>
                          <span className="font-medium text-slate-600">{qs.range}</span>
                          <span className="text-slate-400">·</span>
                          <span className="font-semibold text-emerald-700 tabular-nums">
                            +{formatInt(qData?.inQty ?? 0)}
                          </span>
                          <span className="text-slate-400">/</span>
                          <span className="font-semibold text-rose-700 tabular-nums">
                            −{formatInt(qData?.outQty ?? 0)}
                          </span>
                        </div>

                        <div className="flex items-center gap-2 tabular-nums">
                          <span className="text-[11px] text-slate-500">
                            Baki Suku{' '}
                            <strong className="text-[#5138a1]">
                              {formatInt(qData?.closeBal ?? summary.opening)}
                            </strong>
                          </span>
                          <span className="rounded-md bg-white/80 px-2 py-0.5 text-[11px] font-bold text-[#5138a1]">
                            {formatCurrencyRM(qData?.closeVal ?? summary.openingValue)}
                          </span>
                        </div>
                      </div>

                      {hasRows ? (
                        <div className="mt-2.5 space-y-1.5">
                          {qData.rows.map((r) => {
                            const isIn = r.quantity > 0;
                            const party = isIn
                              ? r.supplier_name || r.remarks || 'PEMBEKAL'
                              : r.department_name || r.remarks || 'KELUARAN STOR';
                            return (
                              <div
                                key={r.id}
                                className={`grid grid-cols-12 items-center gap-2 rounded-xl border border-slate-200/70 border-l-4 px-3.5 py-2.5 text-xs shadow-2xs ${qs.rowBorder}`}
                              >
                                <div className="col-span-3 font-mono text-[11px] font-bold text-slate-700">
                                  <div>{r.label}</div>
                                  <div className="text-[10px] font-normal text-slate-400">
                                    {r.reference_no || r.transaction_type}
                                  </div>
                                </div>
                                <div className="col-span-5 min-w-0">
                                  <div className="truncate font-bold text-slate-800">{party}</div>
                                  <div className="truncate text-[11px] text-slate-500">
                                    {isIn ? 'Terimaan' : 'Keluaran'} ·{' '}
                                    {formatCurrencyRM(r.lineValue)}
                                    {isIn ? ` (@ ${formatCurrencyRM(r.unit_price)})` : ''}
                                  </div>
                                </div>
                                <div
                                  className={`col-span-2 text-right text-sm font-extrabold tabular-nums ${
                                    isIn ? 'text-emerald-700' : 'text-rose-700'
                                  }`}
                                >
                                  {isIn
                                    ? `+${formatInt(r.quantity)}`
                                    : `−${formatInt(Math.abs(r.quantity))}`}
                                </div>
                                <div className="col-span-2 text-right tabular-nums">
                                  <div className="font-bold text-[#5138a1]">
                                    {formatInt(r.runningBalance)}
                                  </div>
                                  <div className="text-[9px] font-bold uppercase text-slate-400">
                                    Baki
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div
                          className={`mt-2.5 rounded-xl border border-dashed px-3.5 py-2.5 text-center text-[11px] font-medium ${qs.emptyBorder}`}
                        >
                          Tiada transaksi bagi {qs.name} ({qs.range})
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#e9d5ff] bg-[#f5f3ff]/50 p-4 sm:grid-cols-4">
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-500">Jumlah Terimaan</p>
                <p className="mt-0.5 text-base font-extrabold text-emerald-700 tabular-nums">
                  +{formatInt(summary.totalIn)}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-500">Jumlah Keluaran</p>
                <p className="mt-0.5 text-base font-extrabold text-rose-700 tabular-nums">
                  −{formatInt(summary.totalOut)}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-500">Baki Akhir</p>
                <p className="mt-0.5 text-base font-extrabold text-[#5138a1] tabular-nums">
                  {formatInt(summary.close)} {item.unit.toLowerCase()}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-slate-500">Nilai Stok</p>
                <p className="mt-0.5 text-base font-extrabold text-[#5138a1] tabular-nums">
                  {formatCurrencyRM(summary.closingValue)}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: VERIFIKASI KEW.PS-10 */}
      {activeTab === 'verifikasi' && (
        <div className="overflow-hidden rounded-2xl border border-[#e9d5ff] bg-white shadow-sm">
          <div className="border-b border-slate-100 p-5">
            <h2 className="text-sm font-bold text-[#5138a1]">Verifikasi Stok — KEW.PS-10</h2>
            <p className="text-xs text-slate-500">
              Bandingan kuantiti sistem dengan kiraan fizikal bagi tahun {year}.
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500">
                <tr>
                  <th className="px-4 py-3">No. Kod</th>
                  <th className="px-4 py-3">Perihal Stok</th>
                  <th className="px-4 py-3 text-right">Kuantiti Sistem</th>
                  <th className="px-4 py-3 text-right">Kuantiti Fizikal</th>
                  <th className="px-4 py-3 text-right">Perbezaan</th>
                  <th className="px-4 py-3">Status Stok</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr>
                  <td className="px-4 py-3 font-mono font-bold text-[#5138a1]">{item.no_kod}</td>
                  <td className="px-4 py-3 font-medium">{item.perihal_stok}</td>
                  <td className="px-4 py-3 text-right font-bold tabular-nums">
                    {formatInt(summary.close)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <input
                      type="number"
                      value={physicalCount}
                      onChange={(e) => setPhysicalCount(Number(e.target.value || 0))}
                      className="w-20 rounded-lg border border-[#e9d5ff] px-2 py-1 text-right text-xs font-bold tabular-nums"
                    />
                  </td>
                  <td
                    className={`px-4 py-3 text-right font-bold tabular-nums ${
                      diffVerif === 0
                        ? 'text-slate-400'
                        : diffVerif > 0
                        ? 'text-emerald-700'
                        : 'text-rose-700'
                    }`}
                  >
                    {diffVerif > 0 ? `+${formatInt(diffVerif)}` : formatInt(diffVerif)}
                  </td>
                  <td className="px-4 py-3">
                    <select className="rounded-lg border border-[#e9d5ff] px-2 py-1 text-xs">
                      <option>Tiada Catatan / Aktif</option>
                      <option>A — Usang</option>
                      <option>B — Rosak</option>
                      <option>C — Tidak Aktif</option>
                      <option>D — Tidak Diperlukan</option>
                      <option>E — Luput Tempoh</option>
                      <option>F — Hilang</option>
                    </select>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}