'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '../../../lib/supabase/client';

export default function InactiveNotice({ title, message }: { title: string; message: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  const logout = async () => {
    setBusy(true);
    await createClient().auth.signOut();
    window.location.href = '/';
  };

  return (
    <div className="flex min-h-screen w-full items-center justify-center bg-[#f4effc] p-5">
      <div className="w-full max-w-lg rounded-3xl border-2 border-amber-300 bg-white p-8 text-center shadow-xl">
        <div className="mx-auto mb-5 flex h-20 w-20 items-center justify-center rounded-full bg-amber-100 text-4xl" aria-hidden>
          ⏳
        </div>
        <h1 className="text-2xl font-extrabold text-slate-900 sm:text-3xl">{title}</h1>
        <p className="mt-4 text-lg leading-relaxed text-slate-800">{message}</p>
        <div className="mt-8 flex flex-col gap-3">
          <button
            type="button"
            onClick={() => router.refresh()}
            className="min-h-14 w-full rounded-2xl border-2 border-[#5138a1] bg-[#f5f3ff] px-5 text-lg font-bold text-[#3b2780] hover:bg-[#ede9fe]"
          >
            Semak Semula Status
          </button>
          <button
            type="button"
            onClick={logout}
            disabled={busy}
            className="min-h-14 w-full rounded-2xl bg-red-700 px-5 text-lg font-bold text-white hover:bg-red-800 disabled:opacity-60"
          >
            {busy ? 'Log keluar...' : 'Log Keluar'}
          </button>
        </div>
      </div>
    </div>
  );
}
