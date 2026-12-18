#!/usr/bin/env node
/**
 * Idempotent Metabase Dashboard Setup Script — Sistem Stor Majlis Daerah Raub
 * Uses built-in Node fetch (zero extra npm dependencies, zero hardcoded secrets).
 *
 * Usage:
 *   node scripts/setup-metabase.mjs
 *   node scripts/setup-metabase.mjs --env-file=C:/metabase-mdr/setup.env
 */
import fs from 'node:fs';
import path from 'node:path';

function loadEnvFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return;
  const raw = fs.readFileSync(filePath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const idx = trimmed.indexOf('=');
    const key = trimmed.slice(0, idx).trim();
    const val = trimmed.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

const envArg = process.argv.find((a) => a.startsWith('--env-file='));
const envPath = envArg ? envArg.slice('--env-file='.length) : 'C:/metabase-mdr/setup.env';
loadEnvFile(path.resolve(envPath));

const SITE_URL = (process.env.METABASE_SITE_URL || 'http://localhost:3001').trim().replace(/\/+$/, '');
const API_KEY = (process.env.METABASE_API_KEY || '').trim();

if (!API_KEY) {
  console.error('ERROR: METABASE_API_KEY is missing. Set it in C:\\metabase-mdr\\setup.env or environment.');
  process.exit(1);
}

async function mbFetch(endpoint, options = {}) {
  const res = await fetch(`${SITE_URL}${endpoint}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': API_KEY,
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  if (!res.ok) {
    throw new Error(`Metabase API ${options.method || 'GET'} ${endpoint} failed (${res.status}): ${JSON.stringify(json)}`);
  }
  return json;
}

function makeFieldFilterTag(name, displayName, fieldId, widgetType) {
  return {
    id: name,
    name,
    'display-name': displayName,
    type: 'dimension',
    dimension: ['field', fieldId, null],
    'widget-type': widgetType,
  };
}

async function findSupabaseDatabase() {
  const dbResp = await mbFetch('/api/database');
  const dbs = Array.isArray(dbResp) ? dbResp : dbResp.data || [];
  const pgDbs = dbs.filter((d) => d.engine === 'postgres');
  if (pgDbs.length === 0) {
    throw new Error('No PostgreSQL database connected in Metabase yet.');
  }

  for (const db of pgDbs) {
    let meta = await mbFetch(`/api/database/${db.id}/metadata`);
    const hasRequiredViews = (m) => {
      const names = new Set((m.tables || []).map((t) => t.name));
      return names.has('v_analytics_monthly_flow') && names.has('v_analytics_disposal_summary');
    };
    let ready = hasRequiredViews(meta);
    if (!ready) {
      console.log(`Syncing schema for database #${db.id} (${db.name})...`);
      await mbFetch(`/api/database/${db.id}/sync_schema`, { method: 'POST' });
      for (let i = 0; i < 12; i++) {
        await new Promise((r) => setTimeout(r, 2500));
        meta = await mbFetch(`/api/database/${db.id}/metadata`);
        ready = hasRequiredViews(meta);
        if (ready) break;
      }
    }
    if (ready || (meta.tables || []).some((t) => t.name === 'v_analytics_monthly_flow')) {
      return { db, meta };
    }
  }
  throw new Error('Could not find a connected PostgreSQL database containing public.v_analytics_monthly_flow.');
}

function getFieldId(meta, tableName, fieldName) {
  const tbl = (meta.tables || []).find((t) => t.name === tableName);
  if (!tbl) throw new Error(`View "${tableName}" not found in Metabase metadata.`);
  const fld = (tbl.fields || []).find((f) => f.name === fieldName);
  if (!fld) throw new Error(`Column "${tableName}.${fieldName}" not found in Metabase metadata.`);
  return fld.id;
}

function getOptionalFieldId(meta, tableName, fieldName) {
  const tbl = (meta.tables || []).find((t) => t.name === tableName);
  if (!tbl) return null;
  const fld = (tbl.fields || []).find((f) => f.name === fieldName);
  return fld ? fld.id : null;
}

async function ensureCollection(name) {
  const cols = await mbFetch('/api/collection');
  const list = Array.isArray(cols) ? cols : cols.data || [];
  const existing = list.find((c) => c.name === name && !c.archived);
  if (existing) return existing;
  return await mbFetch('/api/collection', {
    method: 'POST',
    body: JSON.stringify({
      name,
      description: 'Papan pemuka & kad analitik Sistem Stor Majlis Daerah Raub',
      color: '#5138a1',
    }),
  });
}

async function testNativeQuery(dbId, query, templateTags, cardName) {
  const res = await mbFetch('/api/dataset', {
    method: 'POST',
    body: JSON.stringify({
      database: dbId,
      type: 'native',
      native: {
        query,
        'template-tags': templateTags,
      },
    }),
  });
  if (res.error) {
    throw new Error(`SQL verification failed for "${cardName}": ${res.error}`);
  }
  const rowCount = res.data?.rows?.length ?? 0;
  console.log(`  [SQL OK] ${cardName} -> ${rowCount} rows`);
  return rowCount;
}

async function upsertCard(collectionId, existingCards, spec) {
  const found = existingCards.find((c) => c.name === spec.name && !c.archived);
  const payload = {
    name: spec.name,
    description: spec.description,
    collection_id: collectionId,
    display: spec.display,
    dataset_query: {
      database: spec.databaseId,
      type: 'native',
      native: {
        query: spec.query,
        'template-tags': spec.templateTags,
      },
    },
    visualization_settings: spec.vizSettings,
  };

  if (found) {
    const updated = await mbFetch(`/api/card/${found.id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    console.log(`  [UPDATED CARD #${updated.id}] ${spec.name}`);
    return updated;
  }

  const created = await mbFetch('/api/card', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  console.log(`  [CREATED CARD #${created.id}] ${spec.name}`);
  return created;
}

async function main() {
  const props = await mbFetch('/api/session/properties');
  const versionTag = props.version?.tag || 'unknown';
  console.log(`Connected to Metabase ${versionTag} at ${SITE_URL}`);

  const { db, meta } = await findSupabaseDatabase();
  console.log(`Using PostgreSQL database #${db.id}: "${db.name}"`);

  const collection = await ensureCollection('MDR Stor Analytics');
  console.log(`Using collection #${collection.id}: "${collection.name}"`);

  // Fetch existing items in collection for idempotency
  const colItemsResp = await mbFetch(`/api/collection/${collection.id}/items`);
  const colItems = Array.isArray(colItemsResp) ? colItemsResp : colItemsResp.data || [];
  const existingCards = colItems.filter((i) => i.model === 'card');
  const existingDashboards = colItems.filter((i) => i.model === 'dashboard');

  // Resolve exact field IDs for field-filter dropdowns (verified columns from Phase 1)
  const fFlowTahun = getFieldId(meta, 'v_analytics_monthly_flow', 'tahun');
  const fFlowSuku = getFieldId(meta, 'v_analytics_monthly_flow', 'suku');
  const fFlowAlmari = getFieldId(meta, 'v_analytics_monthly_flow', 'almari');

  const fDeptTahun = getFieldId(meta, 'v_analytics_dept_consumption', 'tahun');
  const fDeptSuku = getFieldId(meta, 'v_analytics_dept_consumption', 'suku');
  const fDeptAlmari = getFieldId(meta, 'v_analytics_dept_consumption', 'almari');
  const fDeptKod = getFieldId(meta, 'v_analytics_dept_consumption', 'jabatan_kod');

  const fTopTahun = getFieldId(meta, 'v_analytics_top_items', 'tahun');
  const fTopSuku = getFieldId(meta, 'v_analytics_top_items', 'suku');
  const fTopAlmari = getFieldId(meta, 'v_analytics_top_items', 'almari');

  const fHealthAlmari = getFieldId(meta, 'v_analytics_stock_health', 'almari');
  const fDisposalTahun = getOptionalFieldId(meta, 'v_analytics_disposal_summary', 'tahun');

  const cardSpecs = [
    {
      key: 'flow',
      name: 'Aliran Terimaan vs Pengeluaran',
      description: 'Perbandingan bulanan nilai terimaan dan pengeluaran operasi (RM), tanpa baki awal & jualan sisa.',
      display: 'bar',
      databaseId: db.id,
      query: `SELECT
  LPAD(bulan::text, 2, '0') || ' - ' || bulan_nama AS "Bulan",
  ROUND(SUM(terimaan_rm), 2) AS "Terimaan (RM)",
  ROUND(SUM(keluaran_rm), 2) AS "Pengeluaran (RM)"
FROM public.v_analytics_monthly_flow
WHERE 1=1
  [[AND {{tahun}}]]
  [[AND {{suku}}]]
  [[AND {{almari}}]]
GROUP BY bulan, bulan_nama
ORDER BY bulan ASC;`,
      templateTags: {
        tahun: makeFieldFilterTag('tahun', 'Tahun', fFlowTahun, 'number/='),
        suku: makeFieldFilterTag('suku', 'Suku', fFlowSuku, 'string/='),
        almari: makeFieldFilterTag('almari', 'Almari', fFlowAlmari, 'string/='),
      },
      filterKeys: ['tahun', 'suku', 'almari'],
      vizSettings: {
        'graph.dimensions': ['Bulan'],
        'graph.metrics': ['Terimaan (RM)', 'Pengeluaran (RM)'],
        'series_settings': {
          'Terimaan (RM)': { color: '#059669' },
          'Pengeluaran (RM)': { color: '#dc2626' },
        },
      },
    },
    {
      key: 'dept',
      name: 'Pengeluaran Mengikut Jabatan',
      description: 'Jumlah nilai (RM) dan kuantiti pengeluaran rutin mengikut jabatan (tidak termasuk jualan sisa).',
      display: 'row',
      databaseId: db.id,
      query: `SELECT
  jabatan_kod AS "Jabatan",
  ROUND(SUM(jumlah_rm), 2) AS "Nilai (RM)",
  SUM(jumlah_kuantiti) AS "Kuantiti"
FROM public.v_analytics_dept_consumption
WHERE is_disposal = false
  [[AND {{tahun}}]]
  [[AND {{suku}}]]
  [[AND {{almari}}]]
  [[AND {{jabatan}}]]
GROUP BY jabatan_kod
ORDER BY "Nilai (RM)" DESC
LIMIT 12;`,
      templateTags: {
        tahun: makeFieldFilterTag('tahun', 'Tahun', fDeptTahun, 'number/='),
        suku: makeFieldFilterTag('suku', 'Suku', fDeptSuku, 'string/='),
        almari: makeFieldFilterTag('almari', 'Almari', fDeptAlmari, 'string/='),
        jabatan: makeFieldFilterTag('jabatan', 'Jabatan', fDeptKod, 'string/='),
      },
      filterKeys: ['tahun', 'suku', 'almari', 'jabatan'],
      vizSettings: {
        'graph.dimensions': ['Jabatan'],
        'graph.metrics': ['Nilai (RM)'],
        'series_settings': {
          'Nilai (RM)': { color: '#5138a1' },
        },
      },
    },
    {
      key: 'top10',
      name: 'Top 10 Item Paling Kerap Diminta',
      description: '10 item paling banyak dikeluarkan mengikut kuantiti dan nilai (RM).',
      display: 'bar',
      databaseId: db.id,
      query: `SELECT
  no_kod || ' · ' || LEFT(nama_item, 22) AS "Item",
  SUM(jumlah_keluaran_qty) AS "Kuantiti Keluar",
  ROUND(SUM(jumlah_keluaran_rm), 2) AS "Nilai (RM)"
FROM public.v_analytics_top_items
WHERE 1=1
  [[AND {{tahun}}]]
  [[AND {{suku}}]]
  [[AND {{almari}}]]
GROUP BY no_kod, nama_item
ORDER BY "Kuantiti Keluar" DESC
LIMIT 10;`,
      templateTags: {
        tahun: makeFieldFilterTag('tahun', 'Tahun', fTopTahun, 'number/='),
        suku: makeFieldFilterTag('suku', 'Suku', fTopSuku, 'string/='),
        almari: makeFieldFilterTag('almari', 'Almari', fTopAlmari, 'string/='),
      },
      filterKeys: ['tahun', 'suku', 'almari'],
      vizSettings: {
        'graph.dimensions': ['Item'],
        'graph.metrics': ['Kuantiti Keluar'],
        'series_settings': {
          'Kuantiti Keluar': { color: '#7c3aed' },
        },
      },
    },
    {
      key: 'donut',
      name: 'Ringkasan Status Stok Aktif',
      description: 'Pecahan item aktif mengikut status Sihat, Kritikal, dan Habis.',
      display: 'pie',
      databaseId: db.id,
      query: `SELECT
  status_stok AS "Status",
  COUNT(*) AS "Bilangan Item"
FROM public.v_analytics_stock_health
WHERE is_active = true
  [[AND {{almari}}]]
GROUP BY status_stok
ORDER BY CASE status_stok WHEN 'Sihat' THEN 1 WHEN 'Kritikal' THEN 2 ELSE 3 END;`,
      templateTags: {
        almari: makeFieldFilterTag('almari', 'Almari', fHealthAlmari, 'string/='),
      },
      filterKeys: ['almari'],
      vizSettings: {
        'pie.dimension': 'Status',
        'pie.metric': 'Bilangan Item',
        'pie.show_legend': true,
        'pie.show_total': true,
        'pie.colors': {
          Sihat: '#059669',
          Kritikal: '#d97706',
          Habis: '#dc2626',
        },
      },
    },
    {
      key: 'almari',
      name: 'Kesihatan & Nilai Stok Mengikut Almari',
      description: 'Pecahan item aktif dan nilai FIFO mengikut almari dan status stok.',
      display: 'bar',
      databaseId: db.id,
      query: `SELECT
  almari AS "Almari",
  status_stok AS "Status",
  COUNT(*) AS "Bilangan Item",
  ROUND(SUM(nilai_stok_rm), 2) AS "Nilai FIFO (RM)"
FROM public.v_analytics_stock_health
WHERE is_active = true
  [[AND {{almari}}]]
GROUP BY almari, status_stok
ORDER BY almari ASC, status_stok ASC;`,
      templateTags: {
        almari: makeFieldFilterTag('almari', 'Almari', fHealthAlmari, 'string/='),
      },
      filterKeys: ['almari'],
      vizSettings: {
        'graph.dimensions': ['Almari', 'Status'],
        'graph.metrics': ['Bilangan Item'],
        'stackable.stack_type': 'stacked',
        'series_settings': {
          Sihat: { color: '#059669' },
          Kritikal: { color: '#d97706' },
          Habis: { color: '#dc2626' },
        },
      },
    },
    {
      key: 'slow',
      name: 'Stok Lambat Bergerak (>= 6 Bulan)',
      description: 'Item aktif berbaki > 0 tanpa pengeluaran >= 180 hari atau belum pernah dikeluarkan.',
      display: 'table',
      databaseId: db.id,
      query: `SELECT
  no_kod AS "No. Kod",
  nama_item AS "Nama Item",
  almari AS "Almari",
  current_stock AS "Baki",
  unit AS "Unit",
  nilai_stok_rm AS "Nilai (RM)",
  tarikh_keluar_terakhir AS "Keluar Terakhir",
  COALESCE(hari_tanpa_pengeluaran::text || ' hari', 'Belum pernah keluar') AS "Hari Tanpa Keluar"
FROM public.v_analytics_stock_health
WHERE is_active = true
  AND current_stock > 0
  AND (hari_tanpa_pengeluaran IS NULL OR hari_tanpa_pengeluaran >= 180)
  [[AND {{almari}}]]
ORDER BY nilai_stok_rm DESC;`,
      templateTags: {
        almari: makeFieldFilterTag('almari', 'Almari', fHealthAlmari, 'string/='),
      },
      filterKeys: ['almari'],
      vizSettings: {},
    },
    {
      key: 'disposal',
      name: 'Pelupusan / Jualan Sisa',
      description: 'Ringkasan transaksi pelupusan / jualan sisa (diasingkan daripada pengeluaran rutin jabatan).',
      display: 'table',
      databaseId: db.id,
      query: fDisposalTahun
        ? `SELECT
  tahun AS "Tahun",
  tarikh AS "Tarikh",
  jabatan_kod AS "Penerima / Pembeli",
  reference_no AS "No. Rujukan",
  bil_transaksi AS "Bil. Rekod",
  unit_qty AS "Kuantiti (Unit)",
  ROUND(nilai_rm, 2) AS "Nilai Pelupusan (RM)"
FROM public.v_analytics_disposal_summary
WHERE 1=1
  [[AND {{tahun}}]]
ORDER BY tarikh DESC, reference_no ASC;`
        : `SELECT
  tahun AS "Tahun",
  tarikh AS "Tarikh",
  jabatan_kod AS "Penerima / Pembeli",
  reference_no AS "No. Rujukan",
  bil_transaksi AS "Bil. Rekod",
  unit_qty AS "Kuantiti (Unit)",
  ROUND(nilai_rm, 2) AS "Nilai Pelupusan (RM)"
FROM public.v_analytics_disposal_summary
ORDER BY tarikh DESC, reference_no ASC;`,
      templateTags: fDisposalTahun
        ? { tahun: makeFieldFilterTag('tahun', 'Tahun', fDisposalTahun, 'number/=') }
        : {},
      filterKeys: fDisposalTahun ? ['tahun'] : [],
      vizSettings: {},
    },
  ];

  console.log('\nVerifying SQL queries & upserting cards...');
  const cardsByKey = {};
  for (const spec of cardSpecs) {
    await testNativeQuery(db.id, spec.query, spec.templateTags, spec.name);
    const card = await upsertCard(collection.id, existingCards, spec);
    cardsByKey[spec.key] = { card, spec };
  }

  // Create or reuse Dashboard "Analitik Stor MDR"
  const DASHBOARD_NAME = 'Analitik Stor MDR';
  let dashboard = existingDashboards.find((d) => d.name === DASHBOARD_NAME && !d.archived);
  if (!dashboard) {
    dashboard = await mbFetch('/api/dashboard', {
      method: 'POST',
      body: JSON.stringify({
        name: DASHBOARD_NAME,
        description: 'Papan pemuka interaktif pengurusan stor & inventori Majlis Daerah Raub (FIFO)',
        collection_id: collection.id,
      }),
    });
    console.log(`\nCreated dashboard #${dashboard.id}: "${DASHBOARD_NAME}"`);
  } else {
    console.log(`\nUpdating existing dashboard #${dashboard.id}: "${DASHBOARD_NAME}"`);
  }

  const parameters = [
    {
      id: 'param_tahun',
      name: 'Tahun',
      slug: 'tahun',
      type: 'number/=',
      default: [2026],
    },
    {
      id: 'param_suku',
      name: 'Suku',
      slug: 'suku',
      type: 'string/=',
    },
    {
      id: 'param_almari',
      name: 'Almari',
      slug: 'almari',
      type: 'string/=',
    },
    {
      id: 'param_jabatan',
      name: 'Jabatan',
      slug: 'jabatan',
      type: 'string/=',
    },
  ];

  const paramIdByKey = {
    tahun: 'param_tahun',
    suku: 'param_suku',
    almari: 'param_almari',
    jabatan: 'param_jabatan',
  };

  function buildMappings(cardId, filterKeys) {
    return filterKeys.map((k) => ({
      parameter_id: paramIdByKey[k],
      card_id: cardId,
      target: ['dimension', ['template-tag', k]],
    }));
  }

  // 24-column responsive layout (Metabase v0.49+ dashcards format)
  const layout = [
    { key: 'flow', row: 0, col: 0, size_x: 12, size_y: 8 },
    { key: 'dept', row: 0, col: 12, size_x: 12, size_y: 8 },
    { key: 'top10', row: 8, col: 0, size_x: 12, size_y: 8 },
    { key: 'donut', row: 8, col: 12, size_x: 5, size_y: 8 },
    { key: 'almari', row: 8, col: 17, size_x: 7, size_y: 8 },
    { key: 'slow', row: 16, col: 0, size_x: 24, size_y: 9 },
    { key: 'disposal', row: 25, col: 0, size_x: 24, size_y: 6 },
  ];

  const dashcards = layout.map((slot, idx) => {
    const { card, spec } = cardsByKey[slot.key];
    return {
      id: -(idx + 1),
      card_id: card.id,
      row: slot.row,
      col: slot.col,
      size_x: slot.size_x,
      size_y: slot.size_y,
      parameter_mappings: buildMappings(card.id, spec.filterKeys),
      visualization_settings: {},
    };
  });

  await mbFetch(`/api/dashboard/${dashboard.id}`, {
    method: 'PUT',
    body: JSON.stringify({
      name: DASHBOARD_NAME,
      description: 'Papan pemuka interaktif pengurusan stor & inventori Majlis Daerah Raub (FIFO)',
      parameters,
      dashcards,
      enable_embedding: true,
      embedding_params: {
        tahun: 'enabled',
        suku: 'enabled',
        almari: 'enabled',
        jabatan: 'enabled',
      },
    }),
  });

  console.log('\n============================================================');
  console.log(`SUCCESS! Dashboard "${DASHBOARD_NAME}" configured & embedded.`);
  console.log(`METABASE_DASHBOARD_ID=${dashboard.id}`);
  console.log(`Dashboard URL: ${SITE_URL}/dashboard/${dashboard.id}`);
  console.log('============================================================');
}

main().catch((err) => {
  console.error('SETUP FAILED:', err.message);
  process.exit(1);
});
