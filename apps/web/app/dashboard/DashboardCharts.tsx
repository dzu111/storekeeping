'use client';

// apps/web/app/dashboard/DashboardCharts.tsx
// Usage in dashboard/page.tsx:
//   import DashboardCharts from './DashboardCharts';
//   <DashboardCharts refreshKey={requests.length} />

import { useCallback, useEffect, useMemo, useState } from 'react';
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
import { createClient } from '../../lib/supabase/client';

type QuarterFilter = 'ALL' | 'Q1' | 'Q2' | 'Q3' | 'Q4';
type DeptSortMode = 'KOD_ASC' | 'COUNT_DESC';

const one = <T,>(v: T | T[] | null | undefined): T | null =>
  Array.isArray(v) ? (v[0] ?? null) : (v ?? null);

function getCurrentMytYear(): number {
  return Number(
    new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).slice(0, 4)
  );
}

function getMytParts(iso?: string | null): { ym: string; year: string; month: number } | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  const myt = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }); // YYYY-MM-DD
  return {
    ym: myt.slice(0, 7),
    year: myt.slice(0, 4),
    month: Number(myt.slice(5, 7)),
  };
}

function getQuarterFromMonth(month: number): 'Q1' | 'Q2' | 'Q3' | 'Q4' {
  if (month <= 3) return 'Q1';
  if (month <= 6) return 'Q2';
  if (month <= 9) return 'Q3';
  return 'Q4';
}

const STATUS_LABEL: Record<string, string> = {
  Pending: 'Menunggu',
  Approved: 'Diluluskan',
  Received: 'Diterima',
  Rejected: 'Ditolak',
  Cancelled: 'Dibatalkan',
};

const STATUS_COLOR: Record<string, string> = {
  Pending: '#6096ba',   // Steel Blue
  Approved: '#f59e0b',  // Amber
  Received: '#274c77',  // Dusk Blue
  Rejected: '#dc2626',  // Rose/Red
  Cancelled: '#94a3b8', // Muted Slate
};

const MONTHS_MS = ['Jan', 'Feb', 'Mac', 'Apr', 'Mei', 'Jun', 'Jul', 'Ogo', 'Sep', 'Okt', 'Nov', 'Dis'];

const formatYmLabel = (ym: string) => {
  const mIdx = parseInt(ym.slice(5, 7), 10) - 1;
  const yr = ym.slice(2, 4);
  return `${MONTHS_MS[mIdx] ?? ym} '${yr}`;
};

const formatHours = (h: number | null) =>
  h === null || h === undefined || isNaN(h)
    ? '-'
    : h < 48
    ? `${Math.round(h)} jam`
    : `${Math.round(h / 24)} hari`;

function Card({
  title,
  subtitle,
  rightSlot,
  children,
  className = '',
}: {
  title: string;
  subtitle?: string;
  rightSlot?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`rounded-3xl border border-[#a3cef1]/80 bg-white/95 p-6 shadow-sm ${className}`}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-base font-bold text-[#274c77]">{title}</h3>
          {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
        </div>
        {rightSlot}
      </div>
      {children}
    </div>
  );
}

function Kpi({
  label,
  value,
  sub,
  tone = 'text-[#274c77]',
}: {
  label: string;
  value: string | number;
  sub?: string;
  tone?: string;
}) {
  return (
    <div className="rounded-3xl border border-[#a3cef1]/80 bg-white/95 p-5 shadow-sm">
      <p className="text-xs font-bold text-[#6096ba]">{label}</p>
      <p className={`mt-1 text-2xl font-extrabold lg:text-3xl ${tone}`}>{value}</p>
      {sub && <p className="mt-1 text-[11px] font-medium text-slate-500">{sub}</p>}
    </div>
  );
}

const Empty = () => (
  <p className="py-10 text-center text-sm font-medium text-slate-400">
    Tiada data untuk tempoh yang dipilih.
  </p>
);

export default function DashboardCharts({ refreshKey = 0 }: { refreshKey?: number }) {
  const currentMytYear = getCurrentMytYear();
  const availableYears = useMemo(
    () => Array.from({ length: Math.max(1, currentMytYear - 2026 + 1) }, (_, i) => String(2026 + i)),
    [currentMytYear]
  );

  // Filter states: 'ROLLING' uses `months` (3/6/12), or specific year ('2026', '2027', ...)
  const [yearMode, setYearMode] = useState<string>('ROLLING');
  const [months, setMonths] = useState<number>(6);
  const [quarterFilter, setQuarterFilter] = useState<QuarterFilter>('ALL');
  const [deptSort, setDeptSort] = useState<DeptSortMode>('KOD_ASC');

  const [rawRequests, setRawRequests] = useState<any[]>([]);
  const [rawTxs, setRawTxs] = useState<any[]>([]);
  const [stockCounts, setStockCounts] = useState({ habis: 0, rendah: 0, cukup: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const supabase = createClient();

    let reqQuery = supabase
      .from('requests')
      .select(`
        id,
        status,
        bpsi_no,
        has_discrepancy,
        discrepancy_resolved_at,
        request_date,
        approved_at,
        received_at,
        department_id,
        departments(name, department_code),
        request_items(qty_requested, qty_approved)
      `)
      .order('request_date', { ascending: true })
      .limit(5000);

    let txQuery = supabase
      .from('inventory_transactions')
      .select(`
        id,
        item_id,
        transaction_type,
        quantity,
        unit_price,
        transaction_date,
        items(item_code, name, unit_price)
      `)
      .order('transaction_date', { ascending: true })
      .limit(10000);

    if (yearMode !== 'ROLLING') {
      const startIso = `${yearMode}-01-01T00:00:00+08:00`;
      const endIso = `${yearMode}-12-31T23:59:59.999+08:00`;
      reqQuery = reqQuery.gte('request_date', startIso).lte('request_date', endIso);
      txQuery = txQuery.gte('transaction_date', startIso).lte('transaction_date', endIso);
    }

    const [reqRes, txRes, catalogRes] = await Promise.all([
      reqQuery,
      txQuery,
      supabase.from('v_items_catalog').select('id, stock_status').limit(1000),
    ]);

    if (reqRes.error) {
      setError(reqRes.error.message);
      setLoading(false);
      return;
    }
    if (txRes.error) {
      setError(txRes.error.message);
      setLoading(false);
      return;
    }

    const catRows = catalogRes.data ?? [];
    setStockCounts({
      habis: catRows.filter((i: any) => i.stock_status === 'Habis').length,
      rendah: catRows.filter((i: any) => i.stock_status === 'Stok Rendah').length,
      cukup: catRows.filter((i: any) => !['Habis', 'Stok Rendah'].includes(i.stock_status)).length,
    });

    setRawRequests(reqRes.data ?? []);
    setRawTxs(txRes.data ?? []);
    setLoading(false);
  }, [yearMode]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  // Rolling cutoff YYYY-MM in Asia/Kuala_Lumpur when yearMode === 'ROLLING'
  const rollingCutoffYm = useMemo(() => {
    const nowMyt = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' });
    let y = Number(nowMyt.slice(0, 4));
    let m = Number(nowMyt.slice(5, 7)) - (months - 1);
    while (m <= 0) {
      m += 12;
      y -= 1;
    }
    return `${y}-${String(m).padStart(2, '0')}`;
  }, [months]);

  // Filter requests & transactions by MYT window + Quarter
  const filteredRequests = useMemo(() => {
    return rawRequests.filter((r) => {
      const parts = getMytParts(r.request_date);
      if (!parts) return false;
      if (yearMode === 'ROLLING' && parts.ym < rollingCutoffYm) return false;
      if (yearMode !== 'ROLLING' && parts.year !== yearMode) return false;
      if (quarterFilter !== 'ALL' && getQuarterFromMonth(parts.month) !== quarterFilter) return false;
      return true;
    });
  }, [rawRequests, yearMode, rollingCutoffYm, quarterFilter]);

  const filteredTxs = useMemo(() => {
    return rawTxs.filter((tx) => {
      const parts = getMytParts(tx.transaction_date);
      if (!parts) return false;
      if (yearMode === 'ROLLING' && parts.ym < rollingCutoffYm) return false;
      if (yearMode !== 'ROLLING' && parts.year !== yearMode) return false;
      if (quarterFilter !== 'ALL' && getQuarterFromMonth(parts.month) !== quarterFilter) return false;
      return true;
    });
  }, [rawTxs, yearMode, rollingCutoffYm, quarterFilter]);

  // Aggregate KPIs & Chart Series
  const analytics = useMemo(() => {
    // 1. Monthly request status stack
    const monthReqMap = new Map<
      string,
      {
        ym: string;
        label: string;
        received: number;
        approved: number;
        pending: number;
        rejected: number;
        cancelled: number;
      }
    >();

    // 2. Monthly stock-in vs stock-out volume
    const monthStockMap = new Map<
      string,
      { ym: string; label: string; terima: number; keluar: number }
    >();

    const statusTotals: Record<string, number> = {
      Received: 0,
      Approved: 0,
      Pending: 0,
      Rejected: 0,
      Cancelled: 0,
    };

    let bpsiCompleted = 0;
    let bpsiMissing = 0;
    let adjustedCount = 0;
    let discrepancyOpen = 0;
    let discrepancyResolved = 0;

    let approvalHoursSum = 0;
    let approvalHoursCount = 0;
    let collectHoursSum = 0;
    let collectHoursCount = 0;

    const deptMap = new Map<string, { code: string; name: string; display: string; count: number }>();

    for (const r of filteredRequests) {
      const parts = getMytParts(r.request_date);
      if (parts) {
        const entry = monthReqMap.get(parts.ym) ?? {
          ym: parts.ym,
          label: formatYmLabel(parts.ym),
          received: 0,
          approved: 0,
          pending: 0,
          rejected: 0,
          cancelled: 0,
        };
        if (r.status === 'Received') entry.received += 1;
        else if (r.status === 'Approved') entry.approved += 1;
        else if (r.status === 'Pending') entry.pending += 1;
        else if (r.status === 'Rejected') entry.rejected += 1;
        else if (r.status === 'Cancelled') entry.cancelled += 1;
        monthReqMap.set(parts.ym, entry);
      }

      if (r.status in statusTotals) {
        statusTotals[r.status] += 1;
      }

      // BPSI tracking for Received forms
      if (r.status === 'Received') {
        if ((r.bpsi_no ?? '').trim()) bpsiCompleted += 1;
        else bpsiMissing += 1;
      }

      // Adjusted quantity tracking
      if (['Approved', 'Received'].includes(r.status)) {
        const lines: any[] = r.request_items ?? [];
        const hasReduction = lines.some(
          (l) => typeof l.qty_approved === 'number' && l.qty_approved < (l.qty_requested ?? 0)
        );
        if (hasReduction) adjustedCount += 1;
      }

      // Discrepancy tracking
      if (r.has_discrepancy) {
        if (r.discrepancy_resolved_at) discrepancyResolved += 1;
        else discrepancyOpen += 1;
      }

      // Turnaround times
      if (r.request_date && r.approved_at) {
        const diffH = (new Date(r.approved_at).getTime() - new Date(r.request_date).getTime()) / 3600000;
        if (diffH >= 0) {
          approvalHoursSum += diffH;
          approvalHoursCount += 1;
        }
      }
      if (r.approved_at && r.received_at) {
        const diffH = (new Date(r.received_at).getTime() - new Date(r.approved_at).getTime()) / 3600000;
        if (diffH >= 0) {
          collectHoursSum += diffH;
          collectHoursCount += 1;
        }
      }

      // Department breakdown
      const dept = one(r.departments);
      const code = (dept?.department_code ?? '').trim();
      const name = (dept?.name ?? 'Lain-lain').trim();
      const key = `${code}|${name}`;
      const existingDept = deptMap.get(key) ?? {
        code: code || 'ZZZ',
        name,
        display: code ? `[${code}] ${name}` : name,
        count: 0,
      };
      existingDept.count += 1;
      deptMap.set(key, existingDept);
    }

    // Ledger aggregation (Stock-In RECEIVE/OPENING & Top Issued Items)
    const itemIssueMap = new Map<number, { label: string; qty: number }>();
    let totalReceivedUnits = 0;
    let totalReceivedValue = 0;

    for (const tx of filteredTxs) {
      const parts = getMytParts(tx.transaction_date);
      const itemInfo = one(tx.items);
      const qty = Number(tx.quantity ?? 0);

      if (parts) {
        const sEntry = monthStockMap.get(parts.ym) ?? {
          ym: parts.ym,
          label: formatYmLabel(parts.ym),
          terima: 0,
          keluar: 0,
        };
        if (qty > 0) sEntry.terima += qty;
        else if (qty < 0) sEntry.keluar += Math.abs(qty);
        monthStockMap.set(parts.ym, sEntry);
      }

      if (qty > 0) {
        totalReceivedUnits += qty;
        const unitPrice =
          Number(tx.unit_price ?? 0) > 0
            ? Number(tx.unit_price)
            : Number(itemInfo?.unit_price ?? 0);
        totalReceivedValue += qty * unitPrice;
      } else if (qty < 0) {
        const issuedQty = Math.abs(qty);
        const code = itemInfo?.item_code ? `[${itemInfo.item_code}] ` : '';
        const label = `${code}${itemInfo?.name ?? `Item #${tx.item_id}`}`;
        const prevItem = itemIssueMap.get(tx.item_id) ?? { label, qty: 0 };
        prevItem.qty += issuedQty;
        itemIssueMap.set(tx.item_id, prevItem);
      }
    }

    const monthlyTrend = Array.from(monthReqMap.values()).sort((a, b) => a.ym.localeCompare(b.ym));
    const monthlyStockFlow = Array.from(monthStockMap.values()).sort((a, b) => a.ym.localeCompare(b.ym));

    const statusPie = Object.entries(statusTotals)
      .filter(([, count]) => count > 0)
      .map(([key, value]) => ({
        key,
        name: STATUS_LABEL[key] ?? key,
        value,
      }));

    const topItems = Array.from(itemIssueMap.values())
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 10);

    const departmentsList = Array.from(deptMap.values()).sort((a, b) => {
      if (deptSort === 'KOD_ASC') {
        if (a.code !== b.code) return a.code.localeCompare(b.code);
        return a.name.localeCompare(b.name);
      }
      return b.count - a.count;
    });

    return {
      monthlyTrend,
      monthlyStockFlow,
      statusPie,
      topItems,
      departmentsList,
      bpsiCompleted,
      bpsiMissing,
      adjustedCount,
      discrepancyOpen,
      discrepancyResolved,
      totalReceivedUnits,
      totalReceivedValue,
      avgApprovalHours: approvalHoursCount > 0 ? approvalHoursSum / approvalHoursCount : null,
      avgCollectHours: collectHoursCount > 0 ? collectHoursSum / collectHoursCount : null,
    };
  }, [filteredRequests, filteredTxs, deptSort]);

  if (error) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-medium text-rose-700">
        Gagal memuatkan carta: {error}
      </div>
    );
  }

  if (loading) {
    return (
      <div className="py-8 text-center text-sm font-semibold text-[#6096ba]">
        Memuatkan analisis &amp; carta stor...
      </div>
    );
  }

  const stockHealthData = [
    { name: 'Habis', value: stockCounts.habis, color: '#dc2626' },
    { name: 'Stok Rendah', value: stockCounts.rendah, color: '#f59e0b' },
    { name: 'Mencukupi', value: stockCounts.cukup, color: '#274c77' },
  ];

  return (
    <div className="space-y-6">
      {/* Filter Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-[#274c77]">Analisis Permohonan &amp; Pergerakan Stok</h2>
          <p className="text-xs text-slate-500">
            Zon waktu rasmi Asia/Kuala_Lumpur (UTC+8) · Merangkumi status BPSI, terimaan stok, dan pecahan jabatan.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={yearMode}
            onChange={(e) => setYearMode(e.target.value)}
            className="rounded-2xl border border-[#6096ba] bg-white px-3.5 py-2 text-xs font-bold text-[#274c77] shadow-sm focus:outline-none focus:ring-2 focus:ring-[#6096ba]"
          >
            <option value="ROLLING">Tempoh Bergulir</option>
            {availableYears.map((yr) => (
              <option key={yr} value={yr}>
                Tahun {yr}
              </option>
            ))}
          </select>

          {yearMode === 'ROLLING' && (
            <select
              value={months}
              onChange={(e) => setMonths(Number(e.target.value))}
              className="rounded-2xl border border-[#a3cef1] bg-white px-3.5 py-2 text-xs font-bold text-[#274c77] shadow-sm focus:outline-none"
            >
              <option value={3}>3 Bulan Terakhir</option>
              <option value={6}>6 Bulan Terakhir</option>
              <option value={12}>12 Bulan Terakhir</option>
            </select>
          )}

          <select
            value={quarterFilter}
            onChange={(e) => setQuarterFilter(e.target.value as QuarterFilter)}
            className="rounded-2xl border border-[#a3cef1] bg-white px-3.5 py-2 text-xs font-bold text-[#274c77] shadow-sm focus:outline-none"
          >
            <option value="ALL">Semua Suku</option>
            <option value="Q1">Q1 (Jan – Mac)</option>
            <option value="Q2">Q2 (Apr – Jun)</option>
            <option value="Q3">Q3 (Jul – Sep)</option>
            <option value="Q4">Q4 (Okt – Dis)</option>
          </select>
        </div>
      </div>

      {/* KPI Row 1: Workflow & Turnaround */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi
          label="Borang Lengkap (No. BPSI)"
          value={analytics.bpsiCompleted}
          sub={
            analytics.bpsiMissing > 0
              ? `${analytics.bpsiMissing} menunggu No. BPSI`
              : 'Semua borang diterima berdaftar'
          }
          tone="text-[#274c77]"
        />
        <Kpi
          label="Stok Masuk (TERIMA)"
          value={`+${analytics.totalReceivedUnits}`}
          sub={`Nilai RM ${analytics.totalReceivedValue.toLocaleString('en-MY', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}`}
          tone="text-emerald-700"
        />
        <Kpi
          label="Purata Masa Kelulusan"
          value={formatHours(analytics.avgApprovalHours)}
          sub={`Pengambilan: ${formatHours(analytics.avgCollectHours)}`}
          tone="text-[#6096ba]"
        />
        <Kpi
          label="Perbezaan & Pelarasan"
          value={analytics.discrepancyOpen}
          sub={`${analytics.discrepancyResolved} selesai · ${analytics.adjustedCount} diluluskan ubahsuai`}
          tone={analytics.discrepancyOpen > 0 ? 'text-rose-600' : 'text-[#274c77]'}
        />
      </div>

      {/* Charts Grid */}
      <div className="grid gap-6 lg:grid-cols-3">
        {/* 1. Request Trend by Status */}
        <Card
          title="Trend Permohonan Bulanan"
          subtitle="Bilangan permohonan setiap bulan mengikut status"
          className="lg:col-span-2"
        >
          {analytics.monthlyTrend.length === 0 ? (
            <Empty />
          ) : (
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={analytics.monthlyTrend}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e7ecef" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: '#274c77', fontSize: 12 }} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={28} tick={{ fill: '#6096ba', fontSize: 12 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="received" name="Diterima" stackId="a" fill={STATUS_COLOR.Received} />
                <Bar dataKey="approved" name="Diluluskan" stackId="a" fill={STATUS_COLOR.Approved} />
                <Bar dataKey="pending" name="Menunggu" stackId="a" fill={STATUS_COLOR.Pending} />
                <Bar dataKey="rejected" name="Ditolak" stackId="a" fill={STATUS_COLOR.Rejected} />
                <Bar dataKey="cancelled" name="Dibatalkan" stackId="a" fill={STATUS_COLOR.Cancelled} radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </Card>

        {/* 2. Status Split */}
        <Card title="Pecahan Status Permohonan" subtitle="Dalam tempoh dipilih">
          {analytics.statusPie.length === 0 ? (
            <Empty />
          ) : (
            <ResponsiveContainer width="100%" height={280}>
              <PieChart>
                <Pie
                  data={analytics.statusPie}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={55}
                  outerRadius={90}
                  paddingAngle={2}
                >
                  {analytics.statusPie.map((s) => (
                    <Cell key={s.key} fill={STATUS_COLOR[s.key] ?? '#94a3b8'} />
                  ))}
                </Pie>
                <Tooltip />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          )}
        </Card>

        {/* 3. Monthly Stock-In vs Stock-Out Flow */}
        <Card
          title="Aliran Masuk & Keluar Stok"
          subtitle="Perbandingan unit diterima (TERIMA) vs. dikeluarkan (ISSUE)"
          className="lg:col-span-2"
        >
          {analytics.monthlyStockFlow.length === 0 ? (
            <Empty />
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={analytics.monthlyStockFlow}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e7ecef" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: '#274c77', fontSize: 12 }} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={36} tick={{ fill: '#6096ba', fontSize: 12 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="terima" name="Stok Masuk (Terima)" fill="#6096ba" radius={[6, 6, 0, 0]} />
                <Bar dataKey="keluar" name="Stok Keluar (Isu)" fill="#274c77" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </Card>

        {/* 4. Stock Health */}
        <Card title="Kesihatan Stok Semasa" subtitle="Bilangan item aktif mengikut paras minimum">
          <ResponsiveContainer width="100%" height={260}>
            <PieChart>
              <Pie
                data={stockHealthData}
                dataKey="value"
                nameKey="name"
                innerRadius={55}
                outerRadius={90}
                paddingAngle={2}
              >
                {stockHealthData.map((s) => (
                  <Cell key={s.name} fill={s.color} />
                ))}
              </Pie>
              <Tooltip />
              <Legend />
            </PieChart>
          </ResponsiveContainer>
        </Card>

        {/* 5. Top 10 Issued Items (with KOD) */}
        <Card
          title="10 Item Paling Banyak Dikeluarkan"
          subtitle="Jumlah unit dikeluarkan mengikut KOD & perihal stok"
          className="lg:col-span-3"
        >
          {analytics.topItems.length === 0 ? (
            <Empty />
          ) : (
            <ResponsiveContainer width="100%" height={Math.max(240, analytics.topItems.length * 34)}>
              <BarChart data={analytics.topItems} layout="vertical" margin={{ left: 16 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e7ecef" />
                <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: '#6096ba', fontSize: 12 }} />
                <YAxis
                  type="category"
                  dataKey="label"
                  width={260}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: '#274c77', fontSize: 11, fontWeight: 600 }}
                />
                <Tooltip />
                <Bar dataKey="qty" name="Unit Dikeluarkan" fill="#274c77" radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </Card>

        {/* 6. By Department (Sorted by KOD ascending by default for Audit) */}
        <Card
          title="Permohonan Mengikut Jabatan"
          subtitle="Paparan KOD jabatan menaik (standard audit) atau jumlah permohonan tertinggi"
          className="lg:col-span-3"
          rightSlot={
            <div className="flex rounded-xl bg-[#e7ecef] p-1">
              <button
                type="button"
                onClick={() => setDeptSort('KOD_ASC')}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                  deptSort === 'KOD_ASC' ? 'bg-[#274c77] text-white' : 'text-[#274c77]'
                }`}
              >
                KOD Menaik
              </button>
              <button
                type="button"
                onClick={() => setDeptSort('COUNT_DESC')}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                  deptSort === 'COUNT_DESC' ? 'bg-[#274c77] text-white' : 'text-[#274c77]'
                }`}
              >
                Tertinggi
              </button>
            </div>
          }
        >
          {analytics.departmentsList.length === 0 ? (
            <Empty />
          ) : (
            <ResponsiveContainer width="100%" height={Math.max(200, analytics.departmentsList.length * 34)}>
              <BarChart data={analytics.departmentsList} layout="vertical" margin={{ left: 16 }}>
                <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e7ecef" />
                <XAxis type="number" allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: '#6096ba', fontSize: 12 }} />
                <YAxis
                  type="category"
                  dataKey="display"
                  width={290}
                  tickLine={false}
                  axisLine={false}
                  tick={{ fill: '#274c77', fontSize: 11, fontWeight: 600 }}
                />
                <Tooltip />
                <Bar dataKey="count" name="Permohonan" fill="#6096ba" radius={[0, 6, 6, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </Card>
      </div>
    </div>
  );
}