import { Suspense, type ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { createClient } from '../../lib/supabase/server';
import { PROFILE_COLUMNS, type StaffProfile } from './_lib/staff';
import StaffProvider from './_components/StaffProvider';
import StaffShell from './_components/StaffShell';
import InactiveNotice from './_components/InactiveNotice';
import StaffLoading from './loading';

export const metadata = {
  title: 'Portal Staf · Sistem Stor MDR',
};

// Staff portal (role "User"), also reachable by active Officers/Admins.
// The session read sits inside a Suspense boundary (required with cacheComponents).
export default function StaffLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<StaffLoading />}>
      <StaffGate>{children}</StaffGate>
    </Suspense>
  );
}

async function StaffGate({ children }: { children: ReactNode }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect('/');

  const { data: profile } = await supabase
    .from('users')
    .select(PROFILE_COLUMNS)
    .eq('id', user.id)
    .maybeSingle<StaffProfile>();

  if (!profile) {
    return (
      <InactiveNotice
        title="Profil Tidak Dijumpai"
        message="Akaun log masuk anda belum mempunyai profil kakitangan. Sila hubungi Pentadbir Sistem (Admin) di Stor Pusat / Jabatan Perbendaharaan."
      />
    );
  }

  const role = (profile.role ?? '').trim().toLowerCase();
  if (role === 'admin') {
    redirect('/admin');
  }
  if (role === 'officer') {
    redirect('/dashboard');
  }

  // Fetch department info and drawer categories in parallel to eliminate client-side waterfall
  const [depRes, catRes] = await Promise.all([
    profile.department_id
      ? supabase
          .from('departments')
          .select('name, department_code')
          .eq('id', profile.department_id)
          .maybeSingle()
      : Promise.resolve({ data: null }),
    supabase.from('categories').select('id, name').order('sort_order', { ascending: true }),
  ]);

  const departmentName = depRes.data?.name ?? '';
  const departmentCode = depRes.data?.department_code ?? '';
  const initialCategories = (catRes.data as { id: number; name: string }[]) ?? [];

  return (
    <StaffProvider
      initialProfile={profile}
      initialCategories={initialCategories}
      email={user.email ?? ''}
      departmentName={departmentName}
      departmentCode={departmentCode}
    >
      <StaffShell>{children}</StaffShell>
    </StaffProvider>
  );
}
