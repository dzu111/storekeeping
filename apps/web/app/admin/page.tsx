'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '../../lib/supabase/client';
import AdminStockManager from './_components/AdminStockManager';
import AdminUserManager from './_components/AdminUserManager';
import AdminKewps8Manager from './_components/AdminKewps8Manager';
import AnnualClosingReport from './_components/AnnualClosingReport';

type AdminTab = 'OVERVIEW' | 'KEWPS8' | 'STOCK' | 'USERS' | 'REPORTS';

function getCurrentMytYear(): number {
  return Number(
    new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).slice(0, 4)
  );
}

export default function AdminDashboardPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'OVERVIEW' | 'KEWPS8' | 'STOCK' | 'USERS' | 'REPORTS'>('OVERVIEW');
  const activeYear = getCurrentMytYear();

  const [adminId, setAdminId] = useState('');
  const [adminName, setAdminName] = useState('Admin');
  const [adminJawatan, setAdminJawatan] = useState('Pentadbir Sistem');

  const [stats, setStats] = useState({
    totalItems: 0,
    lowStockItems: 0,
    outOfStockItems: 0,
    totalUsers: 0,
    totalOfficers: 0,
    pendingRequests: 0,
    missingBpsi: 0,
  });
  const [recentLogs, setRecentLogs] = useState<any[]>([]);

  const loadSummary = useCallback(async () => {
    const supabase = createClient();

    // Server-side count queries prevent hitting Supabase's 1,000-row limit over multi-year usage
    const [itemsRes, usersRes, pendingRes, missingBpsiRes, logsRes] = await Promise.all([
      supabase.from('items').select('id, current_stock, minimum_stock, is_active'),
      supabase.from('users').select('id, role, is_active'),
      supabase
        .from('requests')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'Pending'),
      supabase
        .from('requests')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'Received')
        .or('bpsi_no.is.null,bpsi_no.eq.'),
      supabase
        .from('officer_activity_logs')
        .select('id, actor_name, action_type, description, created_at')
        .order('created_at', { ascending: false })
        .limit(8),
    ]);

    const items = itemsRes.data ?? [];
    const users = usersRes.data ?? [];

    setStats({
      totalItems: items.length,
      lowStockItems: items.filter(
        (i) => i.is_active !== false && i.current_stock > 0 && i.current_stock <= i.minimum_stock
      ).length,
      outOfStockItems: items.filter((i) => i.is_active !== false && i.current_stock === 0).length,
      totalUsers: users.length,
      totalOfficers: users.filter((u) => (u.role || '').toLowerCase() === 'officer').length,
      pendingRequests: pendingRes.count ?? 0,
      missingBpsi: missingBpsiRes.error ? 0 : (missingBpsiRes.count ?? 0),
    });

    setRecentLogs(logsRes.data ?? []);
  }, []);

  useEffect(() => {
    const initAdmin = async () => {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        router.replace('/');
        return;
      }

      const { data: profile } = await supabase
        .from('users')
        .select('full_name, jawatan, role, is_active')
        .eq('id', user.id)
        .single();

      const role = (profile?.role ?? '').trim().toLowerCase();

      if (!profile || profile.is_active === false) {
        await supabase.auth.signOut();
        router.replace('/');
        return;
      }

      if (role === 'officer') {
        router.replace('/dashboard');
        return;
      }

      if (role !== 'admin') {
        await supabase.auth.signOut();
        router.replace('/');
        return;
      }

      setAdminId(user.id);
      setAdminName(profile.full_name || 'Admin');
      setAdminJawatan(profile.jawatan || 'Pentadbir Sistem');

      await loadSummary();
      setLoading(false);
    };

    initAdmin();
  }, [router, loadSummary]);

  const handleLogout = async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.replace('/');
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#e7ecef]">
        <div className="rounded-2xl border border-[#a3cef1] bg-white px-6 py-4 text-sm font-semibold text-[#274c77] shadow-sm">
          Memuatkan Panel Pentadbir MDR...
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[#e7ecef] text-slate-800">
      {/* Sidebar — Dusk Blue */}
      <aside className="flex w-72 flex-col justify-between bg-[#274c77] p-6 text-white shadow-xl">
        <div>
          <div className="border-b border-[#a3cef1]/25 pb-5">
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-bold uppercase tracking-widest text-[#a3cef1]">
                Majlis Daerah Raub
              </p>
              <span className="rounded-full bg-[#6096ba]/40 px-2.5 py-0.5 text-[11px] font-bold text-[#a3cef1]">
                {activeYear}
              </span>
            </div>
            <h1 className="mt-1 text-xl font-extrabold tracking-tight text-white">Sistem Stor MDR</h1>
            <p className="mt-0.5 text-xs text-[#a3cef1]/85">Panel Pentadbir (Admin)</p>
          </div>

          <nav className="mt-6 space-y-1.5">
            <button
              type="button"
              onClick={() => setActiveTab('OVERVIEW')}
              className={`flex w-full items-center justify-between rounded-2xl px-4 py-3 text-left text-sm font-semibold transition ${
                activeTab === 'OVERVIEW'
                  ? 'bg-[#e7ecef] text-[#274c77] shadow-md'
                  : 'text-[#e7ecef]/85 hover:bg-[#6096ba]/30 hover:text-white'
              }`}
            >
              <span>Ringkasan Sistem</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('KEWPS8')}
              className={`flex w-full items-center justify-between rounded-2xl px-4 py-3 text-left text-sm font-semibold transition ${
                activeTab === 'KEWPS8'
                  ? 'bg-[#e7ecef] text-[#274c77] shadow-md'
                  : 'text-[#e7ecef]/85 hover:bg-[#6096ba]/30 hover:text-white'
              }`}
            >
              <span>Borang Permohonan Stok</span>
              {stats.missingBpsi > 0 && (
                <span className="rounded-full bg-[#a3cef1] px-2 py-0.5 text-[11px] font-bold text-[#274c77]">
                  {stats.missingBpsi}
                </span>
              )}
            </button>

            <button
            type="button"
            onClick={() => setActiveTab('REPORTS')}
            className={`flex w-full items-center justify-between rounded-2xl px-4 py-3 text-left text-sm font-bold transition ${
              activeTab === 'REPORTS'
                ? 'bg-white text-[#274c77] shadow-sm'
                : 'text-white/85 hover:bg-white/10 hover:text-white'
            }`}
          >
            <span>Penyata &amp; Laporan</span>
          </button>

            <button
              type="button"
              onClick={() => setActiveTab('STOCK')}
              className={`flex w-full items-center justify-between rounded-2xl px-4 py-3 text-left text-sm font-semibold transition ${
                activeTab === 'STOCK'
                  ? 'bg-[#e7ecef] text-[#274c77] shadow-md'
                  : 'text-[#e7ecef]/85 hover:bg-[#6096ba]/30 hover:text-white'
              }`}
            >
              <span>Stok & Katalog</span>
              {stats.lowStockItems + stats.outOfStockItems > 0 && (
                <span className="rounded-full bg-[#a3cef1] px-2 py-0.5 text-[11px] font-bold text-[#274c77]">
                  {stats.lowStockItems + stats.outOfStockItems}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('USERS')}
              className={`flex w-full items-center justify-between rounded-2xl px-4 py-3 text-left text-sm font-semibold transition ${
                activeTab === 'USERS'
                  ? 'bg-[#e7ecef] text-[#274c77] shadow-md'
                  : 'text-[#e7ecef]/85 hover:bg-[#6096ba]/30 hover:text-white'
              }`}
            >
              <span>Pengguna & Peranan</span>
              <span
                className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                  activeTab === 'USERS'
                    ? 'bg-[#274c77] text-white'
                    : 'bg-[#6096ba]/45 text-[#e7ecef]'
                }`}
              >
                {stats.totalUsers}
              </span>
            </button>
          </nav>
        </div>

        {/* Profile & Sign Out */}
        <div className="border-t border-[#a3cef1]/25 pt-5">
          <div className="mb-4 rounded-2xl border border-[#a3cef1]/20 bg-[#6096ba]/20 p-3.5">
            <p className="truncate text-sm font-bold text-white">{adminName}</p>
            <p className="truncate text-xs text-[#a3cef1]">{adminJawatan}</p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full rounded-2xl bg-rose-600 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-rose-700"
          >
            Log Keluar
          </button>
        </div>
      </aside>

      {/* Main Content — Platinum Canvas */}
      <main className="flex-1 overflow-y-auto p-8">
        <div className="mx-auto max-w-6xl">
          {activeTab === 'OVERVIEW' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-2xl font-bold text-[#274c77]">Ringkasan Pentadbiran Stor</h2>
                  <p className="text-xs text-slate-600">
                    Pemantauan keseluruhan inventori stor, borang permohonan stok, akaun pengguna, dan rekod aktiviti sistem.
                  </p>
                </div>
                <span className="rounded-full border border-[#a3cef1] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#274c77] shadow-sm">
                  Tahun Semasa: <strong className="text-[#6096ba]">{activeYear}</strong>
                </span>
              </div>

              {/* KPI Cards */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-3xl border border-[#a3cef1]/70 bg-white p-5 shadow-sm">
                  <p className="text-xs font-semibold uppercase text-[#6096ba]">Belum Ada No. BPSI</p>
                  <p className="mt-2 text-3xl font-extrabold text-[#274c77]">{stats.missingBpsi}</p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('KEWPS8')}
                    className="mt-3 text-xs font-bold text-[#6096ba] transition hover:text-[#274c77] hover:underline"
                  >
                    Isi No. BPSI &rarr;
                  </button>
                </div>

                <div className="rounded-3xl border border-[#a3cef1]/70 bg-white p-5 shadow-sm">
                  <p className="text-xs font-semibold uppercase text-[#6096ba]">Jumlah Item Katalog</p>
                  <p className="mt-2 text-3xl font-extrabold text-[#274c77]">{stats.totalItems}</p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('STOCK')}
                    className="mt-3 text-xs font-bold text-[#6096ba] transition hover:text-[#274c77] hover:underline"
                  >
                    Urus katalog &rarr;
                  </button>
                </div>

                <div className="rounded-3xl border border-[#a3cef1]/70 bg-white p-5 shadow-sm">
                  <p className="text-xs font-semibold uppercase text-[#6096ba]">Stok Kritikal / Habis</p>
                  <p className="mt-2 text-3xl font-extrabold text-rose-600">
                    {stats.lowStockItems + stats.outOfStockItems}
                  </p>
                  <p className="mt-3 text-xs text-slate-500">
                    {stats.outOfStockItems} habis · {stats.lowStockItems} paras rendah
                  </p>
                </div>

                <div className="rounded-3xl border border-[#a3cef1]/70 bg-white p-5 shadow-sm">
                  <p className="text-xs font-semibold uppercase text-[#6096ba]">Kakitangan Berdaftar</p>
                  <p className="mt-2 text-3xl font-extrabold text-[#274c77]">{stats.totalUsers}</p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('USERS')}
                    className="mt-3 text-xs font-bold text-[#6096ba] transition hover:text-[#274c77] hover:underline"
                  >
                    {stats.totalOfficers} Pegawai Pelulus · {stats.pendingRequests} menunggu &rarr;
                  </button>
                </div>
              </div>

              {/* Quick Actions */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <button
                  type="button"
                  onClick={() => setActiveTab('KEWPS8')}
                  className="flex items-center justify-between rounded-3xl bg-[#274c77] p-6 text-left text-white shadow-sm transition hover:bg-[#1e3b5c]"
                >
                  <div>
                    <p className="text-base font-bold">Borang Permohonan Stok</p>
                    <p className="mt-1 text-xs text-[#a3cef1]">
                      Isi No. BPSI secara manual dan cetak borang rasmi.
                    </p>
                  </div>
                  <span className="text-xl font-bold text-[#a3cef1]">&rarr;</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('STOCK')}
                  className="flex items-center justify-between rounded-3xl border border-[#6096ba]/40 bg-white p-6 text-left shadow-sm transition hover:border-[#274c77] hover:bg-[#a3cef1]/15"
                >
                  <div>
                    <p className="text-base font-bold text-[#274c77]">Rekod Stok Masuk & Item</p>
                    <p className="mt-1 text-xs text-slate-500">
                      Tambah baki stok pembekal atau daftar item baharu.
                    </p>
                  </div>
                  <span className="text-xl font-bold text-[#6096ba]">&rarr;</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('USERS')}
                  className="flex items-center justify-between rounded-3xl border border-[#6096ba]/40 bg-white p-6 text-left shadow-sm transition hover:border-[#274c77] hover:bg-[#a3cef1]/15"
                >
                  <div>
                    <p className="text-base font-bold text-[#274c77]">Peranan & Jabatan Staf</p>
                    <p className="mt-1 text-xs text-slate-500">
                      Lantik Pegawai Pelulus atau urus akaun kakitangan.
                    </p>
                  </div>
                  <span className="text-xl font-bold text-[#6096ba]">&rarr;</span>
                </button>
              </div>

              {/* Recent Audit Logs */}
              <div className="rounded-3xl border border-[#a3cef1]/70 bg-white p-6 shadow-sm">
                <h3 className="text-base font-bold text-[#274c77]">Log Aktiviti Terkini</h3>
                {recentLogs.length === 0 ? (
                  <p className="mt-4 text-xs text-slate-400">Tiada rekod aktiviti terkini.</p>
                ) : (
                  <div className="mt-4 divide-y divide-[#e7ecef]">
                    {recentLogs.map((log) => (
                      <div key={log.id} className="flex items-start justify-between gap-4 py-3 text-xs">
                        <div>
                          <span className="font-bold text-[#274c77]">{log.actor_name || 'Sistem'}: </span>
                          <span className="text-slate-600">{log.description}</span>
                        </div>
                        <span className="shrink-0 text-[11px] font-medium text-[#6096ba]">
                          {log.created_at
                            ? new Date(log.created_at).toLocaleString('ms-MY', {
                                timeZone: 'Asia/Kuala_Lumpur',
                                day: '2-digit',
                                month: 'short',
                                year: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'KEWPS8' && <AdminKewps8Manager onSaved={loadSummary} />}

          {activeTab === 'STOCK' && <AdminStockManager onStockChanged={loadSummary} />}

          {activeTab === 'USERS' && adminId && <AdminUserManager currentAdminId={adminId} />}

          {activeTab === 'REPORTS' && <AnnualClosingReport />}
          
        </div>
      </main>
    </div>
  );
}