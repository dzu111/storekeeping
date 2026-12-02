'use client';

import { useCallback, useEffect, useState } from 'react';
import { createClient } from '../../../lib/supabase/client';

function getCurrentMytYear(): number {
  return Number(
    new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).slice(0, 4)
  );
}

export default function AdminStockManager({ onStockChanged }: { onStockChanged?: () => void }) {
  const currentMytYear = getCurrentMytYear();
  const [items, setItems] = useState<any[]>([]);
  const [categories, setCategories] = useState<any[]>([]);
  const [subcategories, setSubcategories] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Stock-In Modal State
  const [stockInItem, setStockInItem] = useState<any | null>(null);
  const [stockInQty, setStockInQty] = useState('10');
  const [stockInNote, setStockInNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Add/Edit Item Modal State
  const [editingItem, setEditingItem] = useState<any | null>(null);
  const [itemForm, setItemForm] = useState({
    item_code: '',
    name: '',
    category_id: '',
    subcategory_id: '',
    unit: 'Unit',
    unit_price: '0.00',
    minimum_stock: '5',
    current_stock: '0',
    search_keywords: '',
    is_active: true,
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    const supabase = createClient();
    const [itemRes, catRes, subRes] = await Promise.all([
      supabase.from('items').select('*').order('item_code', { ascending: true }),
      supabase.from('categories').select('id, name').order('sort_order'),
      supabase.from('subcategories').select('id, category_id, name').order('sort_order'),
    ]);
    setItems(itemRes.data ?? []);
    setCategories(catRes.data ?? []);
    setSubcategories(subRes.data ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const openNewItemModal = () => {
    setEditingItem({ id: null });
    setItemForm({
      item_code: '',
      name: '',
      category_id: categories[0]?.id ? String(categories[0].id) : '',
      subcategory_id: '',
      unit: 'Unit',
      unit_price: '0.00',
      minimum_stock: '5',
      current_stock: '0',
      search_keywords: '',
      is_active: true,
    });
  };

  const openEditItemModal = (item: any) => {
    setEditingItem(item);
    setItemForm({
      item_code: item.item_code ?? '',
      name: item.name ?? '',
      category_id: item.category_id ? String(item.category_id) : '',
      subcategory_id: item.subcategory_id ? String(item.subcategory_id) : '',
      unit: item.unit ?? 'Unit',
      unit_price: String(item.unit_price ?? '0.00'),
      minimum_stock: String(item.minimum_stock ?? 0),
      current_stock: String(item.current_stock ?? 0),
      search_keywords: item.search_keywords ?? '',
      is_active: item.is_active !== false,
    });
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemForm.name.trim() || !itemForm.item_code.trim()) {
      setMsg({ type: 'err', text: 'Kod item dan nama item wajib diisi.' });
      return;
    }
    setSubmitting(true);
    setMsg(null);
    const supabase = createClient();

    const parsedPrice = Math.max(0, Number(itemForm.unit_price) || 0);
    const initialQty = Math.max(0, Math.floor(Number(itemForm.current_stock) || 0));

    const payload: any = {
      item_code: itemForm.item_code.trim(),
      name: itemForm.name.trim(),
      category_id: itemForm.category_id ? Number(itemForm.category_id) : null,
      subcategory_id: itemForm.subcategory_id ? Number(itemForm.subcategory_id) : null,
      unit: itemForm.unit.trim() || 'Unit',
      unit_price: parsedPrice,
      minimum_stock: Math.max(0, Number(itemForm.minimum_stock) || 0),
      search_keywords: itemForm.search_keywords.trim() || null,
      is_active: itemForm.is_active,
    };

    if (editingItem?.id) {
      const { error } = await supabase.from('items').update(payload).eq('id', editingItem.id);
      setSubmitting(false);
      if (error) {
        setMsg({ type: 'err', text: error.message });
        return;
      }
      setEditingItem(null);
      setMsg({ type: 'ok', text: 'Maklumat item dikemaskini.' });
      await loadData();
      onStockChanged?.();
      return;
    }

    // New item: insert with current_stock = 0, then record OPENING ledger transaction if initialQty > 0
    const { data: createdItem, error: insertError } = await supabase
      .from('items')
      .insert({ ...payload, current_stock: 0 })
      .select('id')
      .single();

    if (insertError || !createdItem) {
      setSubmitting(false);
      setMsg({ type: 'err', text: insertError?.message || 'Gagal mendaftar item baharu.' });
      return;
    }

    if (initialQty > 0) {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      const { error: txError } = await supabase.from('inventory_transactions').insert({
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

      if (txError) {
        setSubmitting(false);
        setMsg({
          type: 'err',
          text: `Item didaftarkan tetapi gagal merekod baki awal: ${txError.message}`,
        });
        await loadData();
        return;
      }
    }

    setSubmitting(false);
    setEditingItem(null);
    setMsg({ type: 'ok', text: 'Item baharu berjaya ditambah.' });
    await loadData();
    onStockChanged?.();
  };

  const handleStockIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!stockInItem) return;
    const qty = Number(stockInQty);
    if (!Number.isInteger(qty) || qty <= 0) {
      setMsg({ type: 'err', text: 'Kuantiti stok masuk tidak sah.' });
      return;
    }

    setSubmitting(true);
    setMsg(null);
    const supabase = createClient();

    const {
      data: { user },
    } = await supabase.auth.getUser();

    // Generate annual receipt reference (TERIMA/YYYY/00001) so receipts reset every Jan 1 MYT
    const { data: receiptRef } = await supabase.rpc('generate_kew_ps_number', {
      p_prefix: 'TERIMA',
    });

    const newStock = (Number(stockInItem.current_stock) || 0) + qty;
    const noteText = stockInNote.trim();

    // Insert RECEIVE transaction into ledger; database trigger updates items.current_stock automatically
    const { error: txError } = await supabase.from('inventory_transactions').insert({
      item_id: stockInItem.id,
      transaction_type: 'RECEIVE',
      quantity: qty,
      transaction_date: new Date().toISOString(),
      unit_price: Number(stockInItem.unit_price ?? 0),
      balance_after: newStock,
      reference_no: (receiptRef as string) || `TERIMA/${currentMytYear}`,
      remarks: noteText || null,
      created_by: user?.id ?? null,
    });

    if (txError) {
      setSubmitting(false);
      setMsg({ type: 'err', text: `Gagal merekod stok masuk: ${txError.message}` });
      return;
    }

    // Record audit log entry (non-blocking)
    if (user) {
      await supabase.from('officer_activity_logs').insert({
        user_id: user.id,
        actor_name: 'Admin Sistem',
        action_type: 'STOCK_IN',
        description: `Tambah stok +${qty} ${stockInItem.unit} untuk ${stockInItem.name}${
          noteText ? ` (${noteText})` : ''
        }`,
      });
    }

    setSubmitting(false);
    setMsg({
      type: 'ok',
      text: `Berjaya menambah +${qty} ${stockInItem.unit} ke ${stockInItem.name}${
        receiptRef ? ` (${receiptRef})` : ''
      }.`,
    });
    setStockInItem(null);
    setStockInQty('10');
    setStockInNote('');
    await loadData();
    onStockChanged?.();
  };

  const filtered = items.filter((i) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      (i.name || '').toLowerCase().includes(q) ||
      (i.item_code || '').toLowerCase().includes(q) ||
      (i.search_keywords || '').toLowerCase().includes(q)
    );
  });

  const filteredSubs = subcategories.filter((s) => String(s.category_id) === itemForm.category_id);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-[#274c77]">Pengurusan Stok &amp; Katalog (Admin)</h2>
          <p className="text-xs text-slate-600">
            Tambah stok masuk ke lejar audit, kemaskini paras minimum, dan urus katalog 202 item stor.
          </p>
        </div>
        <button
          type="button"
          onClick={openNewItemModal}
          className="rounded-2xl bg-[#274c77] px-5 py-2.5 text-sm font-bold text-white shadow-md transition hover:bg-[#1e3b5c]"
        >
          + Tambah Item Baharu
        </button>
      </div>

      {msg && (
        <div
          className={`rounded-2xl border p-3.5 text-sm font-medium ${
            msg.type === 'ok'
              ? 'border-[#6096ba] bg-[#a3cef1]/30 text-[#274c77]'
              : 'border-rose-200 bg-rose-50 text-rose-700'
          }`}
        >
          {msg.text}
        </div>
      )}

      <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Cari nama item, kod stok, atau kata kunci..."
        className="w-full rounded-2xl border border-[#a3cef1] bg-white px-4 py-3 text-sm text-[#274c77] shadow-sm focus:border-[#6096ba] focus:outline-none focus:ring-2 focus:ring-[#6096ba]"
      />

      {loading ? (
        <p className="py-10 text-center text-sm font-semibold text-[#6096ba]">Memuatkan katalog stor...</p>
      ) : (
        <div className="overflow-x-auto rounded-3xl border border-[#a3cef1] bg-white p-4 shadow-sm">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="border-b border-[#a3cef1]/70 bg-[#e7ecef]/70 text-xs font-bold uppercase text-[#274c77]">
              <tr>
                <th className="rounded-tl-xl px-3 py-3">Kod</th>
                <th className="py-3">Perihal Stok</th>
                <th className="py-3 text-center">Baki Semasa</th>
                <th className="py-3 text-center">Paras Min.</th>
                <th className="py-3 text-center">Status</th>
                <th className="rounded-tr-xl px-3 py-3 text-right">Tindakan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e7ecef]">
              {filtered.map((item) => {
                const isLow = item.current_stock <= item.minimum_stock;
                return (
                  <tr key={item.id} className="transition hover:bg-[#a3cef1]/15">
                    <td className="px-3 py-3 font-mono text-xs font-bold text-[#6096ba]">{item.item_code}</td>
                    <td className="py-3 font-semibold text-[#274c77]">{item.name}</td>
                    <td className="py-3 text-center">
                      <span
                        className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                          item.current_stock === 0
                            ? 'bg-rose-100 text-rose-700'
                            : isLow
                            ? 'bg-amber-100 text-amber-700'
                            : 'bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        {item.current_stock} {item.unit}
                      </span>
                    </td>
                    <td className="py-3 text-center text-xs font-semibold text-[#274c77]">{item.minimum_stock}</td>
                    <td className="py-3 text-center">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          item.is_active !== false
                            ? 'bg-[#a3cef1]/45 text-[#274c77]'
                            : 'bg-[#e7ecef] text-slate-500'
                        }`}
                      >
                        {item.is_active !== false ? 'Aktif' : 'Tidak Aktif'}
                      </span>
                    </td>
                    <td className="px-3 py-3 text-right">
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setStockInItem(item);
                            setStockInQty('10');
                            setStockInNote('');
                          }}
                          className="rounded-xl bg-[#6096ba] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#274c77]"
                        >
                          + Stok Masuk
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditItemModal(item)}
                          className="rounded-xl border border-[#6096ba]/50 bg-white px-3 py-1.5 text-xs font-bold text-[#274c77] transition hover:bg-[#e7ecef]"
                        >
                          Edit
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Stock-In Modal */}
      {stockInItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#274c77]/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleStockIn}
            className="w-full max-w-md rounded-3xl border border-[#a3cef1] bg-white p-6 shadow-2xl"
          >
            <h3 className="text-lg font-bold text-[#274c77]">Rekod Stok Masuk</h3>
            <p className="mt-1 text-xs text-slate-600">
              <span className="font-mono font-bold text-[#6096ba]">{stockInItem.item_code}</span> · {stockInItem.name} (Baki semasa: {stockInItem.current_stock} {stockInItem.unit})
            </p>
            <div className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-[#274c77]">
                  Kuantiti Masuk ({stockInItem.unit})
                </label>
                <input
                  type="number"
                  min={1}
                  required
                  value={stockInQty}
                  onChange={(e) => setStockInQty(e.target.value)}
                  className="w-full rounded-xl border border-[#a3cef1] px-3 py-2 text-sm text-[#274c77] focus:border-[#6096ba] focus:outline-none focus:ring-2 focus:ring-[#6096ba]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#274c77]">
                  Rujukan LO / Invois / Catatan
                </label>
                <input
                  type="text"
                  value={stockInNote}
                  onChange={(e) => setStockInNote(e.target.value)}
                  placeholder={`Cth: LO#${currentMytYear}-089 Pembekal Alat Tulis`}
                  className="w-full rounded-xl border border-[#a3cef1] px-3 py-2 text-sm text-[#274c77] focus:border-[#6096ba] focus:outline-none focus:ring-2 focus:ring-[#6096ba]"
                />
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setStockInItem(null)}
                className="rounded-xl bg-[#e7ecef] px-4 py-2 text-sm font-semibold text-[#274c77] hover:bg-[#a3cef1]/40"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-[#274c77] px-5 py-2 text-sm font-bold text-white hover:bg-[#1e3b5c] disabled:opacity-50"
              >
                {submitting ? 'Menyimpan...' : 'Sahkan Stok Masuk'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add / Edit Item Modal */}
      {editingItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#274c77]/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleSaveItem}
            className="w-full max-w-lg rounded-3xl border border-[#a3cef1] bg-white p-6 shadow-2xl"
          >
            <h3 className="text-lg font-bold text-[#274c77]">
              {editingItem.id ? 'Kemaskini Maklumat Item' : 'Tambah Item Stor Baharu'}
            </h3>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-[#274c77]">Kod Stok *</label>
                <input
                  type="text"
                  required
                  value={itemForm.item_code}
                  onChange={(e) => setItemForm({ ...itemForm, item_code: e.target.value })}
                  className="w-full rounded-xl border border-[#a3cef1] px-3 py-2 text-sm text-[#274c77] focus:border-[#6096ba] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#274c77]">Unit Sukatan *</label>
                <input
                  type="text"
                  required
                  value={itemForm.unit}
                  onChange={(e) => setItemForm({ ...itemForm, unit: e.target.value })}
                  placeholder="Rim / Kotak / Unit"
                  className="w-full rounded-xl border border-[#a3cef1] px-3 py-2 text-sm text-[#274c77] focus:border-[#6096ba] focus:outline-none"
                />
              </div>
              <div className="col-span-2">
                <label className="mb-1 block text-xs font-bold text-[#274c77]">Perihal / Nama Stok *</label>
                <input
                  type="text"
                  required
                  value={itemForm.name}
                  onChange={(e) => setItemForm({ ...itemForm, name: e.target.value })}
                  className="w-full rounded-xl border border-[#a3cef1] px-3 py-2 text-sm text-[#274c77] focus:border-[#6096ba] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#274c77]">Kategori</label>
                <select
                  value={itemForm.category_id}
                  onChange={(e) => setItemForm({ ...itemForm, category_id: e.target.value, subcategory_id: '' })}
                  className="w-full rounded-xl border border-[#a3cef1] px-3 py-2 text-sm text-[#274c77] focus:border-[#6096ba] focus:outline-none"
                >
                  <option value="">-- Pilih Kategori --</option>
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#274c77]">Subkategori</label>
                <select
                  value={itemForm.subcategory_id}
                  onChange={(e) => setItemForm({ ...itemForm, subcategory_id: e.target.value })}
                  className="w-full rounded-xl border border-[#a3cef1] px-3 py-2 text-sm text-[#274c77] focus:border-[#6096ba] focus:outline-none"
                >
                  <option value="">-- Tiada / Semua --</option>
                  {filteredSubs.map((s) => (
                    <option key={s.id} value={s.id}>{s.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#274c77]">Harga Seunit (RM)</label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={itemForm.unit_price}
                  onChange={(e) => setItemForm({ ...itemForm, unit_price: e.target.value })}
                  className="w-full rounded-xl border border-[#a3cef1] px-3 py-2 text-sm text-[#274c77] focus:border-[#6096ba] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-[#274c77]">Paras Stok Minimum</label>
                <input
                  type="number"
                  min={0}
                  value={itemForm.minimum_stock}
                  onChange={(e) => setItemForm({ ...itemForm, minimum_stock: e.target.value })}
                  className="w-full rounded-xl border border-[#a3cef1] px-3 py-2 text-sm text-[#274c77] focus:border-[#6096ba] focus:outline-none"
                />
              </div>
              {!editingItem.id && (
                <div className="col-span-2">
                  <label className="mb-1 block text-xs font-bold text-[#274c77]">Baki Awal</label>
                  <input
                    type="number"
                    min={0}
                    value={itemForm.current_stock}
                    onChange={(e) => setItemForm({ ...itemForm, current_stock: e.target.value })}
                    className="w-full rounded-xl border border-[#a3cef1] px-3 py-2 text-sm text-[#274c77] focus:border-[#6096ba] focus:outline-none"
                  />
                </div>
              )}
              <div className="col-span-2">
                <label className="mb-1 block text-xs font-bold text-[#274c77]">Kata Kunci Carian (Pilihan)</label>
                <input
                  type="text"
                  value={itemForm.search_keywords}
                  onChange={(e) => setItemForm({ ...itemForm, search_keywords: e.target.value })}
                  placeholder="Cth: kertas a4 putih 80gsm"
                  className="w-full rounded-xl border border-[#a3cef1] px-3 py-2 text-sm text-[#274c77] focus:border-[#6096ba] focus:outline-none"
                />
              </div>
              <label className="col-span-2 flex items-center gap-2 text-xs font-semibold text-[#274c77]">
                <input
                  type="checkbox"
                  checked={itemForm.is_active}
                  onChange={(e) => setItemForm({ ...itemForm, is_active: e.target.checked })}
                  className="accent-[#274c77]"
                />
                Item aktif (dipaparkan dalam katalog permohonan mobile)
              </label>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="rounded-xl bg-[#e7ecef] px-4 py-2 text-sm font-semibold text-[#274c77] hover:bg-[#a3cef1]/40"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="rounded-xl bg-[#274c77] px-5 py-2 text-sm font-bold text-white hover:bg-[#1e3b5c] disabled:opacity-50"
              >
                {submitting ? 'Menyimpan...' : 'Simpan Item'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}