'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '../../../lib/supabase/client';
import { useStaff } from '../_components/StaffProvider';
import Icon from '../_components/Icon';
import ItemThumbnail from '../_components/ItemThumbnail';
import ItemImagePreviewModal from '../_components/ItemImagePreviewModal';
import type { CatalogItem, SubcategoryOpt } from '../_lib/staff';

// Module-level cache (mirrors apps/mobile CatalogScreen.tsx) for instant Utama <-> Katalog switching
let cachedWebSubcategories: SubcategoryOpt[] | null = null;
let cachedWebCatalogItems: CatalogItem[] | null = null;

export default function StaffCatalogPage() {
  const { activeCategory, openQuantityModal, catalogRefreshKey } = useStaff();

  const [items, setItems] = useState<CatalogItem[]>(cachedWebCatalogItems ?? []);
  const [allSubcategories, setAllSubcategories] = useState<SubcategoryOpt[]>(cachedWebSubcategories ?? []);
  const [activeSubcategory, setActiveSubcategory] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [previewItem, setPreviewItem] = useState<CatalogItem | null>(null);
  const [isLoading, setIsLoading] = useState(!cachedWebCatalogItems);
  const [refreshing, setRefreshing] = useState(false);

  const fetchCatalogData = useCallback(async (force = false) => {
    if (!force && cachedWebCatalogItems && cachedWebSubcategories) {
      setItems(cachedWebCatalogItems);
      setAllSubcategories(cachedWebSubcategories);
      setIsLoading(false);
      return;
    }

    if (force) setRefreshing(true);
    else if (!cachedWebCatalogItems) setIsLoading(true);

    const supabase = createClient();
    const [subRes, itemRes] = await Promise.all([
      cachedWebSubcategories && !force
        ? Promise.resolve({ data: cachedWebSubcategories })
        : supabase.from('subcategories').select('id, category_id, name').order('sort_order', { ascending: true }),
      supabase
        .from('items')
        .select('id, item_code, name, current_stock, category_id, subcategory_id, unit, search_keywords, image_url')
        .eq('is_active', true)
        .order('name', { ascending: true }),
    ]);

    if (subRes.data) {
      cachedWebSubcategories = subRes.data as SubcategoryOpt[];
      setAllSubcategories(cachedWebSubcategories);
    }
    if (itemRes.data) {
      cachedWebCatalogItems = itemRes.data as CatalogItem[];
      setItems(cachedWebCatalogItems);
    }

    setIsLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    fetchCatalogData(catalogRefreshKey > 0);
  }, [fetchCatalogData, catalogRefreshKey]);

  useEffect(() => {
    setActiveSubcategory(null);
  }, [activeCategory]);

  const displaySubcategories = useMemo(() => {
    if (!activeCategory) return [];
    return allSubcategories.filter((sub) => sub.category_id === activeCategory.id);
  }, [activeCategory, allSubcategories]);

  const filteredItems = useMemo(() => {
    let result = items;
    if (activeCategory !== null) {
      result = result.filter((item) => item.category_id === activeCategory.id);
    }
    if (activeSubcategory !== null) {
      result = result.filter((item) => item.subcategory_id === activeSubcategory);
    }
    if (searchQuery.trim() !== '') {
      const q = searchQuery.toLowerCase();
      result = result.filter(
        (item) =>
          item.name.toLowerCase().includes(q) ||
          (item.item_code && item.item_code.toLowerCase().includes(q)) ||
          (item.search_keywords && item.search_keywords.toLowerCase().includes(q))
      );
    }
    return result;
  }, [items, activeCategory, activeSubcategory, searchQuery]);

  return (
    <div className="flex flex-1 flex-col animate-[staf-fade-in_220ms_ease-out]">
      {/* SEARCH BAR — 1:1 mirror of CatalogScreen.tsx */}
      <div className="px-5 py-2.5">
        <div className="flex h-[50px] items-center rounded-[20px] bg-white px-4 shadow-[0_2px_4px_rgba(0,0,0,0.05)]">
          <Icon name="search" className="mr-2.5 h-5 w-5 shrink-0 text-[#9ca3af]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Cari item atau kod..."
            className="flex-1 bg-transparent text-[16px] text-[#1f2937] placeholder:text-[#9ca3af] focus:outline-none"
          />
          {searchQuery.length > 0 && (
            <button
              type="button"
              aria-label="Padam carian"
              onClick={() => setSearchQuery('')}
              className="ml-2 text-[#9ca3af] hover:text-[#6b7280]"
            >
              <Icon name="xCircle" className="h-[18px] w-[18px]" />
            </button>
          )}
          <button
            type="button"
            aria-label="Muat semula katalog"
            onClick={() => fetchCatalogData(true)}
            className="ml-2 rounded-lg p-1.5 text-[#5138a1] hover:bg-[#f5f3ff]"
          >
            <Icon name="refresh" className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* SUBCATEGORY PILLS — 1:1 mirror of CatalogScreen.tsx */}
      {displaySubcategories.length > 0 && (
        <div className="pb-2.5">
          <div className="staf-scroll-hidden flex gap-2 overflow-x-auto px-5">
            <button
              type="button"
              onClick={() => setActiveSubcategory(null)}
              className={`shrink-0 rounded-[20px] border px-4 py-2 text-[14px] transition ${
                activeSubcategory === null
                  ? 'border-[#5138a1] bg-[#5138a1] font-bold text-white'
                  : 'border-[#e5e7eb] bg-white font-semibold text-[#6b7280] hover:border-[#5138a1]'
              }`}
            >
              Semua
            </button>
            {displaySubcategories.map((sub) => (
              <button
                key={sub.id}
                type="button"
                onClick={() => setActiveSubcategory(sub.id)}
                className={`shrink-0 rounded-[20px] border px-4 py-2 text-[14px] transition ${
                  activeSubcategory === sub.id
                    ? 'border-[#5138a1] bg-[#5138a1] font-bold text-white'
                    : 'border-[#e5e7eb] bg-white font-semibold text-[#6b7280] hover:border-[#5138a1]'
                }`}
              >
                {sub.name}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* ITEM LIST — 1:1 mirror of CatalogScreen.tsx, responsive grid on tablet/desktop */}
      {isLoading ? (
        <div className="mt-12 flex justify-center">
          <div className="h-9 w-9 animate-spin rounded-full border-4 border-[#e9d5ff] border-t-[#5138a1]" />
        </div>
      ) : filteredItems.length === 0 ? (
        <p className="mt-10 text-center text-[16px] text-[#9ca3af]">Tiada item dijumpai.</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 p-5 pb-24 md:grid-cols-2">
          {filteredItems.map((item) => {
            const outOfStock = (item.current_stock ?? 0) <= 0;
            return (
              <div
                key={item.id}
                className={`flex items-center gap-3 rounded-[16px] p-3.5 shadow-[0_4px_6px_rgba(0,0,0,0.05)] transition-all duration-150 ${
                  outOfStock
                    ? 'border border-[#e5e7eb] bg-[#f9fafb] opacity-80'
                    : 'bg-white hover:-translate-y-0.5 hover:shadow-md'
                }`}
              >
                <ItemThumbnail
                  imageUrl={item.image_url}
                  itemName={item.name}
                  variant="list"
                  outOfStock={outOfStock}
                  onPress={() => setPreviewItem(item)}
                />

                <div className="flex min-w-0 flex-1 flex-col justify-center">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[12px] font-semibold text-[#9ca3af]">{item.item_code}</span>
                    {outOfStock && (
                      <span className="rounded-[8px] border border-[#fecaca] bg-[#fef2f2] px-2 py-0.5 text-[11px] font-extrabold text-[#dc2626]">
                        Habis Stok
                      </span>
                    )}
                  </div>
                  <p
                    className={`mt-0.5 line-clamp-2 text-[15px] font-bold leading-snug ${
                      outOfStock ? 'text-[#6b7280]' : 'text-[#1f2937]'
                    }`}
                  >
                    {item.name}
                  </p>
                  <p
                    className={`mt-1 text-[13px] font-bold ${
                      outOfStock ? 'text-[#ef4444]' : 'text-[#5138a1]'
                    }`}
                  >
                    {outOfStock ? 'Baki: 0' : `Baki: ${item.current_stock} ${item.unit || ''}`}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={outOfStock}
                  onClick={() => openQuantityModal(item)}
                  className={`flex shrink-0 self-center items-center justify-center rounded-[12px] px-3.5 py-2.5 text-[13px] font-bold transition-all duration-150 ${
                    outOfStock
                      ? 'cursor-not-allowed bg-[#e5e7eb] text-[#9ca3af]'
                      : 'bg-[#5138a1] text-white hover:bg-[#432b85] active:scale-[0.97]'
                  }`}
                >
                  Mohon
                </button>
              </div>
            );
          })}
        </div>
      )}

      <ItemImagePreviewModal
        item={previewItem}
        onClose={() => setPreviewItem(null)}
        onRequest={(it) => openQuantityModal(it)}
      />
    </div>
  );
}
