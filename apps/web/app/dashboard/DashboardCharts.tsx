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
import { fetchAllPaged } from '../admin/_lib/adminLookupCache';

const one = <T,>(v: T | T[] | null | undefined): T | null =>
  Array.isArray(v) ? (v[0] ?? null) : (v ?? null);

const STATUS_LABEL: Record<string, string> = {
  Pending: 'Menunggu',
  Approved: 'Diluluskan',
  Received: 'Diterima',
  Rejected: 'Ditolak',
  Cancelled: 'Dibatalkan',
};

const STATUS_COLOR: Record<string, string> = {
  Pending: '#6d55b8',   // Steel Blue
  Approved: '#f59e0b',  // Amber
  Received: '#5138a1',  // Dusk Blue
  Rejected: '#dc2626',  // Rose/Red
  Cancelled: '#94a3b8', // Muted Slate
};

function truncateLabel(text: string, maxLen = 15): string {
  const clean = text.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1).trimEnd()}…`;
}

function Card({
  title,
  subtitle,
  children,
  className = '',
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`rounded-3xl border border-[#e9d5ff]/80 bg-white/95 p-6 shadow-sm ${className}`}>
      <div className="mb-4">
        <h3 className="text-base font-bold text-[#5138a1]">{title}</h3>
        {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
      </div>
      {children}
    </div>
  );
}

const Empty = () => (
  <p className="py-12 text-center text-sm font-medium text-slate-400">
    Tiada data untuk dipaparkan.
  </p>
);

interface TopItemDatum {
  itemCode: string;
  itemName: string;
  fullLabel: string;
  shortLabel: string;
  qty: number;
}

function TopItemsTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: Array<{ payload?: TopItemDatum; value?: number }>;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0]?.payload;
  if (!item) return null;

  return (
    <div className="max-w-xs rounded-2xl border border-[#e9d5ff] bg-white/95 px-3.5 py-2.5 text-xs shadow-lg backdrop-blur">
      {item.itemCode && (
        <span className="inline-block rounded-md bg-[#f5f3ff] px-2 py-0.5 font-mono text-[11px] font-bold text-[#5138a1]">
          {item.itemCode}
        </span>
      )}
      <p className="mt-1 font-bold leading-snug text-[#5138a1]">{item.itemName}</p>
      <p className="mt-1.5 text-slate-600">
        Unit Dikeluarkan:{' '}
        <span className="font-extrabold text-[#5138a1]">{item.qty.toLocaleString('en-MY')}</span>
      </p>
    </div>
  );
}

export default function DashboardCharts({ refreshKey = 0 }: { refreshKey?: number }) {
  const [rawRequests, setRawRequests] = useState<Array<{ id: number; status: string }>>([]);
  const [rawTxs, setRawTxs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    const supabase = createClient();

    try {
      const [reqRows, txRows] = await Promise.all([
        fetchAllPaged<{ id: number; status: string }>((from, to) =>
          supabase
            .from('requests')
            .select('id, status')
            .order('id', { ascending: true })
            .range(from, to)
        ),
        fetchAllPaged<any>((from, to) =>
          supabase
            .from('inventory_transactions')
            .select('id, item_id, quantity, items(item_code, name)')
            .lt('quantity', 0)
            .order('id', { ascending: true })
            .range(from, to)
        ),
      ]);

      setRawRequests(reqRows);
      setRawTxs(txRows);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Gagal memuatkan data carta.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const analytics = useMemo(() => {
    const statusTotals: Record<string, number> = {
      Received: 0,
      Approved: 0,
      Pending: 0,
      Rejected: 0,
      Cancelled: 0,
    };

    for (const r of rawRequests) {
      if (r.status in statusTotals) {
        statusTotals[r.status] += 1;
      }
    }

    const statusPie = Object.entries(statusTotals)
      .filter(([, count]) => count > 0)
      .map(([key, value]) => ({
        key,
        name: STATUS_LABEL[key] ?? key,
        value,
      }));

    const itemIssueMap = new Map<number, TopItemDatum>();
    for (const tx of rawTxs) {
      const qty = Number(tx.quantity ?? 0);
      if (qty >= 0) continue;

      const issuedQty = Math.abs(qty);
      const itemInfo = one(tx.items) as { item_code?: string | null; name?: string | null } | null;
      const itemCode = (itemInfo?.item_code ?? '').trim();
      const itemName = (itemInfo?.name ?? `Item #${tx.item_id}`).trim();
      const fullLabel = itemCode ? `[${itemCode}] ${itemName}` : itemName;
      const shortLabel = itemCode ? truncateLabel(`${itemCode} ${itemName}`, 14) : truncateLabel(itemName, 14);

      const prev = itemIssueMap.get(tx.item_id) ?? {
        itemCode,
        itemName,
        fullLabel,
        shortLabel,
        qty: 0,
      };
      prev.qty += issuedQty;
      itemIssueMap.set(tx.item_id, prev);
    }

    const topItems = Array.from(itemIssueMap.values())
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 10);

    return { statusPie, topItems };
  }, [rawRequests, rawTxs]);

  if (error) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-medium text-rose-700">
        Gagal memuatkan carta: {error}
      </div>
    );
  }

  if (loading) {
    return (
      <div className="py-8 text-center text-sm font-semibold text-[#6d55b8]">
        Memuatkan carta stor...
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      {/* 1. Top 10 Issued Items (Vertical Bar Chart) */}
      <Card
        title="10 Item Paling Banyak Dikeluarkan"
        subtitle="Jumlah unit dikeluarkan mengikut KOD & perihal stok"
        className="min-w-0 lg:col-span-2"
      >
        {analytics.topItems.length === 0 ? (
          <Empty />
        ) : (
          <div className="w-full overflow-x-auto pb-1">
            <div className="min-w-[540px]">
              <ResponsiveContainer width="100%" height={320}>
                <BarChart
                  data={analytics.topItems}
                  margin={{ top: 10, right: 12, left: 0, bottom: 28 }}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f5f3ff" />
                  <XAxis
                    dataKey="shortLabel"
                    interval={0}
                    angle={-32}
                    textAnchor="end"
                    height={68}
                    tickLine={false}
                    axisLine={false}
                    tick={{ fill: '#5138a1', fontSize: 11, fontWeight: 600 }}
                  />
                  <YAxis
                    allowDecimals={false}
                    tickLine={false}
                    axisLine={false}
                    width={38}
                    tick={{ fill: '#6d55b8', fontSize: 12 }}
                  />
                  <Tooltip content={<TopItemsTooltip />} cursor={{ fill: 'rgba(163, 206, 241, 0.2)' }} />
                  <Bar
                    dataKey="qty"
                    name="Unit Dikeluarkan"
                    fill="#5138a1"
                    radius={[8, 8, 0, 0]}
                    maxBarSize={42}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </Card>

      {/* 2. Status Split (Donut Chart) */}
      <Card
        title="Pecahan Status Permohonan"
        subtitle="Taburan keseluruhan status permohonan"
        className="min-w-0"
      >
        {analytics.statusPie.length === 0 ? (
          <Empty />
        ) : (
          <ResponsiveContainer width="100%" height={320}>
            <PieChart>
              <Pie
                data={analytics.statusPie}
                dataKey="value"
                nameKey="name"
                innerRadius={62}
                outerRadius={98}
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
    </div>
  );
}
