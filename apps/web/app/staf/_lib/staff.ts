// Shared types, labels, avatars and helpers for the web Staff portal (/staf),
// mirroring apps/mobile 1:1.

export type StaffProfile = {
  id: string;
  full_name: string | null;
  jawatan: string | null;
  role: string | null;
  is_active: boolean | null;
  department_id: number | null;
  staff_no: string | null;
  phone: string | null;
  signature_data: string | null;
  avatar: string | null;
};

export const PROFILE_COLUMNS =
  'id, full_name, jawatan, role, is_active, department_id, staff_no, phone, signature_data, avatar';

export type CategoryOpt = {
  id: number;
  name: string;
};

export type SubcategoryOpt = {
  id: number;
  category_id: number;
  name: string;
};

export type CatalogItem = {
  id: number;
  item_code: string | null;
  name: string;
  unit: string | null;
  current_stock: number;
  image_url?: string | null;
  category_id?: number | null;
  subcategory_id?: number | null;
  search_keywords?: string | null;
};

export type ModelLabel = 'Model Lama' | 'Model Baru';

export type CartLine = {
  item_id: number;
  item_code: string | null;
  name: string;
  unit: string | null;
  current_stock: number;
  qty: number;
  note: string;
  model_label?: ModelLabel;
  model_stock?: number;
};

export function cartLineKey(itemId: number, modelLabel?: ModelLabel): string {
  return `${itemId}::${modelLabel ?? 'Model Lama'}`;
}

export type RequestLine = {
  id: number;
  item_id: number;
  model_label?: ModelLabel | null;
  qty_requested: number | null;
  qty_approved: number | null;
  qty_received: number | null;
  note_requester: string | null;
  note_officer: string | null;
  note_receipt: string | null;
  items: { name: string | null; unit: string | null; item_code: string | null } | null;
};

export type StaffRequest = {
  id: number;
  status: string;
  bpsi_no: string | null;
  remarks: string | null;
  request_date: string;
  approved_at: string | null;
  received_at: string | null;
  has_discrepancy: boolean | null;
  discrepancy_note: string | null;
  reject_reason: string | null;
  request_items: RequestLine[];
};

export const REQUEST_COLUMNS = `
  id, status, bpsi_no, remarks, request_date, approved_at, received_at,
  has_discrepancy, discrepancy_note, reject_reason,
  request_items (
    id, item_id, model_label, qty_requested, qty_approved, qty_received,
    note_requester, note_officer, note_receipt,
    items (name, unit, item_code)
  )
`;

export const AVATARS = [
  { id: 'default', color: '#f3f4f6', icon: 'user' as const, iconColor: '#9ca3af' },
  { id: 'av1', color: '#fee2e2', icon: 'smile' as const, iconColor: '#ef4444' },
  { id: 'av2', color: '#dcfce3', icon: 'coffee' as const, iconColor: '#22c55e' },
  { id: 'av3', color: '#e0e7ff', icon: 'star' as const, iconColor: '#6366f1' },
  { id: 'av4', color: '#fef3c7', icon: 'sun' as const, iconColor: '#f59e0b' },
  { id: 'av5', color: '#fce7f3', icon: 'heart' as const, iconColor: '#ec4899' },
];

export const FALLBACK_DEPARTMENTS = [
  { id: 1, name: 'UNIT PERHUBUNGAN AWAM DAN PEMBANGUNAN MASYARAKAT', short: 'UPA' },
  { id: 2, name: 'UNIT UNDANG-UNDANG', short: 'UU' },
  { id: 3, name: 'UNIT PUSAT SETEMPAT', short: 'OSC' },
  { id: 4, name: 'UNIT AUDIT DALAMAN', short: 'UAD' },
  { id: 5, name: 'JABATAN KHIDMAT PENGURUSAN', short: 'JKP' },
  { id: 6, name: 'BAHAGIAN TEKNOLOGI MAKLUMAT', short: 'BTM' },
  { id: 7, name: 'BAHAGIAN PENGUATKUASAAN DAN KESELAMATAN', short: 'BP' },
  { id: 8, name: 'JABATAN PERBENDAHARAAN', short: 'JP' },
  { id: 9, name: 'JABATAN PENILAIAN DAN PENGURUSAN HARTA', short: 'JPPH' },
  { id: 10, name: 'JABATAN PERANCANGAN BANDAR DAN LANDSKAP', short: 'JPBL' },
  { id: 11, name: 'BAHAGIAN LANDSKAP', short: 'BL' },
  { id: 12, name: 'JABATAN KEJURUTERAAN DAN KAWALAN BANGUNAN', short: 'JKB' },
  { id: 13, name: 'JABATAN KESIHATAN AWAM DAN PERKHIDMATAN PERBANDARAN', short: 'JKAPP' },
  { id: 14, name: 'CAWANGAN BUKIT FRASER', short: 'BF' },
  { id: 15, name: 'TEMPAT LETAK KERETA', short: 'TLK' },
  { id: 16, name: 'MAINCOM SERVICES', short: 'MAINCOM SERVICES' },
];

export function one<T>(v: T | T[] | null | undefined): T | null {
  if (Array.isArray(v)) return v[0] ?? null;
  return v ?? null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function normaliseRequests(rows: any[] | null | undefined): StaffRequest[] {
  return (rows ?? []).map((r) => ({
    ...r,
    request_items: (r.request_items ?? [])
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((ri: any) => ({ ...ri, items: one(ri.items) }))
      .sort((a: RequestLine, b: RequestLine) => a.id - b.id),
  }));
}

export function getStatusColor(status: string): string {
  switch (status) {
    case 'Approved':
      return '#16a34a';
    case 'Rejected':
      return '#ef4444';
    case 'Cancelled':
      return '#6b7280';
    case 'Received':
      return '#2563eb';
    default:
      return '#f59e0b';
  }
}

export function getStatusText(status: string): string {
  switch (status) {
    case 'Approved':
      return 'Diluluskan · Sedia Diambil';
    case 'Rejected':
      return 'Ditolak';
    case 'Cancelled':
      return 'Dibatalkan';
    case 'Received':
      return 'Telah Diterima';
    default:
      return 'Dalam Proses';
  }
}

export const STATUS_TEXT: Record<string, string> = {
  Pending: 'Dalam Proses',
  Approved: 'Diluluskan · Sedia Diambil',
  Received: 'Telah Diterima',
  Rejected: 'Ditolak',
  Cancelled: 'Dibatalkan',
};

export const STATUS_STYLE: Record<string, string> = {
  Pending: 'bg-amber-100 text-amber-900 border-amber-300',
  Approved: 'bg-green-100 text-green-900 border-green-400',
  Received: 'bg-blue-100 text-blue-900 border-blue-300',
  Rejected: 'bg-red-100 text-red-900 border-red-300',
  Cancelled: 'bg-gray-200 text-gray-800 border-gray-300',
};

export function hasSignature(p: Pick<StaffProfile, 'signature_data'> | null | undefined): boolean {
  return !!p?.signature_data && p.signature_data.trim().length > 0;
}

export function getProfileGuardrail(p: StaffProfile | null | undefined) {
  const missingJawatan = !p?.jawatan || p.jawatan.trim().length === 0;
  const missingDept = !p?.department_id;
  const missingSignature = !hasSignature(p);
  const missingFields: string[] = [];
  if (missingJawatan) missingFields.push('Jawatan');
  if (missingDept) missingFields.push('Jabatan');
  if (missingSignature) missingFields.push('Tandatangan Digital');
  const isIncomplete = missingFields.length > 0;
  return {
    missingJawatan,
    missingDept,
    missingSignature,
    missingFields,
    isIncomplete,
    needsAttention: isIncomplete,
  };
}

export function signatureSrc(sig: string): string {
  return sig.startsWith('data:image') ? sig : `data:image/png;base64,${sig}`;
}

export function formatMobileDate(iso: string | null | undefined): { date: string; time: string } {
  if (!iso) return { date: '-', time: '' };
  const d = new Date(iso);
  return {
    date: d.toLocaleDateString('ms-MY', {
      timeZone: 'Asia/Kuala_Lumpur',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }),
    time: d.toLocaleTimeString('ms-MY', {
      timeZone: 'Asia/Kuala_Lumpur',
      hour: '2-digit',
      minute: '2-digit',
    }),
  };
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  return d.toLocaleString('ms-MY', {
    timeZone: 'Asia/Kuala_Lumpur',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function normRole(role: string | null | undefined): string {
  return (role ?? '').trim().toLowerCase();
}
