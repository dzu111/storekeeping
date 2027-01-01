'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '../../../lib/supabase/client';
import { buildKewps8Html, type Kewps8Data } from '../../../lib/kewps8Html';
import { extractHtmlTitle, printWindowWithCustomTitle } from '../../../lib/downloadFilenames';

type StatusFilter = 'ALL' | 'COMPLETED' | 'REJECTED';

type ItemInfo = {
  name?: string | null;
  item_code?: string | null;
  unit?: string | null;
};

type RequestLine = {
  id: number;
  qty_requested: number;
  qty_approved: number | null;
  qty_received: number | null;
  note_requester?: string | null;
  note_officer?: string | null;
  note_receipt?: string | null;
  items?: ItemInfo | ItemInfo[] | null;
};

type ArchivedRequest = {
  id: number;
  status: string;
  bpsi_no: string | null;
  remarks: string | null;
  reject_reason: string | null;
  has_discrepancy: boolean | null;
  discrepancy_note: string | null;
  request_date: string | null;
  approved_at: string | null;
  received_at: string | null;
  requester_name: string | null;
  requester_jawatan: string | null;
  approver_name: string | null;
  approver_jawatan: string | null;
  requester?:
    | { full_name?: string | null; jawatan?: string | null }
    | Array<{ full_name?: string | null; jawatan?: string | null }>
    | null;
  departments?:
    | { name?: string | null; department_code?: string | null }
    | Array<{ name?: string | null; department_code?: string | null }>
    | null;
  request_items?: RequestLine[] | null;
};

type ActivityLogRow = {
  id: number;
  actor_name: string | null;
  action_type: string | null;
  description: string | null;
  created_at: string | null;
};

const MONTHS_MY = [
  { value: '01', label: 'Januari' },
  { value: '02', label: 'Februari' },
  { value: '03', label: 'Mac' },
  { value: '04', label: 'April' },
  { value: '05', label: 'Mei' },
  { value: '06', label: 'Jun' },
  { value: '07', label: 'Julai' },
  { value: '08', label: 'Ogos' },
  { value: '09', label: 'September' },
  { value: '10', label: 'Oktober' },
  { value: '11', label: 'November' },
  { value: '12', label: 'Disember' },
] as const;

const one = <T,>(v: T | T[] | null | undefined): T | null =>
  Array.isArray(v) ? (v[0] ?? null) : (v ?? null);

function getCurrentMytYearMonth(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).slice(0, 7);
}

function getMytParts(iso?: string | null): { ym: string; year: string; month: string } | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  const myt = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }); // YYYY-MM-DD
  return {
    ym: myt.slice(0, 7),
    year: myt.slice(0, 4),
    month: myt.slice(5, 7),
  };
}

function fmtDate(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  return new Intl.DateTimeFormat('ms-MY', {
    timeZone: 'Asia/Kuala_Lumpur',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

function fmtDateTime(iso?: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  return new Intl.DateTimeFormat('ms-MY', {
    timeZone: 'Asia/Kuala_Lumpur',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

function hasBpsi(r: ArchivedRequest): boolean {
  return Boolean((r.bpsi_no ?? '').trim());
}

function isCompleted(r: ArchivedRequest): boolean {
  return r.status === 'Received' && hasBpsi(r);
}

function isRejected(r: ArchivedRequest): boolean {
  return r.status === 'Rejected' || r.status === 'Cancelled';
}

function getRequesterName(r: ArchivedRequest): string {
  const rel = one(r.requester);
  return (rel?.full_name || r.requester_name || 'Pemohon Tidak Diketahui').trim();
}

function getRequesterJawatan(r: ArchivedRequest): string {
  const rel = one(r.requester);
  return (rel?.jawatan || r.requester_jawatan || '-').trim();
}

function getDeptDisplay(r: ArchivedRequest): { code: string; name: string; full: string } {
  const dept = one(r.departments);
  const code = (dept?.department_code ?? '').trim();
  const name = (dept?.name ?? '').trim();
  const full = code && name ? `[${code}] ${name}` : name || code || '-';
  return { code, name, full };
}

export default function AdminArkibBorang() {
  const currentMytYm = getCurrentMytYearMonth();
  const currentMytYear = Number(currentMytYm.slice(0, 4));

  const [records, setRecords] = useState<ArchivedRequest[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  // Filters: default to current year + Semua Bulan so current-month completed/rejected forms are immediately visible
  const [yearFilter, setYearFilter] = useState<string>(String(currentMytYear));
  const [monthFilter, setMonthFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [search, setSearch] = useState('');

  // Selected record detail modal
  const [selectedReq, setSelectedReq] = useState<ArchivedRequest | null>(null);

  // KEW.PS-8 Official Preview & Print modal
  const [previewReq, setPreviewReq] = useState<ArchivedRequest | null>(null);
  const [previewHtml, setPreviewHtml] = useState('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [frameHeight, setFrameHeight] = useState('225mm');

  const loadArchive = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    const supabase = createClient();

    const [reqRes, logRes] = await Promise.all([
      supabase
        .from('requests')
        .select(`
          id,
          status,
          bpsi_no,
          remarks,
          reject_reason,
          has_discrepancy,
          discrepancy_note,
          request_date,
          approved_at,
          received_at,
          requester_name,
          requester_jawatan,
          approver_name,
          approver_jawatan,
          requester:users!requests_user_id_fkey(full_name, jawatan),
          departments(name, department_code),
          request_items(
            id,
            qty_requested,
            qty_approved,
            qty_received,
            note_requester,
            note_officer,
            note_receipt,
            items(name, item_code, unit)
          )
        `)
        .in('status', ['Received', 'Rejected', 'Cancelled'])
        .order('request_date', { ascending: false })
        .order('id', { ascending: false })
        .limit(5000),
      supabase
        .from('officer_activity_logs')
        .select('id, actor_name, action_type, description, created_at')
        .order('created_at', { ascending: true })
        .limit(1000),
    ]);

    if (reqRes.error) {
      setErrorMsg(`Ralat memuatkan arkib borang: ${reqRes.error.message}`);
      setLoading(false);
      return;
    }

    // Keep all completed (Received + has bpsi_no) and rejected/cancelled records including current month
    const archived = ((reqRes.data ?? []) as ArchivedRequest[]).filter(
      (r) => isCompleted(r) || isRejected(r)
    );

    setRecords(archived);
    if (!logRes.error && logRes.data) {
      setActivityLogs(logRes.data as ActivityLogRow[]);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadArchive();
  }, [loadArchive]);

  // Available years dynamically from archived records + current & previous year
  const availableYears = useMemo(() => {
    const set = new Set<string>([String(currentMytYear), String(currentMytYear - 1)]);
    records.forEach((r) => {
      const y = getMytParts(r.request_date)?.year;
      if (y) set.add(y);
    });
    return Array.from(set).sort((a, b) => Number(b) - Number(a));
  }, [records, currentMytYear]);

  // Filtered archived records (newest-first)
  const filtered = useMemo(() => {
    const raw = search.trim().toLowerCase();
    const qNoHash = raw.replace(/^#/, '').trim();

    return records.filter((r) => {
      const parts = getMytParts(r.request_date);
      if (yearFilter !== 'ALL' && parts?.year !== yearFilter) return false;
      if (monthFilter !== 'ALL' && parts?.month !== monthFilter) return false;
      if (statusFilter === 'COMPLETED' && !isCompleted(r)) return false;
      if (statusFilter === 'REJECTED' && !isRejected(r)) return false;

      if (!raw) return true;
      const idStr = String(r.id);
      const name = getRequesterName(r).toLowerCase();
      const dept = getDeptDisplay(r);
      const bpsi = (r.bpsi_no ?? '').toLowerCase();
      const itemMatch = (r.request_items ?? []).some((li) => {
        const info = one(li.items);
        return (
          (info?.name ?? '').toLowerCase().includes(raw) ||
          (info?.item_code ?? '').toLowerCase().includes(raw)
        );
      });

      return (
        `#${idStr}`.includes(raw) ||
        (qNoHash.length > 0 && idStr.includes(qNoHash)) ||
        bpsi.includes(raw) ||
        name.includes(raw) ||
        dept.full.toLowerCase().includes(raw) ||
        dept.code.toLowerCase().includes(raw) ||
        dept.name.toLowerCase().includes(raw) ||
        itemMatch
      );
    });
  }, [records, yearFilter, monthFilter, statusFilter, search]);

  const completedCount = useMemo(() => records.filter(isCompleted).length, [records]);
  const rejectedCount = useMemo(() => records.filter(isRejected).length, [records]);

  // Build chronological Rekod Tindakan for selected modal record
  const selectedAuditTrail = useMemo(() => {
    if (!selectedReq) return [];
    const entries: { ts: number; time: string; text: string; tone?: 'normal' | 'override' | 'reject' }[] = [];

    if (selectedReq.request_date) {
      entries.push({
        ts: new Date(selectedReq.request_date).getTime(),
        time: fmtDateTime(selectedReq.request_date),
        text: `Permohonan dihantar oleh ${getRequesterName(selectedReq)} (${getDeptDisplay(selectedReq).full}).`,
      });
    }
    if (selectedReq.approved_at) {
      entries.push({
        ts: new Date(selectedReq.approved_at).getTime(),
        time: fmtDateTime(selectedReq.approved_at),
        text: `Diluluskan oleh ${selectedReq.approver_name || 'Pegawai Stor'}.`,
      });
    }
    if (selectedReq.received_at) {
      entries.push({
        ts: new Date(selectedReq.received_at).getTime(),
        time: fmtDateTime(selectedReq.received_at),
        text: selectedReq.has_discrepancy
          ? `Penerimaan disahkan dengan perbezaan${selectedReq.discrepancy_note ? `: ${selectedReq.discrepancy_note}` : '.'}`
          : 'Penerimaan barangan disahkan.',
      });
    }
    if (selectedReq.status === 'Rejected') {
      entries.push({
        ts: selectedReq.request_date ? new Date(selectedReq.request_date).getTime() + 1 : Date.now(),
        time: '-',
        text: `Permohonan ditolak${selectedReq.reject_reason ? `: ${selectedReq.reject_reason}` : '.'}`,
        tone: 'reject',
      });
    }

    const reqTagRegex = new RegExp(`#${selectedReq.id}(?:\\b|[^0-9])`);
    for (const log of activityLogs) {
      const desc = log.description ?? '';
      if (!reqTagRegex.test(desc)) continue;
      if (log.action_type === 'VIEW_REQUEST') continue;
      const isOverride = (log.action_type ?? '').includes('OVERRIDE') || desc.includes('OVERRIDE ADMIN');
      entries.push({
        ts: log.created_at ? new Date(log.created_at).getTime() : Date.now(),
        time: fmtDateTime(log.created_at),
        text: `${log.actor_name ? `[${log.actor_name}] ` : ''}${desc}`,
        tone: isOverride ? 'override' : 'normal',
      });
    }

    return entries.sort((a, b) => a.ts - b.ts);
  }, [selectedReq, activityLogs]);

  // Regenerate official KEW.PS-8 on demand from Supabase (no extra file storage)
  const openKewps8Preview = async (req: ArchivedRequest) => {
    setPreviewReq(req);
    setLoadingPreview(true);
    setPreviewHtml('');
    setFrameHeight('225mm');

    const supabase = createClient();
    const { data, error } = await supabase.rpc('get_kewps8', { p_request_id: req.id });

    if (error || !data) {
      setLoadingPreview(false);
      setPreviewReq(null);
      setErrorMsg(`Gagal menjana borang KEW.PS-8 #${req.id}: ${error?.message || 'Tiada data'}`);
      return;
    }

    const merged: Kewps8Data = {
      ...(data as Kewps8Data),
      bpsi_no: (req.bpsi_no ?? '').trim() || (data as Kewps8Data).bpsi_no || null,
    };

    setPreviewHtml(buildKewps8Html(merged));
    setLoadingPreview(false);
  };

  const fitIframe = () => {
    const doc = frameRef.current?.contentDocument;
    if (doc?.body) {
      setFrameHeight(`${doc.body.scrollHeight + 50}px`);
    }
  };

  const handlePrint = () => {
    printWindowWithCustomTitle(frameRef.current?.contentWindow, extractHtmlTitle(previewHtml));
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold text-[#5138a1]">Arkib Borang KEW.PS-8</h2>
          <p className="text-xs text-slate-600">
            Rekod lengkap <strong>Borang Lengkap</strong> dan <strong>Ditolak</strong> (termasuk bulan semasa &amp; tahun terdahulu). Borang KEW.PS-8 dijana terus daripada pangkalan data apabila dicetak.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
          <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-emerald-800">
            Lengkap: {completedCount}
          </span>
          <span className="rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-rose-800">
            Ditolak: {rejectedCount}
          </span>
        </div>
      </div>

      {errorMsg && (
        <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-sm font-medium text-rose-700">
          {errorMsg}
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="grid grid-cols-1 gap-2.5 rounded-2xl border border-[#ede9fe] bg-white p-4 shadow-xs sm:grid-cols-2 lg:grid-cols-[160px_170px_170px_minmax(0,1fr)]">
        <select
          value={yearFilter}
          onChange={(e) => setYearFilter(e.target.value)}
          aria-label="Tapis mengikut tahun"
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-[#5138a1] outline-none focus:border-[#5138a1]"
        >
          <option value="ALL">Semua Tahun</option>
          {availableYears.map((yr) => (
            <option key={yr} value={yr}>
              Tahun {yr}
            </option>
          ))}
        </select>

        <select
          value={monthFilter}
          onChange={(e) => setMonthFilter(e.target.value)}
          aria-label="Tapis mengikut bulan"
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-[#5138a1] outline-none focus:border-[#5138a1]"
        >
          <option value="ALL">Semua Bulan</option>
          {MONTHS_MY.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
          aria-label="Tapis mengikut status"
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-[#5138a1] outline-none focus:border-[#5138a1]"
        >
          <option value="ALL">Status: Semua</option>
          <option value="COMPLETED">Borang Lengkap</option>
          <option value="REJECTED">Ditolak</option>
        </select>

        <div className="relative">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari No. BPSI, #ID, pemohon, jabatan, item..."
            aria-label="Cari arkib borang"
            className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-3.5 pr-9 text-xs font-medium text-[#5138a1] outline-none focus:border-[#5138a1] focus:ring-2 focus:ring-[#e9d5ff]/40"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Kosongkan carian"
              className="absolute inset-y-0 right-0 flex items-center pr-3 text-xs font-bold text-slate-400 hover:text-[#5138a1]"
            >
              ✕
            </button>
          )}
        </div>
      </div>

      {/* Archived Records Table */}
      <div className="overflow-hidden rounded-2xl border border-[#ede9fe] bg-white shadow-xs">
        {loading ? (
          <div className="p-12 text-center text-sm font-semibold text-[#6d55b8]">
            Memuatkan arkib borang KEW.PS-8...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            Tiada rekod arkib ditemui untuk penapis yang dipilih.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-[#f4effc] text-[11px] font-bold uppercase tracking-wide text-[#5138a1]">
                  <th className="px-4 py-3">No. BPSI</th>
                  <th className="px-4 py-3">ID Permohonan</th>
                  <th className="px-4 py-3">Tarikh</th>
                  <th className="px-4 py-3">Pemohon &amp; Jabatan</th>
                  <th className="px-4 py-3 text-center">Bil. Item</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Tindakan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((req) => {
                  const dept = getDeptDisplay(req);
                  const completed = isCompleted(req);
                  const itemCount = (req.request_items ?? []).length;
                  return (
                    <tr
                      key={req.id}
                      onClick={() => setSelectedReq(req)}
                      className="cursor-pointer transition hover:bg-[#e5eef8]/55"
                    >
                      <td className="whitespace-nowrap px-4 py-3.5 font-mono font-bold text-[#5138a1]">
                        {(req.bpsi_no ?? '').trim() || <span className="text-slate-400">-</span>}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 font-bold text-[#6d55b8]">
                        #{req.id}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5 text-slate-600">
                        {fmtDate(req.request_date)}
                      </td>
                      <td className="px-4 py-3.5">
                        <p className="font-bold text-[#5138a1]">{getRequesterName(req)}</p>
                        <p className="max-w-[260px] truncate text-[11px] text-slate-500">{dept.full}</p>
                      </td>
                      <td className="px-4 py-3.5 text-center font-bold text-slate-700">
                        {itemCount}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3.5">
                        {completed ? (
                          <span className="rounded-full border border-emerald-200 bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                            Borang Lengkap
                          </span>
                        ) : (
                          <span className="rounded-full border border-rose-200 bg-rose-100 px-2.5 py-0.5 text-[11px] font-bold text-rose-800">
                            {req.status === 'Cancelled' ? 'Dibatalkan' : 'Ditolak'}
                          </span>
                        )}
                      </td>
                      <td
                        className="whitespace-nowrap px-4 py-3.5 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedReq(req)}
                            className="rounded-lg border border-[#e9d5ff] bg-white px-3 py-1.5 text-[11px] font-bold text-[#5138a1] transition hover:bg-[#f5f3ff]"
                          >
                            Butiran
                          </button>
                          {completed && (
                            <button
                              type="button"
                              onClick={() => openKewps8Preview(req)}
                              className="rounded-lg bg-[#5138a1] px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-[#432b85]"
                            >
                              Cetak KEW.PS-8
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Record Detail Modal */}
      {selectedReq && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label={`Butiran Arkib Permohonan #${selectedReq.id}`}
        >
          <div className="flex max-h-[90vh] w-full max-w-3xl flex-col rounded-2xl border border-[#e9d5ff] bg-white shadow-2xl">
            {/* Modal Header */}
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-6 py-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  {isCompleted(selectedReq) ? (
                    <span className="rounded-full border border-emerald-200 bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                      Borang Lengkap
                    </span>
                  ) : (
                    <span className="rounded-full border border-rose-200 bg-rose-100 px-2.5 py-0.5 text-xs font-bold text-rose-800">
                      {selectedReq.status === 'Cancelled' ? 'Dibatalkan' : 'Ditolak'}
                    </span>
                  )}
                  {hasBpsi(selectedReq) && (
                    <span className="rounded-full border border-[#e9d5ff] bg-[#f5f3ff] px-2.5 py-0.5 font-mono text-xs font-bold text-[#5138a1]">
                      {selectedReq.bpsi_no}
                    </span>
                  )}
                </div>
                <h3 className="mt-2 text-lg font-extrabold text-[#5138a1]">
                  Permohonan #{selectedReq.id}
                </h3>
                <p className="text-xs text-slate-500">
                  Tarikh Mohon: {fmtDateTime(selectedReq.request_date)}
                </p>
              </div>

              <div className="flex items-center gap-2">
                {isCompleted(selectedReq) && (
                  <button
                    type="button"
                    onClick={() => openKewps8Preview(selectedReq)}
                    className="rounded-xl bg-[#5138a1] px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-[#432b85]"
                  >
                    Lihat &amp; Cetak Borang KEW.PS-8
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedReq(null)}
                  className="rounded-xl bg-[#f5f3ff] px-3.5 py-2 text-xs font-bold text-[#5138a1] hover:bg-[#e9d5ff]/40"
                >
                  Tutup
                </button>
              </div>
            </div>

            {/* Modal Body */}
            <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              <dl className="grid grid-cols-1 gap-x-6 gap-y-3 rounded-2xl bg-[#f4effc] p-4 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-[#6d55b8]">Pemohon</dt>
                  <dd className="mt-0.5 font-bold text-[#5138a1]">{getRequesterName(selectedReq)}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-[#6d55b8]">Jawatan</dt>
                  <dd className="mt-0.5 font-medium text-slate-700">{getRequesterJawatan(selectedReq)}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-[#6d55b8]">Jabatan / Bahagian</dt>
                  <dd className="mt-0.5 font-medium text-slate-700">{getDeptDisplay(selectedReq).full}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-[#6d55b8]">Pegawai Pelulus</dt>
                  <dd className="mt-0.5 font-medium text-slate-700">
                    {selectedReq.approver_name || '-'}
                    {selectedReq.approver_jawatan ? ` (${selectedReq.approver_jawatan})` : ''}
                  </dd>
                </div>
                {selectedReq.remarks && (
                  <div className="sm:col-span-2">
                    <dt className="text-[11px] font-bold uppercase tracking-wide text-[#6d55b8]">Catatan Pemohon</dt>
                    <dd className="mt-0.5 text-slate-700">{selectedReq.remarks}</dd>
                  </div>
                )}
                {selectedReq.reject_reason && (
                  <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 sm:col-span-2">
                    <dt className="text-[11px] font-bold uppercase tracking-wide text-rose-700">Sebab Penolakan</dt>
                    <dd className="mt-0.5 font-medium text-rose-900">{selectedReq.reject_reason}</dd>
                  </div>
                )}
              </dl>

              {/* Item Breakdown */}
              <div>
                <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#6d55b8]">
                  Senarai Item ({(selectedReq.request_items ?? []).length})
                </h4>
                <div className="overflow-x-auto rounded-xl border border-slate-200">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-[#f4effc] text-[11px] font-bold uppercase tracking-wide text-[#5138a1]">
                        <th className="px-3 py-2">Kod</th>
                        <th className="px-3 py-2">Perihal Stok</th>
                        <th className="px-3 py-2">Unit</th>
                        <th className="px-3 py-2 text-center">Dimohon</th>
                        <th className="px-3 py-2 text-center">Diluluskan</th>
                        {selectedReq.status === 'Received' && (
                          <th className="px-3 py-2 text-center">Diterima</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(selectedReq.request_items ?? []).map((line) => {
                        const info = one(line.items);
                        return (
                          <tr key={line.id}>
                            <td className="whitespace-nowrap px-3 py-2 font-mono font-bold text-[#6d55b8]">
                              {info?.item_code || '-'}
                            </td>
                            <td className="px-3 py-2">
                              <p className="font-semibold text-[#5138a1]">{info?.name || 'Item tidak dijumpai'}</p>
                              {line.note_officer && (
                                <p className="mt-0.5 text-[11px] text-amber-700">Catatan pegawai: {line.note_officer}</p>
                              )}
                              {line.note_receipt && (
                                <p className="mt-0.5 text-[11px] text-emerald-700">Penerimaan: {line.note_receipt}</p>
                              )}
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-slate-600">{info?.unit || '-'}</td>
                            <td className="px-3 py-2 text-center font-bold text-slate-700">{line.qty_requested}</td>
                            <td className="px-3 py-2 text-center font-bold text-[#5138a1]">{line.qty_approved ?? '-'}</td>
                            {selectedReq.status === 'Received' && (
                              <td className="px-3 py-2 text-center font-bold text-emerald-700">
                                {line.qty_received ?? '-'}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Chronological Rekod Tindakan */}
              <div>
                <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#6d55b8]">
                  Rekod Tindakan
                </h4>
                <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 text-xs">
                  {selectedAuditTrail.length === 0 ? (
                    <p className="text-slate-400">Tiada rekod tindakan.</p>
                  ) : (
                    selectedAuditTrail.map((entry, idx) => (
                      <div
                        key={idx}
                        className="flex flex-col gap-0.5 border-b border-slate-200/70 pb-1.5 last:border-b-0 last:pb-0 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4"
                      >
                        <span
                          className={
                            entry.tone === 'override'
                              ? 'font-bold text-amber-800'
                              : entry.tone === 'reject'
                              ? 'font-bold text-rose-700'
                              : 'text-slate-700'
                          }
                        >
                          {entry.text}
                        </span>
                        <span className="shrink-0 text-[11px] font-medium text-slate-400">{entry.time}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Official KEW.PS-8 A4 Form Preview & Print Modal */}
      {previewReq && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-[#5138a1]/80 p-3 backdrop-blur-sm sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={`Pratonton Borang KEW.PS-8 #${previewReq.id}`}
        >
          <div className="mx-auto mb-3 flex w-full max-w-[297mm] flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e9d5ff] bg-white px-4 py-3 shadow-lg sm:px-5">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="text-sm font-bold text-[#5138a1]">
                Arkib Borang KEW.PS-8 #{previewReq.id}
              </span>
              <span className="rounded-lg border border-[#e9d5ff] bg-[#f5f3ff] px-2.5 py-1 font-mono text-xs font-semibold text-[#5138a1]">
                No. BPSI: {(previewReq.bpsi_no ?? '').trim() || '-'}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={loadingPreview || !previewHtml}
                onClick={handlePrint}
                className="rounded-xl bg-[#5138a1] px-4 py-2 text-xs font-bold text-white shadow hover:bg-[#432b85] disabled:opacity-50"
              >
                Cetak / Simpan PDF (A4)
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreviewReq(null);
                  setPreviewHtml('');
                }}
                className="rounded-xl bg-[#f5f3ff] px-4 py-2 text-xs font-bold text-[#5138a1] hover:bg-[#e9d5ff]/40"
              >
                Tutup
              </button>
            </div>
          </div>

          <div className="mx-auto w-full max-w-[297mm] flex-1 overflow-auto rounded-2xl bg-[#f5f3ff] p-3 sm:p-4">
            {loadingPreview ? (
              <div className="flex h-64 items-center justify-center text-sm font-semibold text-[#5138a1]">
                Menjana borang rasmi KEW.PS-8...
              </div>
            ) : (
              <iframe
                ref={frameRef}
                title={`Arkib KEW.PS-8 #${previewReq.id}`}
                srcDoc={previewHtml}
                onLoad={fitIframe}
                style={{ height: frameHeight }}
                className="mx-auto block w-full min-w-[780px] border-0 bg-white shadow-xl"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
