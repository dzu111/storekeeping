'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { createClient } from '../../../lib/supabase/client';

type MonthlyFlowRow = {
  tahun: number;
  bulan: number;
  bulan_nama: string;
  suku: string;
  almari: string;
  jenis_transaksi: string;
  bil_transaksi: number;
  jumlah_kuantiti: number;
  jumlah_rm: number;
  terimaan_qty: number;
  terimaan_rm: number;
  keluaran_qty: number;
  keluaran_rm: number;
  pelupusan_qty?: number;
  pelupusan_rm?: number;
};

type DeptConsumptionRow = {
  tahun: number;
  suku: string;
  almari: string;
  kategori: string;
  jabatan_kod: string;
  jabatan_nama: string;
  bil_transaksi: number;
  jumlah_kuantiti: number;
  jumlah_rm: number;
  is_disposal?: boolean;
};

type StockHealthRow = {
  is_active: boolean;
  almari: string;
  kategori: string;
  no_kod: string;
  nama_item: string;
  unit: string;
  current_stock: number;
  minimum_stock: number;
  status_stok: 'Habis' | 'Kritikal' | 'Sihat' | string;
  harga_rujukan: number;
  nilai_stok_rm: number;
  tarikh_keluar_terakhir: string | null;
  hari_tanpa_pengeluaran: number | null;
};

type TopItemRow = {
  tahun: number;
  suku: string;
  almari: string;
  kategori: string;
  no_kod: string;
  nama_item: string;
  unit: string;
  bil_pengeluaran: number;
  jumlah_keluaran_qty: number;
  jumlah_keluaran_rm: number;
};

type DisposalSummaryRow = {
  tahun: number;
  total_rm: number;
  total_qty: number;
  tx_count: number;
};

type AnalyticsBundle = {
  generated_at: string;
  include_disposal?: boolean;
  monthly_flow: MonthlyFlowRow[];
  dept_consumption: DeptConsumptionRow[];
  stock_health: StockHealthRow[];
  top_items: TopItemRow[];
  disposal_summary?: DisposalSummaryRow[];
};

const BULAN_LABELS = ['Jan', 'Feb', 'Mac', 'Apr', 'Mei', 'Jun', 'Jul', 'Ogs', 'Sep', 'Okt', 'Nov', 'Dis'];
const SUKU_OPTIONS = ['Semua', 'Suku 1', 'Suku 2', 'Suku 3', 'Suku 4'] as const;

const STATUS_COLORS: Record<string, string> = {
  Sihat: '#059669',
  Kritikal: '#d97706',
  Habis: '#dc2626',
};

function fmtRM(v: number): string {
  return `RM ${Number(v || 0).toLocaleString('en-MY', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtInt(v: number): string {
  return Math.round(Number(v || 0)).toLocaleString('en-MY');
}

function fmtMytDateTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('ms-MY', {
    timeZone: 'Asia/Kuala_Lumpur',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

function fmtDateShort(isoDate: string | null): string {
  if (!isoDate) return 'Tiada rekod';
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

function shortLabel(text: string, max = 16): string {
  const s = String(text || '').trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function getCurrentMytYearStr(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).slice(0, 4);
}

export default function AdminAnalyticsDashboard() {
  const currentMytYearStr = useMemo(() => getCurrentMytYearStr(), []);
  const [bundle, setBundle] = useState<AnalyticsBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Global filters
  const [tahunFilter, setTahunFilter] = useState<string>(() => getCurrentMytYearStr());
  const [sukuFilter, setSukuFilter] = useState<string>('Semua');
  const [almariFilter, setAlmariFilter] = useState<string>('Semua');
  const [jabatanFilter, setJabatanFilter] = useState<string>('Semua');
  const [includeDisposal, setIncludeDisposal] = useState<boolean>(false);
  const hasLoadedRef = useRef(false);

  // Per-chart mode toggles
  const [flowMetric, setFlowMetric] = useState<'RM' | 'UNIT'>('RM');
  const [deptMetric, setDeptMetric] = useState<'RM' | 'QTY'>('RM');
  const [almariMetric, setAlmariMetric] = useState<'QTY' | 'RM'>('QTY');

  // Slow-moving table state
  const [slowSearch, setSlowSearch] = useState('');
  const [slowSort, setSlowSort] = useState<'nilai' | 'hari' | 'baki'>('nilai');
  const [slowPage, setSlowPage] = useState(1);

  const loadAnalytics = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setErrorMsg(null);

    try {
      const supabase = createClient();
      const { data, error } = await supabase.rpc('get_admin_analytics_bundle', {
        p_include_disposal: includeDisposal,
      });
      if (error) throw error;
      const parsed = data as AnalyticsBundle;
      setBundle(parsed);
      hasLoadedRef.current = true;
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : (err as { message?: string })?.message || 'Gagal memuatkan data analitik stor.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [includeDisposal]);

  useEffect(() => {
    loadAnalytics(hasLoadedRef.current);
  }, [loadAnalytics]);

  // Reset pagination when filters/search change
  useEffect(() => {
    setSlowPage(1);
  }, [almariFilter, slowSearch, slowSort]);

  const availableYears = useMemo(() => {
    const set = new Set<number>([Number(currentMytYearStr)]);
    if (bundle) {
      bundle.monthly_flow.forEach((r) => set.add(Number(r.tahun)));
      bundle.top_items.forEach((r) => set.add(Number(r.tahun)));
      bundle.dept_consumption.forEach((r) => set.add(Number(r.tahun)));
    }
    return Array.from(set)
      .filter((y) => Number.isFinite(y) && y > 2000)
      .sort((a, b) => b - a)
      .map(String);
  }, [bundle, currentMytYearStr]);

  const availableAlmari = useMemo(() => {
    if (!bundle) return [];
    const set = new Set<string>();
    bundle.stock_health.forEach((r) => r.almari && set.add(r.almari));
    bundle.monthly_flow.forEach((r) => r.almari && set.add(r.almari));
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  }, [bundle]);

  const availableJabatan = useMemo(() => {
    if (!bundle) return [];
    const set = new Set<string>();
    bundle.dept_consumption.forEach((r) => r.jabatan_kod && set.add(r.jabatan_kod));
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [bundle]);

  const defaultYear = availableYears.includes(currentMytYearStr)
    ? currentMytYearStr
    : (availableYears[0] ?? currentMytYearStr);
  const hasActiveFilters =
    tahunFilter !== defaultYear ||
    sukuFilter !== 'Semua' ||
    almariFilter !== 'Semua' ||
    jabatanFilter !== 'Semua' ||
    includeDisposal;

  const resetFilters = () => {
    setTahunFilter(defaultYear);
    setSukuFilter('Semua');
    setAlmariFilter('Semua');
    setJabatanFilter('Semua');
    setIncludeDisposal(false);
  };

  const selectedYearDisposal = useMemo(() => {
    if (!bundle?.disposal_summary?.length) return null;
    const yr = Number(tahunFilter);
    return bundle.disposal_summary.find((d) => Number(d.tahun) === yr) ?? null;
  }, [bundle, tahunFilter]);

  // 1. Aliran Terimaan vs Pengeluaran (by bulan 1..12)
  const monthlyChartData = useMemo(() => {
    if (!bundle) return [];
    const yr = Number(tahunFilter);
    const byMonth = new Map<
      number,
      { bulan: number; label: string; terimaan_rm: number; keluaran_rm: number; terimaan_qty: number; keluaran_qty: number }
    >();

    for (const r of bundle.monthly_flow) {
      if (Number(r.tahun) !== yr) continue;
      if (sukuFilter !== 'Semua' && r.suku !== sukuFilter) continue;
      if (almariFilter !== 'Semua' && r.almari !== almariFilter) continue;

      const m = Number(r.bulan);
      const cur = byMonth.get(m) ?? {
        bulan: m,
        label: r.bulan_nama || BULAN_LABELS[m - 1] || `B${m}`,
        terimaan_rm: 0,
        keluaran_rm: 0,
        terimaan_qty: 0,
        keluaran_qty: 0,
      };
      cur.terimaan_rm = Number((cur.terimaan_rm + Number(r.terimaan_rm || 0)).toFixed(2));
      cur.keluaran_rm = Number((cur.keluaran_rm + Number(r.keluaran_rm || 0)).toFixed(2));
      cur.terimaan_qty += Number(r.terimaan_qty || 0);
      cur.keluaran_qty += Number(r.keluaran_qty || 0);
      byMonth.set(m, cur);
    }

    return Array.from(byMonth.values()).sort((a, b) => a.bulan - b.bulan);
  }, [bundle, tahunFilter, sukuFilter, almariFilter]);

  const flowTotals = useMemo(() => {
    return monthlyChartData.reduce(
      (acc, r) => ({
        terimaan_rm: Number((acc.terimaan_rm + r.terimaan_rm).toFixed(2)),
        keluaran_rm: Number((acc.keluaran_rm + r.keluaran_rm).toFixed(2)),
        terimaan_qty: acc.terimaan_qty + r.terimaan_qty,
        keluaran_qty: acc.keluaran_qty + r.keluaran_qty,
      }),
      { terimaan_rm: 0, keluaran_rm: 0, terimaan_qty: 0, keluaran_qty: 0 }
    );
  }, [monthlyChartData]);

  // 2. Pengeluaran Mengikut Jabatan
  const deptChartData = useMemo(() => {
    if (!bundle) return [];
    const yr = Number(tahunFilter);
    const byDept = new Map<string, { jabatan_kod: string; qty: number; rm: number; tx: number }>();

    for (const r of bundle.dept_consumption) {
      if (Number(r.tahun) !== yr) continue;
      if (sukuFilter !== 'Semua' && r.suku !== sukuFilter) continue;
      if (almariFilter !== 'Semua' && r.almari !== almariFilter) continue;
      if (jabatanFilter !== 'Semua' && r.jabatan_kod !== jabatanFilter) continue;

      const key = r.jabatan_kod || 'LAIN-LAIN';
      const cur = byDept.get(key) ?? { jabatan_kod: key, qty: 0, rm: 0, tx: 0 };
      cur.qty += Number(r.jumlah_kuantiti || 0);
      cur.rm = Number((cur.rm + Number(r.jumlah_rm || 0)).toFixed(2));
      cur.tx += Number(r.bil_transaksi || 0);
      byDept.set(key, cur);
    }

    return Array.from(byDept.values())
      .sort((a, b) => (deptMetric === 'RM' ? b.rm - a.rm : b.qty - a.qty))
      .slice(0, 10);
  }, [bundle, tahunFilter, sukuFilter, almariFilter, jabatanFilter, deptMetric]);

  // 3. Top 10 Item Paling Kerap Diminta
  const topItemsData = useMemo(() => {
    if (!bundle) return [];
    const yr = Number(tahunFilter);
    const byItem = new Map<
      string,
      { no_kod: string; nama_item: string; unit: string; qty: number; rm: number; label: string }
    >();

    for (const r of bundle.top_items) {
      if (Number(r.tahun) !== yr) continue;
      if (sukuFilter !== 'Semua' && r.suku !== sukuFilter) continue;
      if (almariFilter !== 'Semua' && r.almari !== almariFilter) continue;

      const cur = byItem.get(r.no_kod) ?? {
        no_kod: r.no_kod,
        nama_item: r.nama_item,
        unit: r.unit,
        qty: 0,
        rm: 0,
        label: r.no_kod,
      };
      cur.qty += Number(r.jumlah_keluaran_qty || 0);
      cur.rm = Number((cur.rm + Number(r.jumlah_keluaran_rm || 0)).toFixed(2));
      byItem.set(r.no_kod, cur);
    }

    return Array.from(byItem.values())
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 10);
  }, [bundle, tahunFilter, sukuFilter, almariFilter]);

  // 4. Kesihatan & Nilai Stok Mengikut Almari (active items only)
  const { healthDonutData, almariStackData, activeTotalValue } = useMemo(() => {
    if (!bundle) {
      return { healthDonutData: [], almariStackData: [], activeTotalValue: 0 };
    }
    const active = bundle.stock_health.filter(
      (r) => r.is_active && (almariFilter === 'Semua' || r.almari === almariFilter)
    );

    const statusCounts: Record<string, number> = { Sihat: 0, Kritikal: 0, Habis: 0 };
    let totalVal = 0;

    const byAlmari = new Map<
      string,
      {
        almari: string;
        Sihat: number;
        Kritikal: number;
        Habis: number;
        Sihat_rm: number;
        Kritikal_rm: number;
        Habis_rm: number;
      }
    >();

    for (const r of active) {
      const st = r.status_stok === 'Habis' || r.status_stok === 'Kritikal' ? r.status_stok : 'Sihat';
      const val = Number(r.nilai_stok_rm || 0);
      statusCounts[st] += 1;
      totalVal += val;

      const cur = byAlmari.get(r.almari) ?? {
        almari: r.almari,
        Sihat: 0,
        Kritikal: 0,
        Habis: 0,
        Sihat_rm: 0,
        Kritikal_rm: 0,
        Habis_rm: 0,
      };
      cur[st] += 1;
      cur[`${st}_rm`] = Number((cur[`${st}_rm`] + val).toFixed(2));
      byAlmari.set(r.almari, cur);
    }

    const donut = (['Sihat', 'Kritikal', 'Habis'] as const).map((name) => ({
      name,
      value: statusCounts[name],
      color: STATUS_COLORS[name],
    }));

    const stack = Array.from(byAlmari.values()).sort((a, b) =>
      a.almari.localeCompare(b.almari, undefined, { numeric: true })
    );

    return {
      healthDonutData: donut,
      almariStackData: stack,
      activeTotalValue: Number(totalVal.toFixed(2)),
    };
  }, [bundle, almariFilter]);

  // 5. Stok Lambat Bergerak (>= 180 hari atau tiada rekod pengeluaran)
  const slowMovingRows = useMemo(() => {
    if (!bundle) return [];
    const q = slowSearch.trim().toLowerCase();
    return bundle.stock_health
      .filter((r) => {
        if (!r.is_active || Number(r.current_stock || 0) <= 0) return false;
        if (almariFilter !== 'Semua' && r.almari !== almariFilter) return false;
        const slow = r.hari_tanpa_pengeluaran === null || Number(r.hari_tanpa_pengeluaran) >= 180;
        if (!slow) return false;
        if (!q) return true;
        return (
          r.no_kod.toLowerCase().includes(q) ||
          r.nama_item.toLowerCase().includes(q) ||
          r.almari.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (slowSort === 'baki') return b.current_stock - a.current_stock;
        if (slowSort === 'hari') {
          const ha = a.hari_tanpa_pengeluaran ?? -1;
          const hb = b.hari_tanpa_pengeluaran ?? -1;
          return hb - ha;
        }
        return Number(b.nilai_stok_rm || 0) - Number(a.nilai_stok_rm || 0);
      });
  }, [bundle, almariFilter, slowSearch, slowSort]);

  const agedSlowCount = useMemo(
    () => slowMovingRows.filter((r) => r.hari_tanpa_pengeluaran !== null).length,
    [slowMovingRows]
  );
  const noIssueYetCount = slowMovingRows.length - agedSlowCount;

  const slowPageSize = 10;
  const slowTotalPages = Math.max(1, Math.ceil(slowMovingRows.length / slowPageSize));
  const slowPaged = slowMovingRows.slice((slowPage - 1) * slowPageSize, slowPage * slowPageSize);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-16 animate-pulse rounded-2xl border border-[#ede9fe] bg-white" />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="h-80 animate-pulse rounded-2xl border border-[#ede9fe] bg-white" />
          <div className="h-80 animate-pulse rounded-2xl border border-[#ede9fe] bg-white" />
        </div>
      </div>
    );
  }

  if (errorMsg) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-bold">Gagal memuatkan analitik stor</p>
            <p className="mt-0.5 text-xs text-rose-700">{errorMsg}</p>
          </div>
          <button
            type="button"
            onClick={() => loadAnalytics(true)}
            className="rounded-xl bg-rose-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-rose-700"
          >
            Cuba Semula
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Global Filter Bar */}
      <div className="rounded-2xl border border-[#ede9fe] bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="grid flex-1 grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#6d55b8]">
                Tahun
              </label>
              <select
                value={tahunFilter}
                onChange={(e) => setTahunFilter(e.target.value)}
                className="w-full rounded-xl border border-[#e5e7eb] bg-[#f9fafb] px-3 py-2 text-xs font-semibold text-[#1f2937] focus:border-[#5138a1] focus:outline-none"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#6d55b8]">
                Suku
              </label>
              <select
                value={sukuFilter}
                onChange={(e) => setSukuFilter(e.target.value)}
                className="w-full rounded-xl border border-[#e5e7eb] bg-[#f9fafb] px-3 py-2 text-xs font-semibold text-[#1f2937] focus:border-[#5138a1] focus:outline-none"
              >
                {SUKU_OPTIONS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#6d55b8]">
                Almari
              </label>
              <select
                value={almariFilter}
                onChange={(e) => setAlmariFilter(e.target.value)}
                className="w-full rounded-xl border border-[#e5e7eb] bg-[#f9fafb] px-3 py-2 text-xs font-semibold text-[#1f2937] focus:border-[#5138a1] focus:outline-none"
              >
                <option value="Semua">Semua Almari</option>
                {availableAlmari.map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#6d55b8]">
                Jabatan (Carta 2)
              </label>
              <select
                value={jabatanFilter}
                onChange={(e) => setJabatanFilter(e.target.value)}
                className="w-full rounded-xl border border-[#e5e7eb] bg-[#f9fafb] px-3 py-2 text-xs font-semibold text-[#1f2937] focus:border-[#5138a1] focus:outline-none"
              >
                <option value="Semua">Semua Jabatan</option>
                {availableJabatan.map((j) => (
                  <option key={j} value={j}>
                    {j}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              role="switch"
              aria-checked={includeDisposal}
              disabled={refreshing}
              onClick={() => setIncludeDisposal((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition disabled:opacity-60 ${
                includeDisposal
                  ? 'border-amber-300 bg-amber-50 text-amber-900 shadow-xs'
                  : 'border-[#e5e7eb] bg-white text-slate-600 hover:bg-[#f5f3ff] hover:text-[#5138a1]'
              }`}
            >
              <span
                className={`inline-block h-2 w-2 rounded-full ${
                  includeDisposal ? 'bg-amber-500' : 'bg-slate-300'
                }`}
              />
              Sertakan Jualan Sisa
            </button>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="rounded-xl border border-[#e5e7eb] bg-white px-3 py-2 text-xs font-bold text-slate-600 transition hover:bg-[#f5f3ff] hover:text-[#5138a1]"
              >
                Reset Penapis
              </button>
            )}
            <button
              type="button"
              disabled={refreshing}
              onClick={() => loadAnalytics(true)}
              className="rounded-xl border border-[#e9d5ff] bg-[#f5f3ff] px-3.5 py-2 text-xs font-bold text-[#5138a1] transition hover:bg-[#ede9fe] disabled:opacity-60"
            >
              {refreshing ? 'Memuat...' : 'Muat Semula'}
            </button>
          </div>
        </div>
        <p className="mt-2.5 text-[11px] text-slate-500">
          Dikemaskini: <span className="font-semibold text-slate-700">{fmtMytDateTime(bundle?.generated_at ?? null)}</span>
          {' · '}Nilai Stok Aktif FIFO:{' '}
          <span className="font-bold text-[#5138a1]">{fmtRM(activeTotalValue)}</span>
        </p>
        {selectedYearDisposal && Number(selectedYearDisposal.total_rm) > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
            <span>
              <strong className="font-bold text-slate-800">
                Pelupusan / Jualan Sisa ({selectedYearDisposal.tahun}):
              </strong>{' '}
              <span className="font-semibold text-slate-900">
                {fmtRM(selectedYearDisposal.total_rm)}
              </span>{' '}
              ({fmtInt(selectedYearDisposal.total_qty)} unit · {fmtInt(selectedYearDisposal.tx_count)} rekod)
              {' — '}
              {includeDisposal
                ? 'sedang disertakan dalam carta aliran & jabatan.'
                : 'diasingkan daripada penggunaan rutin jabatan di bawah Tatacara Pengurusan Stor.'}
            </span>
          </div>
        )}
      </div>

      {/* Row 1: Chart 1 (Monthly Flow) & Chart 2 (Dept Consumption) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* 1. Aliran Terimaan vs Pengeluaran */}
        <div className="rounded-2xl border border-[#e5e7eb] bg-white p-5 shadow-xs">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h4 className="text-sm font-extrabold text-[#1f2937]">
                Aliran Terimaan vs Pengeluaran ({tahunFilter})
              </h4>
              <p className="text-[11px] text-slate-500">
                Terimaan: <strong className="text-emerald-700">{flowMetric === 'RM' ? fmtRM(flowTotals.terimaan_rm) : `${fmtInt(flowTotals.terimaan_qty)} unit`}</strong>
                {' · '}Keluaran: <strong className="text-rose-700">{flowMetric === 'RM' ? fmtRM(flowTotals.keluaran_rm) : `${fmtInt(flowTotals.keluaran_qty)} unit`}</strong>
              </p>
            </div>
            <div className="inline-flex rounded-xl border border-[#e5e7eb] bg-[#f9fafb] p-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setFlowMetric('RM')}
                className={`rounded-lg px-2.5 py-1 transition ${
                  flowMetric === 'RM' ? 'bg-[#5138a1] text-white' : 'text-slate-600'
                }`}
              >
                RM
              </button>
              <button
                type="button"
                onClick={() => setFlowMetric('UNIT')}
                className={`rounded-lg px-2.5 py-1 transition ${
                  flowMetric === 'UNIT' ? 'bg-[#5138a1] text-white' : 'text-slate-600'
                }`}
              >
                Unit
              </button>
            </div>
          </div>

          {monthlyChartData.length === 0 ? (
            <div className="flex h-[300px] items-center justify-center text-xs text-slate-400">
              Tiada transaksi untuk penapis dipilih.
            </div>
          ) : (
            <div className="h-[300px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthlyChartData} margin={{ top: 8, right: 8, left: 4, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} />
                  <YAxis
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    width={58}
                    tickFormatter={(v) =>
                      flowMetric === 'RM' ? `${Math.round(Number(v) / 1000)}k` : String(v)
                    }
                  />
                  <Tooltip
                    formatter={(val, name) => [
                      flowMetric === 'RM' ? fmtRM(Number(val)) : `${fmtInt(Number(val))} unit`,
                      String(name),
                    ]}
                    contentStyle={{
                      borderRadius: '12px',
                      borderColor: '#e5e7eb',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                  <Bar
                    dataKey={flowMetric === 'RM' ? 'terimaan_rm' : 'terimaan_qty'}
                    name="Terimaan"
                    fill="#059669"
                    radius={[4, 4, 0, 0]}
                  />
                  <Bar
                    dataKey={flowMetric === 'RM' ? 'keluaran_rm' : 'keluaran_qty'}
                    name="Pengeluaran"
                    fill="#dc2626"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* 2. Pengeluaran Mengikut Jabatan */}
        <div className="rounded-2xl border border-[#e5e7eb] bg-white p-5 shadow-xs">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h4 className="text-sm font-extrabold text-[#1f2937]">
                Pengeluaran Mengikut Jabatan ({tahunFilter})
              </h4>
              <p className="text-[11px] text-slate-500">
                10 jabatan tertinggi mengikut {deptMetric === 'RM' ? 'nilai (RM)' : 'kuantiti dikeluarkan'}
              </p>
            </div>
            <div className="inline-flex rounded-xl border border-[#e5e7eb] bg-[#f9fafb] p-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setDeptMetric('RM')}
                className={`rounded-lg px-2.5 py-1 transition ${
                  deptMetric === 'RM' ? 'bg-[#5138a1] text-white' : 'text-slate-600'
                }`}
              >
                RM
              </button>
              <button
                type="button"
                onClick={() => setDeptMetric('QTY')}
                className={`rounded-lg px-2.5 py-1 transition ${
                  deptMetric === 'QTY' ? 'bg-[#5138a1] text-white' : 'text-slate-600'
                }`}
              >
                Qty
              </button>
            </div>
          </div>

          {deptChartData.length === 0 ? (
            <div className="flex h-[300px] items-center justify-center text-xs text-slate-400">
              Tiada rekod pengeluaran jabatan untuk penapis dipilih.
            </div>
          ) : (
            <div className="h-[300px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={deptChartData}
                  layout="vertical"
                  margin={{ top: 4, right: 16, left: 8, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis
                    type="number"
                    tick={{ fontSize: 11, fill: '#64748b' }}
                    tickFormatter={(v) =>
                      deptMetric === 'RM' ? `${Math.round(Number(v) / 1000)}k` : String(v)
                    }
                  />
                  <YAxis
                    type="category"
                    dataKey="jabatan_kod"
                    width={96}
                    tick={{ fontSize: 11, fill: '#334155', fontWeight: 600 }}
                    tickFormatter={(v) => shortLabel(String(v), 14)}
                  />
                  <Tooltip
                    formatter={(val, _name, item) => {
                      const p = item?.payload as { qty: number; rm: number } | undefined;
                      if (!p) return [String(val), 'Pengeluaran'];
                      return [
                        `${fmtRM(p.rm)} (${fmtInt(p.qty)} unit)`,
                        'Pengeluaran',
                      ];
                    }}
                    contentStyle={{
                      borderRadius: '12px',
                      borderColor: '#e5e7eb',
                      fontSize: '12px',
                    }}
                  />
                  <Bar
                    dataKey={deptMetric === 'RM' ? 'rm' : 'qty'}
                    name={deptMetric === 'RM' ? 'Nilai (RM)' : 'Kuantiti'}
                    fill="#5138a1"
                    radius={[0, 4, 4, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      </div>

      {/* Row 2: Chart 3 (Top 10 Items) & Chart 4 (Stock Health + Almari Stack) */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* 3. Top 10 Item Paling Kerap Diminta */}
        <div className="rounded-2xl border border-[#e5e7eb] bg-white p-5 shadow-xs">
          <div className="mb-3">
            <h4 className="text-sm font-extrabold text-[#1f2937]">
              Top 10 Item Paling Kerap Diminta ({tahunFilter})
            </h4>
            <p className="text-[11px] text-slate-500">
              Disusun mengikut jumlah kuantiti pengeluaran (hover untuk nama penuh &amp; nilai RM)
            </p>
          </div>

          {topItemsData.length === 0 ? (
            <div className="flex h-[310px] items-center justify-center text-xs text-slate-400">
              Tiada data pengeluaran untuk penapis dipilih.
            </div>
          ) : (
            <div className="h-[310px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topItemsData} margin={{ top: 8, right: 8, left: 4, bottom: 24 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 10, fill: '#475569', fontWeight: 600 }}
                    angle={-25}
                    textAnchor="end"
                    interval={0}
                  />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} width={44} />
                  <Tooltip
                    labelFormatter={(_lbl, payload) => {
                      const p = payload?.[0]?.payload as { no_kod: string; nama_item: string } | undefined;
                      return p ? `${p.no_kod} — ${p.nama_item}` : '';
                    }}
                    formatter={(_val, _name, item) => {
                      const p = item?.payload as { qty: number; rm: number; unit: string } | undefined;
                      if (!p) return ['', ''];
                      return [`${fmtInt(p.qty)} ${p.unit} (${fmtRM(p.rm)})`, 'Dikeluarkan'];
                    }}
                    contentStyle={{
                      borderRadius: '12px',
                      borderColor: '#e5e7eb',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="qty" name="Kuantiti Keluar" fill="#7c3aed" radius={[5, 5, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        {/* 4. Kesihatan & Nilai Stok Mengikut Almari */}
        <div className="rounded-2xl border border-[#e5e7eb] bg-white p-5 shadow-xs">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h4 className="text-sm font-extrabold text-[#1f2937]">
                Kesihatan &amp; Nilai Stok Mengikut Almari
              </h4>
              <p className="text-[11px] text-slate-500">
                Item aktif sahaja · pecahan Sihat, Kritikal &amp; Habis
              </p>
            </div>
            <div className="inline-flex rounded-xl border border-[#e5e7eb] bg-[#f9fafb] p-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setAlmariMetric('QTY')}
                className={`rounded-lg px-2.5 py-1 transition ${
                  almariMetric === 'QTY' ? 'bg-[#5138a1] text-white' : 'text-slate-600'
                }`}
              >
                Bil. Item
              </button>
              <button
                type="button"
                onClick={() => setAlmariMetric('RM')}
                className={`rounded-lg px-2.5 py-1 transition ${
                  almariMetric === 'RM' ? 'bg-[#5138a1] text-white' : 'text-slate-600'
                }`}
              >
                Nilai RM
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-5">
            {/* Donut */}
            <div className="flex flex-col items-center justify-center sm:col-span-2">
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={healthDonutData}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={52}
                      outerRadius={82}
                      paddingAngle={2}
                    >
                      {healthDonutData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      formatter={(val, name) => [`${fmtInt(Number(val))} item`, String(name)]}
                      contentStyle={{
                        borderRadius: '12px',
                        borderColor: '#e5e7eb',
                        fontSize: '12px',
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="flex flex-wrap justify-center gap-2 text-[11px] font-bold">
                {healthDonutData.map((d) => (
                  <span key={d.name} className="inline-flex items-center gap-1 text-slate-700">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: d.color }}
                    />
                    {d.name}: {d.value}
                  </span>
                ))}
              </div>
            </div>

            {/* Stacked Bar by Almari */}
            <div className="h-[260px] w-full sm:col-span-3">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={almariStackData} margin={{ top: 8, right: 6, left: 0, bottom: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                  <XAxis
                    dataKey="almari"
                    tick={{ fontSize: 10, fill: '#475569' }}
                    angle={-20}
                    textAnchor="end"
                    interval={0}
                    tickFormatter={(v) => shortLabel(String(v), 12)}
                  />
                  <YAxis
                    tick={{ fontSize: 10, fill: '#64748b' }}
                    width={46}
                    tickFormatter={(v) =>
                      almariMetric === 'RM' ? `${Math.round(Number(v) / 1000)}k` : String(v)
                    }
                  />
                  <Tooltip
                    formatter={(val, name) => [
                      almariMetric === 'RM' ? fmtRM(Number(val)) : `${fmtInt(Number(val))} item`,
                      String(name),
                    ]}
                    contentStyle={{
                      borderRadius: '12px',
                      borderColor: '#e5e7eb',
                      fontSize: '12px',
                    }}
                  />
                  <Bar
                    dataKey={almariMetric === 'RM' ? 'Sihat_rm' : 'Sihat'}
                    name="Sihat"
                    stackId="a"
                    fill="#059669"
                  />
                  <Bar
                    dataKey={almariMetric === 'RM' ? 'Kritikal_rm' : 'Kritikal'}
                    name="Kritikal"
                    stackId="a"
                    fill="#d97706"
                  />
                  <Bar
                    dataKey={almariMetric === 'RM' ? 'Habis_rm' : 'Habis'}
                    name="Habis"
                    stackId="a"
                    fill="#dc2626"
                    radius={[4, 4, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      </div>

      {/* 5. Stok Lambat Bergerak (>= 6 Bulan) */}
      <div className="rounded-2xl border border-[#e5e7eb] bg-white p-5 shadow-xs">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-extrabold text-[#1f2937]">
              Stok Lambat Bergerak (&ge; 6 Bulan)
            </h4>
            <p className="text-[11px] text-slate-500">
              {agedSlowCount === 0 && noIssueYetCount > 0
                ? `${noIssueYetCount} item baki awal ${currentMytYearStr} belum mempunyai rekod pengeluaran lagi (0 item lambat bergerak >= 180 hari)`
                : noIssueYetCount > 0
                  ? `${agedSlowCount} item tanpa pengeluaran >= 180 hari • ${noIssueYetCount} item baki awal ${currentMytYearStr} belum mempunyai rekod pengeluaran lagi`
                  : `${agedSlowCount} item aktif berbaki > 0 tanpa pengeluaran sekurang-kurangnya 180 hari`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={slowSearch}
              onChange={(e) => setSlowSearch(e.target.value)}
              placeholder="Cari kod, nama, almari..."
              className="w-48 rounded-xl border border-[#e5e7eb] bg-[#f9fafb] px-3 py-1.5 text-xs text-[#1f2937] focus:border-[#5138a1] focus:outline-none"
            />
            <select
              value={slowSort}
              onChange={(e) => setSlowSort(e.target.value as 'nilai' | 'hari' | 'baki')}
              className="rounded-xl border border-[#e5e7eb] bg-[#f9fafb] px-3 py-1.5 text-xs font-semibold text-[#1f2937] focus:border-[#5138a1] focus:outline-none"
            >
              <option value="nilai">Susun: Nilai Tertinggi</option>
              <option value="hari">Susun: Paling Lama</option>
              <option value="baki">Susun: Baki Tertinggi</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead>
              <tr className="border-b border-[#ede9fe] bg-[#f5f3ff]/60 text-[11px] font-bold uppercase tracking-wider text-[#5138a1]">
                <th className="px-3 py-2.5">No. Kod</th>
                <th className="px-3 py-2.5">Nama Item</th>
                <th className="px-3 py-2.5">Almari</th>
                <th className="px-3 py-2.5 text-right">Baki</th>
                <th className="px-3 py-2.5 text-right">Nilai (RM)</th>
                <th className="px-3 py-2.5">Keluar Terakhir</th>
                <th className="px-3 py-2.5 text-right">Hari Tanpa Keluar</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {slowPaged.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-8 text-center text-slate-400">
                    Tiada item lambat bergerak ditemui.
                  </td>
                </tr>
              ) : (
                slowPaged.map((r) => (
                  <tr key={r.no_kod} className="hover:bg-[#f5f3ff]/40">
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono font-bold text-[#5138a1]">
                      {r.no_kod}
                    </td>
                    <td className="px-3 py-2.5 font-semibold text-[#1f2937]">{r.nama_item}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{r.almari}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-semibold text-[#1f2937]">
                      {fmtInt(r.current_stock)} {r.unit}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right font-bold text-[#5138a1]">
                      {fmtRM(r.nilai_stok_rm)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                      {fmtDateShort(r.tarikh_keluar_terakhir)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">
                      {r.hari_tanpa_pengeluaran === null ? (
                        <span className="inline-flex rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-600">
                          Tiada Pengeluaran {currentMytYearStr} Lagi
                        </span>
                      ) : (
                        <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                          {`${fmtInt(r.hari_tanpa_pengeluaran)} hari`}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {slowTotalPages > 1 && (
          <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-600">
            <span>
              Halaman <strong>{slowPage}</strong> daripada <strong>{slowTotalPages}</strong>
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={slowPage <= 1}
                onClick={() => setSlowPage((p) => Math.max(1, p - 1))}
                className="rounded-lg border border-[#e5e7eb] px-3 py-1 font-semibold hover:bg-[#f5f3ff] disabled:opacity-40"
              >
                Sebelum
              </button>
              <button
                type="button"
                disabled={slowPage >= slowTotalPages}
                onClick={() => setSlowPage((p) => Math.min(slowTotalPages, p + 1))}
                className="rounded-lg border border-[#e5e7eb] px-3 py-1 font-semibold hover:bg-[#f5f3ff] disabled:opacity-40"
              >
                Seterusnya
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
