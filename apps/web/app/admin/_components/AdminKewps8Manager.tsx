'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '../../../lib/supabase/client';
import { buildKewps8Html, type Kewps8Data } from '../../../lib/kewps8Html';
import { extractHtmlTitle, printWindowWithCustomTitle } from '../../../lib/downloadFilenames';
import { triggerNotificationEmail } from '../../../lib/triggerNotificationEmail';

type PipelineTab =
  | 'OFFICER_ACTION'
  | 'USER_VERIFY'
  | 'NEEDS_BPSI'
  | 'COMPLETED'
  | 'REJECTED';

type VerifyChip = 'WAITING' | 'CONFIRMED';

type ItemInfo = {
  name?: string | null;
  item_code?: string | null;
  unit?: string | null;
  current_stock?: number | null;
};

type ModelLabel = 'Model Lama' | 'Model Baru';
type ModelBatchInfo = {
  item_id: number;
  model_label: ModelLabel;
  qty_remaining: number;
  next_unit_price: number;
  batch_count: number;
};

type RequestLine = {
  id: number;
  item_id?: number;
  qty_requested: number;
  qty_approved: number | null;
  qty_received: number | null;
  model_label?: ModelLabel | null;
  note_requester?: string | null;
  note_officer?: string | null;
  note_receipt?: string | null;
  items?: ItemInfo | ItemInfo[] | null;
};

type RequestRecord = {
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

type OverrideApproveLine = {
  id: number;
  item_id: number;
  code: string;
  name: string;
  unit: string;
  requested: number;
  stock: number;
  max: number;
  approved: number;
  note: string;
  requestedModel: ModelLabel;
  selectedModel: ModelLabel;
  modelOverrideReason: string;
};

const one = <T,>(v: T | T[] | null | undefined): T | null =>
  Array.isArray(v) ? (v[0] ?? null) : (v ?? null);

function getCurrentMytYearMonth(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).slice(0, 7); // YYYY-MM
}

function getMytYearMonth(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).slice(0, 7);
}

function getCurrentMytMonthLabel(): string {
  return new Intl.DateTimeFormat('ms-MY', {
    timeZone: 'Asia/Kuala_Lumpur',
    month: 'long',
    year: 'numeric',
  }).format(new Date());
}

function getCurrentMytYear(): number {
  return Number(
    new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).slice(0, 4)
  );
}

function getAgeDays(iso?: string | null): number {
  if (!iso) return 0;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return 0;
  const nowMyt = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' });
  const reqMyt = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' });
  const diffMs = new Date(`${nowMyt}T00:00:00Z`).getTime() - new Date(`${reqMyt}T00:00:00Z`).getTime();
  return Math.max(0, Math.floor(diffMs / 86400000));
}

function formatAge(days: number): string {
  return days <= 0 ? 'Hari ini' : `${days} hari lalu`;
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

function hasBpsi(r: RequestRecord): boolean {
  return Boolean((r.bpsi_no ?? '').trim());
}

function getOfficerOutcome(r: RequestRecord): 'FULL' | 'ADJUSTED' | 'REJECTED' {
  if (r.status === 'Rejected' || r.status === 'Cancelled') return 'REJECTED';
  const lines = r.request_items ?? [];
  const reduced = lines.some(
    (l) => typeof l.qty_approved === 'number' && l.qty_approved < (l.qty_requested ?? 0)
  );
  return reduced ? 'ADJUSTED' : 'FULL';
}

function getStageMeta(r: RequestRecord): {
  label: string;
  badgeCls: string;
  stepCount: number;
  isTerminal: boolean;
} {
  if (r.status === 'Rejected' || r.status === 'Cancelled') {
    return {
      label: r.status === 'Cancelled' ? 'Dibatalkan' : 'Ditolak',
      badgeCls: 'bg-rose-100 text-rose-800 border-rose-200',
      stepCount: 1,
      isTerminal: true,
    };
  }
  if (r.status === 'Received' && hasBpsi(r)) {
    return {
      label: 'Borang Lengkap',
      badgeCls: 'bg-emerald-100 text-emerald-800 border-emerald-200',
      stepCount: 5,
      isTerminal: true,
    };
  }
  if (r.status === 'Received') {
    return {
      label: 'Perlu No. BPSI',
      badgeCls: 'bg-amber-100 text-amber-800 border-amber-200',
      stepCount: 3,
      isTerminal: false,
    };
  }
  if (r.status === 'Approved') {
    return {
      label: 'Menunggu Pemohon',
      badgeCls: 'bg-[#e9d5ff]/45 text-[#5138a1] border-[#6d55b8]/40',
      stepCount: 2,
      isTerminal: false,
    };
  }
  return {
    label: 'Menunggu Pegawai',
    badgeCls: 'bg-amber-100 text-amber-800 border-amber-200',
    stepCount: 1,
    isTerminal: false,
  };
}

function computeNextSequentialBpsi(allRequests: RequestRecord[], year: number): string {
  const prefix = `BPSI/${year}/`;
  let maxSeq = 0;
  for (const r of allRequests) {
    const val = (r.bpsi_no ?? '').trim().toUpperCase();
    if (!val) continue;
    const match = val.match(/^BPSI\/(\d{4})\/(\d+)$/);
    if (match && Number(match[1]) === year) {
      const seq = Number(match[2]);
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(5, '0')}`;
}

function getRequesterName(r: RequestRecord): string {
  const rel = one(r.requester);
  return (rel?.full_name || r.requester_name || 'Pemohon Tidak Diketahui').trim();
}

function getRequesterJawatan(r: RequestRecord): string {
  const rel = one(r.requester);
  return (rel?.jawatan || r.requester_jawatan || '-').trim();
}

function getDeptDisplay(r: RequestRecord): { code: string; name: string; full: string } {
  const dept = one(r.departments);
  const code = (dept?.department_code ?? '').trim();
  const name = (dept?.name ?? '').trim();
  const full = code && name ? `[${code}] ${name}` : name || code || '-';
  return { code, name, full };
}

function getItemSummary(r: RequestRecord): string {
  const lines = r.request_items ?? [];
  if (lines.length === 0) return 'Tiada item';
  const first = lines[0];
  const info = one(first.items);
  const firstName = info?.name || 'Item';
  const qty = first.qty_approved ?? first.qty_requested;
  const unit = info?.unit ? ` ${info.unit}` : '';
  return `${qty}${unit} · ${firstName}`;
}

const PROGRESS_STEPS = ['Mohon', 'Lulus', 'Terima', 'No. BPSI', 'Lengkap'] as const;

export default function AdminKewps8Manager({
  onSaved,
  onOpenArchive,
}: {
  onSaved?: () => void;
  onOpenArchive?: () => void;
}) {
  const currentMytYear = getCurrentMytYear();
  const currentMytYm = getCurrentMytYearMonth();
  const currentMonthLabel = getCurrentMytMonthLabel();
  const [requests, setRequests] = useState<RequestRecord[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogRow[]>([]);
  const [loading, setLoading] = useState(true);

  // Active 5-tab pipeline state
  const [activeTab, setActiveTab] = useState<PipelineTab>('NEEDS_BPSI');
  const [verifyChip, setVerifyChip] = useState<VerifyChip>('WAITING');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);

  // BPSI input & save state
  const [bpsiInput, setBpsiInput] = useState('');
  const [bpsiError, setBpsiError] = useState('');
  const [savingBpsi, setSavingBpsi] = useState(false);

  // Admin Override Tindakan Pegawai modal state (Approve / Edit Quantities / Reject)
  const [officerOverrideReq, setOfficerOverrideReq] = useState<RequestRecord | null>(null);
  const [officerOverrideMode, setOfficerOverrideMode] = useState<'APPROVE' | 'REJECT'>('APPROVE');
  const [officerOverrideLines, setOfficerOverrideLines] = useState<OverrideApproveLine[]>([]);
  const [officerOverrideBatches, setOfficerOverrideBatches] = useState<Map<number, ModelBatchInfo[]>>(new Map());
  const [officerOverrideReason, setOfficerOverrideReason] = useState('');
  const [officerOverrideError, setOfficerOverrideError] = useState('');
  const [savingOfficerOverride, setSavingOfficerOverride] = useState(false);

  // Admin Override Pengesahan Pengguna modal state
  const [receiptOverrideReq, setReceiptOverrideReq] = useState<RequestRecord | null>(null);
  const [receiptOverrideReason, setReceiptOverrideReason] = useState('');
  const [receiptOverrideError, setReceiptOverrideError] = useState('');
  const [savingReceiptOverride, setSavingReceiptOverride] = useState(false);

  // KEW.PS-8 Preview & Print modal state
  const [previewReq, setPreviewReq] = useState<RequestRecord | null>(null);
  const [previewHtml, setPreviewHtml] = useState('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [frameHeight, setFrameHeight] = useState('225mm');

  // Toast feedback
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const itemRefs = useRef<Record<number, HTMLButtonElement | null>>({});

  const showToast = useCallback((type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 5000);
  }, []);

  const loadData = useCallback(async (mode: 'initial' | 'silent' = 'initial') => {
    if (mode === 'initial') setLoading(true);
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
            item_id,
            qty_requested,
            qty_approved,
            qty_received,
            model_label,
            note_requester,
            note_officer,
            note_receipt,
            items(name, item_code, unit, current_stock)
          )
        `)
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
      showToast('err', `Ralat memuatkan senarai permohonan: ${reqRes.error.message}`);
      setLoading(false);
      return;
    }

    setRequests((reqRes.data ?? []) as RequestRecord[]);
    if (!logRes.error && logRes.data) {
      setActivityLogs(logRes.data as ActivityLogRow[]);
    }
    setLoading(false);
  }, [showToast]);

  useEffect(() => {
    loadData('initial');
  }, [loadData]);

  // Live Supabase Realtime subscription + window/tab focus sync
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel('admin-kewps8-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'requests' }, () => {
        loadData('silent');
        onSaved?.();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'request_items' }, () => {
        loadData('silent');
        onSaved?.();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications' }, () => {
        loadData('silent');
        onSaved?.();
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'officer_activity_logs' }, () => {
        loadData('silent');
      })
      .subscribe();

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        loadData('silent');
        onSaved?.();
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      supabase.removeChannel(channel);
    };
  }, [loadData, onSaved]);

  // Tab badge counts (active unfinished queues show ALL dates; Borang Lengkap & Ditolak show current month only)
  const counts = useMemo(() => {
    const isCurrentMonth = (r: RequestRecord) => getMytYearMonth(r.request_date) === currentMytYm;
    return {
      OFFICER_ACTION: requests.filter((r) => r.status === 'Pending').length,
      USER_VERIFY: requests.filter((r) => r.status === 'Approved').length,
      NEEDS_BPSI: requests.filter((r) => r.status === 'Received' && !hasBpsi(r)).length,
      COMPLETED: requests.filter((r) => r.status === 'Received' && hasBpsi(r) && isCurrentMonth(r)).length,
      REJECTED: requests.filter(
        (r) => (r.status === 'Rejected' || r.status === 'Cancelled') && isCurrentMonth(r)
      ).length,
    };
  }, [requests, currentMytYm]);

  // Records matching the active tab (before search)
  const tabRecords = useMemo(() => {
    const isCurrentMonth = (r: RequestRecord) => getMytYearMonth(r.request_date) === currentMytYm;
    return requests.filter((r) => {
      if (activeTab === 'OFFICER_ACTION') return r.status === 'Pending';
      if (activeTab === 'USER_VERIFY') {
        return verifyChip === 'WAITING' ? r.status === 'Approved' : r.status === 'Received';
      }
      if (activeTab === 'NEEDS_BPSI') return r.status === 'Received' && !hasBpsi(r);
      if (activeTab === 'COMPLETED') return r.status === 'Received' && hasBpsi(r) && isCurrentMonth(r);
      return (r.status === 'Rejected' || r.status === 'Cancelled') && isCurrentMonth(r);
    });
  }, [requests, activeTab, verifyChip, currentMytYm]);

  // Search-filtered & newest-first sorted queue for the active tab
  const queue = useMemo(() => {
    const raw = search.trim().toLowerCase();
    const qNoHash = raw.replace(/^#/, '').trim();

    return tabRecords
      .filter((r) => {
        if (!raw) return true;
        const idStr = String(r.id);
        const name = getRequesterName(r).toLowerCase();
        const jawatan = getRequesterJawatan(r).toLowerCase();
        const dept = getDeptDisplay(r);
        const bpsi = (r.bpsi_no ?? '').toLowerCase();
        const remarks = (r.remarks ?? '').toLowerCase();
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
          name.includes(raw) ||
          jawatan.includes(raw) ||
          dept.full.toLowerCase().includes(raw) ||
          dept.code.toLowerCase().includes(raw) ||
          dept.name.toLowerCase().includes(raw) ||
          bpsi.includes(raw) ||
          remarks.includes(raw) ||
          itemMatch
        );
      })
      .sort((a, b) => {
        // Newest first so latest requests always appear at the top
        const tA = a.request_date ? new Date(a.request_date).getTime() : 0;
        const tB = b.request_date ? new Date(b.request_date).getTime() : 0;
        if (tA !== tB) return tB - tA;
        return b.id - a.id;
      });
  }, [tabRecords, search]);

  // Active selected record (always defaults to first in queue if current selection leaves queue)
  const selectedReq = useMemo(
    () => queue.find((r) => r.id === selectedId) ?? queue[0] ?? null,
    [queue, selectedId]
  );

  useEffect(() => {
    if (selectedReq && selectedReq.id !== selectedId) {
      setSelectedId(selectedReq.id);
    } else if (!selectedReq && selectedId !== null) {
      setSelectedId(null);
    }
  }, [selectedReq, selectedId]);

  // Auto-populate suggested sequential No. BPSI whenever a Belum Ada No. BPSI record is selected
  const suggestedBpsi = useMemo(
    () => computeNextSequentialBpsi(requests, currentMytYear),
    [requests, currentMytYear]
  );

  useEffect(() => {
    setBpsiError('');
    if (selectedReq && activeTab === 'NEEDS_BPSI') {
      setBpsiInput((selectedReq.bpsi_no ?? '').trim() || suggestedBpsi);
    } else if (selectedReq) {
      setBpsiInput((selectedReq.bpsi_no ?? '').trim());
    } else {
      setBpsiInput('');
    }
  }, [selectedReq?.id, activeTab, suggestedBpsi, selectedReq]);

  // Keyboard ArrowUp / ArrowDown navigation between queue records
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (officerOverrideReq || receiptOverrideReq || previewReq) return;
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      if (queue.length === 0) return;

      e.preventDefault();
      const currentIdx = queue.findIndex((r) => r.id === selectedReq?.id);
      const nextIdx =
        e.key === 'ArrowDown'
          ? Math.min(queue.length - 1, currentIdx + 1)
          : Math.max(0, currentIdx - 1);
      const next = queue[nextIdx];
      if (next) {
        setSelectedId(next.id);
        window.requestAnimationFrame(() => {
          itemRefs.current[next.id]?.scrollIntoView({ block: 'nearest' });
        });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [queue, selectedReq, officerOverrideReq, receiptOverrideReq, previewReq]);

  // Build chronological Rekod Tindakan audit trail for the selected record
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
      const outcome = getOfficerOutcome(selectedReq);
      const approver = selectedReq.approver_name || 'Pegawai Stor';
      entries.push({
        ts: new Date(selectedReq.approved_at).getTime(),
        time: fmtDateTime(selectedReq.approved_at),
        text:
          outcome === 'ADJUSTED'
            ? `Diluluskan dengan pelarasan kuantiti oleh ${approver}.`
            : `Diluluskan penuh oleh ${approver}.`,
      });
    }

    if (selectedReq.received_at) {
      entries.push({
        ts: new Date(selectedReq.received_at).getTime(),
        time: fmtDateTime(selectedReq.received_at),
        text: selectedReq.has_discrepancy
          ? `Penerimaan disahkan dengan perbezaan kuantiti${selectedReq.discrepancy_note ? `: ${selectedReq.discrepancy_note}` : '.'}`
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

  // Helper: pick the next record in the current queue after completing an action
  const pickNextId = (currentId: number): number | null => {
    const idx = queue.findIndex((r) => r.id === currentId);
    if (idx === -1) return null;
    return queue[idx + 1]?.id ?? queue[idx - 1]?.id ?? null;
  };

  // Open Admin Override Tindakan Pegawai modal
  const openOfficerOverrideModal = (req: RequestRecord) => {
    const mapped: OverrideApproveLine[] = (req.request_items ?? []).map((line) => {
      const info = one(line.items);
      const stock = typeof info?.current_stock === 'number' ? info.current_stock : line.qty_requested;
      const max = Math.max(0, Math.min(line.qty_requested, stock));
      const reqModel: ModelLabel = line.model_label === 'Model Baru' ? 'Model Baru' : 'Model Lama';
      return {
        id: line.id,
        item_id: line.item_id ?? 0,
        code: info?.item_code || '-',
        name: info?.name || 'Item tidak dijumpai',
        unit: info?.unit || '',
        requested: line.qty_requested,
        stock,
        max,
        approved: max,
        note: '',
        requestedModel: reqModel,
        selectedModel: reqModel,
        modelOverrideReason: '',
      };
    });
    setOfficerOverrideLines(mapped);
    setOfficerOverrideBatches(new Map());
    setOfficerOverrideMode('APPROVE');
    setOfficerOverrideReason('');
    setOfficerOverrideError('');
    setOfficerOverrideReq(req);

    const itemIds = Array.from(new Set(mapped.map((m) => m.item_id).filter((x) => x > 0)));
    if (itemIds.length > 0) {
      createClient()
        .rpc('get_item_model_batches_for_officer', { p_item_ids: itemIds })
        .then(({ data, error: bErr }) => {
          if (bErr || !data) return;
          const bMap = new Map<number, ModelBatchInfo[]>();
          for (const b of data as ModelBatchInfo[]) {
            const arr = bMap.get(b.item_id) ?? [];
            arr.push(b);
            bMap.set(b.item_id, arr);
          }
          setOfficerOverrideBatches(bMap);
          setOfficerOverrideLines((prev) =>
            prev.map((l) => {
              const batches = bMap.get(l.item_id) ?? [];
              const mInfo = batches.find((x) => x.model_label === l.selectedModel);
              const mStock = mInfo ? mInfo.qty_remaining : 0;
              const nextMax = Math.max(0, Math.min(l.requested, mStock));
              return { ...l, max: nextMax, approved: Math.min(l.approved, nextMax) };
            })
          );
        });
    }
  };

  const setOverrideLineModel = (lineId: number, model: ModelLabel) => {
    const target = officerOverrideLines.find((l) => l.id === lineId);
    if (!target) return;
    if (
      officerOverrideLines.some(
        (other) =>
          other.id !== lineId &&
          other.item_id === target.item_id &&
          other.selectedModel === model
      )
    ) {
      setOfficerOverrideError(
        'Model tersebut sudah dipilih pada baris lain bagi item yang sama dalam permohonan ini.'
      );
      return;
    }
    setOfficerOverrideError('');
    setOfficerOverrideLines((prev) =>
      prev.map((l) => {
        if (l.id !== lineId) return l;
        const batches = officerOverrideBatches.get(l.item_id) ?? [];
        const b = batches.find((x) => x.model_label === model);
        const mStock = b ? b.qty_remaining : l.stock;
        const nextMax = Math.max(0, Math.min(l.requested, mStock));
        return {
          ...l,
          selectedModel: model,
          max: nextMax,
          approved: nextMax,
          modelOverrideReason: model === l.requestedModel ? '' : l.modelOverrideReason,
        };
      })
    );
  };

  const setOverrideLineModelReason = (lineId: number, reason: string) => {
    setOfficerOverrideLines((prev) =>
      prev.map((l) => (l.id === lineId ? { ...l, modelOverrideReason: reason } : l))
    );
  };

  const setOverrideLineQty = (lineId: number, nextQty: number) => {
    setOfficerOverrideLines((prev) =>
      prev.map((l) => {
        if (l.id !== lineId) return l;
        const clamped = Math.max(0, Math.min(l.max, Number.isFinite(nextQty) ? nextQty : 0));
        return { ...l, approved: clamped };
      })
    );
  };

  const setOverrideLineNote = (lineId: number, text: string) => {
    setOfficerOverrideLines((prev) =>
      prev.map((l) => (l.id === lineId ? { ...l, note: text } : l))
    );
  };

  // Submit Admin Override Tindakan Pegawai (Approve Full/Edited OR Reject)
  const handleConfirmOfficerOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!officerOverrideReq) return;

    const reason = officerOverrideReason.trim();
    if (!reason) {
      setOfficerOverrideError('Sebab override wajib diisi.');
      return;
    }

    const totalApproved = officerOverrideLines.reduce((sum, l) => sum + l.approved, 0);
    if (officerOverrideMode === 'APPROVE' && totalApproved <= 0) {
      setOfficerOverrideError('Tiada kuantiti diluluskan. Sila pilih "Tolak Permohonan" jika semua kuantiti ialah 0.');
      return;
    }

    const nextId = pickNextId(officerOverrideReq.id);
    setSavingOfficerOverride(true);
    setOfficerOverrideError('');

    const supabase = createClient();
    if (officerOverrideMode === 'APPROVE') {
      const seenModelKeys = new Set<string>();
      for (const l of officerOverrideLines) {
        const k = `${l.item_id}::${l.selectedModel}`;
        if (seenModelKeys.has(k)) {
          setSavingOfficerOverride(false);
          setOfficerOverrideError(
            `Terdapat dua baris dengan item dan model yang sama (${l.name} · ${l.selectedModel}). Sila pilih model yang berbeza.`
          );
          return;
        }
        seenModelKeys.add(k);
      }

      const { error } = await supabase.rpc('admin_override_approve_request', {
        p_request_id: officerOverrideReq.id,
        p_lines: officerOverrideLines.map((l) => ({
          id: l.id,
          qty: l.approved,
          note: l.note.trim(),
          model_label: l.selectedModel,
          model_override_reason:
            l.selectedModel !== l.requestedModel
              ? l.modelOverrideReason.trim() || undefined
              : undefined,
        })),
        p_reason: reason,
      });

      if (error) {
        setSavingOfficerOverride(false);
        setOfficerOverrideError(error.message || 'Gagal meluluskan permohonan (Override).');
        return;
      }

      const idDone = officerOverrideReq.id;
      await triggerNotificationEmail({
        event: 'request_processed',
        requestId: idDone,
        officerNote: reason,
        wasEdited: officerOverrideLines.some((l) => l.approved < l.requested),
      });
      setSavingOfficerOverride(false);
      setOfficerOverrideReq(null);
      setSelectedId(nextId);
      showToast('ok', `Override Kelulusan Admin direkodkan untuk Permohonan #${idDone}. Dipindahkan ke Pengesahan Pengguna.`);
    } else {
      const { error } = await supabase.rpc('admin_override_reject_request', {
        p_request_id: officerOverrideReq.id,
        p_reason: reason,
      });

      if (error) {
        setSavingOfficerOverride(false);
        setOfficerOverrideError(error.message || 'Gagal menolak permohonan (Override).');
        return;
      }

      const idDone = officerOverrideReq.id;
      await triggerNotificationEmail({
        event: 'request_processed',
        requestId: idDone,
        officerNote: reason,
      });
      setSavingOfficerOverride(false);
      setOfficerOverrideReq(null);
      setSelectedId(nextId);
      showToast('ok', `Override Penolakan Admin direkodkan untuk Permohonan #${idDone}. Dipindahkan ke tab Ditolak.`);
    }

    await loadData('silent');
    onSaved?.();
  };

  // Action: Save No. BPSI (with client + DB uniqueness enforcement & auto-advance)
  const handleSaveBpsi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedReq) return;
    setBpsiError('');

    const clean = bpsiInput.trim();
    if (!clean) {
      setBpsiError('Sila masukkan No. BPSI sebelum menyimpan.');
      return;
    }

    const duplicate = requests.some(
      (r) => r.id !== selectedReq.id && (r.bpsi_no ?? '').trim().toLowerCase() === clean.toLowerCase()
    );
    if (duplicate) {
      setBpsiError(`No. BPSI "${clean}" sudah digunakan pada permohonan lain. Sila guna nombor unik.`);
      return;
    }

    const nextId = pickNextId(selectedReq.id);
    setSavingBpsi(true);

    const supabase = createClient();
    const { error } = await supabase.rpc('set_request_bpsi', {
      p_request_id: selectedReq.id,
      p_bpsi_no: clean,
    });

    if (error) {
      setSavingBpsi(false);
      const isDupErr =
        error.code === '23505' ||
        error.message.toLowerCase().includes('unique') ||
        error.message.toLowerCase().includes('duplicate');
      setBpsiError(
        isDupErr
          ? `No. BPSI "${clean}" sudah wujud dalam pangkalan data. Sila masukkan nombor lain.`
          : `Gagal menyimpan No. BPSI: ${error.message}`
      );
      return;
    }

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      await supabase.from('officer_activity_logs').insert({
        user_id: user.id,
        actor_name: 'Admin Sistem',
        action_type: 'UPDATE_BPSI',
        description: `No. BPSI "${clean}" dimasukkan oleh Admin untuk Permohonan #${selectedReq.id}.`,
      });
    }

    setSavingBpsi(false);
    setSelectedId(nextId);
    showToast('ok', `Permohonan #${selectedReq.id} lengkap dengan No. BPSI ${clean}.`);
    await loadData('silent');
    onSaved?.();
  };

  // Action: Admin Override Pengesahan Pengguna
  const handleConfirmReceiptOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receiptOverrideReq) return;
    const reason = receiptOverrideReason.trim();
    if (!reason) {
      setReceiptOverrideError('Sebab override wajib diisi.');
      return;
    }

    const nextId = pickNextId(receiptOverrideReq.id);
    setSavingReceiptOverride(true);
    setReceiptOverrideError('');

    const supabase = createClient();
    const { error } = await supabase.rpc('admin_override_confirm_receipt', {
      p_request_id: receiptOverrideReq.id,
      p_reason: reason,
    });

    if (error) {
      setSavingReceiptOverride(false);
      setReceiptOverrideError(error.message || 'Gagal melaksanakan Override Pengesahan.');
      return;
    }

    const overriddenId = receiptOverrideReq.id;
    triggerNotificationEmail({
      event: 'receipt_confirmed',
      requestId: overriddenId,
    });
    setSavingReceiptOverride(false);
    setReceiptOverrideReq(null);
    setReceiptOverrideReason('');
    setSelectedId(nextId);
    showToast(
      'ok',
      `Override Pengesahan direkodkan untuk Permohonan #${overriddenId}. Dipindahkan ke tab Belum Ada No. BPSI.`
    );
    await loadData('silent');
    onSaved?.();
  };

  // Action: Open Official KEW.PS-8 A4 Preview & Print Modal
  const openKewps8Preview = async (req: RequestRecord) => {
    setPreviewReq(req);
    setLoadingPreview(true);
    setPreviewHtml('');
    setFrameHeight('225mm');

    const supabase = createClient();
    const { data, error } = await supabase.rpc('get_kewps8', { p_request_id: req.id });

    if (error || !data) {
      setLoadingPreview(false);
      setPreviewReq(null);
      showToast('err', `Gagal menjana borang KEW.PS-8: ${error?.message || 'Tiada data'}`);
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

  const handlePrintKewps8 = () => {
    printWindowWithCustomTitle(frameRef.current?.contentWindow, extractHtmlTitle(previewHtml));
  };

  const tabs: { id: PipelineTab; label: string; count: number; badgeTone: string }[] = [
    {
      id: 'OFFICER_ACTION',
      label: 'Tindakan Pegawai',
      count: counts.OFFICER_ACTION,
      badgeTone: 'bg-amber-200 text-amber-900',
    },
    {
      id: 'USER_VERIFY',
      label: 'Pengesahan Pengguna',
      count: counts.USER_VERIFY,
      badgeTone: 'bg-[#e9d5ff]/50 text-[#5138a1]',
    },
    {
      id: 'NEEDS_BPSI',
      label: 'Belum Ada No. BPSI',
      count: counts.NEEDS_BPSI,
      badgeTone: 'bg-amber-200 text-amber-900',
    },
    {
      id: 'COMPLETED',
      label: 'Borang Lengkap',
      count: counts.COMPLETED,
      badgeTone: 'bg-emerald-100 text-emerald-800',
    },
    {
      id: 'REJECTED',
      label: 'Ditolak',
      count: counts.REJECTED,
      badgeTone: 'bg-rose-100 text-rose-800',
    },
  ];

  const overrideTotalApproved = officerOverrideLines.reduce((sum, l) => sum + l.approved, 0);
  const overrideIsPartial = officerOverrideLines.some((l) => l.approved < l.requested);

  return (
    <div className="space-y-4">
      {/* Header + Real-Time Search */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl font-bold text-[#5138a1]">Borang Permohonan Stok</h2>
          <p className="text-xs text-slate-600">
            Pengurusan borang KEW.PS-8 secara langsung · Guna kekunci anak panah (↑ / ↓) untuk bertukar rekod.
          </p>
        </div>

        <div className="relative w-full sm:w-80">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari ID, nama, jabatan, item, No. BPSI"
            aria-label="Cari permohonan stok"
            className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-3.5 pr-9 text-sm text-[#5138a1] shadow-xs outline-none transition focus:border-[#5138a1] focus:ring-2 focus:ring-[#e9d5ff]/50"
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

      {/* Exact 5-Tab Pipeline Bar */}
      <nav
        aria-label="Peringkat Borang Permohonan Stok"
        className="flex gap-1.5 overflow-x-auto rounded-2xl border border-[#ede9fe] bg-white p-1.5 shadow-xs"
      >
        {tabs.map((t) => {
          const isActive = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveTab(t.id);
                setSelectedId(null);
              }}
              className={`flex flex-1 items-center justify-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-bold whitespace-nowrap transition sm:text-sm ${
                isActive
                  ? 'bg-[#5138a1] text-white shadow-sm'
                  : 'text-[#5138a1] hover:bg-[#f5f3ff]/70'
              }`}
            >
              <span>{t.label}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${
                  isActive ? 'bg-white/20 text-white' : t.badgeTone
                }`}
              >
                {t.count}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Filter Chips for Tab 2 (Pengesahan Pengguna) only */}
      {activeTab === 'USER_VERIFY' && (
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: 'WAITING', label: 'Menunggu' },
              { id: 'CONFIRMED', label: 'Telah disahkan' },
            ] as const
          ).map((chip) => (
            <button
              key={chip.id}
              type="button"
              onClick={() => {
                setVerifyChip(chip.id);
                setSelectedId(null);
              }}
              className={`rounded-xl border px-3.5 py-1.5 text-xs font-bold transition ${
                verifyChip === chip.id
                  ? 'border-[#5138a1] bg-[#5138a1] text-white shadow-xs'
                  : 'border-[#e9d5ff] bg-white text-[#5138a1] hover:bg-[#f5f3ff]/70'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}

      {/* Subtle Current-Month Helper Note in Borang Lengkap & Ditolak */}
      {(activeTab === 'COMPLETED' || activeTab === 'REJECTED') && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e9d5ff]/80 bg-[#f4f8fc] px-4 py-2.5 text-xs text-slate-600">
          <span>
            Memaparkan rekod bulan semasa sahaja (<strong className="text-[#5138a1]">{currentMonthLabel}</strong>). Rekod terdahulu boleh dicapai di{' '}
            <strong className="text-[#5138a1]">Arkib Borang KEW.PS-8</strong>.
          </span>
          {onOpenArchive && (
            <button
              type="button"
              onClick={onOpenArchive}
              className="shrink-0 rounded-xl border border-[#6d55b8]/60 bg-white px-3 py-1.5 text-xs font-bold text-[#5138a1] shadow-xs transition hover:border-[#5138a1] hover:bg-[#f5f3ff]"
            >
              Buka Arkib Borang KEW.PS-8 &rarr;
            </button>
          )}
        </div>
      )}

      {search.trim() && (
        <p className="text-xs font-medium text-slate-500">
          Menunjukkan <span className="font-bold text-[#5138a1]">{queue.length}</span> daripada{' '}
          {tabRecords.length} rekod bagi carian &ldquo;{search.trim()}&rdquo;.
        </p>
      )}

      {/* Master-Detail Split View */}
      {loading ? (
        <div className="rounded-2xl border border-[#ede9fe] bg-white p-12 text-center text-sm font-semibold text-[#6d55b8]">
          Memuatkan borang permohonan stok...
        </div>
      ) : queue.length === 0 || !selectedReq ? (
        <div className="rounded-2xl border border-[#ede9fe] bg-white p-10 text-center text-sm text-slate-500">
          Tiada rekod dalam paparan ini. Tukar tab atau kosongkan carian.
        </div>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
          {/* LEFT PANE: Newest-first Queue List */}
          <div className="max-h-[260px] overflow-y-auto rounded-2xl border border-[#ede9fe] bg-white p-1.5 shadow-xs lg:max-h-[70vh]">
            {queue.map((item) => {
              const isSelected = item.id === selectedReq.id;
              const ageDays = getAgeDays(item.request_date);
              const meta = getStageMeta(item);
              const isLate = ageDays > 3 && !meta.isTerminal;
              const dept = getDeptDisplay(item);
              return (
                <button
                  key={item.id}
                  ref={(el) => {
                    itemRefs.current[item.id] = el;
                  }}
                  type="button"
                  onClick={() => setSelectedId(item.id)}
                  className={`mb-1 block w-full rounded-xl p-3 text-left transition last:mb-0 ${
                    isSelected
                      ? 'bg-[#e5eef8] ring-1 ring-[#6d55b8]/60'
                      : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-bold text-[#5138a1]">
                      {getRequesterName(item)}
                    </span>
                    <span className="shrink-0 font-mono text-xs font-semibold text-[#6d55b8]">
                      #{item.id}
                    </span>
                  </div>
                  <p className="mt-1 truncate text-xs font-medium text-slate-700">
                    {getItemSummary(item)}
                  </p>
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span className="truncate">{dept.code || dept.name || '-'}</span>
                    <span className={`shrink-0 font-semibold ${isLate ? 'text-rose-600' : 'text-slate-500'}`}>
                      {formatAge(ageDays)}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* RIGHT PANE: Selected Record Detail */}
          {(() => {
            const meta = getStageMeta(selectedReq);
            const ageDays = getAgeDays(selectedReq.request_date);
            const isLate = ageDays > 3 && !meta.isTerminal;
            const lines = selectedReq.request_items ?? [];
            const dept = getDeptDisplay(selectedReq);

            return (
              <section className="min-w-0 rounded-2xl border border-[#ede9fe] bg-white p-5 shadow-xs sm:p-6">
                {/* Detail Card Top Header (with top-right KEW.PS-8 Print CTA in Borang Lengkap) */}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`rounded-full border px-3 py-0.5 text-xs font-bold ${meta.badgeCls}`}>
                        {meta.label}
                      </span>
                      {isLate && (
                        <span className="rounded-full border border-rose-200 bg-rose-100 px-3 py-0.5 text-xs font-bold text-rose-700">
                          Lewat ({ageDays} hari)
                        </span>
                      )}
                      {hasBpsi(selectedReq) && (
                        <span className="rounded-full border border-[#e9d5ff] bg-[#f5f3ff] px-3 py-0.5 font-mono text-xs font-bold text-[#5138a1]">
                          {selectedReq.bpsi_no}
                        </span>
                      )}
                    </div>

                    <div className="mt-3">
                      <h3 className="text-xl font-extrabold text-[#5138a1]">
                        Permohonan #{selectedReq.id}
                      </h3>
                      <p className="text-xs text-slate-500">
                        {lines.length} jenis item · Dihantar {fmtDateTime(selectedReq.request_date)} ({formatAge(ageDays)})
                      </p>
                    </div>
                  </div>

                  {/* Top-Right KEW.PS-8 Button for Borang Lengkap */}
                  {activeTab === 'COMPLETED' && (
                    <button
                      type="button"
                      onClick={() => openKewps8Preview(selectedReq)}
                      className="shrink-0 rounded-xl bg-[#5138a1] px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-[#432b85] sm:text-sm"
                    >
                      Lihat dan Cetak Borang
                    </button>
                  )}
                </div>

                {/* 5-Step Progress Tracker */}
                <div className="my-5 grid grid-cols-5 gap-1.5">
                  {PROGRESS_STEPS.map((stepLabel, idx) => {
                    const reached = idx < meta.stepCount;
                    return (
                      <div
                        key={stepLabel}
                        className={`border-t-4 pt-1.5 text-[11px] font-bold sm:text-xs ${
                          reached
                            ? 'border-[#5138a1] text-[#5138a1]'
                            : 'border-slate-200 text-slate-400'
                        }`}
                      >
                        {stepLabel}
                      </div>
                    );
                  })}
                </div>

                {/* Requester Metadata */}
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
                    <dd className="mt-0.5 font-medium text-slate-700">{dept.full}</dd>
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
                  {selectedReq.has_discrepancy && selectedReq.discrepancy_note && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 sm:col-span-2">
                      <dt className="text-[11px] font-bold uppercase tracking-wide text-amber-800">
                        Catatan Perbezaan Penerimaan
                      </dt>
                      <dd className="mt-0.5 font-medium text-amber-950">{selectedReq.discrepancy_note}</dd>
                    </div>
                  )}
                </dl>

                {/* Multi-Item Breakdown Table */}
                <div className="mt-5">
                  <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#6d55b8]">
                    Senarai Item Dimohon ({lines.length})
                  </h4>
                  <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-[#f4effc] text-[11px] font-bold uppercase tracking-wide text-[#5138a1]">
                          <th className="px-3 py-2.5">Kod</th>
                          <th className="px-3 py-2.5">Perihal Stok</th>
                          <th className="px-3 py-2.5">Unit</th>
                          <th className="px-3 py-2.5 text-center">Dimohon</th>
                          <th className="px-3 py-2.5 text-center">Diluluskan</th>
                          {selectedReq.status === 'Received' && (
                            <th className="px-3 py-2.5 text-center">Diterima</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {lines.length === 0 ? (
                          <tr>
                            <td
                              colSpan={selectedReq.status === 'Received' ? 6 : 5}
                              className="px-3 py-4 text-center text-slate-400"
                            >
                              Tiada rekod item.
                            </td>
                          </tr>
                        ) : (
                          lines.map((line) => {
                            const info = one(line.items);
                            const isReduced =
                              typeof line.qty_approved === 'number' &&
                              line.qty_approved < line.qty_requested;
                            return (
                              <tr key={line.id} className="hover:bg-slate-50/70">
                                <td className="whitespace-nowrap px-3 py-2.5 font-mono font-bold text-[#6d55b8]">
                                  {info?.item_code || '-'}
                                </td>
                                <td className="px-3 py-2.5">
                                  <p className="font-semibold text-[#5138a1]">{info?.name || 'Item tidak dijumpai'}</p>
                                  {selectedReq.status === 'Pending' && typeof info?.current_stock === 'number' && (
                                    <p className="mt-0.5 text-[11px] text-slate-500">
                                      Baki stok semasa: {info.current_stock} {info?.unit || ''}
                                    </p>
                                  )}
                                  {line.note_requester && (
                                    <p className="mt-0.5 text-[11px] text-slate-500">
                                      Catatan pemohon: {line.note_requester}
                                    </p>
                                  )}
                                  {line.note_officer && (
                                    <p className="mt-0.5 text-[11px] text-amber-700">
                                      Catatan pegawai: {line.note_officer}
                                    </p>
                                  )}
                                  {line.note_receipt && (
                                    <p className="mt-0.5 text-[11px] text-emerald-700">
                                      Penerimaan: {line.note_receipt}
                                    </p>
                                  )}
                                </td>
                                <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                                  {info?.unit || '-'}
                                </td>
                                <td className="px-3 py-2.5 text-center font-bold text-slate-700">
                                  {line.qty_requested}
                                </td>
                                <td
                                  className={`px-3 py-2.5 text-center font-bold ${
                                    isReduced ? 'text-amber-700' : 'text-[#5138a1]'
                                  }`}
                                >
                                  {line.qty_approved ?? '-'}
                                </td>
                                {selectedReq.status === 'Received' && (
                                  <td className="px-3 py-2.5 text-center font-bold text-emerald-700">
                                    {line.qty_received ?? '-'}
                                  </td>
                                )}
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Chronological Rekod Tindakan Audit Trail */}
                <div className="mt-5">
                  <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#6d55b8]">
                    Rekod Tindakan
                  </h4>
                  <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 text-xs">
                    {selectedAuditTrail.length === 0 ? (
                      <p className="text-slate-400">Belum ada rekod tindakan.</p>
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
                          <span className="shrink-0 text-[11px] font-medium text-slate-400">
                            {entry.time}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Tab-Specific Bottom Actions (Borang Lengkap CTA is in the top-right header) */}
                {activeTab !== 'COMPLETED' && (
                  <div className="mt-6 border-t border-slate-200 pt-4">
                    {/* Tab 1: Tindakan Pegawai (Pending only — Admin Override Approve / Edit / Reject) */}
                    {activeTab === 'OFFICER_ACTION' && selectedReq.status === 'Pending' && (
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <p className="text-xs text-slate-600">
                          Permohonan baharu menunggu tindakan Pegawai Stor. Ambil alih hanya jika perlu (lulus, ubah kuantiti, atau tolak).
                        </p>
                        <button
                          type="button"
                          onClick={() => openOfficerOverrideModal(selectedReq)}
                          className="shrink-0 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-bold text-amber-900 shadow-xs transition hover:bg-amber-100"
                        >
                          Override Tindakan Pegawai
                        </button>
                      </div>
                    )}

                    {/* Tab 2: Pengesahan Pengguna */}
                    {activeTab === 'USER_VERIFY' && selectedReq.status === 'Approved' && (
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <p className="text-xs text-slate-600">
                          Menunggu pemohon mengesahkan penerimaan fizikal. Ambil alih hanya jika barangan telah diambil tanpa klik pengesahan.
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setReceiptOverrideReq(selectedReq);
                            setReceiptOverrideReason('');
                            setReceiptOverrideError('');
                          }}
                          className="shrink-0 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-bold text-amber-900 shadow-xs transition hover:bg-amber-100"
                        >
                          Override Pengesahan
                        </button>
                      </div>
                    )}

                    {activeTab === 'USER_VERIFY' && selectedReq.status === 'Received' && (
                      <p className="text-xs font-medium text-emerald-700">
                        Penerimaan telah disahkan pada {fmtDateTime(selectedReq.received_at)}.
                      </p>
                    )}

                    {/* Tab 3: Belum Ada No. BPSI */}
                    {activeTab === 'NEEDS_BPSI' && (
                      <form onSubmit={handleSaveBpsi} className="space-y-3">
                        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                          <div className="flex-1">
                            <label
                              htmlFor="bpsi-input"
                              className="mb-1 block text-xs font-bold uppercase tracking-wide text-[#5138a1]"
                            >
                              No. BPSI (Dijana Automatik · Boleh Disunting)
                            </label>
                            <input
                              id="bpsi-input"
                              type="text"
                              required
                              value={bpsiInput}
                              onChange={(e) => {
                                setBpsiInput(e.target.value);
                                setBpsiError('');
                              }}
                              placeholder={`Contoh: BPSI/${currentMytYear}/00001`}
                              className="w-full rounded-xl border border-[#6d55b8] bg-white px-3.5 py-2.5 font-mono text-sm font-bold text-[#5138a1] outline-none focus:border-[#5138a1] focus:ring-2 focus:ring-[#e9d5ff]/50"
                            />
                          </div>
                          <button
                            type="submit"
                            disabled={savingBpsi}
                            className="rounded-xl bg-[#5138a1] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-[#432b85] disabled:opacity-50"
                          >
                            {savingBpsi ? 'Menyimpan...' : 'Simpan No. BPSI'}
                          </button>
                        </div>
                        {bpsiError && (
                          <p role="alert" className="text-xs font-bold text-rose-600">
                            {bpsiError}
                          </p>
                        )}
                      </form>
                    )}

                    {/* Tab 5: Ditolak */}
                    {activeTab === 'REJECTED' && (
                      <p className="text-xs text-rose-700">
                        Permohonan ini telah ditutup ({selectedReq.status === 'Cancelled' ? 'Dibatalkan' : 'Ditolak'}). Tiada tindakan lanjut diperlukan.
                      </p>
                    )}
                  </div>
                )}
              </section>
            );
          })()}
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-5 right-5 z-40 max-w-md rounded-2xl border px-4 py-3 text-sm font-semibold shadow-xl ${
            toast.type === 'ok'
              ? 'border-[#6d55b8] bg-[#5138a1] text-white'
              : 'border-rose-300 bg-rose-600 text-white'
          }`}
        >
          {toast.text}
        </div>
      )}

      {/* Override Tindakan Pegawai Modal (Approve Full/Edited OR Reject) */}
      {officerOverrideReq && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Override Tindakan Pegawai"
        >
          <form
            onSubmit={handleConfirmOfficerOverride}
            className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-2xl border border-[#e9d5ff] bg-white shadow-2xl"
          >
            <div className="border-b border-slate-200 px-6 py-4">
              <h3 className="text-lg font-extrabold text-[#5138a1]">Override Tindakan Pegawai</h3>
              <p className="mt-0.5 text-xs text-slate-600">
                Permohonan <span className="font-bold text-[#5138a1]">#{officerOverrideReq.id}</span> ·{' '}
                {getRequesterName(officerOverrideReq)} ({getDeptDisplay(officerOverrideReq).full})
              </p>

              {/* Mode Switch: Approve vs Reject */}
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setOfficerOverrideMode('APPROVE');
                    setOfficerOverrideError('');
                  }}
                  className={`flex-1 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                    officerOverrideMode === 'APPROVE'
                      ? 'border-[#5138a1] bg-[#5138a1] text-white shadow-xs'
                      : 'border-slate-200 bg-white text-[#5138a1] hover:bg-slate-50'
                  }`}
                >
                  Luluskan (Penuh / Ubah Kuantiti)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setOfficerOverrideMode('REJECT');
                    setOfficerOverrideError('');
                  }}
                  className={`flex-1 rounded-xl border px-3 py-2 text-xs font-bold transition ${
                    officerOverrideMode === 'REJECT'
                      ? 'border-rose-600 bg-rose-600 text-white shadow-xs'
                      : 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                  }`}
                >
                  Tolak Permohonan
                </button>
              </div>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
              {officerOverrideMode === 'APPROVE' ? (
                <>
                  <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                    Stok akan ditolak secara automatik melalui lejar <strong>KEW.PS-3</strong> berdasarkan kuantiti diluluskan di bawah, dan rekod override akan dicatat dalam audit log.
                  </p>

                  <div className="space-y-2.5">
                    {officerOverrideLines.map((line) => {
                      const isReduced = line.approved < line.requested;
                      const batches = officerOverrideBatches.get(line.item_id) ?? [];
                      const hasMultipleModels = batches.length > 1;
                      const modelChanged = line.selectedModel !== line.requestedModel;
                      return (
                        <div
                          key={line.id}
                          className={`rounded-xl border p-3 ${
                            isReduced ? 'border-amber-300 bg-amber-50/40' : 'border-slate-200 bg-slate-50/50'
                          }`}
                        >
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-[#5138a1]">
                                <span className="mr-1.5 font-mono text-[#6d55b8]">{line.code}</span>
                                {line.name}
                              </p>
                              <p className="mt-0.5 text-[11px] text-slate-500">
                                Dimohon: <strong>{line.requested}</strong> {line.unit} · Model:{' '}
                                <strong className="text-[#5138a1]">{line.requestedModel}</strong> · Baki stok semasa:{' '}
                                <strong className={line.stock < line.requested ? 'text-rose-600' : 'text-slate-700'}>
                                  {line.stock}
                                </strong>
                              </p>
                              {batches.length > 0 && (
                                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                                  {batches.map((b) => (
                                    <span
                                      key={b.model_label}
                                      className="rounded-md border border-[#e9d5ff] bg-white px-2 py-0.5 font-semibold text-slate-700"
                                    >
                                      {b.model_label}: {b.qty_remaining} · RM {Number(b.next_unit_price).toFixed(2)}
                                    </span>
                                  ))}
                                </div>
                              )}
                              {hasMultipleModels && (
                                <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                  <span className="text-[10px] font-bold text-slate-500">Tukar Model:</span>
                                  {(['Model Lama', 'Model Baru'] as const).map((m) => {
                                    const b = batches.find((x) => x.model_label === m);
                                    const usedByOther = officerOverrideLines.some(
                                      (other) =>
                                        other.id !== line.id &&
                                        other.item_id === line.item_id &&
                                        other.selectedModel === m
                                    );
                                    return (
                                      <button
                                        key={m}
                                        type="button"
                                        disabled={savingOfficerOverride || !b || b.qty_remaining <= 0 || usedByOther}
                                        title={
                                          usedByOther
                                            ? 'Model ini sudah dipilih pada baris lain bagi item yang sama'
                                            : undefined
                                        }
                                        onClick={() => setOverrideLineModel(line.id, m)}
                                        className={`rounded-lg border px-2 py-0.5 text-[10px] font-bold transition ${
                                          line.selectedModel === m
                                            ? 'border-[#5138a1] bg-[#5138a1] text-white'
                                            : 'border-slate-200 bg-white text-[#5138a1] hover:bg-[#f5f3ff]'
                                        } disabled:opacity-40`}
                                      >
                                        {m}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                              {modelChanged && (
                                <input
                                  type="text"
                                  value={line.modelOverrideReason}
                                  disabled={savingOfficerOverride}
                                  onChange={(e) => setOverrideLineModelReason(line.id, e.target.value)}
                                  placeholder="Sebab tukar model (pilihan — guna Sebab Override jika kosong)"
                                  className="mt-1.5 w-full rounded-lg border border-amber-300 bg-amber-50/50 px-2.5 py-1 text-[11px] text-[#5138a1] outline-none"
                                />
                              )}
                            </div>

                            <div className="flex shrink-0 items-center gap-2">
                              <span className="text-[11px] font-bold text-slate-500">Lulus:</span>
                              <button
                                type="button"
                                disabled={savingOfficerOverride || line.approved <= 0}
                                onClick={() => setOverrideLineQty(line.id, line.approved - 1)}
                                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#6d55b8]/50 bg-white font-bold text-[#5138a1] hover:bg-[#f5f3ff] disabled:opacity-40"
                              >
                                −
                              </button>
                              <input
                                type="number"
                                min={0}
                                max={line.max}
                                value={line.approved}
                                disabled={savingOfficerOverride}
                                onChange={(e) =>
                                  setOverrideLineQty(line.id, parseInt(e.target.value || '0', 10))
                                }
                                className="h-8 w-16 rounded-lg border border-[#e9d5ff] bg-white text-center text-sm font-bold text-[#5138a1] focus:border-[#5138a1] focus:outline-none"
                              />
                              <button
                                type="button"
                                disabled={savingOfficerOverride || line.approved >= line.max}
                                onClick={() => setOverrideLineQty(line.id, line.approved + 1)}
                                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#6d55b8]/50 bg-white font-bold text-[#5138a1] hover:bg-[#f5f3ff] disabled:opacity-40"
                              >
                                +
                              </button>
                            </div>
                          </div>

                          <input
                            type="text"
                            value={line.note}
                            disabled={savingOfficerOverride}
                            onChange={(e) => setOverrideLineNote(line.id, e.target.value)}
                            placeholder={
                              isReduced
                                ? 'Catatan pelarasan item ini (pilihan — guna Sebab Override jika kosong)'
                                : 'Catatan item (pilihan)'
                            }
                            className="mt-2 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-[#5138a1] outline-none focus:border-[#6d55b8]"
                          />
                        </div>
                      );
                    })}
                  </div>
                </>
              ) : (
                <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">
                  Permohonan <strong>#{officerOverrideReq.id}</strong> akan <strong>ditolak sepenuhnya</strong> dan dipindahkan ke tab <strong>Ditolak</strong>. Tiada stok akan ditolak.
                </p>
              )}

              <div>
                <label
                  htmlFor="officer-override-reason"
                  className="mb-1 block text-xs font-bold uppercase text-[#5138a1]"
                >
                  {officerOverrideMode === 'APPROVE'
                    ? 'Sebab Override Kelulusan (Wajib) *'
                    : 'Sebab Penolakan & Override (Wajib) *'}
                </label>
                <textarea
                  id="officer-override-reason"
                  rows={3}
                  required
                  value={officerOverrideReason}
                  onChange={(e) => {
                    setOfficerOverrideReason(e.target.value);
                    setOfficerOverrideError('');
                  }}
                  placeholder={
                    officerOverrideMode === 'APPROVE'
                      ? 'Contoh: Pegawai Stor bercuti kecemasan, permohonan diperlukan segera untuk operasi jabatan.'
                      : 'Contoh: Stok tidak mencukupi / permohonan bertindih.'
                  }
                  className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm text-[#5138a1] outline-none focus:border-[#5138a1] focus:ring-2 focus:ring-[#e9d5ff]/50"
                />
              </div>

              {officerOverrideError && (
                <p role="alert" className="text-xs font-bold text-rose-600">
                  {officerOverrideError}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-6 py-4">
              <span className="text-xs text-slate-500">
                {officerOverrideMode === 'APPROVE'
                  ? `Jumlah diluluskan: ${overrideTotalApproved} unit${overrideIsPartial ? ' (Sebahagian)' : ' (Penuh)'}`
                  : 'Keputusan: Tolak Permohonan'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={savingOfficerOverride}
                  onClick={() => {
                    setOfficerOverrideReq(null);
                    setOfficerOverrideError('');
                  }}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={savingOfficerOverride}
                  className={`rounded-xl px-5 py-2 text-xs font-bold text-white shadow-sm disabled:opacity-50 ${
                    officerOverrideMode === 'REJECT'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-[#5138a1] hover:bg-[#432b85]'
                  }`}
                >
                  {savingOfficerOverride
                    ? 'Memproses...'
                    : officerOverrideMode === 'REJECT'
                    ? 'Sahkan Tolak (Override)'
                    : overrideIsPartial
                    ? 'Sahkan Lulus Sebahagian (Override)'
                    : 'Sahkan Lulus Penuh (Override)'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Override Pengesahan Pemohon Confirmation Modal */}
      {receiptOverrideReq && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Override Pengesahan Pemohon"
        >
          <form
            onSubmit={handleConfirmReceiptOverride}
            className="w-full max-w-lg rounded-2xl border border-[#e9d5ff] bg-white p-6 shadow-2xl"
          >
            <h3 className="text-lg font-extrabold text-[#5138a1]">Override Pengesahan Pemohon</h3>
            <p className="mt-1 text-xs text-slate-600">
              Permohonan <span className="font-bold text-[#5138a1]">#{receiptOverrideReq.id}</span> ·{' '}
              {getRequesterName(receiptOverrideReq)} ({getDeptDisplay(receiptOverrideReq).full})
            </p>
            <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              Tindakan ini akan menandakan semua item yang diluluskan sebagai <strong>telah diterima</strong> dan memindahkan permohonan ke tab <strong>Belum Ada No. BPSI</strong>. Nama anda, masa, dan sebab akan direkodkan dalam audit log.
            </p>

            <div className="mt-4">
              <label htmlFor="override-reason" className="mb-1 block text-xs font-bold uppercase text-[#5138a1]">
                Sebab Override (Wajib) *
              </label>
              <textarea
                id="override-reason"
                rows={3}
                required
                value={receiptOverrideReason}
                onChange={(e) => {
                  setReceiptOverrideReason(e.target.value);
                  setReceiptOverrideError('');
                }}
                placeholder="Contoh: Pemohon telah mengambil stok fizikal di kaunter stor tetapi gagal klik pengesahan di aplikasi."
                className="w-full rounded-xl border border-slate-200 bg-white p-3 text-sm text-[#5138a1] outline-none focus:border-[#5138a1] focus:ring-2 focus:ring-[#e9d5ff]/50"
              />
            </div>

            {receiptOverrideError && (
              <p role="alert" className="mt-2 text-xs font-bold text-rose-600">
                {receiptOverrideError}
              </p>
            )}

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                disabled={savingReceiptOverride}
                onClick={() => {
                  setReceiptOverrideReq(null);
                  setReceiptOverrideReason('');
                  setReceiptOverrideError('');
                }}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingReceiptOverride}
                className="rounded-xl bg-[#5138a1] px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-[#432b85] disabled:opacity-50"
              >
                {savingReceiptOverride ? 'Memproses...' : 'Sahkan Override'}
              </button>
            </div>
          </form>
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
                Borang Permohonan Stok (KEW.PS-8) #{previewReq.id}
              </span>
              <span className="rounded-lg border border-[#e9d5ff] bg-[#f5f3ff] px-2.5 py-1 font-mono text-xs font-semibold text-[#5138a1]">
                No. BPSI: {(previewReq.bpsi_no ?? '').trim() || '(Belum Diisi)'}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={loadingPreview || !previewHtml}
                onClick={handlePrintKewps8}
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
                title={`KEW.PS-8 #${previewReq.id}`}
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
