import { Suspense, type ReactNode } from 'react';
import { redirect } from 'next/navigation';
import { connection } from 'next/server';
import { createClient } from '../../lib/supabase/server';

export const metadata = {
  title: 'Portal Pegawai · Sistem Stor MDR',
};

export default function OfficerDashboardLayout({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#f4effc] text-sm font-semibold text-[#6d55b8]">
          Mengesahkan sesi pegawai...
        </div>
      }
    >
      <OfficerAuthGate>{children}</OfficerAuthGate>
    </Suspense>
  );
}

async function OfficerAuthGate({ children }: { children: ReactNode }) {
  await connection();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/');
  }

  const { data: profile, error: profileError } = await supabase
    .from('users')
    .select('role, is_active')
    .eq('id', user.id)
    .maybeSingle();

  if (profileError) {
    // Do not redirect to login on a transient DB hiccup; let client retry safely
    return <>{children}</>;
  }

  const role = (profile?.role ?? '').trim().toLowerCase();

  if (!profile || profile.is_active === false) {
    redirect('/');
  }

  if (role !== 'officer' && role !== 'admin') {
    redirect('/staf');
  }

  return <>{children}</>;
}
