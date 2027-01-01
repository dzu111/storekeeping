'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { processRequest } from './action';
import { createClient } from '../../../../lib/supabase/client';

const glass =
  'rounded-[32px] border border-[#e9d5ff]/80 bg-[#f5f3ff]/75 backdrop-blur-xl shadow-[0_10px_40px_-10px_rgba(39,76,119,0.20)]';

type ModelLabel = 'Model Lama' | 'Model Baru';
type ModelBatchInfo = {
  item_id: number;
  model_label: ModelLabel;
  qty_remaining: number;
  next_unit_price: number;
  batch_count: number;
};

type ItemInfo = { name: string; item_code: string; current_stock: number; unit: string };
type Row = {
  id: number;
  item_id: number;
  qty_requested: number;
  qty_approved: number;
  model_label?: ModelLabel | null;
  note_officer?: string | null;
  qty_received?: number | null;
  note_receipt?: string | null;
  items: ItemInfo | ItemInfo[] | null;
};

export default function ApprovalClient({
  requestId,
  status,
  initialItems,
  onDone,
}: {
  requestId: number;
  status: string;
  initialItems: any[];
  onDone?: () => void;
}) {
  const router = useRouter();
  const readOnly = status !== 'Pending';

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [rejectMode, setRejectMode] = useState(false);
  const [rejectReason, setRejectReason] = useState('');

  // The officer signs the form by approving. Their saved digital signature (Tetapan > Profil)
  // is stamped on the form together with the date and time of approval.
  const [signature, setSignature] = useState<string | null | undefined>(undefined); // undefined = loading
  const [signerName, setSignerName] = useState('');
  const [modelBatches, setModelBatches] = useState<Map<number, ModelBatchInfo[]>>(new Map());

  useEffect(() => {
    const ids = Array.from(new Set((initialItems as Row[]).map((r) => r.item_id).filter(Boolean)));
    if (ids.length === 0) return;
    createClient()
      .rpc('get_item_model_batches_for_officer', { p_item_ids: ids })
      .then(({ data, error: bErr }) => {
        if (bErr || !data) return;
        const map = new Map<number, ModelBatchInfo[]>();
        for (const b of data as ModelBatchInfo[]) {
          const arr = map.get(b.item_id) ?? [];
          arr.push(b);
          map.set(b.item_id, arr);
        }
        setModelBatches(map);
        if (!readOnly) {
          setRows((rs) =>
            rs.map((r) => {
              const batches = map.get(r.item_id) ?? [];
              const mInfo = batches.find((b) => b.model_label === r.selectedModel);
              const modelStock = mInfo ? mInfo.qty_remaining : 0;
              const nextMax = Math.max(0, Math.min(r.requested, modelStock));
              return {
                ...r,
                max: nextMax,
                approved: Math.min(r.approved, nextMax),
              };
            })
          );
        }
      });
  }, [initialItems, readOnly]);

  useEffect(() => {
    if (readOnly) return;
    (async () => {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) return setSignature(null);
      const { data } = await supabase
        .from('users')
        .select('full_name, jawatan, signature_data')
        .eq('id', user.id)
        .single();
      setSignature(data?.signature_data || null);
      setSignerName([data?.full_name, data?.jawatan].filter(Boolean).join(' · '));
    })();
  }, [readOnly]);

  const [rows, setRows] = useState(() =>
    (initialItems as Row[]).map((r) => {
      const info = Array.isArray(r.items) ? r.items[0] : r.items;
      const stock = info?.current_stock ?? 0;
      const max = Math.min(r.qty_requested, stock);
      const reqModel: ModelLabel = r.model_label === 'Model Baru' ? 'Model Baru' : 'Model Lama';
      return {
        id: r.id,
        item_id: r.item_id,
        requested: r.qty_requested,
        stock,
        name: info?.name ?? 'Item tidak dijumpai',
        code: info?.item_code ?? '',
        unit: info?.unit ?? '',
        max,
        // Pending: start at the most that can be approved. Otherwise show what was approved.
        approved: readOnly ? r.qty_approved ?? 0 : max,
        note: r.note_officer ?? '',
        received: r.qty_received ?? 0,
        noteReceipt: r.note_receipt ?? '',
        requestedModel: reqModel,
        selectedModel: reqModel,
        modelOverrideReason: '',
      };
    })
  );

  const setQty = (id: number, qty: number) =>
    setRows((rs) => rs.map((r) => (r.id === id && qty >= 0 && qty <= r.max ? { ...r, approved: qty } : r)));

  const setNote = (id: number, note: string) =>
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, note } : r)));

  const setRowModel = (id: number, model: ModelLabel) => {
    const target = rows.find((r) => r.id === id);
    if (!target) return;
    if (
      rows.some(
        (other) =>
          other.id !== id &&
          other.item_id === target.item_id &&
          other.selectedModel === model
      )
    ) {
      setError(
        'Model tersebut sudah dipilih pada baris lain bagi item yang sama dalam permohonan ini.'
      );
      return;
    }
    setError('');
    setRows((rs) =>
      rs.map((r) => {
        if (r.id !== id) return r;
        const batches = modelBatches.get(r.item_id) ?? [];
        const mInfo = batches.find((b) => b.model_label === model);
        const modelStock = mInfo ? mInfo.qty_remaining : r.stock;
        const nextMax = Math.max(0, Math.min(r.requested, modelStock));
        return {
          ...r,
          selectedModel: model,
          max: nextMax,
          approved: nextMax,
          modelOverrideReason: model === r.requestedModel ? '' : r.modelOverrideReason,
        };
      })
    );
  };

  const setModelOverrideReason = (id: number, reason: string) =>
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, modelOverrideReason: reason } : r)));

  const totalApproved = rows.reduce((s, r) => s + r.approved, 0);
  const totalRequested = rows.reduce((s, r) => s + r.requested, 0);
  const isPartial = rows.some((r) => r.approved < r.requested);
  const allZero = totalApproved === 0;

  // Called after a successful approve or reject
  const finish = () => {
    if (onDone) onDone(); // used by the single-page dashboard
    else router.push('/dashboard'); // used by the standalone review page
  };

  const handleApprove = async () => {
    setError('');
    // KEW.PS-8: a reduced quantity must be explained in the Catatan column
    if (!signature) {
      setError('Tandatangan digital belum ditetapkan. Sila tetapkan di Tetapan Sistem > Profil sebelum meluluskan.');
      return;
    }
    const seenModelKeys = new Set<string>();
    for (const r of rows) {
      const k = `${r.item_id}::${r.selectedModel}`;
      if (seenModelKeys.has(k)) {
        setError(
          `Terdapat dua baris dengan item dan model yang sama (${r.name} · ${r.selectedModel}). Sila pilih model yang berbeza.`
        );
        return;
      }
      seenModelKeys.add(k);
    }
    const missing = rows.find((r) => r.approved < r.requested && !r.note.trim());
    if (missing) {
      setError(`Sila isi catatan bagi "${missing.name}" kerana kuantiti dikurangkan.`);
      return;
    }
    const missingModelReason = rows.find(
      (r) => r.selectedModel !== r.requestedModel && !r.modelOverrideReason.trim()
    );
    if (missingModelReason) {
      setError(`Sila nyatakan sebab pertukaran model bagi "${missingModelReason.name}".`);
      return;
    }
    setLoading(true);
    const res = await processRequest(
      requestId,
      'Approved',
      rows.map((r) => ({
        id: r.id,
        approved_qty: r.approved,
        note: r.note,
        model_label: r.selectedModel,
        model_override_reason:
          r.selectedModel !== r.requestedModel
            ? r.modelOverrideReason.trim() || undefined
            : undefined,
      }))
    );
    if ('error' in res) {
      setError(res.error);
      setLoading(false);
      return;
    }
    finish();
  };

  const handleReject = async () => {
    if (!rejectReason.trim()) {
      setError('Sila nyatakan sebab penolakan.');
      return;
    }
    setError('');
    setLoading(true);
    const res = await processRequest(requestId, 'Rejected', [], rejectReason);
    if ('error' in res) {
      setError(res.error);
      setLoading(false);
      return;
    }
    finish();
  };

  return (
    <>
      {/* ---------------- LEFT: items ---------------- */}
      <section className={`${glass} min-w-0 p-4 sm:p-6 lg:p-8`}>
        <div className="mb-6 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl font-bold text-[#5138a1] sm:text-2xl">Senarai Item</h2>
          <p className="text-sm text-slate-600">
            Diluluskan <span className="font-bold text-[#5138a1]">{totalApproved}</span> / Dimohon {totalRequested} unit
          </p>
        </div>

        {rows.length === 0 ? (
          <div className="p-8 text-center font-medium text-slate-500">
            Tiada item ditemui untuk permohonan ini. Semak kebenaran (RLS) jadual request_items dan nama lajur
            (qty_requested, qty_approved).
          </div>
        ) : (
          <div className="overflow-x-auto rounded-2xl bg-white/85 p-4 shadow-sm">
            <table className="w-full text-left text-sm text-slate-600">
              <thead className="border-b border-[#e9d5ff]/70 text-xs font-bold uppercase tracking-wider text-[#6d55b8]">
                <tr>
                  <th className="pb-3">Item</th>
                  <th className="pb-3 text-center">Dimohon</th>
                  <th className="pb-3 text-center">{readOnly ? 'Diluluskan' : 'Lulus'}</th>
                  {status === 'Received' && <th className="pb-3 text-center">Diterima</th>}
                  <th className="pb-3 pl-3">Catatan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f5f3ff]">
                {rows.map((r) => {
                  const batches = modelBatches.get(r.item_id) ?? [];
                  const hasMultipleModels = batches.length > 1;
                  const activeBatch = batches.find((b) => b.model_label === r.selectedModel);
                  const effectiveStock = activeBatch ? activeBatch.qty_remaining : r.stock;
                  const short = effectiveStock < r.requested;
                  const modelChanged = r.selectedModel !== r.requestedModel;
                  return (
                    <tr key={r.id} className="transition-colors hover:bg-[#e9d5ff]/15">
                      <td className="py-4 pr-3">
                        <p className="font-semibold text-[#5138a1]">{r.name}</p>
                        <p className="text-xs text-[#6d55b8]">
                          {r.code} · Stok semasa {r.stock} {r.unit}
                        </p>
                        {(hasMultipleModels || r.requestedModel === 'Model Baru') && (
                          <div className="mt-1.5 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="rounded-md bg-[#f5f3ff] px-2 py-0.5 font-bold text-[#5138a1]">
                                Dimohon: {r.requestedModel}
                              </span>
                              {batches.map((b) => (
                                <span
                                  key={b.model_label}
                                  className="rounded-md border border-slate-200 bg-white px-2 py-0.5 font-semibold text-slate-600"
                                >
                                  {b.model_label}: {b.qty_remaining} · RM {Number(b.next_unit_price).toFixed(2)}
                                </span>
                              ))}
                            </div>
                            {!readOnly && hasMultipleModels && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="text-[11px] font-semibold text-slate-500">Keluarkan:</span>
                                {(['Model Lama', 'Model Baru'] as const).map((m) => {
                                  const mBatch = batches.find((b) => b.model_label === m);
                                  const usedByOther = rows.some(
                                    (other) =>
                                      other.id !== r.id &&
                                      other.item_id === r.item_id &&
                                      other.selectedModel === m
                                  );
                                  const disabled = !mBatch || mBatch.qty_remaining <= 0 || usedByOther;
                                  return (
                                    <button
                                      key={m}
                                      type="button"
                                      disabled={loading || disabled}
                                      title={
                                        usedByOther
                                          ? 'Model ini sudah dipilih pada baris lain bagi item yang sama'
                                          : undefined
                                      }
                                      onClick={() => setRowModel(r.id, m)}
                                      className={`rounded-lg border px-2 py-0.5 text-[11px] font-bold transition ${
                                        r.selectedModel === m
                                          ? 'border-[#5138a1] bg-[#5138a1] text-white'
                                          : 'border-slate-200 bg-white text-[#5138a1] hover:bg-[#f5f3ff]'
                                      } disabled:opacity-40`}
                                    >
                                      {m}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                            {!readOnly && modelChanged && (
                              <input
                                type="text"
                                value={r.modelOverrideReason}
                                onChange={(e) => setModelOverrideReason(r.id, e.target.value)}
                                placeholder="Wajib: sebab tukar model..."
                                className="w-full rounded-lg border border-amber-400 bg-amber-50/50 px-2.5 py-1 text-xs text-[#5138a1] focus:outline-none focus:ring-2 focus:ring-amber-400"
                              />
                            )}
                          </div>
                        )}
                        {!readOnly && short && (
                          <p className="mt-0.5 text-xs font-bold text-rose-600">
                            {effectiveStock === 0 ? 'Stok habis' : `Stok ${r.selectedModel} hanya ${effectiveStock}`}
                          </p>
                        )}
                      </td>
                      <td className="py-4 text-center">
                        <span className="text-lg font-bold text-[#5138a1]">{r.requested}</span>
                      </td>
                      <td className="py-4 text-center">
                        {readOnly ? (
                          <span className="text-lg font-bold text-[#5138a1]">{r.approved}</span>
                        ) : (
                          <div className="flex items-center justify-center gap-3">
                            <button
                              type="button"
                              aria-label="Kurang"
                              disabled={loading || r.approved <= 0}
                              onClick={() => setQty(r.id, r.approved - 1)}
                              className="flex h-8 w-8 items-center justify-center rounded-full border border-[#6d55b8]/50 bg-white font-bold text-[#5138a1] shadow-sm transition hover:bg-[#e9d5ff]/30 disabled:opacity-30"
                            >
                              −
                            </button>
                            <span className="w-8 text-center text-lg font-bold text-[#5138a1]">{r.approved}</span>
                            <button
                              type="button"
                              aria-label="Tambah"
                              disabled={loading || r.approved >= r.max}
                              onClick={() => setQty(r.id, r.approved + 1)}
                              className="flex h-8 w-8 items-center justify-center rounded-full border border-[#6d55b8]/50 bg-white font-bold text-[#5138a1] shadow-sm transition hover:bg-[#e9d5ff]/30 disabled:opacity-30"
                            >
                              +
                            </button>
                          </div>
                        )}
                      </td>
                      {status === 'Received' && (
                        <td className="py-4 text-center">
                          <span className={`text-lg font-bold ${r.received < r.approved ? 'text-rose-600' : 'text-[#5138a1]'}`}>
                            {r.received}
                          </span>
                        </td>
                      )}
                      <td className="py-4 pl-3">
                        {readOnly ? (
                          <span className="text-xs text-slate-600">
                            {r.note || '-'}
                            {status === 'Received' && r.noteReceipt && (
                              <span className="mt-1 block font-semibold text-rose-600">Penerimaan: {r.noteReceipt}</span>
                            )}
                          </span>
                        ) : (
                          <input
                            type="text"
                            value={r.note}
                            disabled={loading}
                            onChange={(e) => setNote(r.id, e.target.value)}
                            placeholder={r.approved < r.requested ? 'Wajib: sebab dikurangkan' : 'Pilihan'}
                            className={`w-full min-w-[150px] rounded-lg border bg-white px-3 py-1.5 text-xs text-[#5138a1] focus:outline-none focus:ring-2 focus:ring-[#6d55b8] ${
                              r.approved < r.requested && !r.note.trim() ? 'border-amber-400' : 'border-[#e9d5ff]'
                            }`}
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ---------------- RIGHT: actions ---------------- */}
      <section className={`${glass} flex flex-col justify-between gap-4 p-5 sm:p-6`}>
        {readOnly ? (
          <div className="my-auto rounded-2xl border border-[#e9d5ff]/70 bg-white/85 p-5 text-center text-sm text-slate-600">
            <p className="font-bold text-[#5138a1]">Permohonan ini telah diproses.</p>
            <p className="mt-1 text-xs">Tiada tindakan lanjut diperlukan di halaman ini.</p>
          </div>
        ) : rejectMode ? (
          <div className="space-y-4">
            <h3 className="text-lg font-bold text-rose-700">Tolak Permohonan</h3>
            <textarea
              className="w-full rounded-xl border border-rose-200 bg-white p-3 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-rose-500"
              rows={4}
              placeholder="Nyatakan sebab penolakan (akan dipaparkan kepada pemohon)..."
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
            />
            {error && <p className="text-xs font-medium text-rose-600">{error}</p>}
            <div className="flex gap-2">
              <button
                onClick={() => {
                  setRejectMode(false);
                  setError('');
                }}
                disabled={loading}
                className="flex-1 rounded-xl border border-[#6d55b8]/40 bg-white py-3 text-sm font-semibold text-[#5138a1] transition hover:bg-[#f5f3ff] disabled:opacity-50"
              >
                Batal
              </button>
              <button
                onClick={handleReject}
                disabled={loading}
                className="flex-1 rounded-xl bg-rose-600 py-3 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50"
              >
                {loading ? 'Memproses...' : 'Sahkan Tolak'}
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-auto space-y-3">
            {error && (
              <p className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-600">
                {error}
              </p>
            )}

            <div className="rounded-2xl border border-[#e9d5ff] bg-white/90 p-3.5">
              <p className="mb-1 text-xs font-bold uppercase tracking-wide text-[#6d55b8]">
                Tandatangan Pegawai Pelulus
              </p>
              {signature === undefined ? (
                <p className="text-xs text-slate-400">Memuatkan...</p>
              ) : signature ? (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={signature.startsWith('data:image') ? signature : `data:image/png;base64,${signature}`}
                    alt="Tandatangan"
                    className="h-12 object-contain"
                  />
                  <p className="mt-1 text-xs font-semibold text-[#5138a1]">{signerName}</p>
                  <p className="text-[11px] text-slate-500">
                    Akan dicop pada borang bersama tarikh dan masa kelulusan.
                  </p>
                </>
              ) : (
                <p className="text-xs font-semibold text-rose-600">
                  Belum ada tandatangan digital. Tetapkan di Tetapan Sistem &gt; Profil sebelum meluluskan.
                </p>
              )}
            </div>

            <button
              onClick={() => {
                setRejectMode(true);
                setError('');
              }}
              disabled={loading}
              className="w-full rounded-2xl border-2 border-rose-200 bg-rose-50 py-3.5 text-sm font-bold text-rose-600 shadow-sm transition hover:bg-rose-100 disabled:opacity-50"
            >
              Tolak Permohonan
            </button>

            <button
              onClick={handleApprove}
              disabled={loading || allZero || !signature}
              className={`w-full rounded-2xl py-3.5 text-sm font-bold text-white shadow-lg transition hover:-translate-y-0.5 disabled:opacity-50 disabled:hover:translate-y-0 ${
                isPartial ? 'bg-amber-500 hover:bg-amber-600' : 'bg-[#5138a1] hover:bg-[#432b85]'
              }`}
            >
              {loading ? 'Memproses...' : isPartial ? 'Lulus Sebahagian' : 'Luluskan Permohonan'}
            </button>

            {allZero && (
              <p className="text-center text-xs font-medium text-slate-500">
                Tiada kuantiti diluluskan. Gunakan “Tolak Permohonan”.
              </p>
            )}
            {isPartial && !allZero && (
              <p className="text-center text-xs font-medium text-amber-600">
                Kuantiti diluluskan kurang daripada yang dimohon.
              </p>
            )}
          </div>
        )}
      </section>
    </>
  );
}