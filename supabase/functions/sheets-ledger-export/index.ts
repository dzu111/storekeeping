import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.1";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "x-sync-key, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
};

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  const len = Math.max(ab.length, bb.length);
  let diff = ab.length ^ bb.length;
  for (let i = 0; i < len; i++) {
    diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

async function fetchAllRows(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  viewName: string,
  orderCol: string,
  secondOrderCol?: string
) {
  const pageSize = 1000;
  let from = 0;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const all: any[] = [];

  while (true) {
    let q = supabase.from(viewName).select("*").order(orderCol, { ascending: true });
    if (secondOrderCol) {
      q = q.order(secondOrderCol, { ascending: true });
    }
    const { data, error } = await q.range(from, from + pageSize - 1);
    if (error) throw error;
    if (!data || data.length === 0) break;
    all.push(...data);
    if (data.length < pageSize) break;
    from += pageSize;
  }

  return all;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS_HEADERS });
  }

  if (req.method !== "GET") {
    return new Response(JSON.stringify({ error: "Method not allowed" }), {
      status: 405,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const expectedSecret = Deno.env.get("SHEETS_SYNC_SECRET") ?? "";
  const providedSecret = req.headers.get("x-sync-key") ?? "";

  if (!expectedSecret || !providedSecret || !timingSafeEqual(providedSecret, expectedSecret)) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !serviceRoleKey) {
    return new Response(JSON.stringify({ error: "Server configuration incomplete" }), {
      status: 500,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  try {
    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const [ledger, stockHealth] = await Promise.all([
      fetchAllRows(supabase, "v_kewps3_ledger", "tarikh", "transaction_id"),
      fetchAllRows(supabase, "v_analytics_stock_health", "almari", "no_kod"),
    ]);

    const cabinetSet = new Set<string>();
    for (const row of stockHealth) {
      if (row.almari) cabinetSet.add(String(row.almari));
    }
    for (const row of ledger) {
      if (row.almari) cabinetSet.add(String(row.almari));
    }

    const cabinets = Array.from(cabinetSet).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })
    );

    return new Response(
      JSON.stringify({
        generated_at: new Date().toISOString(),
        counts: {
          ledger: ledger.length,
          stock_health: stockHealth.length,
          cabinets: cabinets.length,
        },
        cabinets,
        ledger,
        stock_health: stockHealth,
      }),
      {
        status: 200,
        headers: {
          ...CORS_HEADERS,
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: "Failed to export ledger data",
        detail: err instanceof Error ? err.message : String(err),
      }),
      {
        status: 500,
        headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
      }
    );
  }
});
