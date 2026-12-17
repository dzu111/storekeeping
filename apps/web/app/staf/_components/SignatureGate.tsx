'use client';

import Link from 'next/link';
import Icon from './Icon';

// Shown wherever a first-time user (no users.signature_data) could try to submit.
// submit_request snapshots signature_data into requests.requester_signature, so a request sent
// without a signature leaves the KEW.PS-8 "Pemohon" box blank permanently.
export default function SignatureGate({ compact = false }: { compact?: boolean }) {
  return (
    <div role="alert" className="rounded-3xl border-[3px] border-amber-500 bg-amber-50 p-5 sm:p-6">
      <div className="flex items-start gap-4">
        <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-amber-500 text-white">
          <Icon name="pen" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xl font-extrabold text-amber-950">Tandatangan Digital Belum Ditetapkan</p>
          {!compact && (
            <p className="mt-2 text-lg leading-relaxed text-amber-950">
              Sila tetapkan tandatangan digital anda <strong>sebelum menghantar permohonan</strong>. Tandatangan ini akan dicetak
              pada borang KEW.PS-8 (ruangan Pemohon) dan tidak boleh ditambah selepas permohonan dihantar.
            </p>
          )}
          <Link
            href="/staf/tetapan#tandatangan"
            className="mt-4 inline-flex min-h-14 items-center gap-2 rounded-2xl bg-amber-600 px-6 text-lg font-extrabold text-white shadow hover:bg-amber-700"
          >
            <Icon name="pen" className="h-5 w-5" /> Tetapkan Tandatangan Sekarang
          </Link>
        </div>
      </div>
    </div>
  );
}
