'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

// Direct visits to /staf/permohonan route to Halaman Utama (Status Permohonan), matching apps/mobile 1:1.
export default function StaffRequestsRedirectPage() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/staf');
  }, [router]);

  return (
    <div className="flex flex-1 items-center justify-center py-20">
      <div className="h-8 w-8 animate-spin rounded-full border-4 border-[#e9d5ff] border-t-[#5138a1]" />
    </div>
  );
}
