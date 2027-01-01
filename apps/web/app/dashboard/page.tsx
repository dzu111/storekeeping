'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '../../lib/supabase/client';
import ApprovalClient from './requests/[id]/ApprovalClient';
import DashboardCharts from './DashboardCharts';
import ResolveDiscrepancy from './ResolveDiscrepancy';

// ---------------------------------------------------------------------------
// Style tokens and icons (4-Color Palette: #f5f3ff, #5138a1, #6d55b8, #e9d5ff)
// ---------------------------------------------------------------------------
const base = {
  fill: 'none',
  viewBox: '0 0 24 24',
  stroke: 'currentColor',
  strokeWidth: 1.5,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

const IconDashboard = () => (
  <svg className="h-5 w-5" {...base}>
    <path d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
  </svg>
);
const IconPermohonan = () => (
  <svg className="h-5 w-5" {...base}>
    <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
  </svg>
);
const IconSetting = () => (
  <svg className="h-5 w-5" {...base}>
    <path d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);
const IconLogout = () => (
  <svg className="h-4 w-4" {...base}>
    <path d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
  </svg>
);
const IconBell = () => (
  <svg className="h-5 w-5" {...base}>
    <path d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
  </svg>
);
const IconUser = () => (
  <svg className="h-4 w-4" {...base}>
    <path d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
  </svg>
);
const IconMenu = () => (
  <svg className="h-6 w-6" {...base}>
    <path d="M4 6h16M4 12h16M4 18h16" />
  </svg>
);
const IconClose = () => (
  <svg className="h-5 w-5" {...base}>
    <path d="M6 18L18 6M6 6l12 12" />
  </svg>
);
const IconSearch = () => (
  <svg className="h-4 w-4 text-[#6d55b8]" {...base}>
    <circle cx="11" cy="11" r="7" />
    <path d="M21 21l-4.35-4.35" />
  </svg>
);
const IconChevron = ({ open }: { open: boolean }) => (
  <svg
    className={`mr-3 h-5 w-5 shrink-0 text-[#6d55b8] transition-transform duration-200 ${open ? 'rotate-90' : ''}`}
    fill="none"
    viewBox="0 0 24 24"
    stroke="currentColor"
    strokeWidth="2.5"
  >
    <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
  </svg>
);

// ---------------------------------------------------------------------------
// Reusable Signature Pad Component (Draw or Upload PNG/JPG)
// ---------------------------------------------------------------------------
function SignaturePad({
  value,
  onChange,
  label = 'Tandatangan Digital (Untuk Borang KEW.PS-8)',
}: {
  value: string;
  onChange: (dataUrl: string) => void;
  label?: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDrawingRef = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#5138a1';

    if (value) {
      const img = new Image();
      img.onload = () => {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      };
      img.src = value;
    }
  }, [value]);

  const getCoords = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;

    if ('touches' in e) {
      const touch = e.touches[0];
      return {
        x: (touch.clientX - rect.left) * scaleX,
        y: (touch.clientY - rect.top) * scaleY,
      };
    }
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const startDraw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    isDrawingRef.current = true;
    const { x, y } = getCoords(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
  };

  const draw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    e.preventDefault();
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const { x, y } = getCoords(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const endDraw = () => {
    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;
    const canvas = canvasRef.current;
    if (canvas) {
      onChange(canvas.toDataURL('image/png'));
    }
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    onChange('');
  };

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onChange(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <label className="text-xs font-bold uppercase tracking-wide text-[#5138a1]">{label}</label>
        <div className="flex items-center gap-2">
          <label className="cursor-pointer rounded-lg border border-[#6d55b8]/60 bg-white px-3 py-1 text-xs font-semibold text-[#5138a1] transition hover:bg-[#e9d5ff]/25">
            Muat Naik PNG/JPG
            <input type="file" accept="image/png,image/jpeg" onChange={handleUpload} className="hidden" />
          </label>
          <button
            type="button"
            onClick={clearCanvas}
            className="rounded-lg bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-600 transition hover:bg-rose-100"
          >
            Padam Tandatangan
          </button>
        </div>
      </div>

      <div className="relative overflow-hidden rounded-2xl border-2 border-dashed border-[#6d55b8]/60 bg-white">
        <canvas
          ref={canvasRef}
          width={520}
          height={160}
          onMouseDown={startDraw}
          onMouseMove={draw}
          onMouseUp={endDraw}
          onMouseLeave={endDraw}
          onTouchStart={startDraw}
          onTouchMove={draw}
          onTouchEnd={endDraw}
          className="h-40 w-full cursor-crosshair touch-none"
        />
        {!value && (
          <p className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs font-medium text-[#6d55b8]">
            Lukis tandatangan anda di dalam kotak ini atau muat naik imej tandatangan
          </p>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Helpers (Malaysian Timezone Asia/Kuala_Lumpur)
// ---------------------------------------------------------------------------
const one = (v: any) => (Array.isArray(v) ? v[0] : v);

function getCurrentMytYear(): number {
  return Number(
    new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).slice(0, 4)
  );
}

function getMytYearString(iso?: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).slice(0, 4);
}

const fmtDate = (iso?: string | null) =>
  iso
    ? new Intl.DateTimeFormat('ms-MY', {
        timeZone: 'Asia/Kuala_Lumpur',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }).format(new Date(iso))
    : '-';

const fmtDateTime = (iso?: string | null) =>
  iso
    ? new Intl.DateTimeFormat('ms-MY', {
        timeZone: 'Asia/Kuala_Lumpur',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }).format(new Date(iso))
    : '-';

const STATUS_LABEL: Record<string, string> = {
  Pending: 'Menunggu Semakan',
  Approved: 'Diluluskan',
  Rejected: 'Ditolak',
  Received: 'Telah Diterima',
  Cancelled: 'Dibatalkan',
};

const STATUS_BADGE_STYLE: Record<string, string> = {
  Pending: 'bg-amber-100 text-amber-800 border-amber-200',
  Approved: 'bg-[#e9d5ff]/45 text-[#5138a1] border-[#6d55b8]/40',
  Rejected: 'bg-rose-100 text-rose-800 border-rose-200',
  Received: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  Cancelled: 'bg-[#f5f3ff] text-slate-700 border-slate-300',
};

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------
export default function SinglePageDashboard() {
  const [currentMytYear, setCurrentMytYear] = useState<number>(() => getCurrentMytYear());
  useEffect(() => {
    setCurrentMytYear(getCurrentMytYear());
  }, []);
  const [activeMenu, setActiveMenu] = useState<'DASHBOARD' | 'PERMOHONAN' | 'SETTING'>('DASHBOARD');
  const [requests, setRequests] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [lowStock, setLowStock] = useState<any[]>([]);
  const [lowStockCount, setLowStockCount] = useState(0);

  // Officer Profile State
  const [officerId, setOfficerId] = useState('');
  const [officerEmail, setOfficerEmail] = useState('');
  const [officerName, setOfficerName] = useState('');
  const [userRole, setUserRole] = useState('Officer');
  const [profileForm, setProfileForm] = useState({
    full_name: '',
    staff_no: '',
    jawatan: '',
    phone: '',
    department_id: '',
    notification_email: '',
    signature_data: '',
  });
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Officer Handover State
  const [handoverForm, setHandoverForm] = useState({
    new_full_name: '',
    new_staff_no: '',
    new_jawatan: '',
    new_phone: '',
    handover_note: '',
    new_signature_data: '',
  });
  const [savingHandover, setSavingHandover] = useState(false);
  const [handoverMsg, setHandoverMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Settings Sub-tab
  const [settingTab, setSettingTab] = useState<'PROFILE' | 'HANDOVER'>('PROFILE');

  // Mobile navigation drawer
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Permohonan Filter, Search & Accordion States
  const [reqYearFilter, setReqYearFilter] = useState<string>(() => String(getCurrentMytYear()));
  const [reqSearch, setReqSearch] = useState('');
  const [openGroups, setOpenGroups] = useState<{
    pending: boolean;
    approved: boolean;
    received: boolean;
    closed: boolean;
  }>({
    pending: false,
    approved: false,
    received: false,
    closed: false,
  });

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Notification States
  const [notifications, setNotifications] = useState<any[]>([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [liveToast, setLiveToast] = useState<any | null>(null);

  const [selectedReq, setSelectedReq] = useState<any | null>(null);
  const [reqItems, setReqItems] = useState<any[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [itemsError, setItemsError] = useState('');

  // Helper: Record officer activity log
  const logActivity = useCallback(
    async (actionType: string, description: string, overrideActorName?: string, overrideUserId?: string) => {
      try {
        const supabase = createClient();
        const uid = overrideUserId || officerId;
        const actor = overrideActorName || officerName || 'Pegawai Stor';
        if (!uid) return;

        await supabase.from('officer_activity_logs').insert({
          user_id: uid,
          actor_name: actor,
          action_type: actionType,
          description,
        });
      } catch (err) {
        console.error('Gagal merekod log aktiviti:', err);
      }
    },
    [officerId, officerName]
  );

  const fetchNotifications = useCallback(async (roleName: string) => {
    const supabase = createClient();
    const normalizedRole = roleName.toLowerCase() === 'admin' ? 'Admin' : 'Officer';
    const { data } = await supabase
      .from('notifications')
      .select('*')
      .eq('recipient_role', normalizedRole)
      .order('created_at', { ascending: false })
      .limit(20);
    if (data) setNotifications(data);
  }, []);

  const fetchData = useCallback(async (mode: 'initial' | 'silent' = 'initial') => {
    if (mode === 'initial') {
      setLoading(true);
      setLoadError('');
    }
    const supabase = createClient();

    // 1. Verify active Officer or Admin session without wiping cookies on transient errors
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();
    if (authError) {
      if (mode === 'initial') {
        setLoadError('Ralat sementara menyemak sesi. Sila cuba sebentar lagi.');
        setLoading(false);
      }
      return;
    }
    if (!user) {
      window.location.href = '/';
      return;
    }

    const { data: me, error: meError } = await supabase
      .from('users')
      .select('id, full_name, jawatan, role, is_active, department_id, staff_no, phone, notification_email, signature_data')
      .eq('id', user.id)
      .maybeSingle();

    if (meError) {
      if (mode === 'initial') {
        setLoadError(`Gagal memuatkan profil pegawai: ${meError.message}`);
        setLoading(false);
      }
      return;
    }

    const normalizedRole = (me?.role ?? '').trim().toLowerCase();
    if (!me || me.is_active === false) {
      window.location.href = '/';
      return;
    }
    if (normalizedRole === 'admin') {
      window.location.href = '/admin';
      return;
    }
    if (normalizedRole !== 'officer') {
      window.location.href = '/staf';
      return;
    }

    setOfficerId(me.id);
    setOfficerEmail(user.email ?? '');
    setOfficerName(me.full_name ?? '');
    setUserRole(me.role ?? 'Officer');
    setProfileForm({
      full_name: me.full_name ?? '',
      staff_no: me.staff_no ?? '',
      jawatan: me.jawatan ?? '',
      phone: me.phone ?? '',
      department_id: me.department_id ? String(me.department_id) : '',
      notification_email: me.notification_email ?? '',
      signature_data: me.signature_data ?? '',
    });

    // Record LOGIN once per browser session
    if (typeof window !== 'undefined' && !sessionStorage.getItem(`mdr_login_logged_${user.id}`)) {
      sessionStorage.setItem(`mdr_login_logged_${user.id}`, '1');
      await supabase.from('officer_activity_logs').insert({
        user_id: me.id,
        actor_name: me.full_name ?? user.email ?? 'Pegawai',
        action_type: 'LOGIN',
        description: `Log masuk ke Sistem Tadbir Stor Pusat (${me.role ?? 'Officer'}).`,
      });
    }

    // 2. Fetch requests, departments, stock alerts & notifications
    let reqQuery = supabase
      .from('requests')
      .select(
        'id, status, bpsi_no, remarks, has_discrepancy, discrepancy_note, discrepancy_resolved_at, discrepancy_resolution, request_date, approved_at, received_at, requester:users!requests_user_id_fkey(full_name, jawatan), departments(name, department_code)'
      )
      .order('request_date', { ascending: false })
      .limit(5000);

    if (reqYearFilter !== 'ALL') {
      reqQuery = reqQuery
        .gte('request_date', `${reqYearFilter}-01-01T00:00:00+08:00`)
        .lte('request_date', `${reqYearFilter}-12-31T23:59:59.999+08:00`);
    }

    const [reqRes, stockRes, deptRes] = await Promise.all([
      reqQuery,
      supabase
        .from('v_items_catalog')
        .select('id, name, item_code, unit, current_stock, minimum_stock, stock_status', { count: 'exact' })
        .in('stock_status', ['Habis', 'Stok Rendah'])
        .order('current_stock', { ascending: true })
        .limit(6),
      supabase
        .from('departments')
        .select('id, name, department_code')
        .order('department_code', { ascending: true })
        .order('name', { ascending: true }),
    ]);

    await fetchNotifications(me.role ?? 'Officer');

    if (reqRes.error) {
      console.error('requests:', reqRes.error);
      setLoadError(`Gagal memuatkan permohonan: ${reqRes.error.message}`);
    }
    if (stockRes.error) console.error('stock:', stockRes.error);

    setRequests(reqRes.data ?? []);
    setLowStock(stockRes.data ?? []);
    setLowStockCount(stockRes.count ?? 0);
    setDepartments(deptRes.data ?? []);
    setLoading(false);
  }, [fetchNotifications, reqYearFilter]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Close notification box or mobile drawer on Escape key
  useEffect(() => {
    if (!notifOpen && !mobileMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNotifOpen(false);
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [notifOpen, mobileMenuOpen]);

  // Real-time subscription + lightweight polling fallback so Officer receives new requests & notifications live
  useEffect(() => {
    const supabase = createClient();
    const normalizedRole = userRole.toLowerCase() === 'admin' ? 'Admin' : 'Officer';

    const channel = supabase
      .channel(`officer-live-${normalizedRole.toLowerCase()}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications' },
        (payload) => {
          const newNotif = payload.new as any;
          if ((newNotif.recipient_role || '').toLowerCase() === normalizedRole.toLowerCase()) {
            setNotifications((prev) =>
              prev.some((n) => n.id === newNotif.id) ? prev : [newNotif, ...prev]
            );
            setLiveToast(newNotif);
            fetchData('silent');
            setTimeout(() => setLiveToast(null), 8000);
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'notifications' },
        () => {
          fetchNotifications(normalizedRole);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'requests' },
        () => {
          fetchData('silent');
        }
      )
      .subscribe();

    const pollId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        fetchData('silent');
      }
    }, 20000);

    return () => {
      window.clearInterval(pollId);
      supabase.removeChannel(channel);
    };
  }, [userRole, fetchData, fetchNotifications]);

  const handleLogout = async () => {
    const supabase = createClient();
    await logActivity('LOGOUT', 'Log keluar daripada Sistem Tadbir Stor Pusat.');
    if (typeof window !== 'undefined' && officerId) {
      sessionStorage.removeItem(`mdr_login_logged_${officerId}`);
    }
    await supabase.auth.signOut();
    window.location.href = '/';
  };

  const openRequestDetails = async (req: any) => {
    setSelectedReq(req);
    setReqItems([]);
    setItemsError('');
    setLoadingItems(true);

    logActivity(
      'VIEW_REQUEST',
      `Membuka rekod Permohonan #${req.id} oleh ${one(req.requester)?.full_name || 'Pemohon'} (${STATUS_LABEL[req.status] ?? req.status}).`
    );

    const { data, error } = await createClient()
      .from('request_items')
      .select('id, item_id, qty_requested, qty_approved, qty_received, note_officer, note_receipt, items(name, item_code, unit, current_stock)')
      .eq('request_id', req.id)
      .order('id');

    if (error) {
      console.error('request_items:', error);
      setItemsError(`Gagal memuatkan senarai item: ${error.message}`);
    }
    setReqItems(data ?? []);
    setLoadingItems(false);
  };

  // Save Officer Profile & Digital Signature
  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileForm.full_name.trim()) {
      setProfileMsg({ type: 'err', text: 'Nama penuh pegawai wajib diisi.' });
      return;
    }

    setSavingProfile(true);
    setProfileMsg(null);
    const supabase = createClient();

    const updatePayload: any = {
      full_name: profileForm.full_name.trim(),
      staff_no: profileForm.staff_no.trim() || null,
      jawatan: profileForm.jawatan.trim() || null,
      phone: profileForm.phone.trim() || null,
      notification_email: profileForm.notification_email.trim() || null,
      signature_data: profileForm.signature_data || null,
    };
    if (profileForm.department_id) {
      updatePayload.department_id = Number(profileForm.department_id);
    }

    const {
      data: { user: authUser },
    } = await supabase.auth.getUser();
    if (!authUser) {
      setProfileMsg({ type: 'err', text: 'Sesi tamat. Sila log masuk semula.' });
      setSavingProfile(false);
      return;
    }

    const { error } = await supabase.from('users').update(updatePayload).eq('id', authUser.id);

    if (error) {
      setProfileMsg({ type: 'err', text: `Gagal menyimpan profil: ${error.message}` });
    } else {
      const updatedName = profileForm.full_name.trim();
      setOfficerName(updatedName);
      await logActivity(
        'UPDATE_PROFILE',
        `Mengemaskini maklumat profil pegawai & tandatangan digital KEW.PS-8 (${updatedName}).`,
        updatedName
      );
      setProfileMsg({ type: 'ok', text: 'Profil pegawai dan tandatangan digital KEW.PS-8 berjaya disimpan.' });
    }
    setSavingProfile(false);
  };

  // Officer Handover (Updates profile & signature for KEW.PS-8 forms + logs audit trail)
  const handleOfficerHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!handoverForm.new_full_name.trim() || !handoverForm.new_jawatan.trim()) {
      setHandoverMsg({ type: 'err', text: 'Sila isi Nama Penuh dan Jawatan pegawai baharu.' });
      return;
    }
    if (!handoverForm.new_signature_data) {
      setHandoverMsg({ type: 'err', text: 'Sila lengkapkan tandatangan digital pegawai baharu untuk borang KEW.PS-8.' });
      return;
    }

    const incomingName = handoverForm.new_full_name.trim();
    const confirmed = window.confirm(
      `Serah tugas daripada ${officerName} kepada ${incomingName}?\n\n` +
        `• Permohonan yang DILULUSKAN selepas ini akan memaparkan ${incomingName} sebagai Pegawai Pelulus.\n` +
        `• Borang yang telah diluluskan sebelum ini TIDAK berubah.\n` +
        `• Akaun log masuk ini kekal sama. Sila tukar kata laluan kepada pegawai baharu.`
    );
    if (!confirmed) return;

    setSavingHandover(true);
    setHandoverMsg(null);
    const supabase = createClient();

    const previousOfficer = officerName;
    const incomingOfficer = handoverForm.new_full_name.trim();

    const { error } = await supabase
      .from('users')
      .update({
        full_name: incomingOfficer,
        staff_no: handoverForm.new_staff_no.trim() || null,
        jawatan: handoverForm.new_jawatan.trim(),
        phone: handoverForm.new_phone.trim() || null,
        signature_data: handoverForm.new_signature_data,
      })
      .eq('id', officerId);

    if (error) {
      setHandoverMsg({ type: 'err', text: `Gagal memproses serah tugas: ${error.message}` });
    } else {
      const noteText = handoverForm.handover_note.trim()
        ? ` Catatan: "${handoverForm.handover_note.trim()}"`
        : '';

      await logActivity(
        'OFFICER_HANDOVER',
        `Serah Tugas Pegawai Stor & KEW.PS-8 daripada ${previousOfficer} kepada ${incomingOfficer} (${handoverForm.new_jawatan.trim()}).${noteText}`,
        incomingOfficer
      );

      setOfficerName(incomingOfficer);
      setProfileForm((prev) => ({
        ...prev,
        full_name: incomingOfficer,
        staff_no: handoverForm.new_staff_no.trim(),
        jawatan: handoverForm.new_jawatan.trim(),
        phone: handoverForm.new_phone.trim(),
        signature_data: handoverForm.new_signature_data,
      }));
      setHandoverForm({
        new_full_name: '',
        new_staff_no: '',
        new_jawatan: '',
        new_phone: '',
        handover_note: '',
        new_signature_data: '',
      });
      setHandoverMsg({
        type: 'ok',
        text: `Serah tugas berjaya! Permohonan yang diluluskan mulai sekarang akan menggunakan nama, jawatan & tandatangan ${incomingOfficer}. Borang lama tidak berubah. Sila tukar kata laluan akaun ini kepada pegawai baharu.`,
      });
    }
    setSavingHandover(false);
  };

  // Delete a single notification via remove button
  const handleDeleteNotification = async (e: React.MouseEvent, notifId: number) => {
    e.stopPropagation();
    setNotifications((prev) => prev.filter((n) => n.id !== notifId));
    const { error } = await createClient().from('notifications').delete().eq('id', notifId);
    if (!error) {
      logActivity('NOTIFICATION', `Memadam notifikasi #${notifId}.`);
    }
  };

  // Delete notification when clicked AND navigate to the request
  const handleNotificationClick = async (notif: any) => {
    setNotifOpen(false);
    setLiveToast(null);
    setNotifications((prev) => prev.filter((n) => n.id !== notif.id));
    await createClient().from('notifications').delete().eq('id', notif.id);

    if (notif.request_id) {
      setActiveMenu('PERMOHONAN');
      const targetReq = requests.find((r) => r.id === notif.request_id);
      if (targetReq) {
        openRequestDetails(targetReq);
      } else {
        const { data: freshReq } = await createClient()
          .from('requests')
          .select(
            'id, status, bpsi_no, remarks, has_discrepancy, discrepancy_note, discrepancy_resolved_at, discrepancy_resolution, request_date, approved_at, received_at, requester:users!requests_user_id_fkey(full_name, jawatan), departments(name, department_code)'
          )
          .eq('id', notif.request_id)
          .single();
        if (freshReq) openRequestDetails(freshReq);
      }
    }
  };

  // Delete all notifications
  const clearAllNotifications = async () => {
    const ids = notifications.map((n) => n.id);
    if (ids.length === 0) return;
    setNotifications([]);
    const { error } = await createClient().from('notifications').delete().in('id', ids);
    if (!error) {
      logActivity('NOTIFICATION', `Memadam semua notifikasi (${ids.length} rekod).`);
    }
  };

  const backToList = () => {
    setSelectedReq(null);
    fetchData();
  };

  const menuItems = [
    { id: 'DASHBOARD', label: 'Dashboard Utama', icon: <IconDashboard /> },
    { id: 'PERMOHONAN', label: 'Pengurusan Permohonan', icon: <IconPermohonan /> },
    { id: 'SETTING', label: 'Tetapan Sistem', icon: <IconSetting /> },
  ] as const;

  const pending = requests.filter((r) => r.status === 'Pending');
  const approved = requests.filter((r) => r.status === 'Approved');
  const received = requests.filter((r) => r.status === 'Received');
  const discrepancyReqs = requests.filter((r) => r.has_discrepancy && !r.discrepancy_resolved_at);
  const notifCount = notifications.length;

  // Dynamic years list from 2026 through current Malaysian year
  const availableYears = useMemo(() => {
    const set = new Set<string>();
    for (let yr = 2026; yr <= currentMytYear; yr++) {
      set.add(String(yr));
    }
    requests.forEach((r) => {
      const y = getMytYearString(r.request_date);
      if (y) set.add(y);
    });
    return Array.from(set).sort((a, b) => Number(b) - Number(a));
  }, [requests, currentMytYear]);

  // Search-filtered requests for the Pengurusan Permohonan grouped accordions
  const searchedRequests = useMemo(() => {
    const q = reqSearch.trim().toLowerCase();
    return requests.filter((r) => {
      if (reqYearFilter !== 'ALL' && getMytYearString(r.request_date) !== reqYearFilter) return false;
      if (!q) return true;
      const idMatch = `#${r.id}`.includes(q) || String(r.id).includes(q);
      const bpsiMatch = (r.bpsi_no || '').toLowerCase().includes(q);
      const nameMatch = (one(r.requester)?.full_name || '').toLowerCase().includes(q);
      const jawatanMatch = (one(r.requester)?.jawatan || '').toLowerCase().includes(q);
      const deptMatch =
        (one(r.departments)?.name || '').toLowerCase().includes(q) ||
        (one(r.departments)?.department_code || '').toLowerCase().includes(q);
      const remarkMatch = (r.remarks || '').toLowerCase().includes(q);
      return idMatch || bpsiMatch || nameMatch || jawatanMatch || deptMatch || remarkMatch;
    });
  }, [requests, reqYearFilter, reqSearch]);

  const groupedPending = useMemo(
    () => searchedRequests.filter((r) => r.status === 'Pending'),
    [searchedRequests]
  );
  const groupedApproved = useMemo(
    () => searchedRequests.filter((r) => r.status === 'Approved'),
    [searchedRequests]
  );
  const groupedReceived = useMemo(
    () => searchedRequests.filter((r) => r.status === 'Received'),
    [searchedRequests]
  );
  const groupedClosedOther = useMemo(
    () => searchedRequests.filter((r) => r.status === 'Rejected' || r.status === 'Cancelled'),
    [searchedRequests]
  );

  // Auto-expand "Menunggu Semakan" when it has pending items
  useEffect(() => {
    setOpenGroups((prev) => ({
      ...prev,
      pending: groupedPending.length > 0,
    }));
  }, [groupedPending.length]);

  const toggleGroup = (key: 'pending' | 'approved' | 'received' | 'closed') => {
    setOpenGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const RequestRow = ({ req, label, primary }: { req: any; label: string; primary?: boolean }) => (
    <div className="flex flex-col gap-3 rounded-2xl border border-[#ede9fe] bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className="truncate font-semibold text-[#5138a1]">{one(req.requester)?.full_name || 'Tidak Diketahui'}</p>
          {req.bpsi_no && (
            <span className="rounded-md border border-[#e9d5ff] bg-[#f5f3ff] px-2 py-0.5 font-mono text-[11px] font-bold text-[#5138a1]">
              {req.bpsi_no}
            </span>
          )}
          {req.has_discrepancy && (
            <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800">
              Perbezaan Penerimaan
            </span>
          )}
        </div>
        <p className="mt-0.5 break-words text-xs text-slate-500">
          #{req.id} · {one(req.departments)?.department_code || one(req.departments)?.name || '-'} ·{' '}
          {fmtDate(req.request_date)}
        </p>
      </div>
      <button
        onClick={() => openRequestDetails(req)}
        className={
          primary
            ? 'w-full shrink-0 rounded-xl bg-[#5138a1] px-5 py-2.5 text-sm font-bold text-white shadow-md transition-colors hover:bg-[#432b85] sm:w-auto'
            : 'w-full shrink-0 rounded-xl border border-[#6d55b8]/60 bg-white px-5 py-2.5 text-sm font-bold text-[#5138a1] transition-colors hover:bg-[#e9d5ff]/20 sm:w-auto'
        }
      >
        {label}
      </button>
    </div>
  );

  const selectMenu = (id: 'DASHBOARD' | 'PERMOHONAN' | 'SETTING') => {
    setActiveMenu(id);
    setSelectedReq(null);
    setMobileMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#f4effc] text-[#1f2937]">
      {/* Full-screen click-outside backdrop to close Notification Box */}
      {notifOpen && (
        <div onClick={() => setNotifOpen(false)} className="fixed inset-0 z-30 bg-transparent" aria-hidden="true" />
      )}

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu navigasi">
          <div
            onClick={() => setMobileMenuOpen(false)}
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-xs"
            aria-hidden="true"
          />
          <div className="fixed inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-4">
              <div className="flex items-center gap-2.5">
                <img
                  src="/logo-mdr.png"
                  alt="Logo Majlis Daerah Raub"
                  className="h-9 w-auto shrink-0 object-contain"
                />
                <span className="text-sm font-bold leading-tight text-[#5138a1]">
                  Sistem Stor Majlis Daerah Raub
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Tutup menu"
                className="rounded-lg p-1.5 text-slate-500 transition hover:bg-slate-100 hover:text-[#5138a1]"
              >
                <IconClose />
              </button>
            </div>

            <nav aria-label="Navigasi mudah alih" className="flex flex-1 flex-col gap-1 p-3">
              {menuItems.map((item) => {
                const isActive = activeMenu === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => selectMenu(item.id)}
                    className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition ${
                      isActive
                        ? 'bg-[#5138a1] text-white shadow-sm'
                        : 'text-slate-700 hover:bg-[#f5f3ff]/70 hover:text-[#5138a1]'
                    }`}
                  >
                    <span className={isActive ? 'text-white' : 'text-[#6d55b8]'}>{item.icon}</span>
                    {item.label}
                  </button>
                );
              })}
            </nav>

            <div className="border-t border-slate-200 p-4">
              <div className="mb-3 flex items-center gap-2.5 rounded-xl bg-slate-50 px-3 py-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#f5f3ff] text-[#5138a1]">
                  <IconUser />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-[#5138a1]">
                    {officerName || 'Pegawai Stor'}
                  </p>
                  <p className="truncate text-[11px] text-slate-500">{userRole}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleLogout}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50/70 px-3 py-2 text-xs font-bold text-rose-600 transition hover:border-rose-300 hover:bg-rose-100 hover:text-rose-700"
              >
                <IconLogout /> Log Keluar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Live Toast Alert when user confirms receipt on mobile */}
      {liveToast && (
        <div
          onClick={() => handleNotificationClick(liveToast)}
          className="fixed bottom-6 right-6 z-50 max-w-md cursor-pointer rounded-2xl border border-[#e9d5ff] bg-[#5138a1] p-4 text-white shadow-2xl transition hover:scale-[1.02]"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#e9d5ff]">
                {liveToast.type === 'discrepancy' ? 'Amaran Perbezaan' : 'Notifikasi Baharu'}
              </p>
              <p className="mt-0.5 text-sm font-bold">{liveToast.title}</p>
              <p className="mt-1 text-xs text-[#f5f3ff]">{liveToast.message}</p>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setLiveToast(null);
              }}
              aria-label="Tutup amaran"
              className="rounded-lg px-2 py-1 text-xs text-[#e9d5ff] hover:bg-white/10 hover:text-white"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* ==================== STICKY TOP NAVIGATION HEADER (FULL-WIDTH 3-ZONE) ==================== */}
      <header className="sticky top-0 z-30 w-full border-b border-[#ede9fe] bg-white/95 shadow-xs backdrop-blur-md">
        <div className="flex h-16 w-full items-center justify-between gap-4 px-4 sm:px-6 lg:grid lg:grid-cols-[1fr_auto_1fr] lg:items-center lg:gap-8 lg:px-10">
          {/* Zone 1 (Far Left): Mobile hamburger + Official MDR Logo (transparent) + System Title */}
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3 lg:justify-self-start">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Buka menu navigasi"
              aria-expanded={mobileMenuOpen}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#5138a1] transition hover:bg-slate-100 lg:hidden"
            >
              <IconMenu />
            </button>
            <button
              type="button"
              onClick={() => selectMenu('DASHBOARD')}
              className="flex min-w-0 items-center gap-2.5 text-left focus:outline-none sm:gap-3"
            >
              <img
                src="/logo-mdr.png"
                alt="Logo Majlis Daerah Raub"
                className="h-9 w-auto shrink-0 object-contain sm:h-10"
              />
              <span className="truncate text-sm font-bold tracking-tight text-[#5138a1] sm:text-base lg:whitespace-nowrap">
                Sistem Stor Majlis Daerah Raub
              </span>
            </button>
          </div>

          {/* Zone 2 (Dead Center): Horizontal Navigation Links */}
          <nav aria-label="Navigasi utama" className="hidden items-center gap-1.5 lg:flex lg:justify-self-center">
            {menuItems.map((item) => {
              const isActive = activeMenu === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={isActive ? 'page' : undefined}
                  onClick={() => selectMenu(item.id)}
                  className={`flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold whitespace-nowrap transition-all ${
                    isActive
                      ? 'bg-[#5138a1] text-white shadow-sm'
                      : 'text-slate-600 hover:bg-[#f5f3ff]/80 hover:text-[#5138a1]'
                  }`}
                >
                  <span className={isActive ? 'text-white' : 'text-[#6d55b8]'}>{item.icon}</span>
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Zone 3 (Far Right): 1. Notification bell, 2. Profile avatar + Officer name (lg+), 3. Log Keluar (lg+) */}
          <div className="relative z-40 flex shrink-0 items-center gap-2.5 sm:gap-3 lg:justify-self-end">
            {/* 1. Notification Bell (always accessible on mobile & desktop) */}
            <button
              type="button"
              onClick={() => setNotifOpen((o) => !o)}
              aria-label="Notifikasi"
              aria-expanded={notifOpen}
              className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-[#5138a1] transition hover:border-[#e9d5ff] hover:bg-slate-50"
            >
              <IconBell />
              {notifCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-rose-500 px-1 text-[11px] font-bold text-white shadow">
                  {notifCount}
                </span>
              )}
            </button>

            {/* Notification Dropdown */}
            {notifOpen && (
              <div className="absolute right-0 top-12 z-40 w-[calc(100vw-2rem)] max-w-sm rounded-2xl border border-[#ede9fe] bg-white p-4 shadow-2xl backdrop-blur-xl sm:w-96">
                <div className="mb-3 flex items-center justify-between border-b border-[#f5f3ff] pb-2.5">
                  <p className="text-sm font-bold text-[#5138a1]">
                    Notifikasi Penerimaan {notifCount > 0 ? `(${notifCount})` : ''}
                  </p>
                  <div className="flex items-center gap-2">
                    {notifCount > 0 && (
                      <button
                        type="button"
                        onClick={clearAllNotifications}
                        className="rounded-lg px-2 py-1 text-xs font-semibold text-rose-600 transition hover:bg-rose-50"
                      >
                        Padam semua
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      aria-label="Tutup notifikasi"
                      className="flex h-7 w-7 items-center justify-center rounded-full bg-[#f5f3ff] text-xs font-bold text-[#5138a1] transition hover:bg-[#e9d5ff]/50"
                    >
                      ✕
                    </button>
                  </div>
                </div>

                <div className="max-h-80 space-y-2 overflow-y-auto pr-0.5">
                  {notifications.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-400">Tiada notifikasi baharu.</p>
                  ) : (
                    notifications.map((n) => (
                      <div
                        key={n.id}
                        onClick={() => handleNotificationClick(n)}
                        className="group relative cursor-pointer rounded-2xl border border-[#e9d5ff] bg-[#e9d5ff]/25 p-3 pr-9 text-left transition hover:bg-[#e9d5ff]/45"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-xs font-bold ${
                              n.type === 'discrepancy' ? 'text-amber-700' : 'text-[#5138a1]'
                            }`}
                          >
                            {n.title}
                          </span>
                          <span className="shrink-0 text-[10px] text-[#6d55b8]">{fmtDate(n.created_at)}</span>
                        </div>
                        <p className="mt-1 text-xs text-slate-600">{n.message}</p>

                        <button
                          type="button"
                          onClick={(e) => handleDeleteNotification(e, n.id)}
                          aria-label="Padam notifikasi"
                          title="Padam notifikasi"
                          className="absolute right-2.5 top-2.5 flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold text-[#6d55b8] transition hover:bg-rose-100 hover:text-rose-600"
                        >
                          ✕
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* 2. Profile Avatar + Officer Name (collapses into mobile drawer on < lg) */}
            <div className="hidden items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/80 px-3 py-1.5 lg:flex">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#5138a1]/10 text-[#5138a1]">
                <IconUser />
              </span>
              <span
                title={officerName || 'Pegawai Stor'}
                className="max-w-[130px] truncate text-xs font-semibold text-[#5138a1] xl:max-w-[180px]"
              >
                {officerName || 'Pegawai Stor'}
              </span>
            </div>

            {/* 3. Log Keluar (collapses into mobile drawer on < lg) */}
            <button
              type="button"
              onClick={handleLogout}
              className="hidden items-center gap-1.5 rounded-xl border border-rose-200 bg-white px-3.5 py-2 text-xs font-bold whitespace-nowrap text-rose-600 transition hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 lg:flex"
            >
              <IconLogout />
              <span>Log Keluar</span>
            </button>
          </div>
        </div>
      </header>

      {/* ==================== MAIN FULL-WIDTH CONTENT ==================== */}
      <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
        {loading ? (
          <div className="flex min-h-[60vh] animate-pulse items-center justify-center font-semibold text-[#6d55b8]">
            Menyegerakkan pangkalan data...
          </div>
        ) : (
          <>
            {loadError && (
              <div className="mb-6 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-medium text-rose-700">
                {loadError}
              </div>
            )}

                {/* ----------------- DASHBOARD ----------------- */}
                {activeMenu === 'DASHBOARD' && (
                  <div>
                    <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-2xl font-bold text-[#5138a1]">Analisis &amp; Prestasi Stor</h2>
                      {reqYearFilter !== 'ALL' && (
                        <span className="rounded-full bg-[#5138a1] px-3 py-1 text-xs font-bold text-white">
                          Ditapis: Tahun {reqYearFilter}
                        </span>
                      )}
                    </div>

                    <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      <div className="rounded-3xl border border-[#e9d5ff]/80 bg-white/90 p-5 shadow-sm">
                        <p className="mb-1 text-sm font-semibold text-[#6d55b8]">Menunggu Semakan</p>
                        <p className="text-3xl font-extrabold text-[#5138a1]">{pending.length}</p>
                      </div>
                      <div className="rounded-3xl border border-[#e9d5ff]/80 bg-white/90 p-5 shadow-sm">
                        <p className="mb-1 text-sm font-semibold text-[#6d55b8]">Diluluskan (Belum Disahkan)</p>
                        <p className="text-3xl font-extrabold text-amber-500">{approved.length}</p>
                      </div>
                      <div className="rounded-3xl border border-[#e9d5ff]/80 bg-white/90 p-5 shadow-sm">
                        <p className="mb-1 text-sm font-semibold text-[#6d55b8]">Selesai (Diterima)</p>
                        <p className="text-3xl font-extrabold text-emerald-600">{received.length}</p>
                      </div>
                      <div className="rounded-3xl border border-rose-200 bg-rose-50/90 p-5 shadow-sm">
                        <p className="mb-1 text-sm font-semibold text-rose-600">Amaran Stok</p>
                        <p className="text-3xl font-extrabold text-rose-600">{lowStockCount}</p>
                      </div>
                    </div>

                    {discrepancyReqs.length > 0 && (
                      <div className="mb-6 rounded-3xl border border-amber-200 bg-amber-50/90 p-5 shadow-sm">
                        <h3 className="mb-2 text-base font-bold text-amber-900">
                          Laporan Perbezaan Penerimaan ({discrepancyReqs.length})
                        </h3>
                        <div className="space-y-2">
                          {discrepancyReqs.slice(0, 3).map((d) => (
                            <div
                              key={d.id}
                              className="flex items-center justify-between rounded-2xl bg-white/90 px-4 py-2.5 text-sm"
                            >
                              <div>
                                <span className="font-bold text-[#5138a1]">
                                  #{d.id} ({one(d.requester)?.full_name})
                                </span>
                                <span className="ml-2 text-slate-600">{d.discrepancy_note}</span>
                              </div>
                              <button
                                onClick={() => {
                                  setActiveMenu('PERMOHONAN');
                                  openRequestDetails(d);
                                }}
                                className="rounded-lg bg-amber-600 px-3 py-1 text-xs font-bold text-white hover:bg-amber-700"
                              >
                                Semak
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="mb-6">
                      <DashboardCharts refreshKey={requests.length} />
                    </div>

                    <div className="rounded-3xl border border-[#e9d5ff]/80 bg-white/85 p-6 shadow-sm">
                      <h3 className="mb-4 text-lg font-bold text-[#5138a1]">Item Perlu Perhatian</h3>
                      {lowStock.length === 0 ? (
                        <p className="text-sm text-slate-400">Semua baki stok mencukupi.</p>
                      ) : (
                        <ul className="divide-y divide-[#f5f3ff]">
                          {lowStock.map((i) => (
                            <li key={i.id} className="flex items-center justify-between py-3">
                              <div>
                                <p className="text-sm font-semibold text-[#5138a1]">{i.name}</p>
                                <p className="text-xs text-[#6d55b8]">
                                  {i.item_code} · minimum {i.minimum_stock}
                                </p>
                              </div>
                              <span
                                className={`rounded-lg px-3 py-1 text-sm font-bold ${
                                  i.current_stock === 0 ? 'bg-rose-100 text-rose-700' : 'bg-amber-100 text-amber-700'
                                }`}
                              >
                                {i.current_stock === 0 ? 'Habis' : `${i.current_stock} ${i.unit}`}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                )}

                {/* ----------------- PERMOHONAN (KUMPULAN STATUS) ----------------- */}
                {activeMenu === 'PERMOHONAN' && (
                  <div>
                    {selectedReq ? (
                      <div>
                        <button
                          onClick={backToList}
                          className="mb-6 flex items-center gap-2 text-sm font-semibold text-[#6d55b8] transition-colors hover:text-[#5138a1]"
                        >
                          &larr; Kembali ke senarai permohonan
                        </button>

                        <div className="mb-6 grid grid-cols-1 gap-4 rounded-2xl border border-[#ede9fe] bg-white p-5 shadow-sm sm:grid-cols-2 lg:grid-cols-4 sm:p-6">
                          <div>
                            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[#6d55b8]">No. Rujukan</p>
                            <p className="text-lg font-extrabold text-[#5138a1]">#{selectedReq.id}</p>
                            {selectedReq.bpsi_no && (
                              <p className="mt-0.5 font-mono text-xs font-bold text-[#6d55b8]">
                                {selectedReq.bpsi_no}
                              </p>
                            )}
                          </div>
                          <div>
                            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[#6d55b8]">Pemohon</p>
                            <p className="text-base font-bold text-[#5138a1]">{one(selectedReq.requester)?.full_name}</p>
                            <p className="text-xs text-slate-500">{one(selectedReq.requester)?.jawatan}</p>
                          </div>
                          <div>
                            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[#6d55b8]">Jabatan</p>
                            <p className="text-sm font-medium text-slate-700">{one(selectedReq.departments)?.name}</p>
                          </div>
                          <div>
                            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[#6d55b8]">Tarikh Mohon</p>
                            <p className="text-sm font-medium text-slate-700">{fmtDateTime(selectedReq.request_date)}</p>
                          </div>
                          {selectedReq.approved_at && (
                            <div>
                              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[#6d55b8]">Tarikh Lulus</p>
                              <p className="text-sm font-medium text-[#5138a1]">{fmtDateTime(selectedReq.approved_at)}</p>
                            </div>
                          )}
                          {selectedReq.received_at && (
                            <div>
                              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[#6d55b8]">Tarikh Terima</p>
                              <p className="text-sm font-medium text-emerald-700">{fmtDateTime(selectedReq.received_at)}</p>
                            </div>
                          )}
                          <div>
                            <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[#6d55b8]">Status</p>
                            <span
                              className={`inline-block rounded-lg border px-3 py-1 text-xs font-bold ${
                                STATUS_BADGE_STYLE[selectedReq.status] ?? 'bg-[#f5f3ff] text-slate-700'
                              }`}
                            >
                              {STATUS_LABEL[selectedReq.status] ?? selectedReq.status}
                            </span>
                          </div>
                          {selectedReq.remarks && (
                            <div className="col-span-full border-t border-[#f5f3ff] pt-3">
                              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-[#6d55b8]">Catatan Pemohon</p>
                              <p className="text-sm text-slate-700">{selectedReq.remarks}</p>
                            </div>
                          )}
                          {selectedReq.has_discrepancy && selectedReq.discrepancy_note && (
                            <div className="col-span-full rounded-2xl border border-amber-200 bg-amber-50 p-3">
                              <p className="mb-1 text-xs font-bold uppercase tracking-wide text-amber-700">
                                Catatan Perbezaan Penerimaan
                              </p>
                              <p className="text-sm text-amber-900">{selectedReq.discrepancy_note}</p>
                            </div>
                          )}
                          {selectedReq.has_discrepancy && !selectedReq.discrepancy_resolved_at && (
                            <div className="col-span-full">
                              <ResolveDiscrepancy
                                requestId={selectedReq.id}
                                onDone={(action) => {
                                  setSelectedReq({
                                    ...selectedReq,
                                    discrepancy_resolved_at: new Date().toISOString(),
                                    discrepancy_resolution: action,
                                  });
                                  fetchData();
                                }}
                              />
                            </div>
                          )}
                          {selectedReq.has_discrepancy && selectedReq.discrepancy_resolved_at && (
                            <p className="col-span-full rounded-2xl bg-emerald-50 p-3 text-sm font-medium text-emerald-800">
                              Perbezaan telah diselesaikan (
                              {selectedReq.discrepancy_resolution === 'RETURN_TO_STOCK' ? 'dipulangkan ke stok' : 'hilang / rosak'}
                              ).
                            </p>
                          )}
                        </div>

                        {itemsError && (
                          <div className="mb-4 rounded-2xl bg-rose-50 p-4 text-sm font-medium text-rose-700">{itemsError}</div>
                        )}

                        {loadingItems ? (
                          <p className="animate-pulse py-10 text-center font-semibold text-[#6d55b8]">
                            Memuatkan butiran permohonan...
                          </p>
                        ) : (
                          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_320px]">
                            <ApprovalClient
                              key={selectedReq.id}
                              requestId={selectedReq.id}
                              status={selectedReq.status}
                              initialItems={reqItems}
                              onDone={backToList}
                            />
                          </div>
                        )}
                      </div>
                    ) : (
                      <>
                        <div className="mb-6 flex flex-col gap-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                          <div>
                            <h2 className="text-2xl font-bold text-[#5138a1]">Pengurusan Permohonan</h2>
                            <p className="text-xs text-slate-600">
                              Senarai permohonan stok mengikut kumpulan status kelulusan dan pengesahan penerimaan.
                            </p>
                          </div>

                          <div className="flex w-full flex-col gap-2.5 sm:w-auto sm:flex-row sm:items-center">
                            {/* Compact Search Bar */}
                            <div className="relative w-full sm:w-72">
                              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2">
                                <IconSearch />
                              </span>
                              <input
                                type="search"
                                value={reqSearch}
                                onChange={(e) => setReqSearch(e.target.value)}
                                placeholder="Cari ID, No. BPSI, pemohon, jabatan..."
                                aria-label="Cari permohonan"
                                className="w-full rounded-2xl border border-[#e9d5ff] bg-white py-2 pl-9 pr-3.5 text-xs font-medium text-[#5138a1] shadow-xs outline-none transition focus:border-[#6d55b8] focus:ring-2 focus:ring-[#e9d5ff]/40"
                              />
                            </div>

                            {/* Multi-year selector */}
                            <select
                              value={reqYearFilter}
                              onChange={(e) => setReqYearFilter(e.target.value)}
                              aria-label="Tapis mengikut tahun"
                              className="w-full rounded-2xl border border-[#6d55b8] bg-white px-3.5 py-2 text-xs font-bold text-[#5138a1] shadow-xs focus:outline-none focus:ring-2 focus:ring-[#e9d5ff]/40 sm:w-auto"
                            >
                              <option value="ALL">Tahun: Semua</option>
                              {availableYears.map((yr) => (
                                <option key={yr} value={yr}>
                                  Tahun {yr}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        <div className="space-y-4">
                          {/* 1. Menunggu Semakan (auto-expanded when pending items exist) */}
                          <div className="rounded-3xl border border-[#e9d5ff]/80 bg-white/95 p-4 shadow-sm">
                            <button
                              type="button"
                              aria-expanded={openGroups.pending}
                              onClick={() => toggleGroup('pending')}
                              className="flex w-full items-center text-left font-bold text-[#5138a1] outline-none"
                            >
                              <IconChevron open={openGroups.pending} />
                              <span className="mr-3 text-[17px]">Menunggu Semakan</span>
                              <span className="rounded-lg bg-rose-100 px-2.5 py-0.5 text-sm font-bold text-rose-700">
                                {groupedPending.length}
                              </span>
                            </button>
                            {openGroups.pending && (
                              <div className="mt-4 space-y-3 pl-2">
                                {[...groupedPending].reverse().map((req) => (
                                  <RequestRow key={req.id} req={req} label="Semak" primary />
                                ))}
                                {groupedPending.length === 0 && (
                                  <p className="ml-7 py-2 text-sm italic text-slate-500">
                                    {reqSearch.trim()
                                      ? 'Tiada permohonan menunggu semakan yang sepadan dengan carian.'
                                      : 'Tiada permohonan baru menunggu kelulusan.'}
                                  </p>
                                )}
                              </div>
                            )}
                          </div>

                          {/* 2. Telah Diluluskan (Belum Disahkan Penerimaan) */}
                          <div className="rounded-3xl border border-[#e9d5ff]/80 bg-white/95 p-4 shadow-sm">
                            <button
                              type="button"
                              aria-expanded={openGroups.approved}
                              onClick={() => toggleGroup('approved')}
                              className="flex w-full items-center text-left font-bold text-[#5138a1] outline-none"
                            >
                              <IconChevron open={openGroups.approved} />
                              <span className="mr-3 text-[17px]">Telah Diluluskan (Belum Disahkan Penerimaan)</span>
                              <span className="rounded-lg bg-amber-100 px-2.5 py-0.5 text-sm font-bold text-amber-700">
                                {groupedApproved.length}
                              </span>
                            </button>
                            {openGroups.approved && (
                              <div className="mt-4 space-y-3 pl-2">
                                {groupedApproved.map((req) => (
                                  <RequestRow key={req.id} req={req} label="Lihat" />
                                ))}
                                {groupedApproved.length === 0 && (
                                  <p className="ml-7 py-2 text-sm italic text-slate-500">
                                    {reqSearch.trim()
                                      ? 'Tiada permohonan diluluskan yang sepadan dengan carian.'
                                      : 'Tiada permohonan menunggu pengesahan penerimaan.'}
                                  </p>
                                )}
                              </div>
                            )}
                          </div>

                          {/* 3. Selesai (Telah Diterima) */}
                          <div className="rounded-3xl border border-[#e9d5ff]/80 bg-white/95 p-4 shadow-sm">
                            <button
                              type="button"
                              aria-expanded={openGroups.received}
                              onClick={() => toggleGroup('received')}
                              className="flex w-full items-center text-left font-bold text-[#5138a1] outline-none"
                            >
                              <IconChevron open={openGroups.received} />
                              <span className="mr-3 text-[17px]">Selesai (Telah Diterima)</span>
                              <span className="rounded-lg bg-emerald-100 px-2.5 py-0.5 text-sm font-bold text-emerald-700">
                                {groupedReceived.length}
                              </span>
                            </button>
                            {openGroups.received && (
                              <div className="mt-4 space-y-3 pl-2">
                                {groupedReceived.map((req) => (
                                  <RequestRow key={req.id} req={req} label="Lihat" />
                                ))}
                                {groupedReceived.length === 0 && (
                                  <p className="ml-7 py-2 text-sm italic text-slate-500">
                                    {reqSearch.trim()
                                      ? 'Tiada permohonan selesai yang sepadan dengan carian.'
                                      : 'Belum ada permohonan selesai.'}
                                  </p>
                                )}
                              </div>
                            )}
                          </div>

                          {/* 4. Ditolak / Dibatalkan */}
                          <div className="rounded-3xl border border-[#e9d5ff]/80 bg-white/95 p-4 shadow-sm">
                            <button
                              type="button"
                              aria-expanded={openGroups.closed}
                              onClick={() => toggleGroup('closed')}
                              className="flex w-full items-center text-left font-bold text-[#5138a1] outline-none"
                            >
                              <IconChevron open={openGroups.closed} />
                              <span className="mr-3 text-[17px]">Ditolak / Dibatalkan</span>
                              <span className="rounded-lg bg-[#f5f3ff] px-2.5 py-0.5 text-sm font-bold text-[#5138a1]">
                                {groupedClosedOther.length}
                              </span>
                            </button>
                            {openGroups.closed && (
                              <div className="mt-4 space-y-3 pl-2">
                                {groupedClosedOther.map((req) => (
                                  <RequestRow key={req.id} req={req} label="Lihat" />
                                ))}
                                {groupedClosedOther.length === 0 && (
                                  <p className="ml-7 py-2 text-sm italic text-slate-500">
                                    {reqSearch.trim()
                                      ? 'Tiada rekod ditolak/dibatalkan yang sepadan dengan carian.'
                                      : 'Tiada rekod.'}
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* ----------------- SETTING (PROFILE & HANDOVER) ----------------- */}
                {activeMenu === 'SETTING' && (
                  <div>
                    <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
                      <div>
                        <h2 className="text-2xl font-bold text-[#5138a1]">Tetapan Sistem &amp; Pegawai Stor</h2>
                        <p className="text-xs text-slate-600">
                          Urus profil pegawai pelulus, tandatangan rasmi KEW.PS-8, dan serah tugas.
                        </p>
                      </div>

                      {/* Sub-navigation Tabs */}
                      <div className="flex flex-wrap gap-1.5 rounded-2xl border border-[#e9d5ff] bg-white/90 p-1.5 shadow-sm">
                        <button
                          type="button"
                          onClick={() => setSettingTab('PROFILE')}
                          className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                            settingTab === 'PROFILE'
                              ? 'bg-[#5138a1] text-white shadow'
                              : 'text-[#5138a1] hover:bg-[#e9d5ff]/25'
                          }`}
                        >
                          Profil Pegawai &amp; Tandatangan
                        </button>
                        <button
                          type="button"
                          onClick={() => setSettingTab('HANDOVER')}
                          className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                            settingTab === 'HANDOVER'
                              ? 'bg-[#5138a1] text-white shadow'
                              : 'text-[#5138a1] hover:bg-[#e9d5ff]/25'
                          }`}
                        >
                          Serah Tugas Pegawai
                        </button>
                      </div>
                    </div>

                    {/* SUB-TAB 1: PROFILE & SIGNATURE */}
                    {settingTab === 'PROFILE' && (
                      <form
                        onSubmit={handleSaveProfile}
                        className="rounded-2xl border border-[#ede9fe] bg-white p-6 shadow-sm"
                      >
                        <h3 className="mb-4 text-lg font-bold text-[#5138a1]">Maklumat Profil Pegawai Pelulus</h3>

                        {profileMsg && (
                          <div
                            className={`mb-5 rounded-2xl p-3.5 text-xs font-bold ${
                              profileMsg.type === 'ok'
                                ? 'border border-[#6d55b8] bg-[#e9d5ff]/30 text-[#5138a1]'
                                : 'border border-rose-200 bg-rose-50 text-rose-700'
                            }`}
                          >
                            {profileMsg.text}
                          </div>
                        )}

                        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-xs font-bold uppercase text-[#6d55b8]">
                              Nama Penuh Pegawai *
                            </label>
                            <input
                              type="text"
                              required
                              value={profileForm.full_name}
                              onChange={(e) => setProfileForm({ ...profileForm, full_name: e.target.value })}
                              className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-[#5138a1] outline-none focus:border-[#6d55b8]"
                            />
                          </div>

                          <div>
                            <label className="mb-1 block text-xs font-bold uppercase text-[#6d55b8]">
                              No. Pekerja / No. Kad Pengenalan
                            </label>
                            <input
                              type="text"
                              placeholder="Contoh: MDR-1042"
                              value={profileForm.staff_no}
                              onChange={(e) => setProfileForm({ ...profileForm, staff_no: e.target.value })}
                              className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-[#5138a1] outline-none focus:border-[#6d55b8]"
                            />
                          </div>

                          <div>
                            <label className="mb-1 block text-xs font-bold uppercase text-[#6d55b8]">
                              Jawatan &amp; Gred
                            </label>
                            <input
                              type="text"
                              placeholder="Contoh: Penolong Pegawai Tadbir N29"
                              value={profileForm.jawatan}
                              onChange={(e) => setProfileForm({ ...profileForm, jawatan: e.target.value })}
                              className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-[#5138a1] outline-none focus:border-[#6d55b8]"
                            />
                          </div>

                          <div>
                            <label className="mb-1 block text-xs font-bold uppercase text-[#6d55b8]">No. Telefon</label>
                            <input
                              type="text"
                              placeholder="Contoh: 019-9876543"
                              value={profileForm.phone}
                              onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
                              className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-[#5138a1] outline-none focus:border-[#6d55b8]"
                            />
                          </div>

                          <div>
                            <label className="mb-1 block text-xs font-bold uppercase text-[#6d55b8]">Jabatan / Unit</label>
                            <select
                              value={profileForm.department_id}
                              onChange={(e) => setProfileForm({ ...profileForm, department_id: e.target.value })}
                              className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-[#5138a1] outline-none focus:border-[#6d55b8]"
                            >
                              <option value="">-- Pilih Jabatan --</option>
                              {departments.map((d) => (
                                <option key={d.id} value={d.id}>
                                  {d.department_code ? `${d.department_code} - ${d.name}` : d.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div>
                            <label className="mb-1 block text-xs font-bold uppercase text-[#6d55b8]">
                              E-mel Akaun Sistem (Tetap)
                            </label>
                            <input
                              type="email"
                              disabled
                              value={officerEmail}
                              className="w-full cursor-not-allowed rounded-xl border border-[#e9d5ff] bg-[#f5f3ff] px-4 py-2.5 text-sm text-slate-500"
                            />
                          </div>

                          <div className="md:col-span-2">
                            <label className="mb-1 block text-xs font-bold uppercase text-[#6d55b8]">
                              E-mel Notifikasi (Peribadi / Rasmi)
                            </label>
                            <input
                              type="email"
                              placeholder="Contoh: pegawai@gmail.com atau nama@mdr.gov.my"
                              value={profileForm.notification_email}
                              onChange={(e) =>
                                setProfileForm({ ...profileForm, notification_email: e.target.value })
                              }
                              className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-[#5138a1] outline-none focus:border-[#6d55b8]"
                            />
                            <p className="mt-1 text-[11px] text-slate-500">
                              Digunakan untuk penghantaran notifikasi e-mel automatik. Jika dikosongkan, sistem akan menggunakan e-mel akaun sekiranya sah.
                            </p>
                          </div>
                        </div>

                        <div className="mt-6 border-t border-[#f5f3ff] pt-5">
                          <SignaturePad
                            value={profileForm.signature_data}
                            onChange={(sig) => setProfileForm({ ...profileForm, signature_data: sig })}
                            label="Tandatangan Rasmi Pegawai (Dipaparkan Pada Borang KEW.PS-8)"
                          />
                        </div>

                        <div className="mt-6 flex justify-end">
                          <button
                            type="submit"
                            disabled={savingProfile}
                            className="rounded-2xl bg-[#5138a1] px-6 py-3 text-sm font-bold text-white shadow-lg transition hover:bg-[#432b85] disabled:opacity-50"
                          >
                            {savingProfile ? 'Menyimpan...' : 'Simpan Profil & Tandatangan'}
                          </button>
                        </div>
                      </form>
                    )}

                    {/* SUB-TAB 2: OFFICER HANDOVER (KEW.PS-8) */}
                    {settingTab === 'HANDOVER' && (
                      <div className="space-y-6">
                        {/* Outgoing Officer Summary Card */}
                        <div className="rounded-3xl border border-amber-200 bg-amber-50/90 p-5 shadow-sm">
                          <div className="flex flex-wrap items-center justify-between gap-4">
                            <div>
                              <span className="rounded-lg bg-amber-200/80 px-2.5 py-1 text-[11px] font-extrabold uppercase text-amber-900">
                                Pegawai Semasa (Menyerahkan Tugas)
                              </span>
                              <h3 className="mt-2 text-lg font-bold text-[#5138a1]">{profileForm.full_name}</h3>
                              <p className="text-xs text-slate-600">
                                {profileForm.jawatan || 'Tiada Jawatan'}
                                {profileForm.staff_no ? ` · No. Staf: ${profileForm.staff_no}` : ''}
                              </p>
                            </div>
                            {profileForm.signature_data && (
                              <div className="rounded-2xl border border-amber-200 bg-white px-4 py-2 text-center">
                                <p className="mb-1 text-[10px] font-bold uppercase text-slate-400">Tandatangan Semasa</p>
                                <img
                                  src={profileForm.signature_data}
                                  alt="Tandatangan Pegawai Semasa"
                                  className="h-12 object-contain"
                                />
                              </div>
                            )}
                          </div>
                          <p className="mt-3 text-xs leading-relaxed text-amber-900">
                            Serah Tugas menukar nama, jawatan dan tandatangan pada akaun ini kepada pegawai baharu. Hanya
                            permohonan yang <strong>diluluskan selepas serah tugas</strong> akan memaparkan pegawai baharu pada
                            borang <strong>KEW.PS-8</strong>; borang yang telah diluluskan kekal dengan pegawai asal. Sejarah
                            direkodkan dalam Log Aktiviti. Kata laluan akaun tidak berubah, jadi sila tukarkannya selepas ini.
                          </p>
                        </div>

                        {/* Incoming Officer Form */}
                        <form
                          onSubmit={handleOfficerHandover}
                          className="rounded-2xl border border-[#ede9fe] bg-white p-6 shadow-sm"
                        >
                          <h3 className="mb-4 text-lg font-bold text-[#5138a1]">
                            Maklumat Pegawai Baharu (Penerima Tugas KEW.PS-8)
                          </h3>

                          {handoverMsg && (
                            <div
                              className={`mb-5 rounded-2xl p-3.5 text-xs font-bold ${
                                handoverMsg.type === 'ok'
                                  ? 'border border-[#6d55b8] bg-[#e9d5ff]/30 text-[#5138a1]'
                                  : 'border border-rose-200 bg-rose-50 text-rose-700'
                              }`}
                            >
                              {handoverMsg.text}
                            </div>
                          )}

                          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                            <div>
                              <label className="mb-1 block text-xs font-bold uppercase text-[#6d55b8]">
                                Nama Penuh Pegawai Baharu *
                              </label>
                              <input
                                type="text"
                                required
                                placeholder="Masukkan nama penuh pegawai pengganti"
                                value={handoverForm.new_full_name}
                                onChange={(e) => setHandoverForm({ ...handoverForm, new_full_name: e.target.value })}
                                className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-[#5138a1] outline-none focus:border-[#6d55b8]"
                              />
                            </div>

                            <div>
                              <label className="mb-1 block text-xs font-bold uppercase text-[#6d55b8]">
                                Jawatan &amp; Gred Pegawai Baharu *
                              </label>
                              <input
                                type="text"
                                required
                                placeholder="Contoh: Penolong Pegawai Tadbir N29"
                                value={handoverForm.new_jawatan}
                                onChange={(e) => setHandoverForm({ ...handoverForm, new_jawatan: e.target.value })}
                                className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-[#5138a1] outline-none focus:border-[#6d55b8]"
                              />
                            </div>

                            <div>
                              <label className="mb-1 block text-xs font-bold uppercase text-[#6d55b8]">
                                No. Pekerja / No. K/P Baharu
                              </label>
                              <input
                                type="text"
                                placeholder="Contoh: MDR-1088"
                                value={handoverForm.new_staff_no}
                                onChange={(e) => setHandoverForm({ ...handoverForm, new_staff_no: e.target.value })}
                                className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-[#5138a1] outline-none focus:border-[#6d55b8]"
                              />
                            </div>

                            <div>
                              <label className="mb-1 block text-xs font-bold uppercase text-[#6d55b8]">
                                No. Telefon Pegawai Baharu
                              </label>
                              <input
                                type="text"
                                placeholder="Contoh: 013-4567890"
                                value={handoverForm.new_phone}
                                onChange={(e) => setHandoverForm({ ...handoverForm, new_phone: e.target.value })}
                                className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-[#5138a1] outline-none focus:border-[#6d55b8]"
                              />
                            </div>

                            <div className="md:col-span-2">
                              <label className="mb-1 block text-xs font-bold uppercase text-[#6d55b8]">
                                Catatan / Rujukan Memo Serah Tugas
                              </label>
                              <input
                                type="text"
                                placeholder={`Contoh: Pertukaran penempatan pegawai stor berkuat kuasa 20 Nov ${currentMytYear}`}
                                value={handoverForm.handover_note}
                                onChange={(e) => setHandoverForm({ ...handoverForm, handover_note: e.target.value })}
                                className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-[#5138a1] outline-none focus:border-[#6d55b8]"
                              />
                            </div>
                          </div>

                          <div className="mt-6 border-t border-[#f5f3ff] pt-5">
                            <SignaturePad
                              value={handoverForm.new_signature_data}
                              onChange={(sig) => setHandoverForm({ ...handoverForm, new_signature_data: sig })}
                              label="Tandatangan Digital Pegawai Baharu (Wajib Untuk Borang KEW.PS-8) *"
                            />
                          </div>

                          <div className="mt-6 flex justify-end">
                            <button
                              type="submit"
                              disabled={savingHandover}
                              className="rounded-2xl bg-amber-600 px-6 py-3 text-sm font-bold text-white shadow-lg transition hover:bg-amber-700 disabled:opacity-50"
                            >
                              {savingHandover
                                ? 'Memproses Serah Tugas...'
                                : 'Sahkan Serah Tugas & Kemaskini Borang KEW.PS-8'}
                            </button>
                          </div>
                        </form>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
      </main>
    </div>
  );
}