'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { createClient } from '../../../../../lib/supabase/client';
import { triggerNotificationEmail } from '../../../../../lib/triggerNotificationEmail';
import { useStaff } from '../../../_components/StaffProvider';
import Icon from '../../../_components/Icon';
import StatusBadge from '../../../_components/StatusBadge';
import { REQUEST_COLUMNS, formatDateTime, normaliseRequests, type StaffRequest } from '../../../_lib/staff';

type Line = {
  id: number;
  name: string;
  code: string;
  unit: string;
  modelLabel: string;
  qtyRequested: number;
  qtyApproved: number;
  qtyReceived: number;
  note: string;
};

// KEW.PS-8 Perakuan Penerimaan: same rules as mobile HomeScreen + confirm_receipt RPC.
export default function ConfirmReceiptPage() {
  const params = useParams<{ id: string }>();
  const requestId = Number(params?.id);
  const { profile } = useStaff();
  const [req, setReq] = useState<StaffRequest | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [overallNote, setOverallNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<null | { discrepancy: boolean }>(null);

  useEffect(() => {
    if (!Number.isInteger(requestId) || requestId <= 0) {
      setLoading(false);
      return;
    }
    (async () => {
      const { data } = await createClient()
        .from('requests')
        .select(REQUEST_COLUMNS)
        .eq('id', requestId)
        .eq('user_id', profile.id)
        .limit(1);
      const r = normaliseRequests(data)[0] ?? null;
      setReq(r);
      if (r) {
        setLines(
          r.request_items.map((ri) => {
            const approved = ri.qty_approved ?? 0;
            return {
              id: ri.id,
              name: ri.items?.name ?? 'Item tidak dijumpai',
              code: ri.items?.item_code ?? '',
              unit: ri.items?.unit ?? '',
              modelLabel: ri.model_label === 'Model Baru' ? 'Model Baru' : 'Model Lama',
              qtyRequested: ri.qty_requested ?? 0,
              qtyApproved: approved,
              qtyReceived: approved, // default: received in full
              note: ri.note_receipt ?? '',
            };
          })
        );
      }
      setLoading(false);
    })();
  }, [requestId, profile.id]);

  const setQty = (id: number, qty: number) =>
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, qtyReceived: Math.max(0, Math.min(l.qtyApproved, Number.isFinite(qty) ? qty : 0)) } : l)));
  const setNote = (id: number, note: string) => setLines((prev) => prev.map((l) => (l.id === id ? { ...l, note } : l)));

  const hasDiscrepancy = lines.some((l) => l.qtyReceived < l.qtyApproved);
  const missingShortLineNote = lines.some((l) => l.qtyReceived < l.qtyApproved && !l.note.trim());

  const submit = async () => {
    setError('');
    if (hasDiscrepancy && missingShortLineNote && !overallNote.trim()) {
      setError('Sila isi catatan pada setiap item yang diterima kurang, atau isi catatan perbezaan keseluruhan.');
      return;
    }
    setSubmitting(true);
    const supabase = createClient();
    const {
      data: { user: activeUser },
      error: authErr,
    } = await supabase.auth.getUser();
    if (!authErr && (!activeUser || activeUser.id !== profile.id)) {
      setSubmitting(false);
      setError(
        'Sesi log masuk anda telah bertukar kepada akaun lain (mungkin di tab pelayar lain). Sila log masuk semula sebagai pemohon.'
      );
      return;
    }

    const { error: err } = await supabase.rpc('confirm_receipt', {
      p_request_id: requestId,
      p_lines: lines.map((l) => ({ id: l.id, qty_received: l.qtyReceived, note: l.note.trim() || null })),
      p_note: overallNote.trim() || null,
    });
    setSubmitting(false);
    if (err) {
      setError(err.message || 'Gagal mengesahkan penerimaan.');
      return;
    }
    // Non-blocking email notification to Admin(s) reminding to insert No. BPSI
    triggerNotificationEmail({
      event: 'receipt_confirmed',
      requestId,
    });
    setDone({ discrepancy: hasDiscrepancy });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const backLink = (
    <Link href="/staf/permohonan" className="inline-flex min-h-12 items-center gap-2 rounded-2xl px-2 text-lg font-bold text-[#3b2780] hover:underline">
      <Icon name="back" className="h-5 w-5" /> Kembali ke Permohonan Saya
    </Link>
  );

  if (loading) return <p className="py-10 text-center text-lg text-slate-700">Memuatkan permohonan...</p>;

  if (done) {
    return (
      <div className="mx-auto flex max-w-2xl flex-col items-center gap-5 rounded-3xl border-[3px] border-green-600 bg-white p-8 text-center">
        <div className="flex h-20 w-20 items-center justify-center rounded-full bg-green-100 text-green-800">
          <Icon name="check" className="h-11 w-11" />
        </div>
        <h1 className="text-3xl font-extrabold">Pengesahan Berjaya</h1>
        <p className="text-xl text-slate-800">
          {done.discrepancy
            ? 'Penerimaan direkodkan dengan laporan perbezaan. Pegawai Stor & Admin telah dimaklumkan.'
            : 'Terima kasih! Penerimaan barangan telah disahkan dan Pegawai Stor telah dimaklumkan.'}
        </p>
        <div className="w-full">
          <Link href="/staf/permohonan" className="flex min-h-16 w-full items-center justify-center gap-2 rounded-2xl bg-[#5138a1] px-5 text-lg font-extrabold text-white hover:bg-[#432b85]">
            <Icon name="list" /> Kembali ke Permohonan Saya
          </Link>
        </div>
      </div>
    );
  }

  if (!req || req.status !== 'Approved') {
    return (
      <div className="flex flex-col gap-4">
        {backLink}
        <div className="rounded-3xl border-2 border-slate-200 bg-white p-8 text-center">
          <p className="text-2xl font-extrabold">Pengesahan Tidak Diperlukan</p>
          <p className="mt-2 text-lg text-slate-800">
            {!req
              ? 'Permohonan tidak dijumpai atau bukan milik anda.'
              : 'Hanya permohonan berstatus "Diluluskan · Sedia Diambil" boleh disahkan penerimaannya.'}
          </p>
          {req && (
            <div className="mt-4">
              <StatusBadge status={req.status} large />
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {backLink}
      <div>
        <h1 className="text-3xl font-extrabold">Pengesahan Penerimaan</h1>
        <p className="mt-1 text-lg text-slate-800">
          Permohonan KEW.PS-8 #{req.id} · Diluluskan {formatDateTime(req.approved_at)}
        </p>
      </div>

      <p className="rounded-2xl bg-[#f5f3ff] p-4 text-lg font-semibold text-[#2e1f66]">
        Sila semak kuantiti fizikal yang diterima daripada Stor Pusat. Jika kurang daripada yang diluluskan, kurangkan kuantiti dan isi ruangan Catatan.
      </p>

      <ul className="flex flex-col gap-3">
        {lines.map((l) => {
          const short = l.qtyReceived < l.qtyApproved;
          const notApproved = l.qtyApproved === 0;
          return (
            <li key={l.id} className={`rounded-3xl border-2 bg-white p-5 ${short ? 'border-amber-500 bg-amber-50' : 'border-slate-200'}`}>
              <div className="flex flex-col gap-4 md:flex-row md:items-center">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-lg font-extrabold leading-snug">
                      {l.code ? `${l.code} · ` : ''}
                      {l.name}
                    </p>
                    {l.modelLabel === 'Model Baru' && (
                      <span className="rounded-md bg-[#f5f3ff] px-2.5 py-0.5 text-xs font-extrabold text-[#5138a1]">
                        Model Baru
                      </span>
                    )}
                  </div>
                  <p className="text-base font-semibold text-slate-800">
                    Diluluskan: {l.qtyApproved} {l.unit} (Dimohon: {l.qtyRequested})
                  </p>
                </div>
                {notApproved ? (
                  <p className="text-base font-bold text-slate-700">Tidak diluluskan</p>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="mr-1 text-base font-bold">Diterima:</span>
                    <button
                      type="button"
                      aria-label={`Kurangkan kuantiti diterima ${l.name}`}
                      onClick={() => setQty(l.id, l.qtyReceived - 1)}
                      disabled={submitting || l.qtyReceived <= 0}
                      className="flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-[#5138a1] bg-white text-[#3b2780] disabled:border-slate-300 disabled:text-slate-400"
                    >
                      <Icon name="minus" />
                    </button>
                    <input
                      type="number"
                      inputMode="numeric"
                      aria-label={`Kuantiti diterima ${l.name}`}
                      min={0}
                      max={l.qtyApproved}
                      value={l.qtyReceived}
                      onChange={(e) => setQty(l.id, parseInt(e.target.value || '0', 10))}
                      className="h-14 w-20 rounded-2xl border-2 border-slate-300 text-center text-2xl font-extrabold focus:border-[#5138a1] focus:outline-none"
                    />
                    <button
                      type="button"
                      aria-label={`Tambah kuantiti diterima ${l.name}`}
                      onClick={() => setQty(l.id, l.qtyReceived + 1)}
                      disabled={submitting || l.qtyReceived >= l.qtyApproved}
                      className="flex h-14 w-14 items-center justify-center rounded-2xl border-2 border-[#5138a1] bg-white text-[#3b2780] disabled:border-slate-300 disabled:text-slate-400"
                    >
                      <Icon name="plus" />
                    </button>
                  </div>
                )}
              </div>
              {!notApproved && (
                <label className="mt-3 block">
                  <span className={`text-base font-bold ${short ? 'text-amber-950' : 'text-slate-800'}`}>
                    {short ? 'Catatan perbezaan item ini (KEW.PS-8) — wajib' : 'Catatan penerimaan KEW.PS-8 (pilihan)'}
                  </span>
                  <input
                    type="text"
                    value={l.note}
                    onChange={(e) => setNote(l.id, e.target.value)}
                    disabled={submitting}
                    placeholder={short ? 'Cth: Hanya 3 unit diterima kerana...' : 'Pilihan'}
                    className={`mt-1 h-14 w-full rounded-2xl border-2 px-4 text-lg placeholder:text-slate-500 focus:outline-none ${
                      short && !l.note.trim() ? 'border-amber-500 bg-white' : 'border-slate-300'
                    } focus:border-[#5138a1]`}
                  />
                </label>
              )}
            </li>
          );
        })}
      </ul>

      {hasDiscrepancy && (
        <section className="rounded-3xl border-[3px] border-amber-500 bg-amber-50 p-5">
          <p className="flex items-center gap-2 text-xl font-extrabold text-amber-950">
            <Icon name="alert" /> Catatan Perbezaan Keseluruhan
          </p>
          <p className="mt-1 text-lg text-amber-950">
            {missingShortLineNote
              ? 'Sila nyatakan sebab perbezaan kuantiti yang diterima untuk makluman Pegawai Stor:'
              : 'Catatan tambahan keseluruhan (pilihan kerana catatan item telah diisi):'}
          </p>
          <textarea
            rows={3}
            value={overallNote}
            onChange={(e) => setOverallNote(e.target.value)}
            disabled={submitting}
            placeholder="Contoh: Stok fizikal tidak mencukupi di kaunter stor..."
            className="mt-3 w-full rounded-2xl border-2 border-amber-400 bg-white px-4 py-3 text-lg placeholder:text-slate-500 focus:border-[#5138a1] focus:outline-none"
          />
        </section>
      )}

      {error && (
        <p role="alert" className="rounded-2xl border-2 border-red-300 bg-red-50 p-4 text-lg font-bold text-red-800">
          {error}
        </p>
      )}

      <div className="sticky bottom-24 z-20 rounded-3xl border-2 border-slate-200 bg-white p-4 shadow-xl lg:bottom-4">
        <button
          type="button"
          onClick={submit}
          disabled={submitting}
          className={`flex min-h-16 w-full items-center justify-center gap-3 rounded-2xl px-6 text-xl font-extrabold text-white disabled:opacity-60 ${
            hasDiscrepancy ? 'bg-amber-700 hover:bg-amber-800' : 'bg-green-700 hover:bg-green-800'
          }`}
        >
          <Icon name="check" className="h-7 w-7" />
          {submitting ? 'Menghantar...' : hasDiscrepancy ? 'Sahkan Dengan Laporan Perbezaan' : 'Sahkan & Maklumkan Pegawai'}
        </button>
      </div>
    </div>
  );
}
