'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { createClient } from '../../lib/supabase/client';
import { triggerNotificationEmail } from '../../lib/triggerNotificationEmail';
import { useStaff } from './_components/StaffProvider';
import Icon from './_components/Icon';
import ItemThumbnail from './_components/ItemThumbnail';
import ItemImagePreviewModal from './_components/ItemImagePreviewModal';
import InstallPwaBanner from '../../components/InstallPwaBanner';
import {
  AVATARS,
  FALLBACK_DEPARTMENTS,
  REQUEST_COLUMNS,
  formatMobileDate,
  getProfileGuardrail,
  getStatusColor,
  getStatusText,
  normaliseRequests,
  type CatalogItem,
  type StaffRequest,
} from './_lib/staff';

const DEFAULT_HOT_ITEM_CODES = ['T-17', 'A1-17', 'A1-18', 'A1-19', 'A1-1', 'A1-21', 'A1-2', 'A1-3'];

type VerifyLine = {
  id: number;
  name: string;
  code: string;
  unit: string;
  modelLabel: string;
  qtyRequested: number;
  qtyApproved: number;
  qtyReceived: number;
  note: string;
};

export default function StaffHomePage() {
  const router = useRouter();
  const {
    profile,
    departmentCode,
    openQuantityModal,
    setActiveCategory,
    setIsCartOpen,
    refreshProfile,
    reorderItems,
    catalogRefreshKey,
    bumpCatalogRefresh,
  } = useStaff();

  const [requests, setRequests] = useState<StaffRequest[]>([]);
  const [hotItems, setHotItems] = useState<CatalogItem[]>([]);
  const [previewItem, setPreviewItem] = useState<CatalogItem | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Avatar Picker Modal (1:1 with HomeScreen.tsx)
  const [showAvatarModal, setShowAvatarModal] = useState(false);
  const [currentAvatar, setCurrentAvatar] = useState(profile.avatar || 'default');

  // Expanded Request Card + Cancel Confirm + Reorder state
  const [expandedRequestId, setExpandedRequestId] = useState<number | null>(null);
  const [confirmCancelId, setConfirmCancelId] = useState<number | null>(null);
  const [cancellingId, setCancellingId] = useState<number | null>(null);
  const [reorderingId, setReorderingId] = useState<number | null>(null);
  const [statusToast, setStatusToast] = useState<string>('');

  // Verification Modal States (KEW.PS-8 Perakuan Penerimaan — 1:1 with HomeScreen.tsx)
  const [verifyingReq, setVerifyingReq] = useState<StaffRequest | null>(null);
  const [verifyLines, setVerifyLines] = useState<VerifyLine[]>([]);
  const [discrepancyNote, setDiscrepancyNote] = useState('');
  const [verifyError, setVerifyError] = useState('');
  const [isVerifying, setIsVerifying] = useState(false);

  useEffect(() => {
    if (profile.avatar) setCurrentAvatar(profile.avatar);
  }, [profile.avatar]);

  const fetchDashboardData = useCallback(
    async (mode: 'initial' | 'silent' | 'refresh' = 'initial') => {
      if (!profile.id) {
        setLoading(false);
        setRefreshing(false);
        return;
      }

      if (mode === 'initial') setLoading(true);
      if (mode === 'refresh') setRefreshing(true);

      const supabase = createClient();
      const reqsRes = await supabase
        .from('requests')
        .select(REQUEST_COLUMNS)
        .eq('user_id', profile.id)
        .order('request_date', { ascending: false })
        .limit(50);

      let loadedRequests: StaffRequest[] = [];
      if (!reqsRes.error && reqsRes.data) {
        loadedRequests = normaliseRequests(reqsRes.data);
        setRequests(loadedRequests);
      }

      // Frequently requested items (keep out-of-stock items so Habis Stok badge displays)
      const freq = new Map<number, number>();
      loadedRequests.forEach((r) =>
        r.request_items.forEach((ri) => {
          if (ri.item_id) freq.set(ri.item_id, (freq.get(ri.item_id) ?? 0) + 1);
        })
      );
      const topIds = Array.from(freq.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8)
        .map(([id]) => id);

      let fetchedHot: CatalogItem[] = [];
      if (topIds.length > 0) {
        const { data } = await supabase
          .from('items')
          .select('id, item_code, name, current_stock, unit, image_url')
          .eq('is_active', true)
          .in('id', topIds);
        fetchedHot = ((data as CatalogItem[]) ?? []).sort(
          (a, b) => topIds.indexOf(a.id) - topIds.indexOf(b.id)
        );
      }
      if (fetchedHot.length < 8) {
        const existingIds = new Set(fetchedHot.map((it) => it.id));
        const { data: curatedData } = await supabase
          .from('items')
          .select('id, item_code, name, current_stock, unit, image_url')
          .eq('is_active', true)
          .gt('current_stock', 0)
          .or(DEFAULT_HOT_ITEM_CODES.map((c) => `item_code.ilike.${c}`).join(','));
        const curatedSorted = ((curatedData as CatalogItem[]) ?? [])
          .filter((it) => !existingIds.has(it.id))
          .sort(
            (a, b) =>
              DEFAULT_HOT_ITEM_CODES.indexOf(String(a.item_code || '').trim().toUpperCase()) -
              DEFAULT_HOT_ITEM_CODES.indexOf(String(b.item_code || '').trim().toUpperCase())
          );
        fetchedHot = [...fetchedHot, ...curatedSorted].slice(0, 8);
      }
      if (fetchedHot.length < 8) {
        const existingIds = new Set(fetchedHot.map((it) => it.id));
        const { data } = await supabase
          .from('items')
          .select('id, item_code, name, current_stock, unit, image_url')
          .eq('is_active', true)
          .gt('current_stock', 0)
          .order('name', { ascending: true })
          .limit(16);
        const fallback = ((data as CatalogItem[]) ?? []).filter((it) => !existingIds.has(it.id));
        fetchedHot = [...fetchedHot, ...fallback].slice(0, 8);
      }
      setHotItems(fetchedHot);
      setLoading(false);
      setRefreshing(false);
    },
    [profile.id]
  );

  useEffect(() => {
    fetchDashboardData('initial');
  }, [fetchDashboardData]);

  // Live refresh whenever a request is submitted from Troli or another action bumps refreshKey
  useEffect(() => {
    if (catalogRefreshKey > 0) {
      fetchDashboardData('silent');
    }
  }, [catalogRefreshKey, fetchDashboardData]);

  // Auto-hide inline confirmation toast
  useEffect(() => {
    if (!statusToast) return;
    const t = window.setTimeout(() => setStatusToast(''), 4500);
    return () => window.clearTimeout(t);
  }, [statusToast]);

  // Realtime updates on user's requests (INSERT/UPDATE/DELETE)
  useEffect(() => {
    if (!profile.id) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`my-requests-web-${profile.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'requests', filter: `user_id=eq.${profile.id}` },
        () => fetchDashboardData('silent')
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [profile.id, fetchDashboardData]);

  const updateAvatar = async (avatarId: string) => {
    setCurrentAvatar(avatarId);
    setShowAvatarModal(false);
    const { error } = await createClient()
      .from('users')
      .update({ avatar: avatarId })
      .eq('id', profile.id);
    if (error) {
      window.alert('Gagal menukar gambar profil.');
    } else {
      refreshProfile();
    }
  };

  const executeCancelRequest = async (id: number) => {
    setCancellingId(id);
    const { error } = await createClient().rpc('cancel_request', { p_request_id: id });
    setCancellingId(null);
    setConfirmCancelId(null);
    if (error) {
      window.alert(error.message);
    } else {
      await fetchDashboardData('silent');
      bumpCatalogRefresh();
      setStatusToast(`Permohonan #${id} telah dibatalkan.`);
    }
  };

  const handleReorder = async (req: StaffRequest) => {
    if (reorderingId !== null) return;
    setReorderingId(req.id);
    try {
      const res = await reorderItems(
        req.request_items.map((ri) => ({
          item_id: ri.item_id,
          qty: ri.qty_requested ?? ri.qty_approved ?? 1,
          note: ri.note_requester ?? '',
          model_label: ri.model_label === 'Model Baru' ? 'Model Baru' : 'Model Lama',
          fallbackName: ri.items?.name ?? undefined,
        }))
      );

      if (res.error) {
        window.alert(res.error);
        return;
      }
      if (res.added === 0) {
        window.alert(
          res.skipped.length > 0
            ? `Semua item dalam permohonan ini telah habis stok atau tidak aktif: ${res.skipped.join(', ')}.`
            : 'Semua item sudah mencapai had baki stok dalam troli anda.'
        );
        return;
      }

      setStatusToast(`Permohonan semula (${res.added} item) telah disalin ke dalam Troli.`);
      setIsCartOpen(true);

      if (res.skipped.length > 0 || res.adjusted.length > 0) {
        const notes: string[] = [];
        if (res.skipped.length > 0) notes.push(`Dikecualikan (Habis Stok): ${res.skipped.join(', ')}`);
        if (res.adjusted.length > 0) notes.push(`Kuantiti dilaraskan: ${res.adjusted.join(', ')}`);
        window.alert(`Sebahagian Item Disalin ke Troli\n\n${notes.join('\n\n')}`);
      }
    } finally {
      setReorderingId(null);
    }
  };

  // Receipt Verification Modal logic (1:1 with HomeScreen.tsx)
  const openVerifyModal = (req: StaffRequest) => {
    const lines: VerifyLine[] = req.request_items.map((ri) => {
      const requested = ri.qty_requested ?? 0;
      const approved = ri.qty_approved ?? requested;
      return {
        id: ri.id,
        name: ri.items?.name || 'Item tidak dijumpai',
        code: ri.items?.item_code || '',
        unit: ri.items?.unit || '',
        modelLabel: ri.model_label === 'Model Baru' ? 'Model Baru' : 'Model Lama',
        qtyRequested: requested,
        qtyApproved: approved,
        qtyReceived: approved,
        note: ri.note_receipt ?? '',
      };
    });
    setVerifyLines(lines);
    setDiscrepancyNote('');
    setVerifyError('');
    setVerifyingReq(req);
  };

  const adjustReceivedQty = (lineId: number, delta: number) => {
    setVerifyLines((prev) =>
      prev.map((l) => {
        if (l.id !== lineId) return l;
        const next = l.qtyReceived + delta;
        if (next < 0 || next > l.qtyApproved) return l;
        return { ...l, qtyReceived: next };
      })
    );
  };

  const updateVerifyLineNote = (lineId: number, text: string) => {
    setVerifyLines((prev) => prev.map((l) => (l.id === lineId ? { ...l, note: text } : l)));
  };

  const hasDiscrepancy = verifyLines.some((l) => l.qtyReceived < l.qtyApproved);
  const missingShortLineNote = verifyLines.some((l) => l.qtyReceived < l.qtyApproved && !l.note.trim());

  const submitVerification = async () => {
    if (!verifyingReq) return;
    setVerifyError('');
    if (hasDiscrepancy && missingShortLineNote && !discrepancyNote.trim()) {
      setVerifyError(
        'Sila isi catatan pada setiap item yang diterima kurang, atau isi catatan perbezaan keseluruhan.'
      );
      return;
    }

    setIsVerifying(true);
    try {
      const supabase = createClient();
      const {
        data: { user: activeUser },
        error: authErr,
      } = await supabase.auth.getUser();
      if (!authErr && (!activeUser || activeUser.id !== profile.id)) {
        setVerifyError(
          'Sesi log masuk anda telah bertukar kepada akaun lain (mungkin di tab pelayar lain). Sila muat semula halaman dan log masuk semula sebagai pemohon.'
        );
        return;
      }

      const { error } = await supabase.rpc('confirm_receipt', {
        p_request_id: verifyingReq.id,
        p_lines: verifyLines.map((l) => ({
          id: l.id,
          qty_received: l.qtyReceived,
          note: l.note.trim() || null,
        })),
        p_note: discrepancyNote.trim() || null,
      });
      if (error) throw error;

      // Non-blocking email notification to Admin(s) reminding to insert No. BPSI
      triggerNotificationEmail({
        event: 'receipt_confirmed',
        requestId: verifyingReq.id,
      });

      const disc = hasDiscrepancy;
      const doneReqId = verifyingReq.id;
      setVerifyingReq(null);
      await fetchDashboardData('silent');
      bumpCatalogRefresh();
      setStatusToast(
        disc
          ? `Penerimaan #${doneReqId} direkodkan dengan laporan perbezaan.`
          : `Penerimaan #${doneReqId} berjaya disahkan.`
      );
      window.alert(
        disc
          ? 'Penerimaan direkodkan dengan laporan perbezaan. Pegawai Stor & Admin telah dimaklumkan.'
          : 'Terima kasih! Penerimaan barangan telah disahkan dan Pegawai Stor telah dimaklumkan.'
      );
    } catch (err: unknown) {
      setVerifyError(err instanceof Error ? err.message : (err as { message?: string })?.message || 'Gagal mengesahkan penerimaan.');
    } finally {
      setIsVerifying(false);
    }
  };

  const activeAvatar = AVATARS.find((a) => a.id === currentAvatar) || AVATARS[0];
  const deptShort =
    departmentCode || FALLBACK_DEPARTMENTS.find((d) => d.id === profile.department_id)?.short || '';
  const guardrail = getProfileGuardrail(profile);

  return (
    <div className="relative flex flex-1 flex-col pb-[110px] animate-[staf-fade-in_220ms_ease-out]">
      {/* PROFILE BANNER — 1:1 mirror of HomeScreen.tsx */}
      <div className="mx-5 my-5 flex items-center rounded-[24px] bg-white p-6 shadow-[0_4px_10px_rgba(0,0,0,0.05)]">
        <button
          type="button"
          onClick={() => setShowAvatarModal(true)}
          aria-label="Tukar gambar profil"
          style={{ backgroundColor: activeAvatar.color }}
          className="relative mr-4 flex h-[60px] w-[60px] shrink-0 items-center justify-center rounded-full transition hover:scale-105"
        >
          <Icon name={activeAvatar.icon} className="h-7 w-7" color={activeAvatar.iconColor} />
          <span className="absolute bottom-0 right-0 flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-[#5138a1] text-white">
            <Icon name="edit2" className="h-2.5 w-2.5" />
          </span>
        </button>

        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-[#6b7280]">Selamat Datang,</p>
          <p className="mt-0.5 truncate text-[18px] font-extrabold text-[#1f2937]">
            {profile.full_name || 'Kakitangan MDR'}
          </p>
          <p className="mt-0.5 truncate text-[13px] font-bold text-[#5138a1]">
            {profile.jawatan || 'Tiada Jawatan'} {deptShort ? `(${deptShort})` : ''}
          </p>
        </div>
      </div>

      <InstallPwaBanner variant="staf" />

      {statusToast && (
        <div
          role="status"
          className="mx-5 mb-4 flex items-center justify-between gap-2 rounded-[16px] border border-emerald-200 bg-emerald-50 px-4 py-3 text-[13px] font-bold text-emerald-800 shadow-xs print:hidden"
        >
          <span>{statusToast}</span>
          <button
            type="button"
            onClick={() => setStatusToast('')}
            aria-label="Tutup pemberitahuan"
            className="rounded-md px-1.5 py-0.5 text-xs font-extrabold text-emerald-700 hover:bg-emerald-100"
          >
            ✕
          </button>
        </div>
      )}

      {/* BARANGAN SERING DIPOHON — 1:1 mirror of HomeScreen.tsx */}
      <section className="mb-6">
        <div className="mb-3 flex items-center justify-between px-6">
          <h2 className="text-[18px] font-extrabold text-[#1f2937]">Barangan Sering Dipohon</h2>
        </div>

        <div className="staf-scroll-hidden flex gap-3 overflow-x-auto px-5 pb-2">
          {hotItems.map((item) => {
            const outOfStock = (item.current_stock ?? 0) <= 0;
            return (
              <div
                key={item.id}
                className={`flex w-[160px] shrink-0 flex-col justify-between rounded-[20px] p-3.5 shadow-[0_4px_8px_rgba(0,0,0,0.05)] transition-all duration-150 ${
                  outOfStock
                    ? 'border border-[#e5e7eb] bg-[#f9fafb] opacity-80'
                    : 'bg-white hover:-translate-y-0.5 hover:shadow-md'
                }`}
              >
                <div>
                  <ItemThumbnail
                    imageUrl={item.image_url}
                    itemName={item.name}
                    variant="card"
                    outOfStock={outOfStock}
                    showTrendingBadge
                    onPress={() => setPreviewItem(item)}
                  />

                  <p
                    className={`line-clamp-2 h-10 text-[14px] font-bold leading-snug ${
                      outOfStock ? 'text-[#6b7280]' : 'text-[#1f2937]'
                    }`}
                  >
                    {item.name}
                  </p>
                  <p
                    className={`mt-1.5 mb-3 text-[12px] ${
                      outOfStock ? 'font-bold text-[#dc2626]' : 'text-[#6b7280]'
                    }`}
                  >
                    {outOfStock ? 'Baki: 0' : `Baki: ${item.current_stock} ${item.unit || ''}`}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={outOfStock}
                  onClick={() => openQuantityModal(item)}
                  className={`w-full rounded-[10px] py-2 text-center text-[12px] font-bold transition-all duration-150 ${
                    outOfStock
                      ? 'cursor-not-allowed bg-[#e5e7eb] text-[#9ca3af]'
                      : 'bg-[#5138a1] text-white hover:bg-[#432b85] active:scale-[0.97]'
                  }`}
                >
                  Mohon
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* INCOMPLETE PROFILE GUARDRAIL — between Barangan Sering Dipohon & Status Permohonan */}
      {guardrail.isIncomplete && (
        <section
          role="alert"
          className="mx-5 mb-6 rounded-[20px] border-[1.5px] border-[#fcd34d] bg-[#fffbeb] p-4 shadow-[0_2px_6px_rgba(0,0,0,0.04)]"
        >
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#fef3c7] text-[#b45309]">
              <Icon name="alert" className="h-5 w-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-extrabold text-[#92400e]">Lengkapkan Profil Anda</p>
              <p className="mt-1 text-[13px] leading-[19px] text-[#78350f]">
                Sila lengkapkan maklumat berikut di Tetapan sebelum membuat permohonan: {guardrail.missingFields.join(', ')}.
              </p>
            </div>
          </div>

          <div className="mt-3.5 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => router.push('/staf/tetapan')}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-[12px] bg-[#d97706] px-4 py-2.5 text-[13px] font-extrabold text-white transition-all duration-150 hover:bg-amber-700 active:scale-[0.98]"
            >
              <Icon name="settings" className="h-4 w-4" /> Lengkapkan Profil
            </button>
          </div>
        </section>
      )}

      {/* STATUS PERMOHONAN — 1:1 mirror of HomeScreen.tsx */}
      <section className="mb-6">
        <div className="mb-3 flex items-center justify-between px-6">
          <h2 className="text-[18px] font-extrabold text-[#1f2937]">Status Permohonan</h2>
          <button
            type="button"
            aria-label="Muat semula status permohonan"
            onClick={() => {
              refreshProfile();
              fetchDashboardData('refresh');
            }}
            className="rounded-[8px] bg-[#e0e7ff] p-2 text-[#5138a1] transition hover:bg-indigo-200"
          >
            <Icon name="refresh" className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {loading ? (
          <div className="mt-10 flex justify-center">
            <div className="h-8 w-8 animate-spin rounded-full border-4 border-[#e9d5ff] border-t-[#5138a1]" />
          </div>
        ) : requests.length === 0 ? (
          <div className="mt-10 flex flex-col items-center px-5 text-center">
            <Icon name="inbox" className="h-12 w-12 text-[#d1d5db]" />
            <p className="mt-4 text-[15px] font-semibold text-[#9ca3af]">Tiada permohonan dibuat setakat ini.</p>
          </div>
        ) : (
          <div className="flex flex-col gap-4 px-5">
            {requests.map((item) => {
              const { date: formattedDate, time: formattedTime } = formatMobileDate(item.request_date);
              const itemCount = item.request_items.length;
              const isExpanded = expandedRequestId === item.id;
              const statusHex = getStatusColor(item.status);

              return (
                <div
                  key={item.id}
                  className="overflow-hidden rounded-[16px] border border-[#e5e7eb] bg-white shadow-[0_2px_4px_rgba(0,0,0,0.03)]"
                >
                  <button
                    type="button"
                    onClick={() => setExpandedRequestId(isExpanded ? null : item.id)}
                    aria-expanded={isExpanded}
                    className="block w-full text-left"
                  >
                    {/* Card Header */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f3f4f6] bg-[#fafafa] px-4 py-3.5">
                      <div className="flex items-center">
                        <Icon name="fileText" className="mr-1.5 h-4 w-4 text-[#5138a1]" />
                        <span className="text-[14px] font-extrabold text-[#1f2937]">
                          ID: #{item.id}
                          {item.bpsi_no ? ` · ${item.bpsi_no}` : ''}
                        </span>
                      </div>
                      <span
                        style={{
                          backgroundColor: `${statusHex}26`,
                          borderColor: `${statusHex}4d`,
                          color: statusHex,
                        }}
                        className="rounded-[12px] border px-3 py-1 text-[11px] font-extrabold uppercase"
                      >
                        {getStatusText(item.status)}
                      </span>
                    </div>

                    {/* Card Body */}
                    <div className="relative px-4 py-3.5">
                      <div className="mb-1.5 flex items-center">
                        <Icon name="calendar" className="mr-2 h-3.5 w-3.5 text-[#6b7280]" />
                        <span className="text-[13px] font-medium text-[#4b5563]">
                          {formattedDate} • {formattedTime}
                        </span>
                      </div>
                      <div className="flex items-center">
                        <Icon name="package" className="mr-2 h-3.5 w-3.5 text-[#6b7280]" />
                        <span className="text-[13px] font-medium text-[#4b5563]">
                          {itemCount} jenis barangan dipohon
                        </span>
                      </div>
                      <span
                        className={`absolute right-4 top-1/2 -translate-y-1/2 text-[#9ca3af] transition-transform duration-200 ${
                          isExpanded ? 'rotate-180' : 'rotate-0'
                        }`}
                      >
                        <Icon name="chevronDown" className="h-[18px] w-[18px]" />
                      </span>
                    </div>
                  </button>

                  {/* Smooth Accordion Expand/Collapse for Items & Actions */}
                  <div
                    className={`grid transition-[grid-template-rows] duration-200 ease-out ${
                      isExpanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
                    }`}
                  >
                    <div className="overflow-hidden">
                      <div className="border-t border-[#f3f4f6] bg-[#f9fafb] px-4 pb-4 pt-2.5">
                      <p className="mb-2.5 text-[12px] font-bold uppercase text-[#6b7280]">Senarai Barangan:</p>
                      <div className="flex flex-col gap-2.5">
                        {item.request_items.map((reqItem, idx) => {
                          const qtyReq = reqItem.qty_requested ?? 0;
                          const qtyApp = reqItem.qty_approved;
                          const qtyRec = reqItem.qty_received;
                          const itemName = reqItem.items?.name || 'Item tidak dijumpai';
                          const itemUnit = reqItem.items?.unit || '';

                          return (
                            <div key={reqItem.id || idx}>
                              <div className="flex items-start justify-between gap-2.5">
                                <p className="flex-1 text-[14px] text-[#374151]">
                                  • {itemName}
                                  {reqItem.model_label === 'Model Baru' && (
                                    <span className="ml-1.5 inline-block rounded-md bg-[#f5f3ff] px-1.5 py-0.5 text-[11px] font-extrabold text-[#5138a1]">
                                      Model Baru
                                    </span>
                                  )}
                                </p>
                                <div className="text-right">
                                  <p className="text-[13px] font-bold text-[#5138a1]">
                                    Mohon: {qtyReq} {itemUnit}
                                  </p>
                                  {(item.status === 'Approved' || item.status === 'Received') && qtyApp !== null && (
                                    <p className="mt-0.5 text-[12px] font-semibold text-[#16a34a]">
                                      Lulus: {qtyApp} {itemUnit}
                                      {item.status === 'Received' && qtyRec !== null
                                        ? ` · Terima: ${qtyRec} ${itemUnit}`
                                        : ''}
                                    </p>
                                  )}
                                </div>
                              </div>
                              {reqItem.note_requester && (
                                <p className="mt-0.5 pl-2.5 text-[12px] italic text-[#6b7280]">
                                  Catatan Pemohon: {reqItem.note_requester}
                                </p>
                              )}
                              {reqItem.note_officer && (
                                <p className="mt-0.5 pl-2.5 text-[12px] italic text-[#6b7280]">
                                  Catatan Pelulus: {reqItem.note_officer}
                                </p>
                              )}
                              {reqItem.note_receipt && (
                                <p className="mt-0.5 pl-2.5 text-[12px] italic text-[#6b7280]">
                                  Catatan Penerimaan: {reqItem.note_receipt}
                                </p>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {item.status === 'Rejected' && item.reject_reason && (
                        <p className="mt-2.5 rounded-[10px] border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[12px] font-bold text-[#dc2626]">
                          Sebab Penolakan: {item.reject_reason}
                        </p>
                      )}

                      {item.has_discrepancy && item.discrepancy_note && (
                        <p className="mt-2.5 rounded-[10px] border border-[#fde68a] bg-[#fffbeb] px-3 py-2 text-[12px] font-semibold text-[#b45309]">
                          Perbezaan Penerimaan: {item.discrepancy_note}
                        </p>
                      )}

                      {/* Pending -> Batalkan Permohonan inside expanded card */}
                      {item.status === 'Pending' && (
                        <div className="mt-3 border-t border-[#e5e7eb] pt-3">
                          {confirmCancelId === item.id ? (
                            <div className="flex flex-col gap-2 rounded-[10px] border border-[#fecaca] bg-[#fef2f2] p-3 sm:flex-row sm:items-center sm:justify-between">
                              <span className="text-[13px] font-bold text-[#b91c1c]">
                                Pasti mahu batalkan permohonan ini?
                              </span>
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  disabled={cancellingId === item.id}
                                  onClick={() => executeCancelRequest(item.id)}
                                  className="flex-1 rounded-[8px] bg-[#ef4444] px-3.5 py-2 text-[12px] font-bold text-white hover:bg-red-600 disabled:opacity-60 sm:flex-none"
                                >
                                  {cancellingId === item.id ? 'Membatal...' : 'Ya, Batal'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmCancelId(null)}
                                  className="flex-1 rounded-[8px] border border-[#d1d5db] bg-white px-3.5 py-2 text-[12px] font-bold text-[#4b5563] hover:bg-gray-50 sm:flex-none"
                                >
                                  Tidak
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmCancelId(item.id)}
                              className="flex w-full items-center justify-center rounded-[10px] border border-[#fecaca] bg-[#fef2f2] py-2.5 text-[13px] font-bold text-[#ef4444] transition hover:bg-red-100"
                            >
                              <Icon name="xCircle" className="mr-2 h-4 w-4" />
                              Batalkan Permohonan
                            </button>
                          )}
                        </div>
                      )}

                      {/* Received -> Mohon Semula inside expanded card */}
                      {item.status === 'Received' && (
                        <div className="mt-3 border-t border-[#e5e7eb] pt-3">
                          <button
                            type="button"
                            disabled={reorderingId !== null}
                            onClick={() => handleReorder(item)}
                            className="flex w-full items-center justify-center rounded-[10px] bg-[#5138a1] py-2.5 text-[13px] font-extrabold text-white transition-all duration-150 hover:bg-[#432b85] active:scale-[0.98] disabled:opacity-60"
                          >
                            <Icon name="repeat" className="mr-2 h-4 w-4" />
                            {reorderingId === item.id ? 'Menyemak Stok...' : 'Mohon Semula'}
                          </button>
                        </div>
                      )}
                      </div>
                    </div>
                  </div>

                  {/* Approved -> Sahkan Penerimaan footer button (1:1 with HomeScreen.tsx) */}
                  {item.status === 'Approved' && (
                    <div className="px-4 pb-4 pt-1">
                      <button
                        type="button"
                        onClick={() => openVerifyModal(item)}
                        className="flex w-full items-center justify-center rounded-[12px] bg-[#16a34a] py-3 text-[14px] font-extrabold text-white shadow-[0_3px_6px_rgba(22,163,74,0.25)] transition hover:bg-green-700"
                      >
                        <Icon name="checkCircle" className="mr-2 h-4 w-4" />
                        Sahkan Penerimaan
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* STICKY BOTTOM CTA BAR — 1:1 mirror of HomeScreen.tsx */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-[#e9d5ff] bg-[#f4effc]/95 px-5 pb-4 pt-2.5 backdrop-blur-sm">
        <div className="mx-auto w-full max-w-5xl">
          <button
            type="button"
            onClick={() => {
              setActiveCategory(null);
              router.push('/staf/katalog');
            }}
            className="flex w-full items-center justify-center rounded-[16px] bg-[#5138a1] py-3.5 text-[16px] font-extrabold text-white shadow-[0_4px_8px_rgba(81,56,161,0.3)] transition-all duration-150 hover:-translate-y-0.5 hover:bg-[#432b85] hover:shadow-lg active:scale-[0.98]"
          >
            <Icon name="shoppingBag" className="mr-2.5 h-5 w-5" />
            Mohon Barang
          </button>
        </div>
      </div>

      {/* AVATAR PICKER MODAL — 1:1 mirror of HomeScreen.tsx */}
      <ItemImagePreviewModal
        item={previewItem}
        onClose={() => setPreviewItem(null)}
        onRequest={(it) => openQuantityModal(it)}
      />

      {showAvatarModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-6"
          role="dialog"
          aria-modal="true"
          aria-label="Pilih Gambar Profil"
        >
          <div className="w-full max-w-sm rounded-[24px] bg-white p-6 text-center shadow-2xl animate-[staf-modal-in_200ms_ease-out]">
            <h2 className="mb-5 text-[18px] font-extrabold text-[#1f2937]">Pilih Gambar Profil</h2>
            <div className="mb-6 flex flex-wrap justify-center gap-4">
              {AVATARS.map((av) => (
                <button
                  key={av.id}
                  type="button"
                  onClick={() => updateAvatar(av.id)}
                  style={{ backgroundColor: av.color }}
                  className={`flex h-16 w-16 items-center justify-center rounded-full transition hover:scale-105 ${
                    currentAvatar === av.id ? 'ring-[3px] ring-[#5138a1]' : ''
                  }`}
                >
                  <Icon name={av.icon} className="h-8 w-8" color={av.iconColor} />
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setShowAvatarModal(false)}
              className="rounded-[12px] bg-[#f3f4f6] px-8 py-3 text-[14px] font-bold text-[#4b5563] hover:bg-gray-200"
            >
              Tutup
            </button>
          </div>
        </div>
      )}

      {/* RECEIPT VERIFICATION MODAL (KEW.PS-8 Perakuan Penerimaan) — 1:1 mirror of HomeScreen.tsx */}
      {verifyingReq && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Pengesahan Penerimaan"
        >
          <div className="flex max-h-[88vh] w-full max-w-xl flex-col rounded-t-[28px] bg-white p-6 shadow-2xl animate-[staf-sheet-up_240ms_ease-out] sm:rounded-[28px]">
            <div className="mb-2 flex items-center justify-between">
              <div>
                <h2 className="text-[20px] font-black text-[#1f2937]">Pengesahan Penerimaan</h2>
                <p className="mt-0.5 text-[13px] font-bold text-[#5138a1]">
                  Permohonan KEW.PS-8 #{verifyingReq.id}
                </p>
              </div>
              <button
                type="button"
                disabled={isVerifying}
                onClick={() => setVerifyingReq(null)}
                className="rounded-lg p-1 text-[#6b7280] hover:bg-gray-100"
              >
                <Icon name="x" className="h-6 w-6" />
              </button>
            </div>

            <p className="mb-4 text-[13px] leading-[18px] text-[#6b7280]">
              Sila semak kuantiti fizikal yang diterima daripada Stor Pusat dan isi ruangan Catatan (KEW.PS-8) jika perlu:
            </p>

            <div className="flex-1 overflow-y-auto pr-1">
              {verifyLines.map((line) => {
                const isShort = line.qtyReceived < line.qtyApproved;
                return (
                  <div
                    key={line.id}
                    className={`mb-2.5 rounded-[14px] border p-3.5 ${
                      isShort
                        ? 'border-[#fde68a] bg-[#fffbeb]'
                        : 'border-[#e5e7eb] bg-[#f9fafb]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-[14px] font-bold text-[#1f2937]">
                            {line.code ? `${line.code} · ` : ''}
                            {line.name}
                          </p>
                          {line.modelLabel === 'Model Baru' && (
                            <span className="rounded-md bg-[#f5f3ff] px-2 py-0.5 text-[11px] font-extrabold text-[#5138a1]">
                              Model Baru
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[12px] text-[#6b7280]">
                          Diluluskan: {line.qtyApproved} {line.unit} (Dimohon: {line.qtyRequested})
                        </p>
                      </div>

                      <div className="flex items-center rounded-[10px] border border-[#e5e7eb] bg-white">
                        <button
                          type="button"
                          disabled={isVerifying || line.qtyReceived <= 0}
                          onClick={() => adjustReceivedQty(line.id, -1)}
                          className="p-2 text-[#5138a1] disabled:opacity-40"
                        >
                          <Icon name="minus" className="h-4 w-4" />
                        </button>
                        <span className="min-w-[26px] text-center text-[15px] font-extrabold text-[#1f2937]">
                          {line.qtyReceived}
                        </span>
                        <button
                          type="button"
                          disabled={isVerifying || line.qtyReceived >= line.qtyApproved}
                          onClick={() => adjustReceivedQty(line.id, 1)}
                          className="p-2 text-[#5138a1] disabled:opacity-40"
                        >
                          <Icon name="plus" className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    <input
                      type="text"
                      value={line.note}
                      disabled={isVerifying}
                      onChange={(e) => updateVerifyLineNote(line.id, e.target.value)}
                      placeholder={
                        isShort
                          ? 'Catatan perbezaan item ini (KEW.PS-8)...'
                          : 'Catatan penerimaan KEW.PS-8 (pilihan)...'
                      }
                      className={`mt-2.5 w-full rounded-[10px] border bg-white px-2.5 py-2 text-[12px] text-[#1f2937] placeholder:text-[#9ca3af] focus:border-[#5138a1] focus:outline-none ${
                        isShort ? 'border-[#fbbf24]' : 'border-[#e5e7eb]'
                      }`}
                    />
                  </div>
                );
              })}

              {hasDiscrepancy && (
                <div className="mt-1.5 mb-3 rounded-[14px] border border-[#fcd34d] bg-[#fffbeb] p-3.5">
                  <div className="mb-1.5 flex items-center gap-1.5">
                    <Icon name="alert" className="h-4 w-4 text-[#b45309]" />
                    <p className="text-[13px] font-extrabold text-[#92400e]">Catatan Perbezaan Keseluruhan</p>
                  </div>
                  <p className="mb-2 text-[12px] leading-[17px] text-[#78350f]">
                    {missingShortLineNote
                      ? 'Sila nyatakan sebab perbezaan kuantiti yang diterima untuk makluman Pegawai Stor:'
                      : 'Catatan tambahan keseluruhan (pilihan kerana catatan item telah diisi):'}
                  </p>
                  <textarea
                    rows={3}
                    value={discrepancyNote}
                    onChange={(e) => setDiscrepancyNote(e.target.value)}
                    placeholder="Contoh: Stok fizikal tidak mencukupi di kaunter stor..."
                    className="w-full rounded-[10px] border border-[#fde68a] bg-white p-2.5 text-[13px] text-[#1f2937] placeholder:text-[#9ca3af] focus:border-[#5138a1] focus:outline-none"
                  />
                </div>
              )}

              {verifyError && (
                <p role="alert" className="mb-3 rounded-[10px] border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[12px] font-bold text-[#ef4444]">
                  {verifyError}
                </p>
              )}
            </div>

            <div className="border-t border-[#f3f4f6] pt-3.5">
              <button
                type="button"
                disabled={isVerifying}
                onClick={submitVerification}
                className={`flex w-full items-center justify-center rounded-[14px] py-3.5 text-[15px] font-extrabold text-white transition disabled:opacity-60 ${
                  hasDiscrepancy ? 'bg-[#d97706] hover:bg-amber-700' : 'bg-[#16a34a] hover:bg-green-700'
                }`}
              >
                <Icon name="check" className="mr-2 h-[18px] w-[18px]" />
                {isVerifying
                  ? 'Menghantar...'
                  : hasDiscrepancy
                  ? 'Sahkan Dengan Laporan Perbezaan'
                  : 'Sahkan & Maklumkan Pegawai'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
