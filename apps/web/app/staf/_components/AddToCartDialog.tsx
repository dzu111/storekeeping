'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { useStaff } from './StaffProvider';
import Icon from './Icon';

export type DialogItem = {
  id: number;
  item_code: string | null;
  name: string;
  unit: string | null;
  current_stock: number;
};

// Quantity + "Catatan Item KEW.PS-8" dialog (mirrors the mobile "Tambah ke Troli" modal).
export default function AddToCartDialog({ item, onClose }: { item: DialogItem | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const { cart, addToCart } = useStaff();
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState(false);

  const inCart = item ? cart.find((c) => c.item_id === item.id)?.qty ?? 0 : 0;
  const maxMore = item ? Math.max(0, item.current_stock - inCart) : 0;

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (item) {
      setQty(1);
      setNote(cart.find((c) => c.item_id === item.id)?.note ?? '');
      setError(null);
      setAdded(false);
      if (!d.open) d.showModal();
    } else if (d.open) {
      d.close();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item]);

  const submit = () => {
    if (!item) return;
    const err = addToCart(item, qty, note);
    if (err) {
      setError(err);
      return;
    }
    setAdded(true);
  };

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={onClose}
      className="m-auto w-[min(94vw,34rem)] rounded-3xl border-0 bg-white p-0 text-slate-900 shadow-2xl backdrop:bg-black/60"
    >
      {item && (
        <div className="p-6 sm:p-7">
          {added ? (
            <div className="text-center">
              <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-green-100 text-green-800">
                <Icon name="check" className="h-9 w-9" />
              </div>
              <p className="mt-4 text-2xl font-extrabold">Ditambah ke Troli</p>
              <p className="mt-2 text-lg text-slate-800">
                {item.name} · {qty} {item.unit}
              </p>
              <div className="mt-6 grid gap-3 sm:grid-cols-2">
                <button type="button" onClick={onClose} className="min-h-14 rounded-2xl border-2 border-slate-300 px-4 text-lg font-bold text-slate-800 hover:bg-slate-50">
                  Teruskan Memilih
                </button>
                <Link href="/staf/troli" onClick={onClose} className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-[#5138a1] px-4 text-lg font-bold text-white hover:bg-[#432b85]">
                  <Icon name="cart" className="h-5 w-5" /> Lihat Troli
                </Link>
              </div>
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-2xl font-extrabold">Tambah ke Troli</p>
                  <p className="mt-1 text-lg font-semibold text-slate-800">
                    {item.item_code ? `${item.item_code} · ` : ''}
                    {item.name}
                  </p>
                </div>
                <button type="button" onClick={onClose} aria-label="Tutup" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl text-slate-700 hover:bg-slate-100">
                  <Icon name="x" className="h-7 w-7" />
                </button>
              </div>

              <p className="mt-3 rounded-2xl bg-[#f5f3ff] px-4 py-3 text-lg font-bold text-[#3b2780]">
                Baki Semasa: {item.current_stock} {item.unit}
                {inCart > 0 && <span className="block text-base font-semibold text-slate-800">Sudah dalam troli: {inCart} {item.unit}</span>}
              </p>

              <label className="mt-5 block text-lg font-bold" htmlFor="staf-qty">
                Kuantiti Dipohon
              </label>
              <div className="mt-2 flex items-center gap-3">
                <button
                  type="button"
                  aria-label="Kurangkan kuantiti"
                  onClick={() => setQty((q) => Math.max(1, q - 1))}
                  disabled={qty <= 1}
                  className="flex h-16 w-16 items-center justify-center rounded-2xl border-2 border-[#5138a1] bg-white text-[#3b2780] disabled:border-slate-300 disabled:text-slate-400"
                >
                  <Icon name="minus" className="h-7 w-7" />
                </button>
                <input
                  id="staf-qty"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={maxMore || undefined}
                  value={qty}
                  onChange={(e) => setQty(Math.max(0, parseInt(e.target.value || '0', 10)))}
                  className="h-16 w-full min-w-0 flex-1 rounded-2xl border-2 border-slate-300 text-center text-3xl font-extrabold focus:border-[#5138a1] focus:outline-none focus:ring-4 focus:ring-[#5138a1]/20"
                />
                <button
                  type="button"
                  aria-label="Tambah kuantiti"
                  onClick={() => setQty((q) => Math.min(maxMore || q + 1, q + 1))}
                  disabled={qty >= maxMore}
                  className="flex h-16 w-16 items-center justify-center rounded-2xl border-2 border-[#5138a1] bg-white text-[#3b2780] disabled:border-slate-300 disabled:text-slate-400"
                >
                  <Icon name="plus" className="h-7 w-7" />
                </button>
              </div>

              <label className="mt-5 block text-lg font-bold" htmlFor="staf-note">
                Catatan Item KEW.PS-8 <span className="font-semibold text-slate-700">(Pilihan)</span>
              </label>
              <textarea
                id="staf-note"
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Cth: Kegunaan mesyuarat / pejabat..."
                className="mt-2 w-full rounded-2xl border-2 border-slate-300 px-4 py-3 text-lg placeholder:text-slate-500 focus:border-[#5138a1] focus:outline-none focus:ring-4 focus:ring-[#5138a1]/20"
              />

              {error && (
                <p role="alert" className="mt-4 rounded-2xl border-2 border-red-300 bg-red-50 px-4 py-3 text-base font-bold text-red-800">
                  {error}
                </p>
              )}

              <div className="mt-6 grid grid-cols-2 gap-3">
                <button type="button" onClick={onClose} className="min-h-14 rounded-2xl border-2 border-slate-300 text-lg font-bold text-slate-800 hover:bg-slate-50">
                  Batal
                </button>
                <button
                  type="button"
                  onClick={submit}
                  disabled={maxMore <= 0}
                  className="min-h-14 rounded-2xl bg-[#5138a1] text-lg font-extrabold text-white hover:bg-[#432b85] disabled:bg-slate-400"
                >
                  Tambah
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </dialog>
  );
}
