'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '../../../lib/supabase/client';
import {
  PROFILE_COLUMNS,
  cartLineKey,
  hasSignature,
  normRole,
  type CartLine,
  type CategoryOpt,
  type ModelLabel,
  type StaffProfile,
} from '../_lib/staff';

export type AddableItem = {
  id: number;
  item_code: string | null;
  name: string;
  unit: string | null;
  current_stock: number;
};

type StaffContextValue = {
  profile: StaffProfile;
  email: string;
  departmentName: string;
  departmentCode: string;
  role: string;
  signatureReady: boolean;
  refreshProfile: () => Promise<StaffProfile | null>;

  categories: CategoryOpt[];
  activeCategory: CategoryOpt | null;
  setActiveCategory: (cat: CategoryOpt | null) => void;
  catalogRefreshKey: number;
  bumpCatalogRefresh: () => void;

  // Global modals (exact 1:1 mirror of MainLayout.tsx)
  selectedItem: AddableItem | null;
  openQuantityModal: (item: AddableItem) => void;
  closeQuantityModal: () => void;
  isCartOpen: boolean;
  setIsCartOpen: (open: boolean) => void;

  cart: CartLine[];
  cartReady: boolean;
  remarks: string;
  setRemarks: (v: string) => void;
  addToCart: (
    item: AddableItem,
    qty: number,
    note: string,
    modelLabel?: ModelLabel,
    modelStock?: number
  ) => string | null;
  setLineQty: (itemId: number, qty: number, modelLabel?: ModelLabel) => string | null;
  setLineNote: (itemId: number, note: string, modelLabel?: ModelLabel) => void;
  syncStock: (stockById: Map<number, number>) => void;
  removeLine: (itemId: number, modelLabel?: ModelLabel) => void;
  clearCart: () => void;
  reorderItems: (
    lines: {
      item_id: number;
      qty: number;
      note: string;
      model_label?: ModelLabel;
      fallbackName?: string;
    }[]
  ) => Promise<{ added: number; skipped: string[]; adjusted: string[]; error?: string }>;
};

const StaffContext = createContext<StaffContextValue | null>(null);

export function useStaff(): StaffContextValue {
  const ctx = useContext(StaffContext);
  if (!ctx) throw new Error('useStaff must be used inside StaffProvider');
  return ctx;
}

export default function StaffProvider({
  initialProfile,
  initialCategories = [],
  email,
  departmentName,
  departmentCode,
  children,
}: {
  initialProfile: StaffProfile;
  initialCategories?: CategoryOpt[];
  email: string;
  departmentName: string;
  departmentCode: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const [profile, setProfile] = useState<StaffProfile>(initialProfile);
  const [categories, setCategories] = useState<CategoryOpt[]>(initialCategories);
  const [activeCategory, setActiveCategory] = useState<CategoryOpt | null>(null);
  const [catalogRefreshKey, setCatalogRefreshKey] = useState(0);

  const [selectedItem, setSelectedItem] = useState<AddableItem | null>(null);
  const [isCartOpen, setIsCartOpen] = useState(false);

  const [cart, setCart] = useState<CartLine[]>([]);
  const [remarks, setRemarks] = useState('');
  const [cartReady, setCartReady] = useState(false);
  const cartRef = useRef<CartLine[]>([]);
  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);

  const storageKey = `mdr_staf_cart_${initialProfile.id}`;

  // Fetch categories only if not pre-loaded by server layout
  useEffect(() => {
    if (categories.length > 0) return;
    createClient()
      .from('categories')
      .select('id, name')
      .order('sort_order', { ascending: true })
      .then(({ data }) => {
        if (data) setCategories(data as CategoryOpt[]);
      });
  }, [categories.length]);

  // Restore cart from sessionStorage
  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as { cart?: CartLine[]; remarks?: string };
        if (Array.isArray(parsed.cart)) setCart(parsed.cart);
        if (typeof parsed.remarks === 'string') setRemarks(parsed.remarks);
      }
    } catch {
      // ignore corrupted storage
    }
    setCartReady(true);
  }, [storageKey]);

  useEffect(() => {
    if (!cartReady) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify({ cart, remarks }));
    } catch {
      // ignore storage errors
    }
  }, [cart, remarks, cartReady, storageKey]);

  const refreshProfile = useCallback(async () => {
    const supabase = createClient();
    const { data } = await supabase
      .from('users')
      .select(PROFILE_COLUMNS)
      .eq('id', initialProfile.id)
      .maybeSingle<StaffProfile>();
    if (data) setProfile(data);
    router.refresh();
    return data ?? null;
  }, [initialProfile.id, router]);

  const bumpCatalogRefresh = useCallback(() => {
    setCatalogRefreshKey((k) => k + 1);
  }, []);

  const openQuantityModal = useCallback((item: AddableItem) => {
    if ((item?.current_stock ?? 0) <= 0) {
      window.alert(`${item?.name || 'Item ini'} kehabisan stok buat masa ini.`);
      return;
    }
    setSelectedItem(item);
  }, []);

  const closeQuantityModal = useCallback(() => {
    setSelectedItem(null);
  }, []);

  const addToCart = useCallback(
    (
      item: AddableItem,
      qty: number,
      note: string,
      modelLabel: ModelLabel = 'Model Lama',
      modelStock?: number
    ) => {
      if (!Number.isInteger(qty) || qty <= 0) return 'Kuantiti tidak sah.';
      const effectiveMax = typeof modelStock === 'number' ? modelStock : item.current_stock;
      const targetKey = cartLineKey(item.id, modelLabel);
      const existing = cartRef.current.find(
        (c) => cartLineKey(c.item_id, c.model_label) === targetKey
      );
      const total = (existing?.qty ?? 0) + qty;
      if (total > effectiveMax) {
        return `Jumlah yang dipohon (${total}) melebihi baki stok semasa (${effectiveMax}).`;
      }
      const cleanNote = note.trim();
      setCart((prev) => {
        const idx = prev.findIndex((c) => cartLineKey(c.item_id, c.model_label) === targetKey);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = {
            ...next[idx],
            qty: total,
            current_stock: item.current_stock,
            model_label: modelLabel,
            model_stock: effectiveMax,
            note: cleanNote || next[idx].note,
          };
          return next;
        }
        return [
          ...prev,
          {
            item_id: item.id,
            item_code: item.item_code,
            name: item.name,
            unit: item.unit,
            current_stock: item.current_stock,
            model_label: modelLabel,
            model_stock: effectiveMax,
            qty,
            note: cleanNote,
          },
        ];
      });
      return null;
    },
    []
  );

  const setLineQty = useCallback(
    (itemId: number, qty: number, modelLabel: ModelLabel = 'Model Lama') => {
      const targetKey = cartLineKey(itemId, modelLabel);
      const line = cartRef.current.find(
        (c) => cartLineKey(c.item_id, c.model_label) === targetKey
      );
      if (!line) return null;
      if (!Number.isInteger(qty) || qty <= 0) return 'Kuantiti mesti sekurang-kurangnya 1.';
      const effectiveMax =
        typeof line.model_stock === 'number' ? line.model_stock : line.current_stock;
      if (qty > effectiveMax) return 'Anda tidak boleh memohon lebih daripada baki sedia ada.';
      setCart((prev) =>
        prev.map((c) =>
          cartLineKey(c.item_id, c.model_label) === targetKey ? { ...c, qty } : c
        )
      );
      return null;
    },
    []
  );

  const setLineNote = useCallback(
    (itemId: number, note: string, modelLabel: ModelLabel = 'Model Lama') => {
      const targetKey = cartLineKey(itemId, modelLabel);
      setCart((prev) =>
        prev.map((c) =>
          cartLineKey(c.item_id, c.model_label) === targetKey ? { ...c, note } : c
        )
      );
    },
    []
  );

  const syncStock = useCallback((stockById: Map<number, number>) => {
    setCart((prev) =>
      prev.map((c) => (stockById.has(c.item_id) ? { ...c, current_stock: stockById.get(c.item_id) ?? 0 } : c))
    );
  }, []);

  const removeLine = useCallback((itemId: number, modelLabel: ModelLabel = 'Model Lama') => {
    const targetKey = cartLineKey(itemId, modelLabel);
    setCart((prev) => prev.filter((c) => cartLineKey(c.item_id, c.model_label) !== targetKey));
  }, []);

  const clearCart = useCallback(() => {
    setCart([]);
    setRemarks('');
  }, []);

  const reorderItems = useCallback(
    async (
      lines: {
        item_id: number;
        qty: number;
        note: string;
        model_label?: ModelLabel;
        fallbackName?: string;
      }[]
    ) => {
      const ids = Array.from(new Set(lines.map((l) => l.item_id).filter(Boolean)));
      if (ids.length === 0) {
        return { added: 0, skipped: [], adjusted: [], error: 'Tiada item dalam permohonan ini.' };
      }

      const supabase = createClient();
      const [itemsRes, availRes] = await Promise.all([
        supabase
          .from('items')
          .select('id, item_code, name, unit, current_stock, is_active')
          .in('id', ids),
        supabase.rpc('get_item_model_availability', { p_item_ids: ids }),
      ]);

      if (itemsRes.error) {
        return { added: 0, skipped: [], adjusted: [], error: `Gagal menyemak baki stok: ${itemsRes.error.message}` };
      }

      const availOk = !availRes.error && Array.isArray(availRes.data);
      const availMap = new Map<string, number>();
      if (availOk) {
        for (const a of availRes.data as { item_id: number; model_label: ModelLabel; qty_remaining: number }[]) {
          availMap.set(cartLineKey(a.item_id, a.model_label), Number(a.qty_remaining ?? 0));
        }
      }

      const liveMap = new Map<number, AddableItem & { is_active?: boolean }>(
        ((itemsRes.data as (AddableItem & { is_active?: boolean })[]) ?? []).map((it) => [it.id, it])
      );

      const skipped: string[] = [];
      const adjusted: string[] = [];
      let added = 0;
      const nextCart = [...cartRef.current];

      for (const l of lines) {
        const live = liveMap.get(l.item_id);
        const reqModel: ModelLabel = l.model_label === 'Model Baru' ? 'Model Baru' : 'Model Lama';
        const key = cartLineKey(l.item_id, reqModel);
        const modelStock = availOk
          ? (availMap.get(key) ?? 0)
          : (live?.current_stock ?? 0);
        const label =
          (live?.name || l.fallbackName || `Item #${l.item_id}`) +
          (reqModel === 'Model Baru' ? ' [Model Baru]' : '');

        if (!live || live.is_active === false || live.current_stock <= 0 || modelStock <= 0) {
          skipped.push(label);
          continue;
        }

        const desired = Math.max(1, l.qty || 1);
        const existingIdx = nextCart.findIndex(
          (c) => cartLineKey(c.item_id, c.model_label) === key
        );
        const existingQty = existingIdx >= 0 ? nextCart[existingIdx].qty : 0;
        const availableToAdd = Math.max(0, modelStock - existingQty);

        if (availableToAdd <= 0) {
          adjusted.push(`${label} (sudah mencapai baki maksimum dalam troli)`);
          continue;
        }

        const qtyToAdd = Math.min(desired, availableToAdd);
        if (qtyToAdd < desired) {
          adjusted.push(`${label} (dilaraskan ke ${existingQty + qtyToAdd}/${modelStock} ${live.unit ?? ''})`);
        }

        const cleanNote = (l.note || '').trim();
        if (existingIdx >= 0) {
          nextCart[existingIdx] = {
            ...nextCart[existingIdx],
            qty: existingQty + qtyToAdd,
            current_stock: live.current_stock,
            model_label: reqModel,
            model_stock: modelStock,
            note: cleanNote || nextCart[existingIdx].note,
          };
        } else {
          nextCart.push({
            item_id: live.id,
            item_code: live.item_code,
            name: live.name,
            unit: live.unit,
            current_stock: live.current_stock,
            model_label: reqModel,
            model_stock: modelStock,
            qty: qtyToAdd,
            note: cleanNote,
          });
        }
        added += 1;
      }

      if (added > 0) {
        setCart(nextCart);
      }

      return { added, skipped, adjusted };
    },
    []
  );

  const value = useMemo<StaffContextValue>(
    () => ({
      profile,
      email,
      departmentName,
      departmentCode,
      role: normRole(profile.role),
      signatureReady: hasSignature(profile),
      refreshProfile,
      categories,
      activeCategory,
      setActiveCategory,
      catalogRefreshKey,
      bumpCatalogRefresh,
      selectedItem,
      openQuantityModal,
      closeQuantityModal,
      isCartOpen,
      setIsCartOpen,
      cart,
      cartReady,
      remarks,
      setRemarks,
      addToCart,
      setLineQty,
      setLineNote,
      syncStock,
      removeLine,
      clearCart,
      reorderItems,
    }),
    [
      profile,
      email,
      departmentName,
      departmentCode,
      refreshProfile,
      categories,
      activeCategory,
      catalogRefreshKey,
      bumpCatalogRefresh,
      selectedItem,
      openQuantityModal,
      closeQuantityModal,
      isCartOpen,
      cart,
      cartReady,
      remarks,
      addToCart,
      setLineQty,
      setLineNote,
      syncStock,
      removeLine,
      clearCart,
      reorderItems,
    ]
  );

  return <StaffContext value={value}>{children}</StaffContext>;
}
