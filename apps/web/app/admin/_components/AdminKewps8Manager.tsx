'use client';

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '../../../lib/supabase/client';
import { buildKewps8Html, type Kewps8Data } from '../../../lib/kewps8Html';

type WorkflowTab =
  | 'USER_PENDING'
  | 'OFFICER_ACTION'
  | 'USER_VERIFY'
  | 'NEEDS_BPSI'
  | 'COMPLETED';

type OfficerSubFilter = 'ALL' | 'FULL' | 'ADJUSTED' | 'REJECTED';

const PAGE_SIZE = 15;

const QUARTER_LABELS: Record<string, string> = {
  ALL: 'Semua Suku',
  Q1: 'Q1 (Jan – Mac)',
  Q2: 'Q2 (Apr – Jun)',
  Q3: 'Q3 (Jul – Sep)',
  Q4: 'Q4 (Okt – Dis)',
};

function getCurrentMytYear(): number {
  return Number(
    new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).slice(0, 4)
  );
}

function getMytDateParts(iso?: string | null): { year: string; month: number } | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  const myt = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }); // YYYY-MM-DD
  return {
    year: myt.slice(0, 4),
    month: Number(myt.slice(5, 7)),
  };
}

function getQuarter(iso?: string | null): 'Q1' | 'Q2' | 'Q3' | 'Q4' | null {
  const parts = getMytDateParts(iso);
  if (!parts) return null;
  if (parts.month <= 3) return 'Q1';
  if (parts.month <= 6) return 'Q2';
  if (parts.month <= 9) return 'Q3';
  return 'Q4';
}

function getYear(iso?: string | null): string | null {
  return getMytDateParts(iso)?.year ?? null;
}

function getOfficerOutcome(req: any): 'FULL' | 'ADJUSTED' | 'REJECTED' {
  if (req.status === 'Rejected') return 'REJECTED';
  const lines: any[] = req.request_items ?? [];
  const hasReduction = lines.some(
    (l) => typeof l.qty_approved === 'number' && l.qty_approved < (l.qty_requested ?? 0)
  );
  return hasReduction ? 'ADJUSTED' : 'FULL';
}

export default function AdminKewps8Manager({ onSaved }: { onSaved?: () => void }) {
  const currentMytYear = getCurrentMytYear();
  const [requests, setRequests] = useState<any[]>([]);
  const [bpsiInputs, setBpsiInputs] = useState<Record<number, string>>({});
  const [editingCompletedId, setEditingCompletedId] = useState<number | null>(null);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [generatingId, setGeneratingId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Navigation & Filters
  const [activeTab, setActiveTab] = useState<WorkflowTab>('NEEDS_BPSI');
  const [officerFilter, setOfficerFilter] = useState<OfficerSubFilter>('ALL');
  const [yearFilter, setYearFilter] = useState<string>('ALL');
  const [quarterFilter, setQuarterFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  // KEW.PS-8 Preview Modal State
  const [previewReqId, setPreviewReqId] = useState<number | null>(null);
  const [previewHtml, setPreviewHtml] = useState<string>('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [frameHeight, setFrameHeight] = useState('225mm');

  const loadRequests = useCallback(async () => {
    setLoading(true);
    const supabase = createClient();

    let query = supabase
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
        requester:users!requests_user_id_fkey(full_name, jawatan),
        departments(name, department_code),
        request_items(
          id,
          qty_requested,
          qty_approved,
          qty_received,
          note_officer,
          note_receipt,
          items(name, item_code, unit)
        )
      `)
      .neq('status', 'Cancelled')
      .order('id', { ascending: false })
      .limit(5000);

    if (yearFilter !== 'ALL') {
      query = query
        .gte('request_date', `${yearFilter}-01-01T00:00:00+08:00`)
        .lte('request_date', `${yearFilter}-12-31T23:59:59.999+08:00`);
    }

    const { data, error } = await query;

    if (error) {
      setMsg({ type: 'err', text: `Ralat memuatkan senarai permohonan: ${error.message}` });
      setLoading(false);
      return;
    }

    const rows = data ?? [];
    setRequests(rows);

    const initialInputs: Record<number, string> = {};
    rows.forEach((r: any) => {
      initialInputs[r.id] = r.bpsi_no ?? '';
    });
    setBpsiInputs(initialInputs);
    setLoading(false);
  }, [yearFilter]);

  useEffect(() => {
    loadRequests();
  }, [loadRequests]);

  // Reset pagination whenever tab or filter changes
  useEffect(() => {
    setPage(1);
    setExpandedId(null);
  }, [activeTab, officerFilter, yearFilter, quarterFilter, search]);

  const handleAutoGenerateBpsi = async (reqId: number) => {
    setGeneratingId(reqId);
    setMsg(null);
    const supabase = createClient();
    const { data, error } = await supabase.rpc('generate_kew_ps_number', {
      p_prefix: 'BPSI',
    });

    if (error || !data) {
      setGeneratingId(null);
      setMsg({
        type: 'err',
        text: `Gagal menjana No. BPSI automatik: ${error?.message || 'Tiada respons'}`,
      });
      return;
    }

    setBpsiInputs((prev) => ({
      ...prev,
      [reqId]: String(data),
    }));
    setGeneratingId(null);
  };

  const handleSaveBpsi = async (req: any) => {
    const rawValue = (bpsiInputs[req.id] ?? '').trim();
    if (!rawValue && req.status === 'Received' && !(req.bpsi_no ?? '').trim()) {
      setMsg({ type: 'err', text: `Sila masukkan No. BPSI untuk Permohonan #${req.id} sebelum menyimpan.` });
      return;
    }

    setSavingId(req.id);
    setMsg(null);

    const supabase = createClient();
    const { error } = await supabase.rpc('set_request_bpsi', {
      p_request_id: req.id,
      p_bpsi_no: rawValue || null,
    });

    if (error) {
      setSavingId(null);
      setMsg({ type: 'err', text: `Gagal menyimpan No. BPSI (#${req.id}): ${error.message}` });
      return;
    }

    // Record audit log (non-blocking)
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      await supabase.from('officer_activity_logs').insert({
        user_id: user.id,
        actor_name: 'Admin Sistem',
        action_type: 'UPDATE_BPSI',
        description: rawValue
          ? `Tetapkan No. BPSI "${rawValue}" untuk Borang Permohonan Stok #${req.id}`
          : `Kosongkan No. BPSI untuk Borang Permohonan Stok #${req.id}`,
      });
    }

    setSavingId(null);
    setEditingCompletedId(null);
    setMsg({
      type: 'ok',
      text: rawValue
        ? `No. BPSI "${rawValue}" berjaya disimpan untuk Permohonan #${req.id}. Borang dipindahkan ke tab Borang Lengkap.`
        : `No. BPSI untuk Permohonan #${req.id} telah dikosongkan.`,
    });
    await loadRequests();
    onSaved?.();
  };

  const openPreview = async (req: any) => {
    setPreviewReqId(req.id);
    setLoadingPreview(true);
    setPreviewHtml('');
    setFrameHeight('225mm');

    const supabase = createClient();
    const { data, error } = await supabase.rpc('get_kewps8', { p_request_id: req.id });

    if (error || !data) {
      setLoadingPreview(false);
      setPreviewReqId(null);
      setMsg({ type: 'err', text: `Gagal menjana borang KEW.PS-8: ${error?.message || 'Tiada data'}` });
      return;
    }

    const currentBpsi = (bpsiInputs[req.id] ?? req.bpsi_no ?? '').trim() || null;
    const merged: Kewps8Data = {
      ...(data as Kewps8Data),
      bpsi_no: currentBpsi,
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
    frameRef.current?.contentWindow?.focus();
    frameRef.current?.contentWindow?.print();
  };

  // Available years from 2026 through current Malaysian year + any historical records
  const availableYears = useMemo(() => {
    const set = new Set<string>();
    for (let yr = 2026; yr <= currentMytYear; yr++) {
      set.add(String(yr));
    }
    requests.forEach((r) => {
      const y = getYear(r.request_date);
      if (y) set.add(y);
    });
    return Array.from(set).sort((a, b) => Number(b) - Number(a));
  }, [requests, currentMytYear]);

  // Tab counts (matching exact 5-step flow)
  const counts = useMemo(() => {
    return {
      USER_PENDING: requests.filter((r) => r.status === 'Pending').length,
      OFFICER_ACTION: requests.filter((r) => ['Approved', 'Received', 'Rejected'].includes(r.status)).length,
      USER_VERIFY: requests.filter((r) => ['Approved', 'Received'].includes(r.status)).length,
      NEEDS_BPSI: requests.filter((r) => r.status === 'Received' && !(r.bpsi_no ?? '').trim()).length,
      COMPLETED: requests.filter((r) => r.status === 'Received' && Boolean((r.bpsi_no ?? '').trim())).length,
    };
  }, [requests]);

  // Filtered dataset for active tab
  const filtered = useMemo(() => {
    return requests.filter((r) => {
      const hasBpsi = Boolean((r.bpsi_no ?? '').trim());

      if (activeTab === 'USER_PENDING' && r.status !== 'Pending') return false;
      if (activeTab === 'OFFICER_ACTION') {
        if (!['Approved', 'Received', 'Rejected'].includes(r.status)) return false;
        if (officerFilter !== 'ALL' && getOfficerOutcome(r) !== officerFilter) return false;
      }
      if (activeTab === 'USER_VERIFY' && !['Approved', 'Received'].includes(r.status)) return false;
      if (activeTab === 'NEEDS_BPSI' && !(r.status === 'Received' && !hasBpsi)) return false;
      if (activeTab === 'COMPLETED' && !(r.status === 'Received' && hasBpsi)) return false;

      if (yearFilter !== 'ALL' && getYear(r.request_date) !== yearFilter) return false;
      if (quarterFilter !== 'ALL' && getQuarter(r.request_date) !== quarterFilter) return false;

      if (!search.trim()) return true;
      const q = search.toLowerCase();
      const requester = Array.isArray(r.requester) ? r.requester[0] : r.requester;
      const dept = Array.isArray(r.departments) ? r.departments[0] : r.departments;
      const itemMatch = (r.request_items ?? []).some((li: any) => {
        const info = Array.isArray(li.items) ? li.items[0] : li.items;
        return (
          (info?.name ?? '').toLowerCase().includes(q) ||
          (info?.item_code ?? '').toLowerCase().includes(q)
        );
      });

      return (
        String(r.id).includes(q) ||
        (r.bpsi_no ?? '').toLowerCase().includes(q) ||
        (requester?.full_name ?? '').toLowerCase().includes(q) ||
        (dept?.name ?? '').toLowerCase().includes(q) ||
        (dept?.department_code ?? '').toLowerCase().includes(q) ||
        itemMatch
      );
    });
  }, [requests, activeTab, officerFilter, yearFilter, quarterFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paginated = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const tabs: { id: WorkflowTab; step: string; label: string; count: number; badgeCls: string }[] = [
    {
      id: 'USER_PENDING',
      step: '1',
      label: 'Permohonan Pengguna',
      count: counts.USER_PENDING,
      badgeCls: 'bg-[#e7ecef] text-[#274c77]',
    },
    {
      id: 'OFFICER_ACTION',
      step: '2',
      label: 'Tindakan Pegawai',
      count: counts.OFFICER_ACTION,
      badgeCls: 'bg-[#a3cef1]/45 text-[#274c77]',
    },
    {
      id: 'USER_VERIFY',
      step: '3',
      label: 'Pengesahan Pengguna',
      count: counts.USER_VERIFY,
      badgeCls: 'bg-[#6096ba]/25 text-[#274c77]',
    },
    {
      id: 'NEEDS_BPSI',
      step: '4',
      label: 'Belum Ada No. BPSI',
      count: counts.NEEDS_BPSI,
      badgeCls: 'bg-amber-400 text-[#274c77]',
    },
    {
      id: 'COMPLETED',
      step: '5',
      label: 'Borang Lengkap',
      count: counts.COMPLETED,
      badgeCls: 'bg-emerald-100 text-emerald-800',
    },
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-[#274c77]">Aliran Borang Permohonan Stok (KEW.PS-8)</h2>
          <p className="text-xs text-slate-600">
            Pemantauan aliran 5 peringkat: Permohonan Pengguna &rarr; Tindakan Pegawai &rarr; Pengesahan Pengguna &rarr; Input No. BPSI &rarr; Borang Lengkap.
          </p>
        </div>

        <button
          type="button"
          onClick={loadRequests}
          className="rounded-2xl border border-[#6096ba]/50 bg-white px-4 py-2 text-xs font-bold text-[#274c77] shadow-sm transition hover:border-[#274c77] hover:bg-[#a3cef1]/20"
        >
          Muat Semula
        </button>
      </div>

      {msg && (
        <div
          className={`rounded-2xl border p-3.5 text-sm font-medium ${
            msg.type === 'ok'
              ? 'border-[#6096ba] bg-[#a3cef1]/30 text-[#274c77]'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* 5 Workflow Tabs */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {tabs.map((t) => {
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`flex items-center justify-between rounded-2xl border p-3.5 text-left transition ${
                active
                  ? 'border-[#274c77] bg-[#274c77] text-white shadow-md'
                  : 'border-[#a3cef1]/80 bg-white text-[#274c77] hover:bg-[#a3cef1]/15'
              }`}
            >
              <div className="min-w-0 pr-2">
                <p className={`text-[10px] font-bold uppercase tracking-wider ${active ? 'text-[#a3cef1]' : 'text-[#6096ba]'}`}>
                  Peringkat {t.step}
                </p>
                <p className="truncate text-xs font-bold">{t.label}</p>
              </div>
              <span
                className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-extrabold ${
                  active ? 'bg-[#e7ecef] text-[#274c77]' : t.badgeCls
                }`}
              >
                {t.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Sub-filters for Tab 2 (Officer Action) */}
      {activeTab === 'OFFICER_ACTION' && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-bold text-[#274c77]">Tapis Keputusan Pegawai:</span>
          {(
            [
              { id: 'ALL', label: 'Semua Tindakan' },
              { id: 'FULL', label: 'Diluluskan Penuh' },
              { id: 'ADJUSTED', label: 'Diluluskan (Diubahsuai / Adjust)' },
              { id: 'REJECTED', label: 'Ditolak' },
            ] as const
          ).map((sub) => (
            <button
              key={sub.id}
              type="button"
              onClick={() => setOfficerFilter(sub.id)}
              className={`rounded-xl px-3 py-1.5 text-xs font-bold transition ${
                officerFilter === sub.id
                  ? 'bg-[#6096ba] text-white shadow-sm'
                  : 'border border-[#a3cef1] bg-white text-[#274c77] hover:bg-[#a3cef1]/20'
              }`}
            >
              {sub.label}
            </button>
          ))}
        </div>
      )}

      {/* Search + Year / Quarter Long-Term Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari ID, No. BPSI, nama pemohon, jabatan, atau item..."
          className="min-w-[240px] flex-1 rounded-2xl border border-[#a3cef1] bg-white px-4 py-2.5 text-sm text-[#274c77] shadow-sm focus:border-[#6096ba] focus:outline-none focus:ring-2 focus:ring-[#6096ba]"
        />

        <select
          value={yearFilter}
          onChange={(e) => setYearFilter(e.target.value)}
          className="rounded-2xl border border-[#6096ba] bg-white px-3.5 py-2.5 text-xs font-bold text-[#274c77] shadow-sm focus:outline-none focus:ring-2 focus:ring-[#6096ba]"
        >
          <option value="ALL">Tahun: Semua</option>
          {availableYears.map((y) => (
            <option key={y} value={y}>
              Tahun {y}
            </option>
          ))}
        </select>

        <select
          value={quarterFilter}
          onChange={(e) => setQuarterFilter(e.target.value)}
          className="rounded-2xl border border-[#6096ba] bg-white px-3.5 py-2.5 text-xs font-bold text-[#274c77] shadow-sm focus:outline-none focus:ring-2 focus:ring-[#6096ba]"
        >
          {Object.entries(QUARTER_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </div>

      {/* Main Table */}
      {loading ? (
        <p className="py-10 text-center text-sm font-semibold text-[#6096ba]">Memuatkan rekod permohonan...</p>
      ) : paginated.length === 0 ? (
        <div className="rounded-3xl border border-[#a3cef1] bg-white p-10 text-center text-sm text-slate-500">
          Tiada rekod ditemui dalam peringkat ini.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-3xl border border-[#a3cef1] bg-white p-4 shadow-sm">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="border-b border-[#a3cef1]/70 bg-[#e7ecef]/60 text-xs font-bold uppercase text-[#274c77]">
              <tr>
                <th className="rounded-tl-xl px-3 py-3">ID &amp; Tarikh</th>
                <th className="py-3">Pemohon &amp; Jabatan</th>
                <th className="py-3 text-center">Item</th>
                <th className="py-3 text-center">Status Peringkat</th>
                <th className="py-3">
                  {activeTab === 'NEEDS_BPSI'
                    ? 'Masukkan No. BPSI'
                    : activeTab === 'COMPLETED'
                    ? 'No. BPSI'
                    : 'Catatan / Rujukan'}
                </th>
                <th className="rounded-tr-xl px-3 py-3 text-right">Tindakan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e7ecef]">
              {paginated.map((req) => {
                const requester = Array.isArray(req.requester) ? req.requester[0] : req.requester;
                const dept = Array.isArray(req.departments) ? req.departments[0] : req.departments;
                const lines: any[] = req.request_items ?? [];
                const outcome = getOfficerOutcome(req);
                const isExpanded = expandedId === req.id;
                const currentInput = bpsiInputs[req.id] ?? '';
                const isEditingCompleted = editingCompletedId === req.id;

                return (
                  <Fragment key={req.id}>
                    <tr className="transition hover:bg-[#a3cef1]/15">
                      <td className="px-3 py-3.5">
                        <p className="font-mono text-xs font-bold text-[#274c77]">#{req.id}</p>
                        <p className="text-[11px] text-[#6096ba]">
                          {req.request_date
                            ? new Date(req.request_date).toLocaleDateString('ms-MY', {
                                timeZone: 'Asia/Kuala_Lumpur',
                                day: '2-digit',
                                month: 'short',
                                year: 'numeric',
                              })
                            : '-'}
                        </p>
                      </td>

                      <td className="py-3.5 pr-3">
                        <p className="font-semibold text-[#274c77]">{requester?.full_name || '-'}</p>
                        <p className="text-xs text-slate-500">
                          {dept?.department_code ? `${dept.department_code} · ` : ''}
                          {dept?.name || '-'}
                        </p>
                      </td>

                      <td className="py-3.5 text-center">
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : req.id)}
                          className="rounded-lg border border-[#a3cef1] bg-[#e7ecef]/70 px-2.5 py-1 text-xs font-bold text-[#274c77] transition hover:bg-[#a3cef1]/30"
                        >
                          {lines.length} item {isExpanded ? '▲' : '▼'}
                        </button>
                      </td>

                      <td className="py-3.5 text-center">
                        {activeTab === 'USER_PENDING' && (
                          <span className="inline-block rounded-full bg-amber-100 px-3 py-1 text-[11px] font-bold text-amber-800">
                            Menunggu Semakan Pegawai
                          </span>
                        )}

                        {activeTab === 'OFFICER_ACTION' && (
                          <>
                            {outcome === 'REJECTED' && (
                              <span className="inline-block rounded-full bg-rose-100 px-3 py-1 text-[11px] font-bold text-rose-800">
                                Ditolak Pegawai
                              </span>
                            )}
                            {outcome === 'ADJUSTED' && (
                              <span className="inline-block rounded-full bg-amber-100 px-3 py-1 text-[11px] font-bold text-amber-800">
                                Diluluskan (Diubahsuai)
                              </span>
                            )}
                            {outcome === 'FULL' && (
                              <span className="inline-block rounded-full bg-emerald-100 px-3 py-1 text-[11px] font-bold text-emerald-800">
                                Diluluskan Penuh
                              </span>
                            )}
                          </>
                        )}

                        {activeTab === 'USER_VERIFY' && (
                          <div className="space-y-1">
                            {req.status === 'Received' ? (
                              <span className="inline-block rounded-full bg-emerald-100 px-3 py-1 text-[11px] font-bold text-emerald-800">
                                Telah Disahkan Pemohon
                              </span>
                            ) : (
                              <span className="inline-block rounded-full bg-[#a3cef1]/45 px-3 py-1 text-[11px] font-bold text-[#274c77]">
                                Menunggu Pengesahan Pemohon
                              </span>
                            )}
                            {req.has_discrepancy && (
                              <p className="text-[10px] font-bold text-amber-700">Ada Laporan Perbezaan</p>
                            )}
                          </div>
                        )}

                        {activeTab === 'NEEDS_BPSI' && (
                          <span className="inline-block rounded-full bg-amber-100 px-3 py-1 text-[11px] font-bold text-amber-800">
                            Sedia Diisi No. BPSI
                          </span>
                        )}

                        {activeTab === 'COMPLETED' && (
                          <span className="inline-block rounded-full bg-emerald-100 px-3 py-1 text-[11px] font-bold text-emerald-800">
                            Lengkap &amp; Rasmi
                          </span>
                        )}
                      </td>

                      {/* Column 5: Dynamic per tab */}
                      <td className="py-3.5 pr-3">
                        {activeTab === 'NEEDS_BPSI' ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <input
                              type="text"
                              value={currentInput}
                              onChange={(e) =>
                                setBpsiInputs((prev) => ({
                                  ...prev,
                                  [req.id]: e.target.value,
                                }))
                              }
                              placeholder={`BPSI/${currentMytYear}/00001`}
                              className="w-40 rounded-xl border border-[#a3cef1] bg-white px-3 py-1.5 font-mono text-xs font-semibold text-[#274c77] focus:border-[#6096ba] focus:outline-none focus:ring-2 focus:ring-[#6096ba]"
                            />
                            <button
                              type="button"
                              disabled={generatingId === req.id || savingId === req.id}
                              onClick={() => handleAutoGenerateBpsi(req.id)}
                              title={`Jana nombor BPSI/${currentMytYear}/XXXXX automatik`}
                              className="rounded-xl border border-[#6096ba] bg-[#a3cef1]/30 px-2.5 py-1.5 text-xs font-bold text-[#274c77] transition hover:bg-[#a3cef1]/60 disabled:opacity-40"
                            >
                              {generatingId === req.id ? '...' : 'Auto'}
                            </button>
                            <button
                              type="button"
                              disabled={savingId === req.id || !currentInput.trim()}
                              onClick={() => handleSaveBpsi(req)}
                              className="rounded-xl bg-[#274c77] px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-[#1e3b5c] disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              {savingId === req.id ? 'Menyimpan...' : 'Simpan'}
                            </button>
                          </div>
                        ) : activeTab === 'COMPLETED' ? (
                          isEditingCompleted ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={currentInput}
                                onChange={(e) =>
                                  setBpsiInputs((prev) => ({
                                    ...prev,
                                    [req.id]: e.target.value,
                                  }))
                                }
                                className="w-36 rounded-xl border border-[#a3cef1] bg-white px-2.5 py-1 font-mono text-xs font-semibold text-[#274c77]"
                              />
                              <button
                                type="button"
                                disabled={savingId === req.id}
                                onClick={() => handleSaveBpsi(req)}
                                className="rounded-lg bg-[#274c77] px-2.5 py-1 text-[11px] font-bold text-white"
                              >
                                Simpan
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCompletedId(null);
                                  setBpsiInputs((prev) => ({ ...prev, [req.id]: req.bpsi_no ?? '' }));
                                }}
                                className="rounded-lg bg-[#e7ecef] px-2 py-1 text-[11px] font-bold text-[#274c77]"
                              >
                                Batal
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2">
                              <span className="rounded-lg border border-[#a3cef1] bg-[#e7ecef]/70 px-2.5 py-1 font-mono text-xs font-bold text-[#274c77]">
                                {req.bpsi_no}
                              </span>
                              <button
                                type="button"
                                onClick={() => setEditingCompletedId(req.id)}
                                className="text-[11px] font-semibold text-[#6096ba] hover:text-[#274c77] hover:underline"
                              >
                                Ubah
                              </button>
                            </div>
                          )
                        ) : (
                          <p className="max-w-xs truncate text-xs text-slate-500">
                            {req.status === 'Rejected'
                              ? req.reject_reason || 'Tiada sebab dinyatakan'
                              : req.discrepancy_note || req.remarks || '-'}
                          </p>
                        )}
                      </td>

                      {/* Column 6: Preview / Download */}
                      <td className="px-3 py-3.5 text-right">
                        {req.status === 'Rejected' ? (
                          <span className="text-xs text-slate-400">-</span>
                        ) : (
                          <button
                            type="button"
                            onClick={() => openPreview(req)}
                            className={`rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
                              activeTab === 'COMPLETED'
                                ? 'bg-[#274c77] text-white shadow-sm hover:bg-[#1e3b5c]'
                                : 'border border-[#6096ba]/60 bg-[#a3cef1]/30 text-[#274c77] hover:bg-[#a3cef1]/55'
                            }`}
                          >
                            {activeTab === 'COMPLETED' ? 'Muat Turun / Cetak' : 'Lihat Borang'}
                          </button>
                        )}
                      </td>
                    </tr>

                    {/* Expandable Line-Item Breakdown */}
                    {isExpanded && (
                      <tr className="bg-[#e7ecef]/50">
                        <td colSpan={6} className="px-4 py-3">
                          <div className="rounded-2xl border border-[#a3cef1] bg-white p-3">
                            <p className="mb-2 text-[11px] font-bold uppercase text-[#6096ba]">
                              Perincian Item Permohonan #{req.id}
                            </p>
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="border-b border-[#e7ecef] text-[#274c77]">
                                  <th className="pb-1.5 text-left">Kod &amp; Perihal Stok</th>
                                  <th className="pb-1.5 text-center">Dimohon</th>
                                  <th className="pb-1.5 text-center">Diluluskan</th>
                                  <th className="pb-1.5 text-center">Diterima</th>
                                  <th className="pb-1.5 text-left">Catatan Pegawai / Penerima</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#e7ecef]">
                                {lines.map((li: any) => {
                                  const info = Array.isArray(li.items) ? li.items[0] : li.items;
                                  return (
                                    <tr key={li.id}>
                                      <td className="py-1.5 font-semibold text-[#274c77]">
                                        {info?.item_code ? `[${info.item_code}] ` : ''}
                                        {info?.name || '-'}
                                      </td>
                                      <td className="py-1.5 text-center">{li.qty_requested ?? '-'}</td>
                                      <td className="py-1.5 text-center font-semibold text-[#6096ba]">
                                        {li.qty_approved ?? '-'}
                                      </td>
                                      <td className="py-1.5 text-center font-semibold text-emerald-700">
                                        {li.qty_received ?? '-'}
                                      </td>
                                      <td className="py-1.5 text-slate-500">
                                        {[li.note_officer, li.note_receipt].filter(Boolean).join(' · ') || '-'}
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>

          {/* Pagination Footer */}
          {totalPages > 1 && (
            <div className="mt-4 flex items-center justify-between border-t border-[#e7ecef] pt-3 text-xs text-slate-500">
              <span>
                Menunjukkan {(page - 1) * PAGE_SIZE + 1} – {Math.min(page * PAGE_SIZE, filtered.length)} daripada{' '}
                {filtered.length} rekod
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded-xl border border-[#a3cef1] bg-white px-3 py-1.5 font-bold text-[#274c77] disabled:opacity-40"
                >
                  &larr; Sebelumnya
                </button>
                <span className="font-bold text-[#274c77]">
                  Halaman {page} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="rounded-xl border border-[#a3cef1] bg-white px-3 py-1.5 font-bold text-[#274c77] disabled:opacity-40"
                >
                  Seterusnya &rarr;
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* KEW.PS-8 Form Preview & Print/Download Modal */}
      {previewReqId !== null && (
        <div className="fixed inset-0 z-50 flex flex-col bg-[#274c77]/80 p-4 backdrop-blur-sm">
          <div className="mx-auto mb-3 flex w-full max-w-[297mm] items-center justify-between rounded-2xl border border-[#a3cef1] bg-white px-5 py-3 shadow-lg">
            <div className="flex items-center gap-3">
              <span className="text-sm font-bold text-[#274c77]">
                Borang Permohonan Stok (KEW.PS-8) #{previewReqId}
              </span>
              <span className="rounded-lg border border-[#a3cef1] bg-[#e7ecef] px-2.5 py-1 font-mono text-xs font-semibold text-[#274c77]">
                No. BPSI: {(bpsiInputs[previewReqId] ?? '').trim() || '(Belum Diisi)'}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={loadingPreview || !previewHtml}
                onClick={handlePrint}
                className="rounded-xl bg-[#274c77] px-4 py-2 text-xs font-bold text-white shadow hover:bg-[#1e3b5c] disabled:opacity-50"
              >
                Cetak / Simpan PDF (A4 Landskap)
              </button>
              <button
                type="button"
                onClick={() => {
                  setPreviewReqId(null);
                  setPreviewHtml('');
                }}
                className="rounded-xl bg-[#e7ecef] px-4 py-2 text-xs font-bold text-[#274c77] hover:bg-[#a3cef1]/40"
              >
                Tutup
              </button>
            </div>
          </div>

          <div className="mx-auto w-full max-w-[297mm] flex-1 overflow-y-auto rounded-2xl bg-[#e7ecef] p-4">
            {loadingPreview ? (
              <div className="flex h-64 items-center justify-center text-sm font-semibold text-[#274c77]">
                Menjana borang KEW.PS-8...
              </div>
            ) : (
              <iframe
                ref={frameRef}
                title={`KEW.PS-8 #${previewReqId}`}
                srcDoc={previewHtml}
                onLoad={fitIframe}
                style={{ height: frameHeight }}
                className="mx-auto block w-full border-0 bg-white shadow-xl"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}