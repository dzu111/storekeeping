'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '../../../lib/supabase/client';
import { fetchAllPaged, invalidateAdminLookupCache } from '../_lib/adminLookupCache';
import { invalidateStockSummariesCache } from '../_hooks/useStockSummaries';
import SignaturePad from '../../staf/_components/SignaturePad';

type SettingsTab = 'PROFILE' | 'LOGS' | 'CLOSING' | 'SEQUENCES' | 'MASTER_DATA';
type MasterDataTab = 'DEPARTMENTS' | 'CATEGORIES' | 'CABINETS';

type ActivityLogRow = {
  id: number;
  actor_name: string | null;
  action_type: string | null;
  description: string | null;
  created_at: string | null;
};

type ClosingSummary = {
  year: number;
  itemCount: number;
  totalQty: number;
  totalValue: number;
  closedAt: string | null;
};

type SequenceRow = {
  prefix: string;
  seq_year: number;
  last_number: number;
};

const LOGS_PER_PAGE = 20;

function getCurrentMytYear(): number {
  return Number(
    new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).slice(0, 4)
  );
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

export default function AdminSettingsPanel({ adminId }: { adminId: string }) {
  const currentYear = getCurrentMytYear();
  const [subTab, setSubTab] = useState<SettingsTab>('PROFILE');

  // 1. Admin Profile & Notification Email
  const [accountEmail, setAccountEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [jawatan, setJawatan] = useState('');
  const [notificationEmail, setNotificationEmail] = useState('');
  const [signatureData, setSignatureData] = useState('');
  const [loadingProfile, setLoadingProfile] = useState(true);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // 2. Activity Logs
  const [logs, setLogs] = useState<ActivityLogRow[]>([]);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [logSearch, setLogSearch] = useState('');
  const [logTypeFilter, setLogTypeFilter] = useState<string>('ALL');
  const [logPage, setLogPage] = useState(1);

  // 3. Annual Closing
  const [closingsByYear, setClosingsByYear] = useState<ClosingSummary[]>([]);
  const [loadingClosings, setLoadingClosings] = useState(false);
  const [closingYearRunning, setClosingYearRunning] = useState<number | null>(null);
  const [closingMsg, setClosingMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // 4. Yearly Sequences (No. BPSI)
  const [sequences, setSequences] = useState<SequenceRow[]>([]);
  const [loadingSeq, setLoadingSeq] = useState(false);
  const [seqEdits, setSeqEdits] = useState<Record<string, string>>({});
  const [savingSeqKey, setSavingSeqKey] = useState<string | null>(null);
  const [seqMsg, setSeqMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // 5. Master Data (Departments, Categories, Cabinets)
  const [masterTab, setMasterTab] = useState<MasterDataTab>('DEPARTMENTS');
  const [departments, setDepartments] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [cabinets, setCabinets] = useState<any[]>([]);
  const [loadingMaster, setLoadingMaster] = useState(false);
  const [masterMsg, setMasterMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [newDept, setNewDept] = useState({ department_code: '', name: '' });
  const [newCat, setNewCat] = useState({ name: '', sort_order: '1' });
  const [newCab, setNewCab] = useState({ name: '', location: '' });
  const [savingMaster, setSavingMaster] = useState(false);

  // Load Admin profile on mount
  useEffect(() => {
    let active = true;
    (async () => {
      const supabase = createClient();
      const [authRes, profileRes] = await Promise.all([
        supabase.auth.getUser(),
        supabase
          .from('users')
          .select('full_name, jawatan, notification_email, signature_data')
          .eq('id', adminId)
          .maybeSingle(),
      ]);

      if (!active) return;
      setAccountEmail(authRes.data.user?.email ?? '');
      if (profileRes.data) {
        setFullName(profileRes.data.full_name ?? '');
        setJawatan(profileRes.data.jawatan ?? '');
        setNotificationEmail(profileRes.data.notification_email ?? '');
        setSignatureData(profileRes.data.signature_data ?? '');
      }
      setLoadingProfile(false);
    })();
    return () => {
      active = false;
    };
  }, [adminId]);

  // Load Activity Logs
  const loadLogs = useCallback(async () => {
    setLoadingLogs(true);
    const supabase = createClient();
    const { data } = await supabase
      .from('officer_activity_logs')
      .select('id, actor_name, action_type, description, created_at')
      .order('created_at', { ascending: false })
      .limit(500);
    setLogs((data as ActivityLogRow[]) ?? []);
    setLoadingLogs(false);
  }, []);

  // Load Annual Closings (from 2024 to currentYear)
  const loadClosings = useCallback(async () => {
    setLoadingClosings(true);
    const supabase = createClient();
    const data = await fetchAllPaged((from, to) =>
      supabase
        .from('annual_stock_closings')
        .select('closing_year, closing_qty, closing_fifo_value, closed_at')
        .gte('closing_year', 2024)
        .order('closing_year', { ascending: false })
        .range(from, to)
    );

    const byYear = new Map<number, ClosingSummary>();
    for (let y = currentYear; y >= 2024; y--) {
      byYear.set(y, { year: y, itemCount: 0, totalQty: 0, totalValue: 0, closedAt: null });
    }
    for (const row of data ?? []) {
      const y = Number(row.closing_year);
      const entry = byYear.get(y) ?? { year: y, itemCount: 0, totalQty: 0, totalValue: 0, closedAt: null };
      entry.itemCount += 1;
      entry.totalQty += Number(row.closing_qty ?? 0);
      entry.totalValue += Number(row.closing_fifo_value ?? 0);
      if (!entry.closedAt && row.closed_at) entry.closedAt = row.closed_at;
      byYear.set(y, entry);
    }
    setClosingsByYear(Array.from(byYear.values()).sort((a, b) => b.year - a.year));
    setLoadingClosings(false);
  }, [currentYear]);

  // Load Yearly Sequences
  const loadSequences = useCallback(async () => {
    setLoadingSeq(true);
    const supabase = createClient();
    const { data } = await supabase
      .from('yearly_sequences')
      .select('prefix, seq_year, last_number')
      .order('seq_year', { ascending: false })
      .order('prefix', { ascending: true });
    const rows = (data as SequenceRow[]) ?? [];
    setSequences(rows);
    const edits: Record<string, string> = {};
    rows.forEach((r) => {
      edits[`${r.prefix}|${r.seq_year}`] = String(r.last_number);
    });
    setSeqEdits(edits);
    setLoadingSeq(false);
  }, []);

  // Load Master Data
  const loadMasterData = useCallback(async () => {
    setLoadingMaster(true);
    const supabase = createClient();
    const [dRes, cRes, cabRes] = await Promise.all([
      supabase.from('departments').select('id, department_code, name').order('department_code', { ascending: true }),
      supabase.from('categories').select('id, name, sort_order').order('sort_order', { ascending: true }),
      supabase.from('cabinets').select('id, name, location').order('name', { ascending: true }),
    ]);
    setDepartments(dRes.data ?? []);
    setCategories(cRes.data ?? []);
    setCabinets(cabRes.data ?? []);
    setLoadingMaster(false);
  }, []);

  useEffect(() => {
    if (subTab === 'LOGS') loadLogs();
    else if (subTab === 'CLOSING') loadClosings();
    else if (subTab === 'SEQUENCES') loadSequences();
    else if (subTab === 'MASTER_DATA') loadMasterData();
  }, [subTab, loadLogs, loadClosings, loadSequences, loadMasterData]);

  // Save Admin Notification Email
  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileMsg(null);
    const trimmedEmail = notificationEmail.trim();
    if (trimmedEmail && !trimmedEmail.includes('@')) {
      setProfileMsg({ type: 'err', text: 'Sila masukkan alamat e-mel notifikasi yang sah.' });
      return;
    }

    setSavingProfile(true);
    const supabase = createClient();
    const {
      data: { user: authUser },
    } = await supabase.auth.getUser();
    if (!authUser) {
      setSavingProfile(false);
      setProfileMsg({ type: 'err', text: 'Sesi tamat. Sila log masuk semula.' });
      return;
    }

    const { error } = await supabase
      .from('users')
      .update({
        notification_email: trimmedEmail || null,
        signature_data: signatureData.trim() || null,
      })
      .eq('id', authUser.id);

    setSavingProfile(false);
    if (error) {
      setProfileMsg({ type: 'err', text: `Gagal menyimpan tetapan: ${error.message}` });
      return;
    }

    setNotificationEmail(trimmedEmail);
    setProfileMsg({
      type: 'ok',
      text: 'E-mel notifikasi dan tandatangan digital Admin berjaya disimpan.',
    });
  };

  // Run Annual Stock Closing
  const handleRunClosing = async (targetYear: number) => {
    if (targetYear >= currentYear) {
      setClosingMsg({
        type: 'err',
        text: `Tahun ${targetYear} masih berjalan dan belum boleh dikunci.`,
      });
      return;
    }
    const ok = window.confirm(
      `PERINGATAN PENTING: Kunci baki akhir stok bagi Tahun ${targetYear}?\n\nPastikan SEMUA rekod terimaan, keluaran, pelarasan, dan No. BPSI bagi Tahun ${targetYear} telah selesai direkodkan.\n\nSelepas dikunci, tahun ${targetYear} akan menjadi baca sahaja (read-only) dan sebarang pindaan/padaman/terimaan baharu dalam tahun tersebut akan disekat.`
    );
    if (!ok) return;

    setClosingYearRunning(targetYear);
    setClosingMsg(null);
    const supabase = createClient();
    const { error } = await supabase.rpc('run_annual_stock_closing', {
      p_target_year: targetYear,
    });
    setClosingYearRunning(null);
    if (error) {
      setClosingMsg({ type: 'err', text: `Ralat penutupan tahun ${targetYear}: ${error.message}` });
      return;
    }
    invalidateStockSummariesCache();
    setClosingMsg({ type: 'ok', text: `Penutupan stok Tahun ${targetYear} berjaya disahkan dan dikunci.` });
    await loadClosings();
  };

  // Save Sequence Counter
  const handleSaveSequence = async (row: SequenceRow) => {
    const key = `${row.prefix}|${row.seq_year}`;
    const nextNum = Number(seqEdits[key]);
    if (!Number.isInteger(nextNum) || nextNum < 0) {
      setSeqMsg({ type: 'err', text: 'Nombor jujukan mestilah nombor bulat >= 0.' });
      return;
    }

    setSavingSeqKey(key);
    setSeqMsg(null);
    const supabase = createClient();
    const { error } = await supabase
      .from('yearly_sequences')
      .update({ last_number: nextNum })
      .eq('prefix', row.prefix)
      .eq('seq_year', row.seq_year);

    setSavingSeqKey(null);
    if (error) {
      setSeqMsg({ type: 'err', text: `Gagal mengemaskini urutan: ${error.message}` });
      return;
    }
    setSeqMsg({
      type: 'ok',
      text: `Urutan ${row.prefix}/${row.seq_year} dikemaskini kepada ${nextNum}. Nombor seterusnya: ${row.prefix}/${row.seq_year}/${String(nextNum + 1).padStart(5, '0')}.`,
    });
    await loadSequences();
  };

  // Add Master Data Item
  const handleAddDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDept.name.trim()) return;
    setSavingMaster(true);
    setMasterMsg(null);
    const { error } = await createClient().from('departments').insert({
      department_code: newDept.department_code.trim().toUpperCase() || null,
      name: newDept.name.trim().toUpperCase(),
    });
    setSavingMaster(false);
    if (error) {
      setMasterMsg({ type: 'err', text: error.message });
      return;
    }
    invalidateAdminLookupCache();
    setNewDept({ department_code: '', name: '' });
    setMasterMsg({ type: 'ok', text: 'Jabatan baharu berjaya ditambah.' });
    await loadMasterData();
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCat.name.trim()) return;
    setSavingMaster(true);
    setMasterMsg(null);
    const { error } = await createClient().from('categories').insert({
      name: newCat.name.trim(),
      sort_order: Math.max(0, Number(newCat.sort_order) || 1),
    });
    setSavingMaster(false);
    if (error) {
      setMasterMsg({ type: 'err', text: error.message });
      return;
    }
    invalidateAdminLookupCache();
    setNewCat({ name: '', sort_order: String(categories.length + 2) });
    setMasterMsg({ type: 'ok', text: 'Kategori baharu berjaya ditambah.' });
    await loadMasterData();
  };

  const handleAddCabinet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCab.name.trim()) return;
    setSavingMaster(true);
    setMasterMsg(null);
    const { error } = await createClient().from('cabinets').insert({
      name: newCab.name.trim().toUpperCase(),
      location: newCab.location.trim() || null,
    });
    setSavingMaster(false);
    if (error) {
      setMasterMsg({ type: 'err', text: error.message });
      return;
    }
    invalidateAdminLookupCache();
    setNewCab({ name: '', location: '' });
    setMasterMsg({ type: 'ok', text: 'Almari baharu berjaya ditambah.' });
    await loadMasterData();
  };

  // Filtered + paginated activity logs
  const distinctLogTypes = useMemo(() => {
    const set = new Set<string>();
    logs.forEach((l) => {
      if (l.action_type) set.add(l.action_type);
    });
    return Array.from(set).sort();
  }, [logs]);

  const filteredLogs = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return logs.filter((l) => {
      if (logTypeFilter !== 'ALL' && l.action_type !== logTypeFilter) return false;
      if (!q) return true;
      return (
        (l.actor_name ?? '').toLowerCase().includes(q) ||
        (l.action_type ?? '').toLowerCase().includes(q) ||
        (l.description ?? '').toLowerCase().includes(q)
      );
    });
  }, [logs, logSearch, logTypeFilter]);

  const totalLogPages = Math.max(1, Math.ceil(filteredLogs.length / LOGS_PER_PAGE));
  const safeLogPage = Math.min(logPage, totalLogPages);
  const pagedLogs = filteredLogs.slice(
    (safeLogPage - 1) * LOGS_PER_PAGE,
    safeLogPage * LOGS_PER_PAGE
  );

  useEffect(() => {
    setLogPage(1);
  }, [logSearch, logTypeFilter]);

  const settingTabs: { id: SettingsTab; label: string }[] = [
    { id: 'PROFILE', label: 'Profil & E-mel Notifikasi' },
    { id: 'LOGS', label: 'Log Aktiviti Sistem' },
    { id: 'CLOSING', label: 'Penutupan Tahun Kewangan' },
    { id: 'SEQUENCES', label: 'Urutan No. BPSI' },
    { id: 'MASTER_DATA', label: 'Data Induk Stor' },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-bold text-[#5138a1]">Tetapan Sistem</h2>
        <p className="mt-0.5 text-xs text-slate-600">
          Pengurusan e-mel notifikasi Admin, log aktiviti sistem, penutupan tahun kewangan, urutan No. BPSI, dan data induk stor.
        </p>
      </div>

      {/* Sub-Tabs */}
      <div className="flex gap-1.5 overflow-x-auto rounded-2xl border border-[#ede9fe] bg-white p-1.5 shadow-xs">
        {settingTabs.map((t) => {
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`rounded-xl px-4 py-2 text-xs font-bold whitespace-nowrap transition ${
                active
                  ? 'bg-[#5138a1] text-white shadow-xs'
                  : 'text-[#5138a1] hover:bg-[#f5f3ff]/70'
              }`}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: PROFIL & E-MEL NOTIFIKASI */}
      {subTab === 'PROFILE' && (
        loadingProfile ? (
          <div className="rounded-2xl border border-[#ede9fe] bg-white p-8 text-center text-sm font-semibold text-[#6d55b8]">
            Memuatkan tetapan sistem Admin...
          </div>
        ) : (
          <form
            onSubmit={handleSaveProfile}
            className="max-w-2xl rounded-2xl border border-[#ede9fe] bg-white p-6 shadow-xs"
          >
            <h3 className="mb-4 text-lg font-bold text-[#5138a1]">Profil &amp; E-mel Notifikasi Pentadbir</h3>

            {profileMsg && (
              <div
                role={profileMsg.type === 'err' ? 'alert' : 'status'}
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
                <label className="mb-1 block text-xs font-bold uppercase text-[#6d55b8]">Nama Pentadbir</label>
                <input
                  type="text"
                  disabled
                  value={fullName || 'Admin'}
                  className="w-full cursor-not-allowed rounded-xl border border-[#e9d5ff] bg-[#f5f3ff] px-4 py-2.5 text-sm text-slate-600"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold uppercase text-[#6d55b8]">Jawatan</label>
                <input
                  type="text"
                  disabled
                  value={jawatan || 'Pentadbir Sistem'}
                  className="w-full cursor-not-allowed rounded-xl border border-[#e9d5ff] bg-[#f5f3ff] px-4 py-2.5 text-sm text-slate-600"
                />
              </div>

              <div className="md:col-span-2">
                <label className="mb-1 block text-xs font-bold uppercase text-[#6d55b8]">
                  E-mel Akaun Sistem (Tetap)
                </label>
                <input
                  type="email"
                  disabled
                  value={accountEmail}
                  className="w-full cursor-not-allowed rounded-xl border border-[#e9d5ff] bg-[#f5f3ff] px-4 py-2.5 text-sm text-slate-500"
                />
              </div>

              <div className="md:col-span-2">
                <label className="mb-1 block text-xs font-bold uppercase text-[#6d55b8]">
                  E-mel Notifikasi (Peribadi / Rasmi)
                </label>
                <input
                  type="email"
                  value={notificationEmail}
                  onChange={(e) => setNotificationEmail(e.target.value)}
                  placeholder="Contoh: admin.stor@gmail.com"
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-[#5138a1] outline-none focus:border-[#6d55b8] focus:ring-2 focus:ring-[#e9d5ff]/40"
                />
                <p className="mt-1.5 text-[11px] text-slate-500">
                  Peringatan e-mel untuk memasukkan No. BPSI akan dihantar ke alamat ini setiap kali pemohon mengesahkan penerimaan barangan.
                </p>
              </div>

              <div className="md:col-span-2 rounded-2xl border border-[#e9d5ff] bg-[#faf8ff] p-4">
                <label className="mb-1.5 block text-xs font-bold uppercase text-[#6d55b8]">
                  Tandatangan Digital Admin (KEW.PS-8 Override)
                </label>
                <p className="mb-3 text-[11px] text-slate-500">
                  Diperlukan sekiranya Admin menjalankan Override Kelulusan bagi menggantikan Pegawai Pelulus pada borang KEW.PS-8.
                </p>
                <SignaturePad value={signatureData} onChange={setSignatureData} />
              </div>
            </div>

            <div className="mt-6 flex justify-end">
              <button
                type="submit"
                disabled={savingProfile}
                className="rounded-2xl bg-[#5138a1] px-6 py-3 text-sm font-bold text-white shadow-md transition hover:bg-[#432b85] disabled:opacity-50"
              >
                {savingProfile ? 'Menyimpan...' : 'Simpan Profil & Tandatangan'}
              </button>
            </div>
          </form>
        )
      )}

      {/* TAB 2: LOG AKTIVITI SISTEM & PENGGUNA */}
      {subTab === 'LOGS' && (
        <div className="space-y-4 rounded-2xl border border-[#ede9fe] bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-bold text-[#5138a1]">Log Aktiviti Sistem &amp; Pengguna</h3>
              <p className="text-xs text-slate-500">
                Rekod audit aktiviti Admin, Pegawai Stor, dan sistem ({filteredLogs.length} rekod).
              </p>
            </div>
            <button
              type="button"
              onClick={loadLogs}
              className="rounded-xl border border-[#6d55b8]/50 bg-white px-3.5 py-2 text-xs font-bold text-[#5138a1] hover:bg-[#f5f3ff]"
            >
              Muat Semula
            </button>
          </div>

          <div className="flex flex-col gap-2.5 sm:flex-row">
            <input
              type="text"
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
              placeholder="Cari nama pelaksana, jenis tindakan, atau keterangan..."
              className="flex-1 rounded-xl border border-[#e9d5ff] px-3.5 py-2 text-xs text-[#5138a1] outline-none focus:border-[#5138a1]"
            />
            <select
              value={logTypeFilter}
              onChange={(e) => setLogTypeFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-[#5138a1] outline-none focus:border-[#5138a1]"
            >
              <option value="ALL">Semua Jenis Tindakan</option>
              {distinctLogTypes.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>

          {loadingLogs ? (
            <p className="py-10 text-center text-xs font-semibold text-[#6d55b8]">Memuatkan log aktiviti...</p>
          ) : pagedLogs.length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-400">Tiada rekod aktiviti ditemui.</p>
          ) : (
            <>
              <div className="overflow-x-auto rounded-2xl border border-slate-200">
                <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-[#f4effc] text-[11px] font-bold uppercase text-[#5138a1]">
                      <th className="px-4 py-3">Tarikh &amp; Masa</th>
                      <th className="px-4 py-3">Pelaksana</th>
                      <th className="px-4 py-3">Jenis</th>
                      <th className="px-4 py-3">Keterangan</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {pagedLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/70">
                        <td className="whitespace-nowrap px-4 py-2.5 text-slate-500">
                          {fmtDateTime(log.created_at)}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 font-bold text-[#5138a1]">
                          {log.actor_name || 'Sistem'}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5">
                          <span className="rounded-md bg-[#f5f3ff] px-2 py-0.5 font-mono text-[10px] font-bold text-[#5138a1]">
                            {log.action_type || '-'}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-slate-700">{log.description}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {totalLogPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                  <span>
                    Menunjukkan {(safeLogPage - 1) * LOGS_PER_PAGE + 1}–
                    {Math.min(safeLogPage * LOGS_PER_PAGE, filteredLogs.length)} daripada {filteredLogs.length}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={safeLogPage <= 1}
                      onClick={() => setLogPage((p) => Math.max(1, p - 1))}
                      className="rounded-xl border border-[#e9d5ff] px-3 py-1.5 font-bold text-[#5138a1] hover:bg-[#f5f3ff] disabled:opacity-40"
                    >
                      &larr; Sebelumnya
                    </button>
                    <span className="font-bold text-[#5138a1]">
                      {safeLogPage} / {totalLogPages}
                    </span>
                    <button
                      type="button"
                      disabled={safeLogPage >= totalLogPages}
                      onClick={() => setLogPage((p) => Math.min(totalLogPages, p + 1))}
                      className="rounded-xl border border-[#e9d5ff] px-3 py-1.5 font-bold text-[#5138a1] hover:bg-[#f5f3ff] disabled:opacity-40"
                    >
                      Seterusnya &rarr;
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* TAB 3: PENUTUPAN TAHUN KEWANGAN */}
      {subTab === 'CLOSING' && (
        <div className="space-y-4 rounded-2xl border border-[#ede9fe] bg-white p-6 shadow-xs">
          <div>
            <h3 className="text-lg font-bold text-[#5138a1]">Penutupan Tahun Kewangan (Kunci Baki Akhir)</h3>
            <p className="text-xs text-slate-500">
              Kunci baki akhir stok tahunan ke dalam jadual <code className="rounded bg-slate-100 px-1">annual_stock_closings</code> untuk tujuan audit &amp; baki bawa hadapan.
            </p>
          </div>

          {closingMsg && (
            <div
              className={`rounded-2xl border p-3.5 text-xs font-bold ${
                closingMsg.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-rose-200 bg-rose-50 text-rose-700'
              }`}
            >
              {closingMsg.text}
            </div>
          )}

          {loadingClosings ? (
            <p className="py-8 text-center text-xs font-semibold text-[#6d55b8]">Memuatkan status penutupan...</p>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200">
              <table className="w-full min-w-[600px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-[#f4effc] text-[11px] font-bold uppercase text-[#5138a1]">
                    <th className="px-4 py-3">Tahun</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">Bil. Item Dikunci</th>
                    <th className="px-4 py-3 text-right">Jumlah Unit</th>
                    <th className="px-4 py-3 text-right">Nilai Baki (RM)</th>
                    <th className="px-4 py-3 text-right">Tindakan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {closingsByYear.map((row) => {
                    const isClosed = row.itemCount > 0;
                    const isPast = row.year < currentYear;
                    return (
                      <tr key={row.year}>
                        <td className="px-4 py-3 font-extrabold text-[#5138a1]">Tahun {row.year}</td>
                        <td className="px-4 py-3">
                          {isClosed ? (
                            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800">
                              Dikunci ({fmtDateTime(row.closedAt)})
                            </span>
                          ) : row.year >= currentYear ? (
                            <span className="rounded-full bg-sky-100 px-2.5 py-0.5 text-[11px] font-bold text-sky-800">
                              Tahun Semasa (Belum Tamat)
                            </span>
                          ) : (
                            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">
                              Belum Dikunci
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-slate-700">{row.itemCount}</td>
                        <td className="px-4 py-3 text-right font-semibold text-slate-700">{row.totalQty}</td>
                        <td className="px-4 py-3 text-right font-mono font-bold text-[#5138a1]">
                          {row.totalValue.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                        <td className="px-4 py-3 text-right">
                          {isPast && !isClosed ? (
                            <button
                              type="button"
                              disabled={closingYearRunning === row.year}
                              onClick={() => handleRunClosing(row.year)}
                              className="rounded-xl bg-[#5138a1] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#432b85] disabled:opacity-50"
                            >
                              {closingYearRunning === row.year ? 'Menutup...' : `Kunci Baki Akhir ${row.year}`}
                            </button>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: URUTAN NOMBOR DOKUMEN (NO. BPSI) */}
      {subTab === 'SEQUENCES' && (
        <div className="space-y-4 rounded-2xl border border-[#ede9fe] bg-white p-6 shadow-xs">
          <div>
            <h3 className="text-lg font-bold text-[#5138a1]">Urutan Nombor Dokumen (No. BPSI)</h3>
            <p className="text-xs text-slate-500">
              Semak atau selaraskan kaunter jujukan automatik tahunan daripada jadual <code className="rounded bg-slate-100 px-1">yearly_sequences</code>.
            </p>
          </div>

          {seqMsg && (
            <div
              className={`rounded-2xl border p-3.5 text-xs font-bold ${
                seqMsg.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-rose-200 bg-rose-50 text-rose-700'
              }`}
            >
              {seqMsg.text}
            </div>
          )}

          {loadingSeq ? (
            <p className="py-8 text-center text-xs font-semibold text-[#6d55b8]">Memuatkan urutan dokumen...</p>
          ) : sequences.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-400">
              Tiada rekod urutan dalam <code className="rounded bg-slate-100 px-1">yearly_sequences</code> lagi. Urutan akan dijana secara automatik apabila No. BPSI pertama disimpan.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200">
              <table className="w-full min-w-[540px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-[#f4effc] text-[11px] font-bold uppercase text-[#5138a1]">
                    <th className="px-4 py-3">Awalan (Prefix)</th>
                    <th className="px-4 py-3">Tahun</th>
                    <th className="px-4 py-3">Nombor Terakhir</th>
                    <th className="px-4 py-3">Pratonton Seterusnya</th>
                    <th className="px-4 py-3 text-right">Tindakan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sequences.map((row) => {
                    const key = `${row.prefix}|${row.seq_year}`;
                    const draftNum = Number(seqEdits[key] ?? row.last_number);
                    const nextPreview = `${row.prefix}/${row.seq_year}/${String(
                      (Number.isFinite(draftNum) ? draftNum : row.last_number) + 1
                    ).padStart(5, '0')}`;
                    return (
                      <tr key={key}>
                        <td className="px-4 py-3 font-mono font-bold text-[#5138a1]">{row.prefix}</td>
                        <td className="px-4 py-3 font-bold text-slate-700">{row.seq_year}</td>
                        <td className="px-4 py-3">
                          <input
                            type="number"
                            min={0}
                            value={seqEdits[key] ?? String(row.last_number)}
                            onChange={(e) => setSeqEdits((prev) => ({ ...prev, [key]: e.target.value }))}
                            className="w-28 rounded-xl border border-[#e9d5ff] px-3 py-1.5 font-mono text-xs font-bold text-[#5138a1] focus:border-[#5138a1] focus:outline-none"
                          />
                        </td>
                        <td className="px-4 py-3 font-mono font-semibold text-[#6d55b8]">{nextPreview}</td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            disabled={savingSeqKey === key}
                            onClick={() => handleSaveSequence(row)}
                            className="rounded-xl bg-[#5138a1] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#432b85] disabled:opacity-50"
                          >
                            {savingSeqKey === key ? 'Menyimpan...' : 'Simpan'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 5: DATA INDUK STOR (JABATAN, KATEGORI, ALMARI) */}
      {subTab === 'MASTER_DATA' && (
        <div className="space-y-4 rounded-2xl border border-[#ede9fe] bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-bold text-[#5138a1]">Data Induk Stor</h3>
              <p className="text-xs text-slate-500">
                Urus senarai Jabatan, Kategori Katalog, dan Almari Stor Pusat.
              </p>
            </div>
            <div className="flex gap-1.5 rounded-xl bg-[#f5f3ff] p-1">
              {(
                [
                  { id: 'DEPARTMENTS', label: `Jabatan (${departments.length})` },
                  { id: 'CATEGORIES', label: `Kategori (${categories.length})` },
                  { id: 'CABINETS', label: `Almari (${cabinets.length})` },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    setMasterTab(m.id);
                    setMasterMsg(null);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-bold transition ${
                    masterTab === m.id ? 'bg-[#5138a1] text-white' : 'text-[#5138a1] hover:bg-white/70'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {masterMsg && (
            <div
              className={`rounded-2xl border p-3 text-xs font-bold ${
                masterMsg.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-rose-200 bg-rose-50 text-rose-700'
              }`}
            >
              {masterMsg.text}
            </div>
          )}

          {loadingMaster ? (
            <p className="py-8 text-center text-xs font-semibold text-[#6d55b8]">Memuatkan data induk...</p>
          ) : masterTab === 'DEPARTMENTS' ? (
            <div className="space-y-4">
              <form onSubmit={handleAddDepartment} className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={newDept.department_code}
                  onChange={(e) => setNewDept({ ...newDept, department_code: e.target.value })}
                  placeholder="Kod (Cth: JP)"
                  className="w-full rounded-xl border border-[#e9d5ff] px-3 py-2 text-xs uppercase text-[#5138a1] sm:w-32"
                />
                <input
                  type="text"
                  required
                  value={newDept.name}
                  onChange={(e) => setNewDept({ ...newDept, name: e.target.value })}
                  placeholder="Nama Jabatan / Unit Baharu"
                  className="flex-1 rounded-xl border border-[#e9d5ff] px-3 py-2 text-xs text-[#5138a1]"
                />
                <button
                  type="submit"
                  disabled={savingMaster}
                  className="rounded-xl bg-[#5138a1] px-4 py-2 text-xs font-bold text-white hover:bg-[#432b85] disabled:opacity-50"
                >
                  + Tambah Jabatan
                </button>
              </form>
              <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200">
                {departments.map((d) => (
                  <div key={d.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
                    <div>
                      {d.department_code && (
                        <span className="mr-2 rounded bg-[#f5f3ff] px-2 py-0.5 font-mono font-bold text-[#5138a1]">
                          {d.department_code}
                        </span>
                      )}
                      <span className="font-semibold text-slate-700">{d.name}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : masterTab === 'CATEGORIES' ? (
            <div className="space-y-4">
              <form onSubmit={handleAddCategory} className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  required
                  value={newCat.name}
                  onChange={(e) => setNewCat({ ...newCat, name: e.target.value })}
                  placeholder="Nama Kategori Baharu"
                  className="flex-1 rounded-xl border border-[#e9d5ff] px-3 py-2 text-xs text-[#5138a1]"
                />
                <input
                  type="number"
                  min={0}
                  value={newCat.sort_order}
                  onChange={(e) => setNewCat({ ...newCat, sort_order: e.target.value })}
                  placeholder="Susunan"
                  className="w-full rounded-xl border border-[#e9d5ff] px-3 py-2 text-xs text-[#5138a1] sm:w-28"
                />
                <button
                  type="submit"
                  disabled={savingMaster}
                  className="rounded-xl bg-[#5138a1] px-4 py-2 text-xs font-bold text-white hover:bg-[#432b85] disabled:opacity-50"
                >
                  + Tambah Kategori
                </button>
              </form>
              <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200">
                {categories.map((c) => (
                  <div key={c.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
                    <span className="font-semibold text-slate-700">{c.name}</span>
                    <span className="font-mono text-[11px] text-slate-400">Susunan: {c.sort_order}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <form onSubmit={handleAddCabinet} className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  required
                  value={newCab.name}
                  onChange={(e) => setNewCab({ ...newCab, name: e.target.value })}
                  placeholder="Nama Almari (Cth: ALMARI 6)"
                  className="flex-1 rounded-xl border border-[#e9d5ff] px-3 py-2 text-xs uppercase text-[#5138a1]"
                />
                <input
                  type="text"
                  value={newCab.location}
                  onChange={(e) => setNewCab({ ...newCab, location: e.target.value })}
                  placeholder="Lokasi (Pilihan)"
                  className="flex-1 rounded-xl border border-[#e9d5ff] px-3 py-2 text-xs text-[#5138a1]"
                />
                <button
                  type="submit"
                  disabled={savingMaster}
                  className="rounded-xl bg-[#5138a1] px-4 py-2 text-xs font-bold text-white hover:bg-[#432b85] disabled:opacity-50"
                >
                  + Tambah Almari
                </button>
              </form>
              <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200">
                {cabinets.map((cab) => (
                  <div key={cab.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
                    <span className="font-bold text-[#5138a1]">{cab.name}</span>
                    <span className="text-slate-500">{cab.location || '-'}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
