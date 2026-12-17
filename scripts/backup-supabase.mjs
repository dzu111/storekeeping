import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

// Loads .env.local or apps/web/.env.local automatically (Node 20.6+)
for (const envFile of ['.env.local', 'apps/web/.env.local', '.env']) {
  if (fs.existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!url || !key) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or Supabase key in .env.local');
  process.exit(1);
}

const supabase = createClient(url, key);
const tables = [
  'categories',
  'subcategories',
  'cabinets',
  'departments',
  'items',
  'inventory_transactions',
  'stock_requests',
  'stock_request_items',
  'annual_stock_closings',
];

const backup = { exported_at: new Date().toISOString(), tables: {} };

for (const table of tables) {
  const { data, error } = await supabase.from(table).select('*');
  if (error) {
    console.warn(`Skipped ${table}: ${error.message}`);
    continue;
  }
  backup.tables[table] = data ?? [];
  console.log(`Exported ${table}: ${backup.tables[table].length} rows`);
}

const outPath = path.resolve('backup_before_excel_import.json');
fs.writeFileSync(outPath, JSON.stringify(backup, null, 2), 'utf8');
console.log(`Saved full backup to ${outPath}`);