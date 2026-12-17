'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useStaff } from '../_components/StaffProvider';

// Direct visits to /staf/troli open the 1:1 global Troli Permohonan modal on Halaman Utama.
export default function StaffCartRedirectPage() {
  const router = useRouter();
  const { setIsCartOpen } = useStaff();

  useEffect(() => {
    setIsCartOpen(true);
    router.replace('/staf');
  }, [router, setIsCartOpen]);

  return (
    <div className="flex flex-1 items-center justify-center py-20">
      <div className="h-8 w-8 animate-spin rounded-full border-4 border-[#e9d5ff] border-t-[#5138a1]" />
    </div>
  );
}
