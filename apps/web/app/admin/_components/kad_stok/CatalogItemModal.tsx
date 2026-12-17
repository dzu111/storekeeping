'use client';

import { useEffect, useState } from 'react';
import { createClient } from '../../../../lib/supabase/client';
import { invalidateStockSummariesCache } from '../../_hooks/useStockSummaries';
import {
  getCachedCabinets,
  getCachedCategories,
  getCachedSubcategories,
} from '../../_lib/adminLookupCache';

export type CatalogItemModalProps = {
  /** Pass null to create a new item, or an item ID to edit an existing item. */
  itemId: number | string | null;
  onClose: () => void;
  onSaved: (message: string) => void;
};

export function CatalogItemModal({ itemId, onClose, onSaved }: CatalogItemModalProps) {
  const isEdit = itemId !== null && itemId !== undefined;
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const [categories, setCategories] = useState<any[]>([]);
  const [subcategories, setSubcategories] = useState<any[]>([]);
  const [cabinets, setCabinets] = useState<any[]>([]);

  const [form, setForm] = useState({
    item_code: '',
    name: '',
    category_id: '',
    subcategory_id: '',
    cabinet_id: '',
    unit: 'Unit',
    unit_price: '0.00',
    minimum_stock: '5',
    current_stock: '0',
    search_keywords: '',
    is_active: true,
  });

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      const supabase = createClient();
      const [cats, subs, cabs, itemRes] = await Promise.all([
        getCachedCategories(supabase),
        getCachedSubcategories(supabase),
        getCachedCabinets(supabase),
        isEdit
          ? supabase
              .from('items')
              .select(
                'id, item_code, name, category_id, subcategory_id, cabinet_id, unit, unit_price, minimum_stock, current_stock, search_keywords, is_active'
              )
              .eq('id', itemId)
              .maybeSingle()
          : Promise.resolve({ data: null, error: null }),
      ]);

      if (!active) return;
      setCategories(cats);
      setSubcategories(subs);
      setCabinets(cabs);

      if (isEdit && itemRes.data) {
        const it = itemRes.data as any;
        setForm({
          item_code: it.item_code ?? '',
          name: it.name ?? '',
          category_id: it.category_id ? String(it.category_id) : '',
          subcategory_id: it.subcategory_id ? String(it.subcategory_id) : '',
          cabinet_id: it.cabinet_id ? String(it.cabinet_id) : '',
          unit: it.unit ?? 'Unit',
          unit_price: String(Number(it.unit_price ?? 0).toFixed(2)),
          minimum_stock: String(it.minimum_stock ?? 0),
          current_stock: String(it.current_stock ?? 0),
          search_keywords: it.search_keywords ?? '',
          is_active: it.is_active !== false,
        });
      } else if (!isEdit) {
        setForm((prev) => ({
          ...prev,
          category_id: cats[0]?.id ? String(cats[0].id) : '',
        }));
      }
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [isEdit, itemId]);

  const filteredSubs = subcategories.filter((s) => String(s.category_id) === form.category_id);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!form.item_code.trim() || !form.name.trim()) {
      setError('Kod stok dan nama item wajib diisi.');
      return;
    }

    setSubmitting(true);
    const supabase = createClient();

    const parsedPrice = Math.max(0, Number(form.unit_price) || 0);
    const initialQty = Math.max(0, Math.floor(Number(form.current_stock) || 0));

    const payload: Record<string, any> = {
      item_code: form.item_code.trim(),
      name: form.name.trim(),
      category_id: form.category_id ? Number(form.category_id) : null,
      subcategory_id: form.subcategory_id ? Number(form.subcategory_id) : null,
      cabinet_id: form.cabinet_id ? Number(form.cabinet_id) : null,
      unit: form.unit.trim() || 'Unit',
      unit_price: parsedPrice,
      minimum_stock: Math.max(0, Number(form.minimum_stock) || 0),
      search_keywords: form.search_keywords.trim() || null,
      is_active: form.is_active,
    };

    if (isEdit) {
      const { error: updErr } = await supabase.from('items').update(payload).eq('id', itemId);
      setSubmitting(false);
      if (updErr) {
        setError(updErr.message);
        return;
      }
      invalidateStockSummariesCache();
      onSaved(`Maklumat item "${payload.item_code}" berjaya dikemaskini.`);
      return;
    }

    const { data: createdItem, error: insErr } = await supabase
      .from('items')
      .insert({ ...payload, current_stock: 0 })
      .select('id')
      .single();

    if (insErr || !createdItem) {
      setSubmitting(false);
      setError(insErr?.message || 'Gagal mendaftar item baharu.');
      return;
    }

    if (initialQty > 0) {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      const { error: txErr } = await supabase.from('inventory_transactions').insert({
        item_id: createdItem.id,
        transaction_type: 'OPENING',
        quantity: initialQty,
        transaction_date: new Date().toISOString(),
        unit_price: parsedPrice,
        balance_after: initialQty,
        reference_no: 'BAKI-AWAL',
        remarks: 'Baki awal pendaftaran item baharu',
        created_by: user?.id ?? null,
      });

      if (txErr) {
        setSubmitting(false);
        setError(`Item didaftarkan tetapi gagal merekod baki awal: ${txErr.message}`);
        return;
      }
    }

    invalidateStockSummariesCache();
    setSubmitting(false);
    onSaved(`Item baharu "${payload.item_code} — ${payload.name}" berjaya ditambah.`);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#5138a1]/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={isEdit ? 'Kemaskini Maklumat Item' : 'Tambah Item Stor Baharu'}
    >
      <form
        onSubmit={handleSubmit}
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-[#ede9fe] bg-white p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-lg font-bold text-[#5138a1]">
            {isEdit ? 'Kemaskini Maklumat Item' : 'Tambah Item Stor Baharu'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="rounded-lg px-2 py-1 text-xs font-bold text-slate-400 hover:bg-slate-100 hover:text-[#5138a1]"
          >
            ✕
          </button>
        </div>

        {loading ? (
          <p className="py-10 text-center text-xs font-semibold text-[#6d55b8]">
            Memuatkan maklumat item...
          </p>
        ) : (
          <>
            {error && (
              <div
                role="alert"
                className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-700"
              >
                {error}
              </div>
            )}

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-bold text-[#5138a1]">Kod Stok *</label>
                <input
                  type="text"
                  required
                  value={form.item_code}
                  onChange={(e) => setForm({ ...form, item_code: e.target.value })}
                  placeholder="Cth: A1-45"
                  className="w-full rounded-xl border border-[#e9d5ff] px-3 py-2 text-sm text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#5138a1]">Unit Sukatan *</label>
                <input
                  type="text"
                  required
                  value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: e.target.value })}
                  placeholder="Rim / Kotak / Unit"
                  className="w-full rounded-xl border border-[#e9d5ff] px-3 py-2 text-sm text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold text-[#5138a1]">Perihal / Nama Stok *</label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="w-full rounded-xl border border-[#e9d5ff] px-3 py-2 text-sm text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#5138a1]">Kategori</label>
                <select
                  value={form.category_id}
                  onChange={(e) => setForm({ ...form, category_id: e.target.value, subcategory_id: '' })}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                >
                  <option value="">-- Pilih Kategori --</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#5138a1]">Subkategori</label>
                <select
                  value={form.subcategory_id}
                  onChange={(e) => setForm({ ...form, subcategory_id: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                >
                  <option value="">-- Tiada / Semua --</option>
                  {filteredSubs.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold text-[#5138a1]">Almari / Lokasi Stor</label>
                <select
                  value={form.cabinet_id}
                  onChange={(e) => setForm({ ...form, cabinet_id: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                >
                  <option value="">-- Pilih Almari --</option>
                  {cabinets.map((cab) => (
                    <option key={cab.id} value={cab.id}>
                      {cab.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#5138a1]">Harga Seunit (RM)</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={form.unit_price}
                  onChange={(e) => setForm({ ...form, unit_price: e.target.value })}
                  className="w-full rounded-xl border border-[#e9d5ff] px-3 py-2 text-sm text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-[#5138a1]">Paras Stok Minimum</label>
                <input
                  type="number"
                  min={0}
                  value={form.minimum_stock}
                  onChange={(e) => setForm({ ...form, minimum_stock: e.target.value })}
                  className="w-full rounded-xl border border-[#e9d5ff] px-3 py-2 text-sm text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                />
              </div>

              {!isEdit && (
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-bold text-[#5138a1]">Baki Awal (OPENING)</label>
                  <input
                    type="number"
                    min={0}
                    value={form.current_stock}
                    onChange={(e) => setForm({ ...form, current_stock: e.target.value })}
                    className="w-full rounded-xl border border-[#e9d5ff] px-3 py-2 text-sm text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                  />
                </div>
              )}

              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-bold text-[#5138a1]">Kata Kunci Carian (Pilihan)</label>
                <input
                  type="text"
                  value={form.search_keywords}
                  onChange={(e) => setForm({ ...form, search_keywords: e.target.value })}
                  placeholder="Cth: kertas a4 putih 80gsm"
                  className="w-full rounded-xl border border-[#e9d5ff] px-3 py-2 text-sm text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold text-[#5138a1] sm:col-span-2">
                <input
                  type="checkbox"
                  checked={form.is_active}
                  onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                  className="accent-[#5138a1]"
                />
                Item aktif (dipaparkan dalam katalog permohonan staf)
              </label>
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-xl bg-[#f5f3ff] px-4 py-2 text-sm font-semibold text-[#5138a1] hover:bg-[#e9d5ff]/40"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-[#5138a1] px-5 py-2 text-sm font-bold text-white hover:bg-[#432b85] disabled:opacity-50"
              >
                {submitting ? 'Menyimpan...' : 'Simpan Item'}
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
