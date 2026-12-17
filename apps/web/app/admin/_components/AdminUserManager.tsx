'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '../../../lib/supabase/client';
import { getCachedDepartments } from '../_lib/adminLookupCache';

type UserRow = {
  id: string;
  full_name: string | null;
  staff_no: string | null;
  jawatan: string | null;
  phone: string | null;
  notification_email: string | null;
  signature_data: string | null;
  role: string | null;
  is_active: boolean | null;
  department_id: number | null;
  departments?:
    | { name?: string | null; department_code?: string | null }
    | Array<{ name?: string | null; department_code?: string | null }>
    | null;
};

export default function AdminUserManager({ currentAdminId }: { currentAdminId: string }) {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'User' | 'Officer' | 'Admin' | 'INACTIVE'>('ALL');
  const [loading, setLoading] = useState(true);
  const [savingUserId, setSavingUserId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Edit Profil Modal State
  const [editingUser, setEditingUser] = useState<UserRow | null>(null);
  const [editForm, setEditForm] = useState({
    full_name: '',
    jawatan: '',
    staff_no: '',
    phone: '',
    notification_email: '',
    department_id: '',
    role: 'User',
    is_active: true,
  });
  const [savingModal, setSavingModal] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    const supabase = createClient();
    const [uRes, dData] = await Promise.all([
      supabase
        .from('users')
        .select(
          'id, full_name, staff_no, jawatan, phone, notification_email, signature_data, role, is_active, department_id, departments(name, department_code)'
        )
        .order('full_name', { ascending: true }),
      getCachedDepartments(supabase),
    ]);
    setUsers((uRes.data as UserRow[]) ?? []);
    setDepartments(dData);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const summary = useMemo(() => {
    const total = users.length;
    const userCount = users.filter((u) => (u.role || '').toLowerCase() === 'user').length;
    const officerCount = users.filter((u) => (u.role || '').toLowerCase() === 'officer').length;
    const adminCount = users.filter((u) => (u.role || '').toLowerCase() === 'admin').length;
    const inactiveCount = users.filter((u) => u.is_active === false).length;
    return { total, userCount, officerCount, adminCount, inactiveCount };
  }, [users]);

  const openEditModal = (u: UserRow) => {
    setEditingUser(u);
    setEditForm({
      full_name: u.full_name ?? '',
      jawatan: u.jawatan ?? '',
      staff_no: u.staff_no ?? '',
      phone: u.phone ?? '',
      notification_email: u.notification_email ?? '',
      department_id: u.department_id ? String(u.department_id) : '',
      role: u.role || 'User',
      is_active: u.is_active !== false,
    });
    setMsg(null);
  };

  const handleSaveEditModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;

    const isSelf = editingUser.id === currentAdminId;
    if (!editForm.full_name.trim()) {
      setMsg({ type: 'err', text: 'Nama penuh kakitangan wajib diisi.' });
      return;
    }

    const trimmedEmail = editForm.notification_email.trim();
    if (trimmedEmail && !trimmedEmail.includes('@')) {
      setMsg({ type: 'err', text: 'Format e-mel notifikasi tidak sah.' });
      return;
    }

    const patch: Record<string, any> = {
      full_name: editForm.full_name.trim(),
      jawatan: editForm.jawatan.trim() || null,
      staff_no: editForm.staff_no.trim() || null,
      phone: editForm.phone.trim() || null,
      notification_email: trimmedEmail || null,
      department_id: editForm.department_id ? Number(editForm.department_id) : null,
    };

    if (!isSelf) {
      patch.role = editForm.role;
      patch.is_active = editForm.is_active;
    }

    setSavingModal(true);
    setMsg(null);
    const supabase = createClient();
    const { error } = await supabase.from('users').update(patch).eq('id', editingUser.id);

    if (error) {
      setSavingModal(false);
      setMsg({ type: 'err', text: `Gagal mengemaskini profil: ${error.message}` });
      return;
    }

    await supabase.from('officer_activity_logs').insert({
      user_id: currentAdminId,
      actor_name: 'Admin Sistem',
      action_type: 'ADMIN_USER_UPDATE',
      description: `Kemaskini profil & peranan pengguna (${patch.full_name} · ${isSelf ? editingUser.role : patch.role})`,
    });

    setSavingModal(false);
    setEditingUser(null);
    setMsg({ type: 'ok', text: `Profil ${patch.full_name} berjaya dikemaskini.` });
    await loadUsers();
  };

  const quickToggleActive = async (targetUser: UserRow) => {
    if (targetUser.id === currentAdminId) {
      setMsg({ type: 'err', text: 'Anda tidak boleh menyahaktifkan akaun sendiri.' });
      return;
    }
    const nextActive = targetUser.is_active === false;
    setSavingUserId(targetUser.id);
    setMsg(null);
    const supabase = createClient();
    const { error } = await supabase
      .from('users')
      .update({ is_active: nextActive })
      .eq('id', targetUser.id);

    if (error) {
      setSavingUserId(null);
      setMsg({ type: 'err', text: error.message });
      return;
    }

    await supabase.from('officer_activity_logs').insert({
      user_id: currentAdminId,
      actor_name: 'Admin Sistem',
      action_type: 'ADMIN_USER_UPDATE',
      description: `${nextActive ? 'Aktifkan' : 'Nyahaktifkan'} akaun pengguna (${targetUser.full_name || targetUser.id})`,
    });

    setSavingUserId(null);
    setMsg({
      type: 'ok',
      text: `Status akaun ${targetUser.full_name || 'pengguna'} dikemaskini kepada ${nextActive ? 'Aktif' : 'Disekat'}.`,
    });
    await loadUsers();
  };

  const filtered = users.filter((u) => {
    if (roleFilter === 'INACTIVE') {
      if (u.is_active !== false) return false;
    } else if (roleFilter !== 'ALL' && (u.role || '').toLowerCase() !== roleFilter.toLowerCase()) {
      return false;
    }
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    const dept = Array.isArray(u.departments) ? u.departments[0] : u.departments;
    return (
      (u.full_name || '').toLowerCase().includes(q) ||
      (u.jawatan || '').toLowerCase().includes(q) ||
      (u.staff_no || '').toLowerCase().includes(q) ||
      (u.phone || '').toLowerCase().includes(q) ||
      (u.notification_email || '').toLowerCase().includes(q) ||
      (dept?.name || '').toLowerCase().includes(q) ||
      (dept?.department_code || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-[#5138a1]">Pengguna &amp; Peranan</h2>
          <p className="text-xs text-slate-600">
            Urus profil kakitangan, peranan (User / Officer / Admin), jabatan, e-mel notifikasi, dan status keaktifan akaun.
          </p>
        </div>

        <button
          type="button"
          onClick={loadUsers}
          className="rounded-xl border border-[#6d55b8]/50 bg-white px-4 py-2 text-xs font-bold text-[#5138a1] shadow-xs transition hover:border-[#5138a1] hover:bg-[#e9d5ff]/20"
        >
          Muat Semula
        </button>
      </div>

      {/* Top Summary Pills */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { id: 'ALL', label: 'Jumlah Pengguna', count: summary.total, cls: 'bg-[#f5f3ff] text-[#5138a1]' },
            { id: 'User', label: 'User', count: summary.userCount, cls: 'bg-sky-50 text-sky-800 border-sky-200' },
            { id: 'Officer', label: 'Officer', count: summary.officerCount, cls: 'bg-indigo-50 text-indigo-800 border-indigo-200' },
            { id: 'Admin', label: 'Admin', count: summary.adminCount, cls: 'bg-amber-50 text-amber-900 border-amber-200' },
            { id: 'INACTIVE', label: 'Akaun Disekat', count: summary.inactiveCount, cls: 'bg-rose-50 text-rose-700 border-rose-200' },
          ] as const
        ).map((pill) => {
          const active = roleFilter === pill.id;
          return (
            <button
              key={pill.id}
              type="button"
              onClick={() => setRoleFilter(pill.id)}
              className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${
                active
                  ? 'border-[#5138a1] bg-[#5138a1] text-white shadow-xs'
                  : `${pill.cls} border-[#e9d5ff]/70 hover:opacity-85`
              }`}
            >
              <span>{pill.label}</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold ${
                  active ? 'bg-white/20 text-white' : 'bg-white/80 text-[#5138a1]'
                }`}
              >
                {pill.count}
              </span>
            </button>
          );
        })}
      </div>

      {msg && (
        <div
          role={msg.type === 'err' ? 'alert' : 'status'}
          className={`rounded-2xl border p-3.5 text-sm font-medium ${
            msg.type === 'ok'
              ? 'border-[#6d55b8] bg-[#e9d5ff]/30 text-[#5138a1]'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* Search Bar */}
      <div className="relative">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari nama kakitangan, jawatan, no. staf, telefon, e-mel notifikasi, atau jabatan..."
          className="w-full rounded-2xl border border-[#e9d5ff] bg-white py-2.5 pl-4 pr-10 text-sm text-[#5138a1] shadow-xs focus:border-[#6d55b8] focus:outline-none focus:ring-2 focus:ring-[#e9d5ff]/50"
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch('')}
            aria-label="Kosongkan carian"
            className="absolute inset-y-0 right-0 flex items-center pr-3.5 text-xs font-bold text-slate-400 hover:text-[#5138a1]"
          >
            ✕
          </button>
        )}
      </div>

      {loading ? (
        <p className="py-10 text-center text-sm font-semibold text-[#6d55b8]">
          Memuatkan senarai kakitangan...
        </p>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-[#ede9fe] bg-white p-10 text-center text-sm text-slate-500">
          Tiada rekod kakitangan sepadan dengan carian atau penapis.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-[#ede9fe] bg-white shadow-xs">
          <table className="w-full min-w-[820px] border-collapse text-left text-xs text-slate-600">
            <thead className="border-b border-[#e9d5ff]/70 bg-[#f4effc] text-[11px] font-bold uppercase tracking-wide text-[#5138a1]">
              <tr>
                <th className="px-4 py-3.5">Nama Penuh &amp; Jawatan</th>
                <th className="px-4 py-3.5">Jabatan</th>
                <th className="px-4 py-3.5">Peranan</th>
                <th className="px-4 py-3.5">E-mel Notifikasi / Telefon</th>
                <th className="px-4 py-3.5 text-center">Tandatangan</th>
                <th className="px-4 py-3.5 text-center">Status Akaun</th>
                <th className="px-4 py-3.5 text-right">Tindakan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((u) => {
                const active = u.is_active !== false;
                const isSelf = u.id === currentAdminId;
                const isSaving = savingUserId === u.id;
                const dept = Array.isArray(u.departments) ? u.departments[0] : u.departments;
                const hasSig = Boolean((u.signature_data ?? '').trim());
                const roleLower = (u.role || 'User').toLowerCase();
                const roleBadge =
                  roleLower === 'admin'
                    ? 'bg-amber-100 text-amber-900 border-amber-200'
                    : roleLower === 'officer'
                    ? 'bg-indigo-100 text-indigo-800 border-indigo-200'
                    : 'bg-[#f5f3ff] text-[#5138a1] border-slate-200';

                return (
                  <tr key={u.id} className="transition hover:bg-[#e5eef8]/50">
                    <td className="px-4 py-3.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-sm font-bold text-[#5138a1]">{u.full_name || '-'}</p>
                        {isSelf && (
                          <span className="rounded-full bg-[#e9d5ff]/50 px-2 py-0.5 text-[10px] font-bold text-[#5138a1]">
                            Akaun Anda
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#6d55b8]">
                        {u.jawatan || '-'}
                        {u.staff_no ? ` · ${u.staff_no}` : ''}
                      </p>
                    </td>
                    <td className="max-w-[200px] px-4 py-3.5">
                      <p className="truncate font-semibold text-slate-700">
                        {dept?.department_code ? `[${dept.department_code}] ${dept.name}` : dept?.name || '-'}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5">
                      <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${roleBadge}`}>
                        {u.role || 'User'}
                      </span>
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="truncate font-medium text-[#5138a1]">
                        {u.notification_email || <span className="text-slate-400">Tiada e-mel notifikasi</span>}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">{u.phone || '-'}</p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-center">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          hasSig
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-slate-100 text-slate-500'
                        }`}
                      >
                        {hasSig ? 'Ada Tandatangan' : 'Tiada'}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-center">
                      <button
                        type="button"
                        disabled={isSelf || isSaving}
                        onClick={() => quickToggleActive(u)}
                        className={`rounded-full px-3 py-1 text-[11px] font-bold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                          active
                            ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                            : 'bg-rose-100 text-rose-700 hover:bg-rose-200'
                        }`}
                      >
                        {isSaving ? 'Menyimpan...' : active ? 'Aktif' : 'Disekat'}
                      </button>
                    </td>
                    <td className="whitespace-nowrap px-4 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={() => openEditModal(u)}
                        className="rounded-xl border border-[#6d55b8]/60 bg-white px-3 py-1.5 text-xs font-bold text-[#5138a1] transition hover:border-[#5138a1] hover:bg-[#f5f3ff]"
                      >
                        Edit Profil
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Edit Profil Pengguna Modal */}
      {editingUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#5138a1]/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Edit Profil Pengguna"
        >
          <form
            onSubmit={handleSaveEditModal}
            className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-[#ede9fe] bg-white p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-lg font-bold text-[#5138a1]">Edit Profil Kakitangan</h3>
                <p className="text-xs text-slate-500">{editingUser.full_name}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                aria-label="Tutup"
                className="rounded-lg px-2 py-1 text-xs font-bold text-slate-400 hover:bg-slate-100 hover:text-[#5138a1]"
              >
                ✕
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold text-[#5138a1]">Nama Penuh *</label>
                <input
                  type="text"
                  required
                  value={editForm.full_name}
                  onChange={(e) => setEditForm({ ...editForm, full_name: e.target.value })}
                  className="w-full rounded-xl border border-[#e9d5ff] px-3.5 py-2 text-sm text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#5138a1]">Jawatan</label>
                <input
                  type="text"
                  value={editForm.jawatan}
                  onChange={(e) => setEditForm({ ...editForm, jawatan: e.target.value })}
                  placeholder="Cth: Pembantu Tadbir N19"
                  className="w-full rounded-xl border border-[#e9d5ff] px-3.5 py-2 text-sm text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#5138a1]">No. Staf / K/P</label>
                <input
                  type="text"
                  value={editForm.staff_no}
                  onChange={(e) => setEditForm({ ...editForm, staff_no: e.target.value })}
                  placeholder="Cth: MDR-1042"
                  className="w-full rounded-xl border border-[#e9d5ff] px-3.5 py-2 text-sm text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#5138a1]">No. Telefon</label>
                <input
                  type="tel"
                  value={editForm.phone}
                  onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                  placeholder="Cth: 019-9876543"
                  className="w-full rounded-xl border border-[#e9d5ff] px-3.5 py-2 text-sm text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#5138a1]">E-mel Notifikasi</label>
                <input
                  type="email"
                  value={editForm.notification_email}
                  onChange={(e) => setEditForm({ ...editForm, notification_email: e.target.value })}
                  placeholder="nama@gmail.com"
                  className="w-full rounded-xl border border-[#e9d5ff] px-3.5 py-2 text-sm text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold text-[#5138a1]">Jabatan</label>
                <select
                  value={editForm.department_id}
                  onChange={(e) => setEditForm({ ...editForm, department_id: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                >
                  <option value="">-- Tiada Jabatan --</option>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.department_code ? `${d.department_code} - ${d.name}` : d.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#5138a1]">Peranan</label>
                <select
                  value={editForm.role}
                  disabled={editingUser.id === currentAdminId}
                  onChange={(e) => setEditForm({ ...editForm, role: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-bold text-[#5138a1] focus:border-[#6d55b8] focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 disabled:opacity-60"
                >
                  <option value="User">User (Pemohon)</option>
                  <option value="Officer">Officer (Pegawai Pelulus)</option>
                  <option value="Admin">Admin (Pentadbir)</option>
                </select>
              </div>

              <div className="flex items-end">
                <label className="flex w-full items-center gap-2 rounded-xl border border-[#e9d5ff] bg-slate-50 px-3.5 py-2.5 text-xs font-bold text-[#5138a1]">
                  <input
                    type="checkbox"
                    disabled={editingUser.id === currentAdminId}
                    checked={editForm.is_active}
                    onChange={(e) => setEditForm({ ...editForm, is_active: e.target.checked })}
                    className="accent-[#5138a1] disabled:cursor-not-allowed"
                  />
                  <span>Akaun Aktif</span>
                </label>
              </div>

              {editingUser.id === currentAdminId && (
                <p className="text-[11px] font-medium text-amber-700 sm:col-span-2">
                  Peranan dan status aktif akaun anda sendiri dikunci untuk mengelakkan sekatan akses tidak sengaja.
                </p>
              )}
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                className="rounded-xl bg-[#f5f3ff] px-4 py-2 text-sm font-semibold text-[#5138a1] hover:bg-[#e9d5ff]/40"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={savingModal}
                className="rounded-xl bg-[#5138a1] px-5 py-2 text-sm font-bold text-white hover:bg-[#432b85] disabled:opacity-50"
              >
                {savingModal ? 'Menyimpan...' : 'Simpan Perubahan'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
