import { Suspense } from 'react';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createClient } from '../../../../../lib/supabase/server'; // 5 levels up for this deep route
import PrintClient from './PrintClient';

// KEW.PS-8 print page. All data comes from ONE database function (get_kewps8), which only
// lets the request owner or an officer/admin read it. The form itself is drawn by
// lib/kewps8Html.ts, the same file the mobile app can use.
export default function KewPS8PrintPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-slate-600">Memuatkan borang KEW.PS-8...</div>}>
      <KewPS8PrintContent params={params} />
    </Suspense>
  );
}

async function KewPS8PrintContent({ params }: { params: Promise<{ id: string }> }) {
  await cookies(); // Prevent Next.js build crash
  const { id } = await params;
  const requestId = Number(id);
  if (!Number.isInteger(requestId) || requestId <= 0) redirect('/dashboard');

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/');

  // Restrict KEW.PS-8 form viewing/printing strictly to Admin role only
  const { data: me } = await supabase
    .from('users')
    .select('role')
    .eq('id', user.id)
    .maybeSingle();
  const role = (me?.role ?? '').trim().toLowerCase();
  if (role !== 'admin') {
    if (role === 'officer') redirect('/dashboard');
    if (role === 'user') redirect('/staf');
    redirect('/');
  }

  const { data, error } = await supabase.rpc('get_kewps8', { p_request_id: requestId });
  if (error || !data) {
    console.error('get_kewps8:', error?.message);
    redirect('/dashboard');
  }

  // Pull the manual No. BPSI saved by Admin (safe fallback if null)
  const { data: reqRow } = await supabase
    .from('requests')
    .select('bpsi_no')
    .eq('id', requestId)
    .maybeSingle();

  const mergedData = {
    ...data,
    bpsi_no: reqRow?.bpsi_no ?? data.bpsi_no ?? null,
  };

  return <PrintClient requestId={requestId} data={mergedData} />;
}