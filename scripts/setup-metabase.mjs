#!/usr/bin/env node
/**
 * Idempotent Metabase Dashboard Setup Script — Sistem Stor Majlis Daerah Raub
 * High-Level Management Trends & TPS (Tatacara Pengurusan Stor) Analytics
 * Uses built-in Node fetch (zero extra npm dependencies, zero hardcoded secrets).
 *
 * Usage:
 *   $env:METABASE_SITE_URL="http://localhost:3001"; $env:METABASE_API_KEY="<YOUR_TEMP_API_KEY>"; node scripts/setup-metabase.mjs; Remove-Item Env:METABASE_API_KEY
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
  console.error('ERROR: METABASE_API_KEY is missing. Pass it via environment variable before running.');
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
      return (
        names.has('v_analytics_monthly_flow') &&
        names.has('v_analytics_stock_health') &&
        names.has('v_analytics_disposal_summary') &&
        names.has('v_analytics_kps_opening')
      );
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
      description: 'Papan pemuka & kad analitik pengurusan TPS Sistem Stor Majlis Daerah Raub',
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

  // Resolve exact field IDs for field-filter dropdowns (verified read-only views)
  const fFlowTahun = getFieldId(meta, 'v_analytics_monthly_flow', 'tahun');
  const fFlowSuku = getFieldId(meta, 'v_analytics_monthly_flow', 'suku');
  const fFlowAlmari = getFieldId(meta, 'v_analytics_monthly_flow', 'almari');

  const fHealthAlmari = getFieldId(meta, 'v_analytics_stock_health', 'almari');
  const fKpsTahun = getOptionalFieldId(meta, 'v_analytics_kps_opening', 'tahun');
  const fKpsAlmari = getOptionalFieldId(meta, 'v_analytics_kps_opening', 'almari');
  const fDisposalTahun = getOptionalFieldId(meta, 'v_analytics_disposal_summary', 'tahun');

  // 6 lean high-level management & TPS cards (fast tunnel load, zero pivot tables on native SQL)
  const cardSpecs = [
    {
      key: 'trend_outflow',
      name: 'Trend Pengeluaran Operasi',
      description:
        'Perbandingan pengeluaran operasi bulanan berbanding bulan sebelumnya (RM), tidak termasuk JUALAN SISA dan baki awal. Kenaikan perbelanjaan ditanda merah.',
      display: 'smartscalar',
      databaseId: db.id,
      query: `SELECT
  MAKE_DATE(tahun, bulan, 1) AS "Bulan",
  ROUND(SUM(keluaran_rm), 2) AS "Pengeluaran Operasi (RM)"
FROM public.v_analytics_monthly_flow
WHERE 1=1
  [[AND {{tahun}}]]
  [[AND {{suku}}]]
  [[AND {{almari}}]]
GROUP BY tahun, bulan
ORDER BY tahun ASC, bulan ASC;`,
      templateTags: {
        tahun: makeFieldFilterTag('tahun', 'Tahun', fFlowTahun, 'number/='),
        suku: makeFieldFilterTag('suku', 'Suku', fFlowSuku, 'string/='),
        almari: makeFieldFilterTag('almari', 'Almari', fFlowAlmari, 'string/='),
      },
      filterKeys: ['tahun', 'suku', 'almari'],
      vizSettings: {
        'scalar.field': 'Pengeluaran Operasi (RM)',
        'scalar.switch_positive_negative': true,
        'column_settings': {
          '["name","Pengeluaran Operasi (RM)"]': {
            number_style: 'currency',
            currency: 'MYR',
            decimals: 2,
          },
        },
      },
    },
    {
      key: 'kps_gauge',
      name: 'Anggaran Kadar Pusingan Stok (KPS)',
      description:
        'Anggaran KPS = Pengeluaran Operasi Tahunan / Purata Nilai Stok ((Nilai Baki Awal + Nilai Stok FIFO Akhir) / 2). Tidak termasuk JUALAN SISA. Sasaran TPS lazim: >= 4.0 setahun.',
      display: 'scalar',
      databaseId: db.id,
      query: `WITH
  outflow AS (
    SELECT COALESCE(SUM(keluaran_rm), 0) AS ops_outflow_rm
    FROM public.v_analytics_monthly_flow
    WHERE 1=1
      [[AND {{tahun}}]]
      [[AND {{almari}}]]
  ),
  stock_vals AS (
    SELECT
      COALESCE(SUM(opening_rm), 0) AS open_rm,
      COALESCE(SUM(closing_rm), 0) AS curr_rm
    FROM public.v_analytics_kps_opening
    WHERE 1=1
      [[AND {{kps_tahun}}]]
      [[AND {{kps_almari}}]]
  )
SELECT
  ROUND(
    outflow.ops_outflow_rm / NULLIF((stock_vals.open_rm + stock_vals.curr_rm) / 2.0, 0),
    2
  ) AS "Anggaran KPS"
FROM outflow, stock_vals;`,
      templateTags: {
        tahun: makeFieldFilterTag('tahun', 'Tahun', fFlowTahun, 'number/='),
        almari: makeFieldFilterTag('almari', 'Almari', fFlowAlmari, 'string/='),
        ...(fKpsTahun ? { kps_tahun: makeFieldFilterTag('kps_tahun', 'Tahun', fKpsTahun, 'number/=') } : {}),
        ...(fKpsAlmari ? { kps_almari: makeFieldFilterTag('kps_almari', 'Almari', fKpsAlmari, 'string/=') } : {}),
      },
      filterKeys: [
        'tahun',
        'almari',
        ...(fKpsTahun ? ['kps_tahun'] : []),
        ...(fKpsAlmari ? ['kps_almari'] : []),
      ],
      vizSettings: {
        'scalar.field': 'Anggaran KPS',
        'column_settings': {
          '["name","Anggaran KPS"]': {
            decimals: 2,
            suffix: 'x',
          },
        },
      },
    },
    {
      key: 'cum_spend',
      name: 'Perbelanjaan Terkumpul Tahunan',
      description:
        'Garis perbelanjaan operasi terkumpul mengikut bulan (RM), diasingkan daripada JUALAN SISA mengikut tahun yang dipilih.',
      display: 'line',
      databaseId: db.id,
      query: `SELECT
  LPAD(bulan::text, 2, '0') || ' - ' || bulan_nama AS "Bulan",
  ROUND(SUM(keluaran_rm), 2) AS "Pengeluaran Bulanan (RM)",
  ROUND(SUM(SUM(keluaran_rm)) OVER (ORDER BY bulan ASC), 2) AS "Terkumpul Tahunan (RM)"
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
        'graph.metrics': ['Terkumpul Tahunan (RM)', 'Pengeluaran Bulanan (RM)'],
        'series_settings': {
          'Terkumpul Tahunan (RM)': { color: '#5138a1', display: 'line' },
          'Pengeluaran Bulanan (RM)': { color: '#94a3b8', display: 'bar' },
        },
      },
    },
    {
      key: 'ab_tps',
      name: 'Kumpulan A vs. B (Peraturan 30% / 70% TPS)',
      description:
        'Pengelasan nilai stok aktif mengikut Peraturan 30% / 70% TPS (30% item bernilai tertinggi = Kumpulan A; baki 70% = Kumpulan B).',
      display: 'pie',
      databaseId: db.id,
      query: `WITH ranked AS (
  SELECT
    no_kod,
    nilai_stok_rm,
    ROW_NUMBER() OVER (ORDER BY nilai_stok_rm DESC, no_kod ASC) AS rn,
    COUNT(*) OVER () AS total_cnt,
    SUM(nilai_stok_rm) OVER () AS total_val
  FROM public.v_analytics_stock_health
  WHERE is_active = true
    AND nilai_stok_rm > 0
    [[AND {{almari}}]]
)
SELECT
  CASE
    WHEN rn <= CEIL(total_cnt * 0.30) THEN 'Kumpulan A (30% Teratas)'
    ELSE 'Kumpulan B (70% Selebihnya)'
  END AS "Kumpulan TPS",
  ROUND(SUM(nilai_stok_rm), 2) AS "Nilai Stok (RM)",
  COUNT(*) AS "Bilangan Item",
  ROUND(SUM(nilai_stok_rm) * 100.0 / NULLIF(MAX(total_val), 0), 1) AS "Peratus Nilai (%)"
FROM ranked
GROUP BY 1
ORDER BY "Nilai Stok (RM)" DESC;`,
      templateTags: {
        almari: makeFieldFilterTag('almari', 'Almari', fHealthAlmari, 'string/='),
      },
      filterKeys: ['almari'],
      vizSettings: {
        'pie.dimension': 'Kumpulan TPS',
        'pie.metric': 'Nilai Stok (RM)',
        'pie.show_legend': true,
        'pie.show_total': true,
        'pie.colors': {
          'Kumpulan A (30% Teratas)': '#5138a1',
          'Kumpulan B (70% Selebihnya)': '#a78bfa',
        },
      },
    },
    {
      key: 'obsolete_tps',
      name: 'Stok Tidak Aktif / Usang (TPS)',
      description:
        'Item aktif berbaki > 0 tanpa pengeluaran >= 180 hari (Perlahan), >= 365 hari (Berisiko), atau >= 730 hari (Usang). Item baki awal 2027 tanpa rekod pengeluaran lagi dilabel secara neutral.',
      display: 'table',
      databaseId: db.id,
      query: `SELECT
  no_kod AS "No. Kod",
  nama_item AS "Nama Item",
  almari AS "Almari",
  current_stock AS "Baki",
  unit AS "Unit",
  ROUND(nilai_stok_rm, 2) AS "Nilai FIFO (RM)",
  tarikh_keluar_terakhir AS "Keluar Terakhir",
  COALESCE(hari_tanpa_pengeluaran::text || ' hari', 'Tiada Pengeluaran 2027 Lagi') AS "Hari Tanpa Keluar",
  CASE
    WHEN hari_tanpa_pengeluaran IS NULL THEN 'Baki Awal 2027 (Tiada Pengeluaran Lagi)'
    WHEN hari_tanpa_pengeluaran >= 730 THEN 'Usang (>= 2 Tahun)'
    WHEN hari_tanpa_pengeluaran >= 365 THEN 'Berisiko (>= 1 Tahun)'
    ELSE 'Perlahan (>= 6 Bulan)'
  END AS "Kategori TPS"
FROM public.v_analytics_stock_health
WHERE is_active = true
  AND current_stock > 0
  AND (hari_tanpa_pengeluaran IS NULL OR hari_tanpa_pengeluaran >= 180)
  [[AND {{almari}}]]
ORDER BY (hari_tanpa_pengeluaran IS NULL) ASC, hari_tanpa_pengeluaran DESC NULLS LAST, nilai_stok_rm DESC;`,
      templateTags: {
        almari: makeFieldFilterTag('almari', 'Almari', fHealthAlmari, 'string/='),
      },
      filterKeys: ['almari'],
      vizSettings: {},
    },
    {
      key: 'disposal',
      name: 'Pelupusan / Jualan Sisa',
      description:
        'Ringkasan audit pelupusan / jualan sisa (diasingkan daripada pengeluaran operasi jabatan).',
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

  console.log('\nVerifying SQL queries & upserting 6 TPS / management cards...');
  const cardsByKey = {};
  for (const spec of cardSpecs) {
    await testNativeQuery(db.id, spec.query, spec.templateTags, spec.name);
    const card = await upsertCard(collection.id, existingCards, spec);
    cardsByKey[spec.key] = { card, spec };
  }

  // Reuse existing Dashboard "Analitik Stor MDR" to preserve Dashboard ID & embedding settings
  const DASHBOARD_NAME = 'Analitik Stor MDR';
  let dashboard = existingDashboards.find((d) => d.name === DASHBOARD_NAME && !d.archived);
  if (!dashboard) {
    dashboard = await mbFetch('/api/dashboard', {
      method: 'POST',
      body: JSON.stringify({
        name: DASHBOARD_NAME,
        description: 'Papan pemuka trend pengurusan & TPS (Tatacara Pengurusan Stor) Majlis Daerah Raub',
        collection_id: collection.id,
      }),
    });
    console.log(`\nCreated dashboard #${dashboard.id}: "${DASHBOARD_NAME}"`);
  } else {
    console.log(`\nUpdating existing dashboard #${dashboard.id}: "${DASHBOARD_NAME}"`);
  }

  const currentMytYear = Number(
    new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }).slice(0, 4)
  );

  const parameters = [
    {
      id: 'param_tahun',
      name: 'Tahun',
      slug: 'tahun',
      type: 'number/=',
      default: [currentMytYear],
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
    kps_tahun: 'param_tahun',
    suku: 'param_suku',
    almari: 'param_almari',
    kps_almari: 'param_almari',
    jabatan: 'param_jabatan',
  };

  function buildMappings(cardId, filterKeys) {
    return filterKeys.map((k) => ({
      parameter_id: paramIdByKey[k],
      card_id: cardId,
      target: ['dimension', ['template-tag', k]],
    }));
  }

  // Lean 24-column executive layout (6 cards)
  const layout = [
    { key: 'trend_outflow', row: 0, col: 0, size_x: 12, size_y: 5 },
    { key: 'kps_gauge', row: 0, col: 12, size_x: 12, size_y: 5 },
    { key: 'cum_spend', row: 5, col: 0, size_x: 15, size_y: 8 },
    { key: 'ab_tps', row: 5, col: 15, size_x: 9, size_y: 8 },
    { key: 'obsolete_tps', row: 13, col: 0, size_x: 24, size_y: 9 },
    { key: 'disposal', row: 22, col: 0, size_x: 24, size_y: 5 },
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
      description: 'Papan pemuka trend pengurusan & TPS (Tatacara Pengurusan Stor) Majlis Daerah Raub',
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
  console.log(`SUCCESS! Dashboard "${DASHBOARD_NAME}" updated with 6 TPS cards.`);
  console.log(`METABASE_DASHBOARD_ID=${dashboard.id}`);
  console.log(`Dashboard URL: ${SITE_URL}/dashboard/${dashboard.id}`);
  console.log('============================================================');
}

main().catch((err) => {
  console.error('SETUP FAILED:', err.message);
  process.exit(1);
});
