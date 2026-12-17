import { Suspense } from 'react';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { createClient } from '../../lib/supabase/server';
import AdminLoading from './loading';
import AdminShellClient, {
  type AdminStats,
  type AdminTab,
} from './_components/AdminShellClient';

const VALID_TABS = new Set<AdminTab>([
  'OVERVIEW',
  'KEWPS8',
  'ARKIB_BORANG',
  'RECEIPTS',
  'kad-stok',
  'PENERIMAAN',
  'KELUARAN',
  'USERS',
  'SETTINGS',
]);

function resolveInitialTab(raw?: string): AdminTab {
  if (!raw) return 'OVERVIEW';
  if (raw === 'REPORTS') return 'SETTINGS';
  if (raw === 'STOCK') return 'kad-stok';
  if (raw === 'MOVEMENT_REPORT') return 'PENERIMAAN';
  return VALID_TABS.has(raw as AdminTab) ? (raw as AdminTab) : 'OVERVIEW';
}

function getCurrentMytYear(): number {
  return Number(
    new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).slice(0, 4)
  );
}

async function AdminPageLoader({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  await connection();
  const [supabase, resolvedSearchParams] = await Promise.all([createClient(), searchParams]);

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/');
  }

  // Fetch profile and initial overview metrics in parallel on the server
  const [profileRes, itemsRes, usersRes, pendingRes, missingBpsiRes] = await Promise.all([
    supabase
      .from('users')
      .select('full_name, jawatan, role, is_active')
      .eq('id', user.id)
      .single(),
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
  ]);

  const profile = profileRes.data;
  const role = (profile?.role ?? '').trim().toLowerCase();

  if (!profileRes.error && (!profile || profile.is_active === false)) {
    redirect('/');
  }

  if (profile) {
    if (role === 'officer') {
      redirect('/dashboard');
    }
    if (role !== 'admin') {
      redirect('/staf');
    }
  }

  const items = itemsRes.data ?? [];
  const users = usersRes.data ?? [];

  const initialStats: AdminStats = {
    totalItems: items.length,
    lowStockItems: items.filter(
      (i) => i.is_active !== false && i.current_stock > 0 && i.current_stock <= i.minimum_stock
    ).length,
    outOfStockItems: items.filter((i) => i.is_active !== false && i.current_stock === 0).length,
    totalUsers: users.length,
    totalOfficers: users.filter((u) => (u.role || '').toLowerCase() === 'officer').length,
    pendingRequests: pendingRes.count ?? 0,
    missingBpsi: missingBpsiRes.error ? 0 : (missingBpsiRes.count ?? 0),
  };

  const rawTab = Array.isArray(resolvedSearchParams?.tab)
    ? resolvedSearchParams.tab[0]
    : resolvedSearchParams?.tab;
  const initialTab = resolveInitialTab(rawTab);

  return (
    <AdminShellClient
      adminId={user.id}
      adminName={profile?.full_name || 'Admin'}
      adminJawatan={profile?.jawatan || 'Pentadbir Sistem'}
      activeYear={getCurrentMytYear()}
      initialTab={initialTab}
      initialStats={initialStats}
    />
  );
}

export default function AdminDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[] }>;
}) {
  return (
    <Suspense fallback={<AdminLoading />}>
      <AdminPageLoader searchParams={searchParams} />
    </Suspense>
  );
}
