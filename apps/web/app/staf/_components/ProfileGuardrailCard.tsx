'use client';

import Link from 'next/link';
import { useStaff } from './StaffProvider';
import Icon from './Icon';
import { getProfileGuardrail } from '../_lib/staff';

export default function ProfileGuardrailCard({ context = 'home' }: { context?: 'home' | 'cart' }) {
  const { profile } = useStaff();
  const g = getProfileGuardrail(profile);

  if (!g.isIncomplete) return null;

  const title =
    context === 'cart' && g.missingSignature
      ? 'Tandatangan Digital Diperlukan'
      : 'Lengkapkan Profil Anda';

  return (
    <div role="alert" className="rounded-[20px] border-[1.5px] border-[#fcd34d] bg-[#fffbeb] p-4 shadow-[0_2px_6px_rgba(0,0,0,0.04)]">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#fef3c7] text-[#b45309]">
          <Icon name="alert" className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-extrabold text-[#92400e]">{title}</p>
          <p className="mt-1 text-[13px] leading-[19px] text-[#78350f]">
            Sila lengkapkan maklumat berikut di Tetapan sebelum membuat permohonan: <strong>{g.missingFields.join(', ')}</strong>.
          </p>
          <div className="mt-3">
            <Link
              href={g.missingSignature ? '/staf/tetapan#tandatangan' : '/staf/tetapan'}
              className="inline-flex items-center gap-1.5 rounded-[12px] bg-[#d97706] px-4 py-2.5 text-[13px] font-extrabold text-white transition hover:bg-amber-700"
            >
              <Icon name="settings" className="h-4 w-4" />
              {context === 'cart' ? 'Ke Tetapan' : 'Lengkapkan Profil'}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
