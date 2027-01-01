'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { createClient } from '../../../lib/supabase/client';
import { triggerNotificationEmail } from '../../../lib/triggerNotificationEmail';
import { useStaff } from './StaffProvider';
import Icon from './Icon';
import { cartLineKey, getProfileGuardrail, type ModelLabel } from '../_lib/staff';

type ModelAvailability = {
  item_id: number;
  model_label: ModelLabel;
  qty_remaining: number;
};

export default function StaffShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? '/staf';
  const router = useRouter();
  const {
    profile,
    role,
    categories,
    activeCategory,
    setActiveCategory,
    selectedItem,
    closeQuantityModal,
    isCartOpen,
    setIsCartOpen,
    cart,
    remarks,
    setRemarks,
    addToCart,
    setLineQty,
    setLineNote,
    removeLine,
    clearCart,
    bumpCatalogRefresh,
    refreshProfile,
  } = useStaff();

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isCategoryExpanded, setIsCategoryExpanded] = useState(false);

  // Quantity modal state (exact 1:1 with MainLayout.tsx)
  const [quantity, setQuantity] = useState('1');
  const [itemNote, setItemNote] = useState('');
  const [qtyError, setQtyError] = useState('');
  const [modelOptions, setModelOptions] = useState<ModelAvailability[]>([]);
  const [selectedModel, setSelectedModel] = useState<ModelLabel>('Model Lama');
  const [loadingModels, setLoadingModels] = useState(false);

  // Cart submit state
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [cartError, setCartError] = useState('');
  const [postSubmitPrompt, setPostSubmitPrompt] = useState<boolean>(false);

  useEffect(() => {
    let active = true;
    if (selectedItem) {
      setQuantity('1');
      setQtyError('');
      setModelOptions([]);
      setSelectedModel('Model Lama');
      const existing = cart.find(
        (c) => cartLineKey(c.item_id, c.model_label) === cartLineKey(selectedItem.id, 'Model Lama')
      );
      setItemNote(existing?.note ?? '');

      setLoadingModels(true);
      createClient()
        .rpc('get_item_model_availability', { p_item_ids: [selectedItem.id] })
        .then(({ data }) => {
          if (!active || !data) return;
          const opts = (data as ModelAvailability[]).filter((m) => m.qty_remaining > 0);
          setModelOptions(opts);
          if (opts.length === 1) {
            setSelectedModel(opts[0].model_label);
          } else {
            setSelectedModel('Model Lama');
          }
        })
        .then(() => {
          if (active) setLoadingModels(false);
        }, () => {
          if (active) setLoadingModels(false);
        });
    }
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedItem]);

  const currentScreen: 'Home' | 'Catalog' | 'Panduan' | 'Tetapan' =
    pathname.startsWith('/staf/katalog')
      ? 'Catalog'
      : pathname.startsWith('/staf/panduan')
      ? 'Panduan'
      : pathname.startsWith('/staf/tetapan')
      ? 'Tetapan'
      : 'Home';

  const headerTitle =
    currentScreen === 'Home'
      ? 'Utama'
      : currentScreen === 'Panduan'
      ? 'Panduan Pengguna'
      : currentScreen === 'Tetapan'
      ? 'Tetapan'
      : activeCategory
      ? activeCategory.name
      : 'Semua Katalog';

  const guardrail = getProfileGuardrail(profile);
  const canSubmitCart = !guardrail.missingSignature;

  const navigateTo = (
    screen: 'Home' | 'Catalog' | 'Panduan' | 'Tetapan',
    category: { id: number; name: string } | null = null
  ) => {
    setActiveCategory(category);
    setIsMenuOpen(false);
    if (screen === 'Home') router.push('/staf');
    else if (screen === 'Catalog') router.push('/staf/katalog');
    else if (screen === 'Panduan') router.push('/staf/panduan');
    else if (screen === 'Tetapan') router.push('/staf/tetapan');
  };

  const hasBothModels =
    modelOptions.some((m) => m.model_label === 'Model Lama' && m.qty_remaining > 0) &&
    modelOptions.some((m) => m.model_label === 'Model Baru' && m.qty_remaining > 0);

  const selectedModelStock =
    modelOptions.find((m) => m.model_label === selectedModel)?.qty_remaining ??
    selectedItem?.current_stock ??
    0;

  const handleAddToCart = () => {
    if (!selectedItem) return;
    setQtyError('');
    const qty = parseInt(quantity, 10);
    if (Number.isNaN(qty) || qty <= 0) {
      setQtyError('Kuantiti tidak sah.');
      return;
    }
    const err = addToCart(selectedItem, qty, itemNote, selectedModel, selectedModelStock);
    if (err) {
      setQtyError(err);
      return;
    }
    closeQuantityModal();
  };

  const updateCartQty = (itemId: number, delta: number, modelLabel: ModelLabel = 'Model Lama') => {
    const key = cartLineKey(itemId, modelLabel);
    const line = cart.find((c) => cartLineKey(c.item_id, c.model_label) === key);
    if (!line) return;
    const nextQty = line.qty + delta;
    if (nextQty <= 0) return;
    const err = setLineQty(itemId, nextQty, modelLabel);
    if (err) window.alert(err);
  };

  const submitCartRequest = async () => {
    setCartError('');
    if (cart.length === 0) return;
    if (guardrail.missingSignature) {
      setCartError('Sila lengkapkan tandatangan digital anda di halaman Tetapan sebelum menghantar permohonan.');
      return;
    }

    setIsSubmitting(true);
    try {
      const fresh = await refreshProfile();
      if (!fresh?.signature_data || !fresh.signature_data.trim()) {
        setCartError('Tandatangan digital belum ditetapkan. Sila lengkapkan di halaman Tetapan.');
        return;
      }

      const { data: newRequestId, error } = await createClient().rpc('submit_request', {
        p_lines: cart.map((c) => ({
          item_id: c.item_id,
          qty: c.qty,
          note: c.note.trim() || null,
          model_label: c.model_label ?? 'Model Lama',
        })),
        p_remarks: remarks.trim() || `Permohonan (${cart.length} item) dari web.`,
      });
      if (error) throw error;

      // Non-blocking email notification to Officer(s)
      if (newRequestId) {
        triggerNotificationEmail({
          event: 'request_submitted',
          requestId: Number(newRequestId),
        });
      }

      clearCart();
      setIsCartOpen(false);
      bumpCatalogRefresh();
      setPostSubmitPrompt(true);
      router.push('/staf');
      router.refresh();
    } catch (e: unknown) {
      setCartError(e instanceof Error ? e.message : (e as { message?: string })?.message || 'Gagal menghantar permohonan.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLogout = async () => {
    try {
      sessionStorage.removeItem(`mdr_staf_cart_${profile.id}`);
    } catch {
      // ignore
    }
    await createClient().auth.signOut();
    window.location.href = '/';
  };

  const backLink =
    role === 'admin'
      ? { href: '/admin', label: 'Panel Admin' }
      : role === 'officer'
      ? { href: '/dashboard', label: 'Panel Pegawai' }
      : null;

  return (
    <div className="flex min-h-screen w-full flex-col bg-[#f4effc] text-[#1f2937] print:bg-white">
      {/* GLOBAL HEADER — 1:1 mirror of apps/mobile MainLayout.tsx */}
      <header className="sticky top-0 z-30 border-b border-[#f3f4f6] bg-white print:hidden">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between px-5 pb-3 pt-4">
          <button
            type="button"
            aria-label="Buka menu"
            onClick={() => setIsMenuOpen(true)}
            className="relative flex items-center justify-center rounded-lg p-1 text-[#5138a1] transition hover:bg-[#f5f3ff]"
          >
            <Icon name="menu" className="h-7 w-7" />
          </button>

          <h1 className="max-w-[65%] truncate text-center text-[18px] font-extrabold text-[#1f2937]">
            {headerTitle}
          </h1>

          <button
            type="button"
            aria-label={`Troli (${cart.length} item)`}
            onClick={() => {
              setCartError('');
              setIsCartOpen(true);
            }}
            className="relative flex items-center justify-center rounded-lg p-1 text-[#5138a1] transition hover:bg-[#f5f3ff]"
          >
            <Icon name="cart" className="h-6 w-6" />
            {cart.length > 0 && (
              <span className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full border-2 border-white bg-[#ef4444] text-[10px] font-bold text-white">
                {cart.length}
              </span>
            )}
          </button>
        </div>
      </header>

      {/* SCREEN CONTENT */}
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col">{children}</main>

      {/* SLIDE-OUT GLOBAL MENU DRAWER — smooth slide-in/out & backdrop fade */}
      <div
        className={`fixed inset-0 z-50 flex transition-opacity duration-300 ease-out print:hidden ${
          isMenuOpen ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
        }`}
        role="dialog"
        aria-modal={isMenuOpen}
        aria-hidden={!isMenuOpen}
        aria-label="Menu utama"
      >
        {/* Backdrop */}
        <div
          className="fixed inset-0 bg-black/50 transition-opacity duration-300"
          onClick={() => setIsMenuOpen(false)}
        />
        {/* Drawer Panel */}
        <aside
          className={`relative z-10 flex h-full w-[78vw] max-w-[340px] flex-col bg-white shadow-2xl transition-transform duration-300 ease-out ${
            isMenuOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          <div className="flex flex-col items-center rounded-br-[30px] bg-[#5138a1] px-6 pb-6 pt-12 text-center text-white">
            <Image
              src="/logo-mdr.png"
              alt="Logo Majlis Daerah Raub"
              width={88}
              height={88}
              className="h-[88px] w-[88px] object-contain drop-shadow-[0_4px_10px_rgba(0,0,0,0.22)]"
              priority
            />
            <p className="mt-3.5 text-[22px] font-extrabold leading-tight">Sistem Stor</p>
            <p className="mt-1 text-[14px] text-[#d8b4fe]">Majlis Daerah Raub</p>
          </div>

          <nav className="flex-1 overflow-y-auto pt-5">
            <button
              type="button"
              onClick={() => navigateTo('Home')}
              className={`flex w-full items-center px-6 py-4 text-left transition-colors duration-150 ${
                currentScreen === 'Home'
                  ? 'border-r-[3px] border-[#5138a1] bg-[#f5f3ff] font-extrabold text-[#5138a1]'
                  : 'font-semibold text-[#4b5563] hover:bg-gray-50'
              }`}
            >
              <Icon
                name="home"
                className="mr-4 h-5 w-5"
                color={currentScreen === 'Home' ? '#5138a1' : '#6b7280'}
              />
              <span className="flex-1 text-[16px]">Halaman Utama</span>
            </button>

            <button
              type="button"
              onClick={() => setIsCategoryExpanded((v) => !v)}
              className="flex w-full items-center px-6 py-4 text-left transition-colors duration-150 hover:bg-gray-50"
            >
              <Icon
                name="grid"
                className="mr-4 h-5 w-5"
                color={currentScreen === 'Catalog' ? '#5138a1' : '#6b7280'}
              />
              <span
                className={`flex-1 text-[16px] ${
                  currentScreen === 'Catalog' ? 'font-extrabold text-[#5138a1]' : 'font-semibold text-[#4b5563]'
                }`}
              >
                Kategori Katalog
              </span>
              <span className={`transition-transform duration-200 ${isCategoryExpanded ? 'rotate-180' : 'rotate-0'}`}>
                <Icon name="chevronDown" className="h-5 w-5 text-[#6b7280]" />
              </span>
            </button>

            <div
              className={`grid transition-[grid-template-rows] duration-200 ease-out ${
                isCategoryExpanded ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'
              }`}
            >
              <div className="overflow-hidden">
                <div className="bg-[#f9fafb] px-6 py-2">
                  <button
                    type="button"
                    onClick={() => navigateTo('Catalog', null)}
                    className="block w-full py-3 pl-9 text-left text-[15px] transition-colors hover:text-[#5138a1]"
                  >
                    <span
                      className={
                        currentScreen === 'Catalog' && activeCategory === null
                          ? 'font-extrabold text-[#5138a1]'
                          : 'font-medium text-[#6b7280]'
                      }
                    >
                      Semua Kategori
                    </span>
                  </button>
                  {categories.map((cat) => (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => navigateTo('Catalog', cat)}
                      className="block w-full py-3 pl-9 text-left text-[15px] transition-colors hover:text-[#5138a1]"
                    >
                      <span
                        className={
                          currentScreen === 'Catalog' && activeCategory?.id === cat.id
                            ? 'font-extrabold text-[#5138a1]'
                            : 'font-medium text-[#6b7280]'
                        }
                      >
                        {cat.name}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="mx-6 my-2 h-px bg-[#e5e7eb]" />

            <button
              type="button"
              onClick={() => navigateTo('Panduan')}
              className={`flex w-full items-center px-6 py-4 text-left transition-colors duration-150 ${
                currentScreen === 'Panduan'
                  ? 'border-r-[3px] border-[#5138a1] bg-[#f5f3ff] font-extrabold text-[#5138a1]'
                  : 'font-semibold text-[#4b5563] hover:bg-gray-50'
              }`}
            >
              <Icon
                name="help"
                className="mr-4 h-5 w-5"
                color={currentScreen === 'Panduan' ? '#5138a1' : '#6b7280'}
              />
              <span className="flex-1 text-[16px]">Panduan Pengguna</span>
            </button>

            <button
              type="button"
              onClick={() => navigateTo('Tetapan')}
              className={`flex w-full items-center px-6 py-4 text-left transition-colors duration-150 ${
                currentScreen === 'Tetapan'
                  ? 'border-r-[3px] border-[#5138a1] bg-[#f5f3ff] font-extrabold text-[#5138a1]'
                  : 'font-semibold text-[#4b5563] hover:bg-gray-50'
              }`}
            >
              <Icon
                name="settings"
                className="mr-4 h-5 w-5"
                color={currentScreen === 'Tetapan' ? '#5138a1' : '#6b7280'}
              />
              <span className="flex-1 text-[16px]">Tetapan</span>
            </button>

            {backLink && (
              <>
                <div className="mx-6 my-2 h-px bg-[#e5e7eb]" />
                <Link
                  href={backLink.href}
                  onClick={() => setIsMenuOpen(false)}
                  className="flex w-full items-center px-6 py-4 text-left font-semibold text-[#5138a1] transition-colors hover:bg-[#f5f3ff]"
                >
                  <Icon name="back" className="mr-4 h-5 w-5 text-[#5138a1]" />
                  <span className="flex-1 text-[15px]">Kembali ke {backLink.label}</span>
                </Link>
              </>
            )}
          </nav>

          <button
            type="button"
            onClick={handleLogout}
            className="flex w-full items-center border-t border-[#e5e7eb] bg-[#fef2f2] px-6 py-5 text-left transition-colors hover:bg-red-100"
          >
            <Icon name="logout" className="mr-4 h-5 w-5 text-[#ef4444]" />
            <span className="text-[16px] font-bold text-[#ef4444]">Log Keluar</span>
          </button>
        </aside>
      </div>

      {/* QUANTITY & CATATAN (KEW.PS-8) MODAL — 1:1 mirror of MainLayout.tsx */}
      {selectedItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-6 print:hidden" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-[24px] bg-white p-6 shadow-2xl animate-[staf-modal-in_200ms_ease-out]">
            <h2 className="text-[20px] font-extrabold text-[#1f2937]">Tambah ke Troli</h2>
            <p className="mt-2 text-[16px] font-semibold text-[#6b7280]">
              {selectedItem.item_code ? `${selectedItem.item_code} · ` : ''}
              {selectedItem.name}
            </p>
            <p className="mt-1 mb-3 text-[15px] font-bold text-[#5138a1]">
              Baki Semasa: {selectedModelStock}{' '}
              {selectedItem.unit}
            </p>

            {hasBothModels && (
              <div className="mb-3">
                <label className="mb-1.5 block text-[13px] font-bold text-[#1f2937]">
                  Pilih Model:
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(['Model Lama', 'Model Baru'] as const).map((m) => {
                    const opt = modelOptions.find((x) => x.model_label === m);
                    const baki = opt?.qty_remaining ?? 0;
                    const active = selectedModel === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          setSelectedModel(m);
                          setQtyError('');
                          const existingForModel = cart.find(
                            (c) =>
                              cartLineKey(c.item_id, c.model_label) ===
                              cartLineKey(selectedItem.id, m)
                          );
                          setItemNote(existingForModel?.note ?? '');
                        }}
                        className={`rounded-[12px] border-2 px-3 py-2.5 text-left transition ${
                          active
                            ? 'border-[#5138a1] bg-[#f5f3ff] text-[#5138a1]'
                            : 'border-[#e5e7eb] bg-white text-[#4b5563] hover:border-[#d8b4fe]'
                        }`}
                      >
                        <p className="text-[13px] font-extrabold">{m}</p>
                        <p className="text-[12px] font-semibold">Baki: {baki}</p>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <label className="mt-2.5 mb-1.5 block text-[13px] font-bold text-[#1f2937]">
              Kuantiti Dipohon:
            </label>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={hasBothModels ? selectedModelStock : selectedItem.current_stock}
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
              className="w-full rounded-[12px] border border-[#e5e7eb] bg-[#f9fafb] p-3.5 text-[15px] text-[#1f2937] focus:border-[#5138a1] focus:outline-none"
            />

            <label className="mt-3 mb-1.5 block text-[13px] font-bold text-[#1f2937]">
              Catatan Item KEW.PS-8 (Pilihan):
            </label>
            <textarea
              rows={2}
              value={itemNote}
              onChange={(e) => setItemNote(e.target.value)}
              placeholder="Cth: Kegunaan mesyuarat / pejabat..."
              className="min-h-[64px] w-full rounded-[12px] border border-[#e5e7eb] bg-[#f9fafb] p-3.5 text-[15px] text-[#1f2937] placeholder:text-[#9ca3af] focus:border-[#5138a1] focus:outline-none"
            />

            {qtyError && (
              <p role="alert" className="mt-3 rounded-[10px] border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[13px] font-bold text-[#ef4444]">
                {qtyError}
              </p>
            )}

            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={closeQuantityModal}
                className="rounded-[12px] bg-[#f3f4f6] px-6 py-3 text-[14px] font-bold text-[#4b5563] hover:bg-gray-200"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={loadingModels}
                onClick={handleAddToCart}
                className="rounded-[12px] bg-[#5138a1] px-6 py-3 text-[14px] font-bold text-white hover:bg-[#432b85] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loadingModels ? 'Menyemak...' : 'Tambah'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GLOBAL CART MODAL — 1:1 mirror of MainLayout.tsx */}
      {isCartOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center sm:p-4 print:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Troli Permohonan"
        >
          <div className="flex h-[84vh] w-full max-w-xl flex-col rounded-t-[30px] bg-white p-6 shadow-2xl animate-[staf-sheet-up_240ms_ease-out] sm:h-auto sm:max-h-[85vh] sm:rounded-[28px]">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-[22px] font-extrabold text-[#1f2937]">Troli Permohonan</h2>
              <button
                type="button"
                aria-label="Tutup troli"
                onClick={() => setIsCartOpen(false)}
                className="rounded-lg p-1 text-[#6b7280] hover:bg-gray-100"
              >
                <Icon name="x" className="h-6 w-6" />
              </button>
            </div>

            {cart.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center py-12">
                <Icon name="cart" className="h-12 w-12 text-[#d1d5db]" />
                <p className="mt-4 text-[16px] font-semibold text-[#9ca3af]">Troli anda kosong.</p>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto pr-1">
                {cart.map((c) => {
                  const lineModel: ModelLabel = c.model_label ?? 'Model Lama';
                  const lineKey = cartLineKey(c.item_id, lineModel);
                  const lineMax = typeof c.model_stock === 'number' ? c.model_stock : c.current_stock;
                  return (
                  <div key={lineKey} className="border-b border-[#f3f4f6] py-3">
                    <div className="flex items-center">
                      <div className="min-w-0 flex-1 pr-3">
                        <div className="mb-1 flex flex-wrap items-center gap-1.5">
                          <p className="text-[15px] font-bold text-[#1f2937]">
                            {c.item_code ? `${c.item_code} · ` : ''}
                            {c.name}
                          </p>
                          {lineModel === 'Model Baru' && (
                            <span className="rounded-md bg-[#f5f3ff] px-2 py-0.5 text-[11px] font-extrabold text-[#5138a1]">
                              Model Baru
                            </span>
                          )}
                        </div>
                        <p className="text-[13px] font-semibold text-[#6b7280]">
                          Baki: {lineMax} {c.unit}
                          {c.model_label ? ` · ${lineModel}` : ''}
                        </p>
                      </div>

                      <div className="mr-3 flex items-center rounded-[10px] bg-[#f3f4f6]">
                        <button
                          type="button"
                          aria-label={`Kurangkan ${c.name}`}
                          onClick={() => updateCartQty(c.item_id, -1, lineModel)}
                          className="p-2 text-[#5138a1] hover:bg-gray-200 rounded-l-[10px]"
                        >
                          <Icon name="minus" className="h-4 w-4" />
                        </button>
                        <span className="mx-2 min-w-[20px] text-center text-[16px] font-bold text-[#1f2937]">
                          {c.qty}
                        </span>
                        <button
                          type="button"
                          aria-label={`Tambah ${c.name}`}
                          onClick={() => updateCartQty(c.item_id, 1, lineModel)}
                          className="p-2 text-[#5138a1] hover:bg-gray-200 rounded-r-[10px]"
                        >
                          <Icon name="plus" className="h-4 w-4" />
                        </button>
                      </div>

                      <button
                        type="button"
                        aria-label={`Buang ${c.name}`}
                        onClick={() => removeLine(c.item_id, lineModel)}
                        className="rounded-[8px] bg-[#fef2f2] p-2 text-[#ef4444] hover:bg-red-100"
                      >
                        <Icon name="trash" className="h-5 w-5" />
                      </button>
                    </div>
                    <input
                      type="text"
                      value={c.note}
                      onChange={(e) => setLineNote(c.item_id, e.target.value, lineModel)}
                      placeholder="Catatan item KEW.PS-8 (pilihan)..."
                      className="mt-2 w-full rounded-[10px] border border-[#e5e7eb] bg-[#f9fafb] px-3 py-1.5 text-[12px] text-[#1f2937] placeholder:text-[#9ca3af] focus:border-[#5138a1] focus:outline-none"
                    />
                  </div>
                  );
                })}

                <div className="mt-3.5 mb-2.5">
                  <label className="mb-1.5 block text-[13px] font-bold text-[#374151]">
                    Catatan Keseluruhan Permohonan (Pilihan):
                  </label>
                  <textarea
                    rows={2}
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="Cth: Untuk program / operasi jabatan..."
                    className="min-h-[56px] w-full rounded-[12px] border border-[#e5e7eb] bg-[#f9fafb] p-3 text-[13px] text-[#1f2937] placeholder:text-[#9ca3af] focus:border-[#5138a1] focus:outline-none"
                  />
                </div>
              </div>
            )}

            <div className="border-t border-[#f3f4f6] pt-4">
              {cartError && (
                <p role="alert" className="mb-3 rounded-[10px] border border-[#fecaca] bg-[#fef2f2] px-3 py-2 text-[12px] font-bold text-[#ef4444]">
                  {cartError}
                </p>
              )}

              {guardrail.missingSignature && (
                <div className="mb-3 rounded-[14px] border border-[#fcd34d] bg-[#fffbeb] p-3">
                  <div className="flex items-start gap-2.5">
                    <Icon
                      name="alert"
                      className="mt-0.5 h-[18px] w-[18px] shrink-0 text-[#b45309]"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-extrabold text-[#92400e]">
                        Tandatangan Digital Diperlukan
                      </p>
                      <p className="mt-0.5 text-[12px] leading-[17px] text-[#78350f]">
                        Sila tetapkan tandatangan digital di halaman Tetapan sebelum menghantar permohonan.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setIsCartOpen(false);
                      navigateTo('Tetapan');
                    }}
                    className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-[10px] bg-[#d97706] py-2.5 text-[13px] font-extrabold text-white transition hover:bg-amber-700 active:scale-[0.98]"
                  >
                    <Icon name="settings" className="h-3.5 w-3.5" /> Ke Tetapan
                  </button>
                </div>
              )}

              <button
                type="button"
                disabled={cart.length === 0 || isSubmitting || !canSubmitCart}
                onClick={submitCartRequest}
                className={`w-full rounded-[16px] py-4 text-center text-[17px] font-bold text-white transition ${
                  cart.length === 0 || !canSubmitCart
                    ? 'cursor-not-allowed bg-[#d1d5db]'
                    : 'bg-[#5138a1] hover:bg-[#432b85]'
                }`}
              >
                {isSubmitting ? 'Menghantar...' : 'Hantar Permohonan'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* POST-SUBMIT CONFIRMATION (KEW.PS-8 restricted to Admin only) */}
      {postSubmitPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-6 print:hidden" role="dialog" aria-modal="true">
          <div className="w-full max-w-sm rounded-[24px] bg-white p-6 text-center shadow-2xl animate-[staf-modal-in_200ms_ease-out]">
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-[#dcfce3] text-[#16a34a]">
              <Icon name="checkCircle" className="h-8 w-8" />
            </div>
            <h2 className="text-[20px] font-extrabold text-[#1f2937]">Berjaya</h2>
            <p className="mt-2 text-[14px] leading-relaxed text-[#4b5563]">
              Permohonan anda telah berjaya dihantar untuk semakan Pegawai Stor.
            </p>
            <div className="mt-5">
              <button
                type="button"
                onClick={() => setPostSubmitPrompt(false)}
                className="w-full rounded-[12px] bg-[#5138a1] py-3 text-[14px] font-bold text-white hover:bg-[#432b85]"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
