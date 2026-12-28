'use client';

import { useCallback, useEffect, useState } from 'react';
import { createClient } from '../../../lib/supabase/client';

type AuditLogRow = {
  id: number;
  table_name: string;
  record_id: string;
  action: string;
  reason: string;
  before_data: Record<string, any> | null;
  after_data: Record<string, any> | null;
  performed_by: string | null;
  performed_at: string;
};

const ACTION_META: Record<string, { label: string; cls: string }> = {
  EDIT_TERIMAAN: { label: 'Edit Terimaan', cls: 'bg-sky-100 text-sky-800 border-sky-200' },
  DELETE_TERIMAAN: { label: 'Padam Terimaan', cls: 'bg-rose-100 text-rose-800 border-rose-200' },
  CREATE_ITEM: { label: 'Item Baharu', cls: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  ARCHIVE_ITEM: { label: 'Arkib Item', cls: 'bg-amber-100 text-amber-800 border-amber-200' },
  RESTORE_ITEM: { label: 'Pulih Item', cls: 'bg-violet-100 text-violet-800 border-violet-200' },
  HARD_DELETE_ITEM: { label: 'Padam Kekal', cls: 'bg-rose-100 text-rose-800 border-rose-200' },
  MODEL_OVERRIDE: { label: 'Tukar Model', cls: 'bg-indigo-100 text-indigo-800 border-indigo-200' },
};

function fmtDateTime(iso: string) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('ms-MY', {
    timeZone: 'Asia/Kuala_Lumpur',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

function summarizeSnapshot(data: Record<string, any> | null): string {
  if (!data) return '—';
  const parts: string[] = [];
  if (data.item_code) parts.push(`Kod: ${data.item_code}`);
  if (data.name) parts.push(String(data.name));
  if (data.quantity !== undefined) parts.push(`Ktt: ${data.quantity}`);
  if (data.opening_qty !== undefined && Number(data.opening_qty) > 0) {
    parts.push(`Stok Awal: ${data.opening_qty}`);
  }
  if (data.unit_price !== undefined) {
    parts.push(`RM ${Number(data.unit_price).toFixed(2)}`);
  }
  if (data.model_label) parts.push(String(data.model_label));
  if (data.is_active !== undefined) parts.push(data.is_active ? 'Aktif' : 'Arkib');
  return parts.length > 0 ? parts.join(' · ') : JSON.stringify(data).slice(0, 120);
}

const PAGE_SIZE = 50;

export default function AdminAuditLogPanel() {
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [userMap, setUserMap] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [actionFilter, setActionFilter] = useState<string>('ALL');
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [error, setError] = useState('');

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError('');
    const supabase = createClient();

    const from = (page - 1) * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;

    let query = supabase
      .from('audit_logs')
      .select(
        'id, table_name, record_id, action, reason, before_data, after_data, performed_by, performed_at',
        { count: 'exact' }
      )
      .order('performed_at', { ascending: false })
      .range(from, to);

    if (actionFilter !== 'ALL') {
      query = query.eq('action', actionFilter);
    }

    const [logsRes, usersRes] = await Promise.all([
      query,
      supabase.from('users').select('id, full_name').limit(500),
    ]);

    if (logsRes.error) {
      setError(`Gagal memuatkan log audit: ${logsRes.error.message}`);
      setLoading(false);
      return;
    }

    const uMap = new Map<string, string>();
    for (const u of usersRes.data ?? []) {
      uMap.set(u.id, u.full_name || 'Admin');
    }
    setUserMap(uMap);
    setLogs((logsRes.data ?? []) as AuditLogRow[]);
    setTotalCount(logsRes.count ?? (logsRes.data?.length ?? 0));
    setLoading(false);
  }, [page, actionFilter]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  const filtered = logs;

  return (
    <section className="mx-auto max-w-7xl space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#ede9fe] bg-white p-5 shadow-sm">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-widest text-[#6d55b8]">
            Keselamatan &amp; Rekod
          </p>
          <h1 className="mt-0.5 text-xl font-bold text-[#5138a1]">Log Audit Sistem</h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Rekod baca sahaja (append-only) bagi semua pindaan terimaan, arkib/padam item, dan pertukaran model.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={actionFilter}
            onChange={(e) => {
              setActionFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-[#e9d5ff] bg-white px-3 py-2 text-xs font-bold text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
          >
            <option value="ALL">Semua Tindakan ({totalCount})</option>
            {Object.entries(ACTION_META).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={loadLogs}
            className="cursor-pointer rounded-xl border border-[#e9d5ff] bg-[#f5f3ff] px-3.5 py-2 text-xs font-bold text-[#5138a1] hover:bg-[#e9d5ff]/50"
          >
            Muat Semula
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-xs font-bold text-rose-700">
          {error}
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-[#ede9fe] bg-white shadow-sm">
        {loading ? (
          <p className="py-12 text-center text-xs font-semibold text-[#6d55b8]">
            Memuatkan log audit...
          </p>
        ) : filtered.length === 0 ? (
          <p className="py-12 text-center text-xs text-slate-500">
            Tiada rekod log audit ditemui.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left text-xs">
              <thead className="border-b border-[#e9d5ff] bg-[#f5f3ff] text-[10px] font-bold uppercase tracking-wider text-[#5138a1]">
                <tr>
                  <th className="px-4 py-3">Masa</th>
                  <th className="px-4 py-3">Tindakan</th>
                  <th className="px-4 py-3">Rujukan</th>
                  <th className="px-4 py-3">Sebab</th>
                  <th className="px-4 py-3">Sebelum &rarr; Selepas</th>
                  <th className="px-4 py-3">Admin</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((row) => {
                  const meta = ACTION_META[row.action] ?? {
                    label: row.action,
                    cls: 'bg-slate-100 text-slate-700 border-slate-200',
                  };
                  return (
                    <tr key={row.id} className="hover:bg-[#f5f3ff]/35">
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-slate-600">
                        {fmtDateTime(row.performed_at)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          className={`inline-block rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold ${meta.cls}`}
                        >
                          {meta.label}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] font-bold text-[#5138a1]">
                        {row.table_name} #{row.record_id}
                      </td>
                      <td className="max-w-[240px] px-4 py-3 font-medium text-slate-800">
                        {row.reason}
                      </td>
                      <td className="max-w-[280px] px-4 py-3 text-[11px] text-slate-600">
                        <div className="truncate">
                          <span className="font-semibold text-slate-400">Sebelum: </span>
                          {summarizeSnapshot(row.before_data)}
                        </div>
                        <div className="truncate">
                          <span className="font-semibold text-slate-400">Selepas: </span>
                          {summarizeSnapshot(row.after_data)}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-semibold text-slate-700">
                        {row.performed_by ? userMap.get(row.performed_by) ?? 'Admin' : 'Sistem'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span>
            Menunjukkan {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, totalCount)} daripada {totalCount}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1 || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="cursor-pointer rounded-xl border border-[#e9d5ff] bg-white px-3 py-1.5 font-bold text-[#5138a1] hover:bg-[#f5f3ff] disabled:opacity-40"
            >
              &larr; Sebelumnya
            </button>
            <span className="font-bold text-[#5138a1]">
              {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages || loading}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="cursor-pointer rounded-xl border border-[#e9d5ff] bg-white px-3 py-1.5 font-bold text-[#5138a1] hover:bg-[#f5f3ff] disabled:opacity-40"
            >
              Seterusnya &rarr;
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
