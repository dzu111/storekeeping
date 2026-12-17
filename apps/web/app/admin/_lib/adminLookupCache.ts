import type { SupabaseClient } from '@supabase/supabase-js';

export type LookupCategory = { id: number; name: string };
export type LookupSubcategory = { id: number; category_id: number; name: string };
export type LookupCabinet = { id: number; name: string };
export type LookupDepartment = { id: number; name: string; department_code: string | null };

const TTL_MS = 5 * 60 * 1000;

type CacheEntry<T> = {
  data: T;
  expiresAt: number;
};

let categoriesCache: CacheEntry<LookupCategory[]> | null = null;
let subcategoriesCache: CacheEntry<LookupSubcategory[]> | null = null;
let cabinetsCache: CacheEntry<LookupCabinet[]> | null = null;
let departmentsCache: CacheEntry<LookupDepartment[]> | null = null;

let categoriesInFlight: Promise<LookupCategory[]> | null = null;
let subcategoriesInFlight: Promise<LookupSubcategory[]> | null = null;
let cabinetsInFlight: Promise<LookupCabinet[]> | null = null;
let departmentsInFlight: Promise<LookupDepartment[]> | null = null;

function isFresh<T>(entry: CacheEntry<T> | null): entry is CacheEntry<T> {
  return entry !== null && entry.expiresAt > Date.now();
}

export function invalidateAdminLookupCache() {
  categoriesCache = null;
  subcategoriesCache = null;
  cabinetsCache = null;
  departmentsCache = null;
}

export async function getCachedCategories(supabase: SupabaseClient): Promise<LookupCategory[]> {
  if (isFresh(categoriesCache)) return categoriesCache.data;
  if (!categoriesInFlight) {
    categoriesInFlight = (async () => {
      const { data } = await supabase.from('categories').select('id, name').order('sort_order');
      const rows = (data as LookupCategory[]) ?? [];
      categoriesCache = { data: rows, expiresAt: Date.now() + TTL_MS };
      return rows;
    })().finally(() => {
      categoriesInFlight = null;
    });
  }
  return categoriesInFlight;
}

export async function getCachedSubcategories(
  supabase: SupabaseClient
): Promise<LookupSubcategory[]> {
  if (isFresh(subcategoriesCache)) return subcategoriesCache.data;
  if (!subcategoriesInFlight) {
    subcategoriesInFlight = (async () => {
      const { data } = await supabase
        .from('subcategories')
        .select('id, category_id, name')
        .order('sort_order');
      const rows = (data as LookupSubcategory[]) ?? [];
      subcategoriesCache = { data: rows, expiresAt: Date.now() + TTL_MS };
      return rows;
    })().finally(() => {
      subcategoriesInFlight = null;
    });
  }
  return subcategoriesInFlight;
}

export async function getCachedCabinets(supabase: SupabaseClient): Promise<LookupCabinet[]> {
  if (isFresh(cabinetsCache)) return cabinetsCache.data;
  if (!cabinetsInFlight) {
    cabinetsInFlight = (async () => {
      const { data } = await supabase.from('cabinets').select('id, name');
      const rows = (data as LookupCabinet[]) ?? [];
      cabinetsCache = { data: rows, expiresAt: Date.now() + TTL_MS };
      return rows;
    })().finally(() => {
      cabinetsInFlight = null;
    });
  }
  return cabinetsInFlight;
}

export async function getCachedDepartments(supabase: SupabaseClient): Promise<LookupDepartment[]> {
  if (isFresh(departmentsCache)) return departmentsCache.data;
  if (!departmentsInFlight) {
    departmentsInFlight = (async () => {
      const { data } = await supabase
        .from('departments')
        .select('id, name, department_code')
        .order('department_code', { ascending: true })
        .order('name', { ascending: true });
      const rows = (data as LookupDepartment[]) ?? [];
      departmentsCache = { data: rows, expiresAt: Date.now() + TTL_MS };
      return rows;
    })().finally(() => {
      departmentsInFlight = null;
    });
  }
  return departmentsInFlight;
}

/**
 * Fetches all rows from a paginated PostgREST query in chunks of 1,000 so
 * PostgREST's default 1,000-row cap never silently truncates ledger history.
 */
export async function fetchAllPaged<T>(
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>,
  pageSize = 1000,
  maxRows = 20000
): Promise<T[]> {
  const out: T[] = [];
  let from = 0;

  while (from < maxRows) {
    const to = from + pageSize - 1;
    const { data, error } = await fetchPage(from, to);
    if (error) throw error;
    const chunk = data ?? [];
    out.push(...chunk);
    if (chunk.length < pageSize) break;
    from += pageSize;
  }

  return out;
}
