'use client';

import { useCallback, useEffect, useState } from 'react';
import { createClient } from '../../../lib/supabase/client';
import {
  fetchAllPaged,
  getCachedCabinets,
  getCachedCategories,
} from '../_lib/adminLookupCache';
import { sortAlmariNaturally, StockItemSummary } from '../_lib/stockRegisterHelpers';

type CachedYearPayload = {
  items: StockItemSummary[];
  almariOptions: string[];
};

type FifoLayer = {
  qty: number;
  price: number;
};

const memoryCache = new Map<number, CachedYearPayload>();
const STORAGE_PREFIX = 'mdr_kad_stok_v5_fifo_';
const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;

export function invalidateStockSummariesCache(year?: number) {
  if (typeof year === 'number') {
    memoryCache.delete(year);
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.removeItem(`${STORAGE_PREFIX}${year}`);
      } catch {
        // Ignore storage errors
      }
    }
    return;
  }

  memoryCache.clear();
  if (typeof window !== 'undefined') {
    try {
      Object.keys(window.localStorage)
        .filter((k) => k.startsWith('mdr_kad_stok_'))
        .forEach((k) => window.localStorage.removeItem(k));
    } catch {
      // Ignore storage errors
    }
  }
}

function readCachedYear(year: number): CachedYearPayload | null {
  if (memoryCache.has(year)) return memoryCache.get(year)!;
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${year}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedYearPayload;
    if (Array.isArray(parsed?.items) && parsed.items.length > 0) {
      memoryCache.set(year, parsed);
      return parsed;
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

function writeCachedYear(year: number, payload: CachedYearPayload) {
  memoryCache.set(year, payload);
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${year}`, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function useStockSummaries(year: number) {
  const [items, setItems] = useState<StockItemSummary[]>([]);
  const [almariOptions, setAlmariOptions] = useState<string[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<boolean>(false);

  const fetchStockData = useCallback(
    async (silent = false) => {
      if (!silent) {
        setLoading(true);
        setError(false);
      }

      try {
        const supabase = createClient();

        // Fast path: 1 SQL round-trip via public.get_kad_stok_summaries(p_year)
        const rpcRes = await supabase.rpc('get_kad_stok_summaries', { p_year: year });
        if (!rpcRes.error && Array.isArray(rpcRes.data)) {
          const almariSet = new Set<string>();
          const mapped: StockItemSummary[] = rpcRes.data.map((row: any) => {
            const almari = String(row.almari ?? 'TIADA ALMARI').trim().toUpperCase();
            almariSet.add(almari);
            const rawCloses = Array.isArray(row.quarter_closes)
              ? row.quarter_closes.map((v: any) => Math.max(0, Number(v ?? 0)))
              : [0, 0, 0, 0, 0, 0, 0, 0];
            return {
              id: row.id,
              no_kod: String(row.no_kod ?? '').trim(),
              perihal_stok: String(row.perihal_stok ?? '—').trim(),
              almari,
              kategori: String(row.kategori ?? 'Umum').trim(),
              unit: String(row.unit ?? 'UNIT').trim().toUpperCase(),
              harga_seunit: Number(row.harga_seunit ?? 0),
              baki_semasa: Number(row.baki_semasa ?? 0),
              nilai_stok: Number(Number(row.nilai_stok ?? 0).toFixed(2)),
              paras_min: Number(row.paras_min ?? 1),
              paras_menokok: Number(row.paras_menokok ?? 2),
              paras_maks: Number(row.paras_maks ?? 3),
              quarter_closes: rawCloses,
              has_year_data: true,
            };
          });

          const sortedAlmari = sortAlmariNaturally(Array.from(almariSet));
          writeCachedYear(year, { items: mapped, almariOptions: sortedAlmari });
          setItems(mapped);
          setAlmariOptions(sortedAlmari);
          setError(false);
          return;
        }

        // Fallback path if RPC is unavailable
        const currentMytYear = new Date(Date.now() + MYT_OFFSET_MS).getUTCFullYear();
        const maxWindowIso = new Date(Date.UTC(year + 1, 0, 1) - MYT_OFFSET_MS).toISOString();

        const [itemsRes, catsData, cabsData, txRows, closingsRes] = await Promise.all([
          supabase
            .from('v_items_officer')
            .select(
              'id, item_code, name, unit, current_stock, minimum_stock, unit_price, category_id, cabinet_id, is_active'
            )
            .neq('is_active', false)
            .order('item_code', { ascending: true }),
          getCachedCategories(supabase),
          getCachedCabinets(supabase),
          fetchAllPaged((from, to) =>
            supabase
              .from('inventory_transactions')
              .select('id, item_id, quantity, unit_price, balance_after, transaction_date')
              .lt('transaction_date', maxWindowIso)
              .order('transaction_date', { ascending: true })
              .order('id', { ascending: true })
              .range(from, to)
          ),
          supabase.from('annual_stock_closings').select('*').eq('closing_year', year),
        ]);

        if (itemsRes.error) throw itemsRes.error;

        const catMap = new Map<any, string>();
        for (const c of catsData) catMap.set(c.id, c.name);

        const cabMap = new Map<any, string>();
        for (const c of cabsData) cabMap.set(c.id, c.name);

        const closingMap = new Map<any, any>();
        for (const c of closingsRes.data ?? []) closingMap.set(c.item_id, c);

        const txByItem = new Map<
          any,
          { yr: number; qtr: number; qty: number; unitPrice: number; bal: number | null }[]
        >();

        for (const t of txRows) {
          const ms = Date.parse(t.transaction_date);
          if (Number.isNaN(ms)) continue;
          const d = new Date(ms + MYT_OFFSET_MS);
          const list = txByItem.get(t.item_id) ?? [];
          list.push({
            yr: d.getUTCFullYear(),
            qtr: Math.floor(d.getUTCMonth() / 3),
            qty: Number(t.quantity ?? 0),
            unitPrice: Number(t.unit_price ?? 0),
            bal: t.balance_after !== null ? Number(t.balance_after) : null,
          });
          txByItem.set(t.item_id, list);
        }

        const mapped: StockItemSummary[] = [];
        const almariSet = new Set<string>();

        for (const raw of itemsRes.data ?? []) {
          const code = String(raw.item_code ?? '').trim();
          if (!code) continue;

          const itemTxs = txByItem.get(raw.id) ?? [];
          const closed = closingMap.get(raw.id);
          if (!closed && itemTxs.length === 0 && year !== currentMytYear) continue;

          const almari = String(cabMap.get(raw.cabinet_id) ?? 'TIADA ALMARI')
            .trim()
            .toUpperCase();
          const kategori = String(catMap.get(raw.category_id) ?? 'Umum').trim();
          const unit = String(raw.unit ?? 'UNIT').trim().toUpperCase();
          const fallbackUnitPrice = Number(raw.unit_price ?? 0);

          let bakiSemasa = Number(raw.current_stock ?? 0);
          let nilaiStok = Number((Math.max(0, bakiSemasa) * fallbackUnitPrice).toFixed(2));
          let effectiveUnitPrice = fallbackUnitPrice;
          let annualOut = 0;

          if (itemTxs.length > 0) {
            const fifoLayers: FifoLayer[] = [];

            for (const t of itemTxs) {
              if (t.yr > year) break;

              if (t.qty > 0) {
                const px = t.unitPrice > 0 ? t.unitPrice : fallbackUnitPrice;
                fifoLayers.push({ qty: t.qty, price: px });
              } else if (t.qty < 0) {
                let toDeduct = Math.abs(t.qty);
                while (toDeduct > 0 && fifoLayers.length > 0) {
                  const head = fifoLayers[0];
                  if (head.qty <= toDeduct) {
                    toDeduct -= head.qty;
                    fifoLayers.shift();
                  } else {
                    head.qty -= toDeduct;
                    toDeduct = 0;
                  }
                }
              }

              if (t.yr === year && t.qty < 0) {
                annualOut += Math.abs(t.qty);
              }
            }

            const yearTxs = itemTxs.filter((t) => t.yr <= year);
            const last = yearTxs[yearTxs.length - 1];
            if (last) {
              const fifoQty = fifoLayers.reduce((s, l) => s + l.qty, 0);
              const fifoVal = fifoLayers.reduce((s, l) => s + l.qty * l.price, 0);

              bakiSemasa = last.bal !== null ? last.bal : fifoQty;
              nilaiStok = Number(fifoVal.toFixed(2));
              // Active oldest FIFO batch unit price (falls back to item.unit_price if empty)
              effectiveUnitPrice =
                fifoLayers.length > 0 ? fifoLayers[0].price : fallbackUnitPrice;
            }
          }

          if (closed) {
            bakiSemasa = Number(closed.closing_qty ?? bakiSemasa);
            annualOut = Number(closed.total_out ?? annualOut);
            if (closed.closing_value !== undefined && closed.closing_value !== null) {
              nilaiStok = Number(Number(closed.closing_value).toFixed(2));
              effectiveUnitPrice =
                bakiSemasa > 0 ? Number((nilaiStok / bakiSemasa).toFixed(2)) : fallbackUnitPrice;
            }
          }

          const monthlyOut = annualOut / 12;
          const baseMin = Number(raw.minimum_stock ?? 0);
          const parasMin = baseMin > 0 ? baseMin : Math.max(1, Math.round(monthlyOut));
          const parasMenokok = Math.max(parasMin + 1, Math.round(monthlyOut * 2));
          const parasMaks = Math.max(parasMenokok + 1, Math.round(monthlyOut * 3));

          const qBuckets = [0, 0, 0, 0, 0, 0, 0, 0];
          const windowTxs = itemTxs.filter((t) => t.yr >= year - 1 && t.yr <= year);
          let runBal =
            windowTxs.length > 0 && windowTxs[0].bal !== null
              ? Math.max(0, windowTxs[0].bal - windowTxs[0].qty)
              : bakiSemasa;

          for (let k = 0; k < 8; k++) qBuckets[k] = runBal;
          for (const t of windowTxs) {
            runBal = t.bal !== null ? t.bal : Math.max(0, runBal + t.qty);
            const idx = (t.yr - (year - 1)) * 4 + t.qtr;
            if (idx >= 0 && idx < 8) {
              for (let k = idx; k < 8; k++) qBuckets[k] = Math.max(0, runBal);
            }
          }

          almariSet.add(almari);
          mapped.push({
            id: raw.id,
            no_kod: code,
            perihal_stok: String(raw.name ?? '—').trim(),
            almari,
            kategori,
            unit,
            harga_seunit: effectiveUnitPrice,
            baki_semasa: bakiSemasa,
            nilai_stok: nilaiStok,
            paras_min: parasMin,
            paras_menokok: parasMenokok,
            paras_maks: parasMaks,
            quarter_closes: qBuckets,
            has_year_data: true,
          });
        }

        const sortedAlmari = sortAlmariNaturally(Array.from(almariSet));
        writeCachedYear(year, { items: mapped, almariOptions: sortedAlmari });
        setItems(mapped);
        setAlmariOptions(sortedAlmari);
        setError(false);
      } catch (err) {
        console.error('[KadStok] Failed to fetch stock summaries:', err);
        if (!silent) setError(true);
      } finally {
        setLoading(false);
      }
    },
    [year]
  );

  useEffect(() => {
    const hit = readCachedYear(year);
    if (hit) {
      setItems(hit.items);
      setAlmariOptions(hit.almariOptions);
      setLoading(false);
      fetchStockData(true);
    } else {
      fetchStockData(false);
    }
  }, [year, fetchStockData]);

  return {
    items,
    almariOptions,
    loading,
    error,
    refetch: () => fetchStockData(false),
  };
}