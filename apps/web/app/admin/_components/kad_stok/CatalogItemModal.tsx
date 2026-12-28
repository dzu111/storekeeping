'use client';

import { useEffect, useRef, useState } from 'react';
import { createClient } from '../../../../lib/supabase/client';
import {
  ITEM_IMAGES_STORAGE_BUCKET,
  extractItemImagesStoragePath,
  isPlaceholderItemImage,
  resolveItemImageUrl,
} from '../../../../lib/itemImages';
import { invalidateStockSummariesCache } from '../../_hooks/useStockSummaries';
import {
  getCachedCabinets,
  getCachedCategories,
  getCachedSubcategories,
} from '../../_lib/adminLookupCache';

const MAX_IMAGE_BYTES = 2 * 1024 * 1024; // 2 MB
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_IMAGE_EXT_RE = /\.(jpe?g|png|webp)$/i;

/**
 * Downscales an image client-side via <canvas> (max 600px width, ~0.82 quality)
 * with zero external dependencies. Falls back to the original File if canvas
 * processing is unavailable.
 */
async function downscaleImageForUpload(
  file: File
): Promise<{ blob: Blob; ext: string; contentType: string }> {
  const fallbackExt =
    file.type === 'image/png'
      ? 'png'
      : file.type === 'image/webp'
      ? 'webp'
      : 'jpg';
  const fallbackType = ALLOWED_IMAGE_TYPES.has(file.type) ? file.type : 'image/jpeg';

  try {
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Gagal membaca fail gambar.'));
        el.src = objectUrl;
      });

      const maxDim = 600;
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const targetW = Math.max(1, Math.round(img.naturalWidth * scale));
      const targetH = Math.max(1, Math.round(img.naturalHeight * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        return { blob: file, ext: fallbackExt, contentType: fallbackType };
      }
      ctx.drawImage(img, 0, 0, targetW, targetH);

      // Prefer WebP for compact uploads; fallback to JPEG
      const webpBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/webp', 0.82)
      );
      if (webpBlob && webpBlob.type === 'image/webp' && webpBlob.size > 0 && webpBlob.size <= MAX_IMAGE_BYTES) {
        return { blob: webpBlob, ext: 'webp', contentType: 'image/webp' };
      }

      const jpegBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.82)
      );
      if (jpegBlob && jpegBlob.size > 0 && jpegBlob.size <= MAX_IMAGE_BYTES) {
        return { blob: jpegBlob, ext: 'jpg', contentType: 'image/jpeg' };
      }
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    // Fallback cleanly to original file
  }

  return { blob: file, ext: fallbackExt, contentType: fallbackType };
}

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

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [originalImageUrl, setOriginalImageUrl] = useState<string | null>(null);
  const [currentImageUrl, setCurrentImageUrl] = useState<string | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null);
  const [imageError, setImageError] = useState('');
  const [previewFailed, setPreviewFailed] = useState(false);

  const todayMytIsoDate = () =>
    new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' });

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
    opening_unit_price: '',
    opening_model_label: 'Model Lama' as 'Model Lama' | 'Model Baru',
    opening_date: todayMytIsoDate(),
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
              .from('v_items_officer')
              .select(
                'id, item_code, name, category_id, subcategory_id, cabinet_id, unit, unit_price, minimum_stock, current_stock, search_keywords, is_active, image_url'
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
        setOriginalImageUrl(it.image_url ?? null);
        setCurrentImageUrl(it.image_url ?? null);
        setPreviewFailed(false);
        setForm({
          item_code: it.item_code ?? '',
          name: it.name ?? '',
          category_id: it.category_id ? String(it.category_id) : '',
          subcategory_id: it.subcategory_id ? String(it.subcategory_id) : '',
          cabinet_id: it.cabinet_id ? String(it.cabinet_id) : '',
          unit: it.unit ?? 'Unit',
          unit_price: (() => {
            const n = Number(it.unit_price ?? 0);
            const s = n.toFixed(4).replace(/\.?0+$/, '');
            const dec = s.includes('.') ? s.split('.')[1].length : 0;
            return dec < 2 ? n.toFixed(2) : s;
          })(),
          minimum_stock: String(it.minimum_stock ?? 0),
          current_stock: String(it.current_stock ?? 0),
          opening_unit_price: '',
          opening_model_label: 'Model Lama',
          opening_date: todayMytIsoDate(),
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

  useEffect(() => {
    return () => {
      if (pendingPreviewUrl) {
        URL.revokeObjectURL(pendingPreviewUrl);
      }
    };
  }, [pendingPreviewUrl]);

  const handleSelectImageFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    setImageError('');
    const file = e.target.files?.[0];
    if (!file) return;

    const validMime = ALLOWED_IMAGE_TYPES.has(file.type);
    const validExt = ALLOWED_IMAGE_EXT_RE.test(file.name);
    if (!validMime && !validExt) {
      setImageError('Format gambar tidak disokong. Sila pilih fail JPG, PNG atau WEBP sahaja.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    if (file.size > MAX_IMAGE_BYTES) {
      setImageError('Saiz gambar melebihi had maksimum 2 MB. Sila pilih gambar yang lebih kecil.');
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    if (pendingPreviewUrl) {
      URL.revokeObjectURL(pendingPreviewUrl);
    }
    setPendingFile(file);
    setPendingPreviewUrl(URL.createObjectURL(file));
    setPreviewFailed(false);
  };

  const handleRemoveImage = () => {
    setImageError('');
    if (pendingPreviewUrl) {
      URL.revokeObjectURL(pendingPreviewUrl);
    }
    setPendingFile(null);
    setPendingPreviewUrl(null);
    setCurrentImageUrl(null);
    setPreviewFailed(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const uploadItemImage = async (
    supabase: ReturnType<typeof createClient>,
    targetItemId: number | string,
    file: File
  ): Promise<string> => {
    const { blob, ext, contentType } = await downscaleImageForUpload(file);
    const objectPath = `${targetItemId}-${Date.now()}.${ext}`;
    const { error: uploadErr } = await supabase.storage
      .from(ITEM_IMAGES_STORAGE_BUCKET)
      .upload(objectPath, blob, {
        contentType,
        upsert: false,
      });

    if (uploadErr) {
      throw new Error(`Gagal memuat naik gambar: ${uploadErr.message}`);
    }

    const { data: pubData } = supabase.storage
      .from(ITEM_IMAGES_STORAGE_BUCKET)
      .getPublicUrl(objectPath);

    return pubData.publicUrl;
  };

  const cleanupOldStorageImage = async (
    supabase: ReturnType<typeof createClient>,
    oldUrl: string | null,
    nextUrl: string | null
  ) => {
    if (!oldUrl || oldUrl === nextUrl) return;
    const oldStoragePath = extractItemImagesStoragePath(oldUrl);
    if (!oldStoragePath) return; // Never touch static /images/items/... paths
    try {
      await supabase.storage.from(ITEM_IMAGES_STORAGE_BUCKET).remove([oldStoragePath]);
    } catch {
      // Best-effort cleanup only; never fail item save
    }
  };

  const filteredSubs = subcategories.filter((s) => String(s.category_id) === form.category_id);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setImageError('');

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
      let nextImageUrl: string | null = currentImageUrl;
      if (pendingFile) {
        try {
          nextImageUrl = await uploadItemImage(supabase, itemId, pendingFile);
        } catch (upErr: unknown) {
          setSubmitting(false);
          setImageError(upErr instanceof Error ? upErr.message : 'Gagal memuat naik gambar item.');
          return;
        }
      }

      const { error: updErr } = await supabase
        .from('items')
        .update({ ...payload, image_url: nextImageUrl })
        .eq('id', itemId);

      if (updErr) {
        setSubmitting(false);
        const isDup =
          updErr.code === '23505' ||
          /duplicate|unique/i.test(updErr.message ?? '');
        setError(
          isDup
            ? 'Kod stok ini sudah wujud dalam sistem. Sila guna kod stok lain.'
            : updErr.message
        );
        return;
      }

      await cleanupOldStorageImage(supabase, originalImageUrl, nextImageUrl);
      invalidateStockSummariesCache();
      setSubmitting(false);
      onSaved(`Maklumat item "${payload.item_code}" berjaya dikemaskini.`);
      return;
    }

    const openingPriceNum =
      form.opening_unit_price.trim() !== ''
        ? Math.max(0, Number(form.opening_unit_price) || 0)
        : parsedPrice;
    const openingDateIso = form.opening_date
      ? `${form.opening_date}T09:00:00+08:00`
      : new Date().toISOString();

    const { data: rpcRes, error: rpcErr } = await supabase.rpc('add_item_with_opening_stock', {
      p_item_code: payload.item_code,
      p_name: payload.name,
      p_category_id: payload.category_id,
      p_subcategory_id: payload.subcategory_id,
      p_cabinet_id: payload.cabinet_id,
      p_unit: payload.unit,
      p_unit_price: parsedPrice,
      p_minimum_stock: payload.minimum_stock,
      p_search_keywords: payload.search_keywords,
      p_opening_qty: initialQty,
      p_opening_unit_price: openingPriceNum,
      p_opening_model_label: form.opening_model_label,
      p_opening_date: openingDateIso,
    });

    const newItemId = (rpcRes as { item_id?: number } | null)?.item_id;
    if (rpcErr || !newItemId) {
      setSubmitting(false);
      const msg = rpcErr?.message ?? '';
      const isDup = rpcErr?.code === '23505' || /duplicate|unique/i.test(msg);
      setError(
        isDup
          ? 'Kod stok ini sudah wujud dalam sistem. Sila guna kod stok lain.'
          : msg || 'Gagal mendaftar item baharu.'
      );
      return;
    }

    if (pendingFile) {
      try {
        const uploadedUrl = await uploadItemImage(supabase, newItemId, pendingFile);
        await supabase.from('items').update({ image_url: uploadedUrl }).eq('id', newItemId);
      } catch (upErr: unknown) {
        setSubmitting(false);
        invalidateStockSummariesCache();
        setError(
          `Item didaftarkan tetapi gambar gagal dimuat naik: ${
            upErr instanceof Error ? upErr.message : 'Ralat muat naik'
          }`
        );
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
                  step="0.0001"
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
                <div className="sm:col-span-2 rounded-2xl border border-[#e9d5ff] bg-[#faf8ff] p-3.5 space-y-3">
                  <div>
                    <p className="text-xs font-extrabold text-[#5138a1]">Stok Awal (Pilihan)</p>
                    <p className="text-[11px] text-slate-500">
                      Biarkan kuantiti 0 untuk mendaftar item tanpa baki awal.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-[#5138a1]">Kuantiti</label>
                      <input
                        type="number"
                        min={0}
                        value={form.current_stock}
                        onChange={(e) => setForm({ ...form, current_stock: e.target.value })}
                        placeholder="0"
                        className="w-full rounded-xl border border-[#e9d5ff] bg-white px-3 py-2 text-sm text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-[#5138a1]">
                        Harga Seunit Stok Awal (RM)
                      </label>
                      <input
                        type="number"
                        step="0.0001"
                        min={0}
                        value={form.opening_unit_price}
                        onChange={(e) => setForm({ ...form, opening_unit_price: e.target.value })}
                        placeholder={form.unit_price || '0.00'}
                        className="w-full rounded-xl border border-[#e9d5ff] bg-white px-3 py-2 text-sm text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-[#5138a1]">Model</label>
                      <div className="inline-flex w-full rounded-xl border border-[#e9d5ff] bg-white p-0.5">
                        {(['Model Lama', 'Model Baru'] as const).map((m) => (
                          <button
                            key={m}
                            type="button"
                            onClick={() => setForm({ ...form, opening_model_label: m })}
                            className={`flex-1 cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-bold transition ${
                              form.opening_model_label === m
                                ? 'bg-[#5138a1] text-white'
                                : 'text-[#5138a1] hover:bg-[#f5f3ff]'
                            }`}
                          >
                            {m}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-bold text-[#5138a1]">Tarikh Terima</label>
                      <input
                        type="date"
                        value={form.opening_date}
                        onChange={(e) => setForm({ ...form, opening_date: e.target.value })}
                        className="w-full rounded-xl border border-[#e9d5ff] bg-white px-3 py-2 text-sm text-[#5138a1] focus:border-[#6d55b8] focus:outline-none"
                      />
                    </div>
                  </div>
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

              {/* Compact optional Item Image uploader */}
              <div className="sm:col-span-2">
                <label className="mb-1.5 block text-xs font-bold text-[#5138a1]">
                  Gambar Item (Pilihan)
                </label>
                <div className="flex items-center gap-3 rounded-xl border border-[#e9d5ff] bg-[#faf8ff] p-3">
                  <div className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-[#ede9fe] bg-[#f6f4fb] p-1">
                    {(pendingPreviewUrl || (currentImageUrl && !previewFailed)) ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={pendingPreviewUrl || resolveItemImageUrl(currentImageUrl, false) || ''}
                        alt={form.name || 'Pratonton gambar item'}
                        onError={() => setPreviewFailed(true)}
                        className="h-full w-full object-contain"
                      />
                    ) : (
                      <span className="text-[11px] font-semibold text-[#9ca3af]">Tiada</span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                        onChange={handleSelectImageFile}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="rounded-lg border border-[#d8b4fe] bg-white px-3 py-1.5 text-xs font-bold text-[#5138a1] transition hover:bg-[#f5f3ff]"
                      >
                        {pendingPreviewUrl || currentImageUrl ? 'Tukar Gambar' : 'Muat Naik Gambar'}
                      </button>

                      {(pendingPreviewUrl || currentImageUrl) && (
                        <button
                          type="button"
                          onClick={handleRemoveImage}
                          className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-bold text-rose-700 transition hover:bg-rose-100"
                        >
                          Buang Gambar
                        </button>
                      )}

                      {!pendingPreviewUrl && isPlaceholderItemImage(currentImageUrl) && (
                        <span className="rounded-full border border-[#e5e7eb] bg-white px-2 py-0.5 text-[10px] font-semibold text-[#6b7280]">
                          Imej Ilustrasi
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-[11px] text-[#6b7280]">
                      Format JPG, PNG atau WEBP (maksimum 2 MB). Gambar akan dikecilkan secara automatik.
                    </p>
                    {imageError && (
                      <p role="alert" className="mt-1 text-[11px] font-bold text-rose-700">
                        {imageError}
                      </p>
                    )}
                  </div>
                </div>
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
