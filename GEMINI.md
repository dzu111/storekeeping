# MDR-System — Storekeeping & Inventory Management (Majlis Daerah Raub)

## Project Overview
Internal Treasury Department storekeeping and inventory management system for **Majlis Daerah Raub (MDR)**, replacing manual paper and Excel KEW.PS-3 stock card workflows.
- **Repository Root:** `mdr-system`
- **Web App (`apps/web`):** Next.js Admin & Officer Portal (approvals, stock management, KEW.PS-3 ledger views, reporting).
- **Mobile App (`apps/mobile`):** React Native (Expo) Staff Catalog & Request App (categories, subcategories, cart, proposal/request submission).
- **Backend (`supabase/`):** Supabase PostgreSQL with Row Level Security (RLS), database triggers, and views.

## Architecture & Coding Standards
- **Zero-Cost / Low-Overhead:** Do not introduce paid third-party services, heavy external SaaS dependencies, or unnecessary packages. Stick to the existing Next.js, Expo, and Supabase stack.
- **Regression Safety:** Modify only the specific files and functions required for the task. Preserve existing working authentication, role routing, and mobile responsiveness.
- **TypeScript Strictness:** Keep database types aligned with the live Supabase schema (`items`, `inventory_transactions`, `departments`, `requests`, `request_items`, `notifications`).

## Critical Database & KEW.PS-3 Rules (DO NOT VIOLATE)
1. **Never Update `items.current_stock` Directly:**
   - `public.items` is protected by trigger `trg_guard_items_stock`.
   - All stock changes MUST happen by inserting rows into `public.inventory_transactions` (`OPENING`, `RESTOCK`, `ISSUE`, `ADJUSTMENT`), which automatically updates `balance_after` and `items.current_stock`.
2. **KEW.PS-3 Ledger View (`public.v_kewps3_ledger`):**
   - Use `public.v_kewps3_ledger` for KEW.PS-3 Bahagian B card displays (`tarikh`, `no_dokumen`, `daripada_kepada`, `terimaan_kuantiti`, `terimaan_seunit`, `terimaan_jumlah`, `keluaran_kuantiti`, `keluaran_jumlah`, `baki_kuantiti`, `baki_jumlah`, `suku`).
   - This view uses `security_invoker = true` and `Asia/Kuala_Lumpur` timezone boundaries (`SUKU 1`–`4`). Always query it using an authenticated user session; never bypass RLS via `service_role` in client-facing code.
3. **Backup Tables:**
   - Never drop, modify, or expose `public.bak_items_before_excel` or `public.bak_inventory_transactions_before_excel` to `anon` or `authenticated`.
4. **Live Production Data:**
   - The database contains 202 real KEW.PS-3 stock cards (`A1-*`, `A2-*`, `A3-*`, `A4-*`, `A5-*`, `P3-*`, `T-*`) and 1,323 verified ledger rows. Never run `TRUNCATE`, `DROP`, or unreviewed `DELETE` queries against Supabase.

## Workflow Expectations
- Before making multi-file edits across `apps/web` and `apps/mobile`, outline a concise implementation plan listing exact file paths.
- When inspecting Supabase via MCP, verify column names and RLS policies against the live schema before generating queries.