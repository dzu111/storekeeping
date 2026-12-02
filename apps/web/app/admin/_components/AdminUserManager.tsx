'use client';

import { useCallback, useEffect, useState } from 'react';
import { createClient } from '../../../lib/supabase/client';

export default function AdminUserManager({ currentAdminId }: { currentAdminId: string }) {
  const [users, setUsers] = useState<any[]>([]);
  const [departments, setDepartments] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'User' | 'Officer' | 'Admin'>('ALL');
  const [loading, setLoading] = useState(true);
  const [savingUserId, setSavingUserId] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    const supabase = createClient();
    const [uRes, dRes] = await Promise.all([
      supabase
        .from('users')
        .select('id, full_name, staff_no, jawatan, role, is_active, department_id, departments(name, department_code)')
        .order('full_name', { ascending: true }),
      supabase
        .from('departments')
        .select('id, name, department_code')
        .order('department_code', { ascending: true })
        .order('name', { ascending: true }),
    ]);
    setUsers(uRes.data ?? []);
    setDepartments(dRes.data ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadUsers();
  }, [loadUsers]);

  const updateUserField = async (targetUser: any, patch: Record<string, any>, auditNote: string) => {
    if (targetUser.id === currentAdminId && ('role' in patch || 'is_active' in patch)) {
      setMsg({ type: 'err', text: 'Anda tidak boleh mengubah peranan atau menyahaktifkan akaun sendiri.' });
      return;
    }

    setSavingUserId(targetUser.id);
    setMsg(null);
    const supabase = createClient();
    const { error } = await supabase.from('users').update(patch).eq('id', targetUser.id);

    if (error) {
      setSavingUserId(null);
      setMsg({ type: 'err', text: error.message });
      return;
    }

    await supabase.from('officer_activity_logs').insert({
      user_id: currentAdminId,
      actor_name: 'Admin Sistem',
      action_type: 'ADMIN_USER_UPDATE',
      description: `${auditNote} (${targetUser.full_name})`,
    });

    setSavingUserId(null);
    setMsg({ type: 'ok', text: `Rekod ${targetUser.full_name} telah dikemaskini.` });
    await loadUsers();
  };

  const filtered = users.filter((u) => {
    if (roleFilter !== 'ALL' && (u.role || '').toLowerCase() !== roleFilter.toLowerCase()) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    const dept = Array.isArray(u.departments) ? u.departments[0] : u.departments;
    return (
      (u.full_name || '').toLowerCase().includes(q) ||
      (u.jawatan || '').toLowerCase().includes(q) ||
      (u.staff_no || '').toLowerCase().includes(q) ||
      (dept?.name || '').toLowerCase().includes(q) ||
      (dept?.department_code || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-[#274c77]">Pengurusan Pengguna &amp; Peranan (Admin)</h2>
          <p className="text-xs text-slate-600">
            Tetapkan peranan pengguna (Pemohon Mobile, Pegawai Pelulus, atau Admin), jabatan, serta status keaktifan akaun.
          </p>
        </div>

        <button
          type="button"
          onClick={loadUsers}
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

      <div className="flex flex-wrap gap-3">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari nama kakitangan, jawatan, no. pekerja, atau jabatan..."
          className="min-w-[260px] flex-1 rounded-2xl border border-[#a3cef1] bg-white px-4 py-2.5 text-sm text-[#274c77] shadow-sm focus:border-[#6096ba] focus:outline-none focus:ring-2 focus:ring-[#6096ba]"
        />
        <select
          value={roleFilter}
          onChange={(e) => setRoleFilter(e.target.value as any)}
          className="rounded-2xl border border-[#6096ba] bg-white px-4 py-2.5 text-sm font-bold text-[#274c77] shadow-sm focus:outline-none focus:ring-2 focus:ring-[#6096ba]"
        >
          <option value="ALL">Semua Peranan ({users.length})</option>
          <option value="User">User (Pemohon)</option>
          <option value="Officer">Officer (Pegawai Pelulus)</option>
          <option value="Admin">Admin</option>
        </select>
      </div>

      {loading ? (
        <p className="py-10 text-center text-sm font-semibold text-[#6096ba]">
          Memuatkan senarai kakitangan...
        </p>
      ) : filtered.length === 0 ? (
        <div className="rounded-3xl border border-[#a3cef1] bg-white p-10 text-center text-sm text-slate-500">
          Tiada rekod kakitangan sepadan dengan carian.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-3xl border border-[#a3cef1] bg-white p-4 shadow-sm">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="border-b border-[#a3cef1]/70 bg-[#e7ecef]/70 text-xs font-bold uppercase text-[#274c77]">
              <tr>
                <th className="rounded-tl-xl px-3 py-3">Kakitangan</th>
                <th className="py-3">Jabatan</th>
                <th className="py-3 text-center">Peranan</th>
                <th className="rounded-tr-xl px-3 py-3 text-center">Status Akaun</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e7ecef]">
              {filtered.map((u) => {
                const active = u.is_active !== false;
                const isSelf = u.id === currentAdminId;
                const isSaving = savingUserId === u.id;
                return (
                  <tr key={u.id} className="transition hover:bg-[#a3cef1]/15">
                    <td className="px-3 py-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-[#274c77]">{u.full_name}</p>
                        {isSelf && (
                          <span className="rounded-full bg-[#a3cef1]/50 px-2 py-0.5 text-[10px] font-bold text-[#274c77]">
                            Akaun Anda
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#6096ba]">
                        {u.jawatan || '-'} {u.staff_no ? `· ${u.staff_no}` : ''}
                      </p>
                    </td>
                    <td className="py-3.5 pr-3">
                      <select
                        value={u.department_id ?? ''}
                        disabled={isSaving}
                        onChange={(e) =>
                          updateUserField(
                            u,
                            { department_id: e.target.value ? Number(e.target.value) : null },
                            'Tukar jabatan pengguna'
                          )
                        }
                        className="max-w-[260px] rounded-xl border border-[#a3cef1] bg-white px-2.5 py-1.5 text-xs font-medium text-[#274c77] focus:border-[#6096ba] focus:outline-none disabled:opacity-50"
                      >
                        <option value="">-- Tiada Jabatan --</option>
                        {departments.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.department_code ? `${d.department_code} - ${d.name}` : d.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-3.5 text-center">
                      <select
                        value={u.role || 'User'}
                        disabled={isSelf || isSaving}
                        onChange={(e) =>
                          updateUserField(u, { role: e.target.value }, `Tukar peranan kepada ${e.target.value}`)
                        }
                        className="rounded-xl border border-[#a3cef1] bg-white px-3 py-1.5 text-xs font-bold text-[#274c77] focus:border-[#6096ba] focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <option value="User">User</option>
                        <option value="Officer">Officer</option>
                        <option value="Admin">Admin</option>
                      </select>
                    </td>
                    <td className="px-3 py-3.5 text-center">
                      <button
                        type="button"
                        disabled={isSelf || isSaving}
                        onClick={() =>
                          updateUserField(
                            u,
                            { is_active: !active },
                            !active ? 'Aktifkan akaun pengguna' : 'Nyahaktifkan akaun pengguna'
                          )
                        }
                        className={`rounded-full px-3 py-1 text-xs font-bold transition disabled:cursor-not-allowed disabled:opacity-50 ${
                          active
                            ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200'
                            : 'bg-rose-100 text-rose-700 hover:bg-rose-200'
                        }`}
                      >
                        {isSaving ? 'Menyimpan...' : active ? 'Aktif' : 'Disekat'}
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
  );
}