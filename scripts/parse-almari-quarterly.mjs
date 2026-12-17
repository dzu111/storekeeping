import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(path.resolve('package.json'));
const XLSX = require('xlsx');

const EXCEL_DIR = path.resolve('scripts/almari-excel');
const REPORT_PATH = path.join(EXCEL_DIR, 'verification_report.csv');
const SQL_PATH = path.join(EXCEL_DIR, 'import_quarterly_almari.sql');

// Known workbook card-code overrides where the Excel "No. Kad" header differs from public.items.item_code
const SHEET_TO_CODE_OVERRIDES = [
  { match: (file, sheet, perihal) => /HP GT-51/i.test(sheet) || /HP GT-52 BLACK/i.test(perihal), code: 'P3-47' },
  { match: (file, sheet, perihal) => /TONER XR-P205B/i.test(sheet) || /XR-P205B/i.test(perihal), code: 'P3-48' },
];
const CODE_ALIASES = {
  'A4-15': 'T-08',
};

// Map KEW.PS-3 issue destination codes to public.departments.department_code
// Unambiguous abbreviations map to department_code; legacy/ambiguous codes preserve raw text in remarks with NULL department_id.
const DEPT_CODE_MAP = {
  UPA: 'UPA',
  UU: 'UU',
  OSC: 'OSC',
  UAD: 'UAD',
  JKP: 'JKP',
  BTM: 'BTM',
  IT: 'BTM',
  BP: 'BP',
  JP: 'JP',
  KEW: 'JP',
  JPPH: 'JPPH',
  JPBL: 'JPBL',
  BL: 'BL',
  JKB: 'JKB',
  JKAPP: 'JKAPP',
  BF: 'BF',
  TLK: 'TLK',
  'MAINCOM SERVICES': 'MAINCOM SERVICES',
};

function canonicalizeItemCode(rawCode) {
  if (!rawCode) return '';
  let c = String(rawCode).trim().toUpperCase();
  if (CODE_ALIASES[c]) c = CODE_ALIASES[c];
  const m = c.match(/^([A-Z]\d*)-0*(\d+)(.*)$/);
  if (!m) return c;
  const [, prefix, numStr, suffix] = m;
  const num = parseInt(numStr, 10);
  if (['A4', 'A5', 'T'].includes(prefix)) {
    return `${prefix}-${String(num).padStart(2, '0')}${suffix}`;
  }
  return `${prefix}-${num}${suffix}`;
}

function getSuku(month) {
  if (month >= 1 && month <= 3) return 'SUKU 1';
  if (month >= 4 && month <= 6) return 'SUKU 2';
  if (month >= 7 && month <= 9) return 'SUKU 3';
  return 'SUKU 4';
}

function isValidCalendarDate(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

/**
 * Normalizes Malaysian dates (DD/MM/YYYY, DD.MM.YY, DD-MM-YYYY) and Excel serial numbers
 * into ISO YYYY-MM-DD (Asia/Kuala_Lumpur) and SUKU 1..4.
 */
function parseMalaysianDate(val) {
  if (val === null || val === undefined || val === '') return null;

  let year;
  let month;
  let day;

  if (typeof val === 'number' && Number.isFinite(val)) {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (!parsed || !parsed.y || !parsed.m || !parsed.d) return null;
    year = parsed.y;
    month = parsed.m;
    day = parsed.d;
  } else {
    const s = String(val).trim();
    const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
    const myMatch = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
    if (isoMatch) {
      year = parseInt(isoMatch[1], 10);
      month = parseInt(isoMatch[2], 10);
      day = parseInt(isoMatch[3], 10);
    } else if (myMatch) {
      day = parseInt(myMatch[1], 10);
      month = parseInt(myMatch[2], 10);
      year = parseInt(myMatch[3], 10);
      if (year < 100) year += 2000;
    } else {
      return null;
    }
  }

  if (!isValidCalendarDate(year, month, day)) return null;
  const isoDate = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return {
    isoDate,
    year,
    month,
    day,
    suku: getSuku(month),
  };
}

function toNumberOrNull(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

function toMytTimestamp(isoDate, seqIndex) {
  const baseSec = 9 * 3600 + (seqIndex % 36000);
  const hh = String(Math.floor(baseSec / 3600)).padStart(2, '0');
  const mm = String(Math.floor((baseSec % 3600) / 60)).padStart(2, '0');
  const ss = String(baseSec % 60).padStart(2, '0');
  return `${isoDate} ${hh}:${mm}:${ss}+08:00`;
}

function sqlLiteral(val) {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
  return `'${String(val).replace(/'/g, "''")}'`;
}

function csvCell(val) {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * Builds a compact 2D cell grid for a worksheet while honoring merged-cell origin values
 * and capping scan bounds to avoid styled 1,048,576-row worksheets.
 */
function readSheetGrid(ws) {
  const ref = ws['!ref'];
  if (!ref) return { rows: [], merges: [] };
  const range = XLSX.utils.decode_range(ref);
  const maxR = Math.min(range.e.r, 500);
  const maxC = Math.min(range.e.c, 15);
  const rows = [];

  for (let r = 0; r <= maxR; r++) {
    const row = [];
    for (let c = 0; c <= maxC; c++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c })];
      row.push(cell ? (cell.v ?? null) : null);
    }
    rows.push(row);
  }

  const merges = ws['!merges'] || [];
  return { rows, merges };
}

function findHeaderCols(headerRow) {
  const cols = {
    date: 0,
    ref: 1,
    party: 2,
    inQty: 3,
    inUnitPrice: 4,
    inTotal: 5,
    outQty: 6,
    outTotal: 7,
    balQty: 8,
    balTotal: 9,
    sign: 10,
  };
  for (let c = 0; c < headerRow.length; c++) {
    const label = headerRow[c] !== null && headerRow[c] !== undefined ? String(headerRow[c]).trim() : '';
    if (/^Tarikh$/i.test(label)) cols.date = c;
    else if (/No\.?\s*PK|BTB|BPPS|BPS/i.test(label)) cols.ref = c;
    else if (/Terima\s*Daripada|Keluar\s*Daripada/i.test(label)) cols.party = c;
    else if (/^TERIMAAN/i.test(label)) cols.inQty = c;
    else if (/^KELUARAN/i.test(label)) cols.outQty = c;
    else if (/^BAKI/i.test(label)) cols.balQty = c;
    else if (/Tanda\s*Tangan/i.test(label)) cols.sign = c;
  }
  return cols;
}

function resolveUnitPrice(rawUnitVal, qty, lineTotal, fallbackTotal) {
  const numericUnit = toNumberOrNull(rawUnitVal);
  if (numericUnit !== null && numericUnit >= 0) return round4(numericUnit);
  if (qty > 0) {
    const total = toNumberOrNull(lineTotal) ?? toNumberOrNull(fallbackTotal);
    if (total !== null && total >= 0) return round4(total / qty);
  }
  return null;
}

function parseKewps3Card(file, sheetName, ws) {
  const { rows } = readSheetGrid(ws);
  if (rows.length === 0) return null;

  let isKewps3 = false;
  let noKad = '';
  let perihal = '';
  let unit = '';
  const bHdrRows = [];

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    if (r < 12 && row.some((x) => x !== null && /KEW\.?\s*PS-?\s*3/i.test(String(x)))) {
      isKewps3 = true;
    }
    if (r < 15) {
      for (let c = 0; c < row.length; c++) {
        const val = row[c];
        if (val === null || val === undefined) continue;
        const s = String(val).trim();
        if (/No\.?\s*Kad\s*[:：]/i.test(s)) {
          noKad = s.replace(/.*No\.?\s*Kad\s*[:：]\s*/i, '').trim();
        } else if (/Perihal\s*Stok\s*[:：]/i.test(s)) {
          perihal = s.replace(/.*Perihal\s*Stok\s*[:：]\s*/i, '').trim();
        } else if (/Unit\s*Pengukuran\s*[:：]/i.test(s)) {
          for (let cc = c + 1; cc < Math.min(row.length, c + 6); cc++) {
            if (row[cc] !== null && String(row[cc]).trim() !== '') {
              unit = String(row[cc]).trim();
              break;
            }
          }
        }
      }
    }
    const colA = row[0] !== null && row[0] !== undefined ? String(row[0]).trim() : '';
    if (/^Tarikh$/i.test(colA) && row.some((x) => x !== null && /TERIMAAN/i.test(String(x)))) {
      bHdrRows.push(r);
    }
  }

  if (!isKewps3 || bHdrRows.length === 0) return null;

  let rawCode = noKad;
  if (!rawCode) {
    for (const ov of SHEET_TO_CODE_OVERRIDES) {
      if (ov.match(file, sheetName, perihal)) {
        rawCode = ov.code;
        break;
      }
    }
  }
  const itemCode = canonicalizeItemCode(rawCode);

  const transactions = [];
  let openingFound = false;
  let openingDate = '';
  let openingQty = 0;
  let runningBaki = null;
  let lastSheetBaki = null;
  let excelFinalBaki = null;
  let stepMismatchCount = 0;
  const mismatchDetails = [];

  const qStats = {
    'SUKU 1': { in: 0, out: 0 },
    'SUKU 2': { in: 0, out: 0 },
    'SUKU 3': { in: 0, out: 0 },
    'SUKU 4': { in: 0, out: 0 },
  };
  let totalTerimaan = 0;
  let totalKeluaran = 0;
  let lastReceiptContext = null;

  for (let bi = 0; bi < bHdrRows.length; bi++) {
    const hdrR = bHdrRows[bi];
    const cols = findHeaderCols(rows[hdrR]);
    const nextStop = bi + 1 < bHdrRows.length ? bHdrRows[bi + 1] : rows.length;

    const blockRows = [];
    let has2025Plus = false;
    let hasLegacyYear = false;

    for (let r = hdrR + 2; r < nextStop; r++) {
      const row = rows[r];
      const colAStr = row[cols.date] !== null && row[cols.date] !== undefined ? String(row[cols.date]).trim() : '';
      if (/^(Nota:|PK\s*=|BTB\s*=|BPPS\s*=|BPS\s*=|BAHAGIAN|Transaksi)/i.test(colAStr)) {
        break;
      }
      const dateInfo = parseMalaysianDate(row[cols.date]);
      if (dateInfo) {
        if (dateInfo.year >= 2025) has2025Plus = true;
        else hasLegacyYear = true;
      }
      blockRows.push({ excelRow: r + 1, dateInfo, row });
    }

    // Skip legacy 2018-2023 continuation pages and empty Page 2+ template blocks
    if (bi > 0 && (hasLegacyYear || !has2025Plus)) {
      continue;
    }

    let firstDataInContinuation = bi > 0;

    for (const item of blockRows) {
      const { excelRow, dateInfo, row } = item;
      const refStr = row[cols.ref] !== null && row[cols.ref] !== undefined ? String(row[cols.ref]).trim() : '';
      const partyStr = row[cols.party] !== null && row[cols.party] !== undefined ? String(row[cols.party]).trim() : '';
      const inQty = toNumberOrNull(row[cols.inQty]) ?? 0;
      const outQty = toNumberOrNull(row[cols.outQty]) ?? 0;
      const balQty = toNumberOrNull(row[cols.balQty]);
      const rawUnit = row[cols.inUnitPrice];
      const inTotal = row[cols.inTotal];
      const outTotal = row[cols.outTotal];
      const balTotal = row[cols.balTotal];
      const sheetSuku = row[cols.sign] !== null && row[cols.sign] !== undefined ? String(row[cols.sign]).trim() : '';

      // Skip filler Baki formula rows (no date, no ref, no party, 0 movement)
      if (!dateInfo && inQty === 0 && outQty === 0 && !refStr && !partyStr) {
        continue;
      }

      // Skip Page-2+ carry-forward "BAKI" lines
      if (
        firstDataInContinuation &&
        !dateInfo &&
        (/^baki$/i.test(partyStr) || inQty === lastSheetBaki || inQty === runningBaki)
      ) {
        firstDataInContinuation = false;
        continue;
      }
      firstDataInContinuation = false;

      // Identify Opening Balance row (e.g., 30.12.25 / 31.12.25 "Baki dibawa ke hadapan")
      if (
        !openingFound &&
        dateInfo &&
        dateInfo.isoDate <= '2026-01-01' &&
        outQty === 0 &&
        !refStr &&
        (!partyStr || /^baki$/i.test(partyStr))
      ) {
        openingFound = true;
        openingDate = dateInfo.isoDate;
        openingQty = inQty;
        runningBaki = inQty;
        excelFinalBaki = balQty ?? inQty;
        lastSheetBaki = excelFinalBaki;

        const unitPrice = resolveUnitPrice(rawUnit, inQty, inTotal, balTotal);
        const batchNote =
          rawUnit !== null && typeof rawUnit === 'string' && toNumberOrNull(rawUnit) === null
            ? ` [Pecahan harga: ${rawUnit.trim()}]`
            : '';

        transactions.push({
          excelRow,
          isoDate: dateInfo.isoDate,
          suku: dateInfo.suku,
          transaction_type: 'OPENING',
          quantity: inQty,
          unit_price: unitPrice,
          reference_no: 'BAKI-AWAL-2026',
          supplier: null,
          supplier_name: null,
          department_code: null,
          party_raw: partyStr || 'BAKI',
          remarks: `Baki dibawa ke hadapan daripada kad KEW.PS-3 (${file} / ${sheetName})${batchNote}`,
          sheetBaki: balQty,
          sheetSuku,
        });
        continue;
      }

      // Handle split-batch receipt continuation rows with blank date (e.g., T-17 R58)
      let effectiveDate = dateInfo;
      let effectiveRef = refStr;
      let effectiveParty = partyStr;
      if (!effectiveDate && inQty > 0 && outQty === 0 && lastReceiptContext) {
        effectiveDate = lastReceiptContext.dateInfo;
        effectiveRef = effectiveRef || lastReceiptContext.refStr;
        effectiveParty = effectiveParty || lastReceiptContext.partyStr;
      }

      if (!effectiveDate) {
        throw new Error(`Unparseable/missing date at ${file} :: ${sheetName} row ${excelRow}`);
      }

      let txType;
      let signedQty;
      let unitPrice = null;
      let supplier = null;
      let departmentCode = null;
      let remarks = '';

      if (/pelarasan|adjust/i.test(effectiveParty) || (inQty !== 0 && outQty !== 0)) {
        txType = 'ADJUSTMENT';
        signedQty = inQty - outQty;
        unitPrice = resolveUnitPrice(rawUnit, Math.abs(signedQty), inTotal ?? outTotal, balTotal);
        remarks = `Pelarasan KEW.PS-3 (${effectiveDate.suku})${effectiveParty ? ` - ${effectiveParty}` : ''}`;
      } else if (inQty > 0) {
        txType = 'RESTOCK';
        signedQty = inQty;
        unitPrice = resolveUnitPrice(rawUnit, inQty, inTotal, null);
        supplier = effectiveParty || null;
        remarks = `Terimaan KEW.PS-3 (${effectiveDate.suku})${effectiveParty ? ` daripada ${effectiveParty}` : ''}`;
        lastReceiptContext = { dateInfo: effectiveDate, refStr: effectiveRef, partyStr: effectiveParty };
      } else if (outQty > 0) {
        txType = 'ISSUE';
        signedQty = -outQty;
        const outTot = toNumberOrNull(outTotal);
        unitPrice = outTot !== null && outTot >= 0 ? round4(outTot / outQty) : null;
        const partyUpper = effectiveParty.toUpperCase();
        departmentCode = DEPT_CODE_MAP[partyUpper] || null;
        remarks = `Keluaran KEW.PS-3 (${effectiveDate.suku})${effectiveParty ? ` kepada ${effectiveParty}` : ''}${
          effectiveRef ? ` [No. BPS: ${effectiveRef}]` : ''
        }`;
      } else {
        continue;
      }

      totalTerimaan += inQty;
      totalKeluaran += outQty;
      qStats[effectiveDate.suku].in += inQty;
      qStats[effectiveDate.suku].out += outQty;

      runningBaki = (runningBaki ?? 0) + inQty - outQty;
      if (balQty !== null) {
        excelFinalBaki = balQty;
        lastSheetBaki = balQty;
        if (balQty !== runningBaki) {
          stepMismatchCount++;
          if (mismatchDetails.length < 3) {
            mismatchDetails.push(`R${excelRow}: calc=${runningBaki} vs excel=${balQty}`);
          }
        }
      }

      transactions.push({
        excelRow,
        isoDate: effectiveDate.isoDate,
        suku: effectiveDate.suku,
        transaction_type: txType,
        quantity: signedQty,
        unit_price: unitPrice,
        reference_no: effectiveRef || null,
        supplier,
        supplier_name: supplier,
        department_code: departmentCode,
        party_raw: effectiveParty,
        remarks,
        sheetBaki: balQty,
        sheetSuku,
      });
    }
  }

  const calculatedFinalBaki = openingQty + totalTerimaan - totalKeluaran;
  const excelDiscrepancy = excelFinalBaki !== null ? calculatedFinalBaki - excelFinalBaki : null;

  return {
    workbook: file,
    sheetName,
    itemCode,
    perihal,
    unit,
    openingDate,
    openingQty,
    qStats,
    totalTerimaan,
    totalKeluaran,
    calculatedFinalBaki,
    excelFinalBaki,
    excelDiscrepancy,
    stepMismatchCount,
    mismatchDetails,
    transactions,
  };
}

async function loadOptionalDbContext(args) {
  const snapIdx = args.indexOf('--db-snapshot');
  if (snapIdx !== -1 && args[snapIdx + 1]) {
    const snap = JSON.parse(fs.readFileSync(path.resolve(args[snapIdx + 1]), 'utf8'));
    return snap;
  }

  for (const envFile of ['.env.local', 'apps/web/.env.local', '.env']) {
    if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') {
      process.loadEnvFile(envFile);
    }
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;

  const { createClient } = require('@supabase/supabase-js');
  const sb = createClient(url, serviceKey);
  const [itemsRes, deptsRes, txRes] = await Promise.all([
    sb.from('items').select('id, item_code, name, current_stock, unit_price').order('id'),
    sb.from('departments').select('id, name, department_code').order('id'),
    sb
      .from('inventory_transactions')
      .select('id, item_id, transaction_type, quantity, transaction_date, reference_no')
      .order('id'),
  ]);
  if (itemsRes.error || deptsRes.error || txRes.error) return null;
  return {
    items: itemsRes.data ?? [],
    departments: deptsRes.data ?? [],
    transactions: txRes.data ?? [],
  };
}

function buildExistingTxKeys(dbContext) {
  const itemByCode = new Map();
  const itemById = new Map();
  const dbOpeningByCode = new Map();
  const existingTxKeys = new Set();

  if (!dbContext) return { itemByCode, dbOpeningByCode, existingTxKeys };

  for (const it of dbContext.items || []) {
    itemByCode.set(it.item_code, it);
    itemById.set(it.id, it);
  }
  for (const tx of dbContext.transactions || []) {
    const it = itemById.get(tx.item_id);
    if (!it) continue;
    if (tx.transaction_type === 'OPENING' && tx.reference_no === 'BAKI-AWAL') {
      dbOpeningByCode.set(it.item_code, Number(tx.quantity));
    }
    const iso = parseMalaysianDate(String(tx.transaction_date).slice(0, 10))?.isoDate || String(tx.transaction_date).slice(0, 10);
    existingTxKeys.add(`${it.item_code}|${tx.transaction_type}|${iso}|${tx.quantity}|${tx.reference_no || ''}`);
  }
  return { itemByCode, dbOpeningByCode, existingTxKeys };
}

async function main() {
  const args = process.argv.slice(2);
  const dbContext = await loadOptionalDbContext(args);
  const { itemByCode, dbOpeningByCode, existingTxKeys } = buildExistingTxKeys(dbContext);

  const files = fs
    .readdirSync(EXCEL_DIR)
    .filter((f) => f.toLowerCase().endsWith('.xlsx') && !f.startsWith('~$'))
    .sort();

  const cards = [];
  for (const file of files) {
    const wb = XLSX.readFile(path.join(EXCEL_DIR, file), { cellDates: false, raw: true });
    for (const sheetName of wb.SheetNames) {
      const card = parseKewps3Card(file, sheetName, wb.Sheets[sheetName]);
      if (card) cards.push(card);
    }
  }

  // Enrich each card with verification status & optional DB comparison
  for (const c of cards) {
    const dbItem = itemByCode.get(c.itemCode) || null;
    const dbOpenQty = dbOpeningByCode.has(c.itemCode) ? dbOpeningByCode.get(c.itemCode) : null;
    const dbCurrentStock = dbItem ? Number(dbItem.current_stock) : null;
    const dbOpenDiff = dbOpenQty !== null && c.excelFinalBaki !== null ? c.excelFinalBaki - dbOpenQty : null;

    let status = 'VERIFIED';
    const notes = [];

    if (c.excelDiscrepancy !== 0 || c.stepMismatchCount > 0) {
      status = 'EXCEL_MATH_MISMATCH';
      notes.push(`Excel math mismatch: calc=${c.calculatedFinalBaki}, excel=${c.excelFinalBaki}`);
      if (c.mismatchDetails.length > 0) notes.push(`First steps: ${c.mismatchDetails.join('; ')}`);
    }
    if (dbOpenDiff !== null && dbOpenDiff !== 0) {
      if (status === 'VERIFIED') status = 'DB_OPENING_MISMATCH';
      notes.push(`Supabase BAKI-AWAL=${dbOpenQty} vs Excel final Baki=${c.excelFinalBaki}`);
    }
    if (!c.itemCode) {
      status = 'UNMAPPED_ITEM_CODE';
      notes.push('Missing No. Kad');
    } else if (dbContext && !dbItem) {
      status = 'MISSING_IN_DB';
      notes.push(`item_code ${c.itemCode} not found in public.items`);
    }

    c.dbOpenQty = dbOpenQty;
    c.dbCurrentStock = dbCurrentStock;
    c.dbOpenDiff = dbOpenDiff;
    c.status = status;
    c.notes = notes.join(' | ');
  }

  // Sort report: discrepancies first, then VERIFIED sorted by itemCode
  const sortedForReport = [...cards].sort((a, b) => {
    const rank = (s) => (s === 'VERIFIED' ? 1 : 0);
    if (rank(a.status) !== rank(b.status)) return rank(a.status) - rank(b.status);
    return a.itemCode.localeCompare(b.itemCode, undefined, { numeric: true });
  });

  const csvHeader = [
    'item_code',
    'workbook',
    'sheet_name',
    'excel_perihal',
    'excel_opening_date',
    'excel_opening_qty',
    'q1_in',
    'q1_out',
    'q2_in',
    'q2_out',
    'q3_in',
    'q3_out',
    'q4_in',
    'q4_out',
    'excel_total_terimaan',
    'excel_total_keluaran',
    'calculated_final_baki',
    'excel_final_baki',
    'excel_discrepancy',
    'step_mismatch_count',
    'tx_count',
    'db_opening_qty',
    'db_current_stock',
    'db_opening_diff',
    'verification_status',
    'notes',
  ];

  const csvLines = [csvHeader.join(',')];
  for (const c of sortedForReport) {
    csvLines.push(
      [
        c.itemCode,
        c.workbook,
        c.sheetName,
        c.perihal,
        c.openingDate,
        c.openingQty,
        c.qStats['SUKU 1'].in,
        c.qStats['SUKU 1'].out,
        c.qStats['SUKU 2'].in,
        c.qStats['SUKU 2'].out,
        c.qStats['SUKU 3'].in,
        c.qStats['SUKU 3'].out,
        c.qStats['SUKU 4'].in,
        c.qStats['SUKU 4'].out,
        c.totalTerimaan,
        c.totalKeluaran,
        c.calculatedFinalBaki,
        c.excelFinalBaki,
        c.excelDiscrepancy,
        c.stepMismatchCount,
        c.transactions.length,
        c.dbOpenQty,
        c.dbCurrentStock,
        c.dbOpenDiff,
        c.status,
        c.notes,
      ]
        .map(csvCell)
        .join(',')
    );
  }
  fs.writeFileSync(REPORT_PATH, `${csvLines.join('\n')}\n`, 'utf8');

  // Generate SQL for VERIFIED cards only (sorted deterministically by item_code, then chronological row order)
  const verifiedCards = cards
    .filter((c) => c.status === 'VERIFIED')
    .sort((a, b) => a.itemCode.localeCompare(b.itemCode, undefined, { numeric: true }));
  const excludedCards = cards.filter((c) => c.status !== 'VERIFIED');

  const sqlLines = [
    '-- ============================================================================',
    '-- MDR-System: Quarterly Almari KEW.PS-3 Import (2025-12-31 Opening + 2026 SUKU 1-4)',
    `-- Generated deterministically by scripts/parse-almari-quarterly.mjs`,
    `-- Total KEW.PS-3 cards parsed: ${cards.length}`,
    `-- Verified cards included: ${verifiedCards.length}`,
    `-- Discrepancy/excluded cards: ${excludedCards.length} (see scripts/almari-excel/verification_report.csv)`,
    '-- ============================================================================',
    '-- IMPORTANT PRE-FLIGHT NOTES (DO NOT SKIP BEFORE RUNNING ON PRODUCTION):',
    '-- 1. This script NEVER updates public.items.current_stock directly',
    '--    (respecting trg_guard_items_stock and GEMINI.md).',
    '-- 2. Every INSERT fires trg_apply_inventory_transaction (BEFORE INSERT), which',
    '--    computes balance_after and updates items.current_stock automatically.',
    '-- 3. Live Supabase currently holds 202 BAKI-AWAL snapshot rows dated 2026-11-11',
    '--    (2026-11-10 16:00:00+00). Running this historical import on top of BAKI-AWAL',
    '--    without retiring/offsetting BAKI-AWAL first will double-count stock.',
    '-- 4. Each INSERT is guarded by NOT EXISTS for idempotency.',
    '-- ============================================================================',
    '',
    'BEGIN;',
    '',
  ];

  let totalSqlInserts = 0;

  for (const c of verifiedCards) {
    const missingTxs = c.transactions.filter((tx) => {
      const key = `${c.itemCode}|${tx.transaction_type}|${tx.isoDate}|${tx.quantity}|${tx.reference_no || ''}`;
      return !existingTxKeys.has(key);
    });
    if (missingTxs.length === 0) continue;

    sqlLines.push(`-- [${c.itemCode}] ${c.perihal} (${c.workbook} :: ${c.sheetName}) | Opening=${c.openingQty}, FinalBaki=${c.excelFinalBaki}`);

    missingTxs.forEach((tx, idx) => {
      const ts = toMytTimestamp(tx.isoDate, idx);
      const deptExpr = tx.department_code
        ? `(SELECT id FROM public.departments WHERE department_code = ${sqlLiteral(tx.department_code)} LIMIT 1)`
        : 'NULL';

      sqlLines.push(
        `INSERT INTO public.inventory_transactions (item_id, transaction_type, quantity, transaction_date, unit_price, department_id, reference_no, supplier, supplier_name, remarks)`
      );
      sqlLines.push(
        `SELECT i.id, ${sqlLiteral(tx.transaction_type)}, ${tx.quantity}, ${sqlLiteral(ts)}::timestamptz, ${sqlLiteral(
          tx.unit_price
        )}, ${deptExpr}, ${sqlLiteral(tx.reference_no)}, ${sqlLiteral(tx.supplier)}, ${sqlLiteral(
          tx.supplier_name
        )}, ${sqlLiteral(tx.remarks)}`
      );
      sqlLines.push(`FROM public.items i`);
      sqlLines.push(`WHERE i.item_code = ${sqlLiteral(c.itemCode)}`);
      sqlLines.push(`  AND NOT EXISTS (`);
      sqlLines.push(`    SELECT 1 FROM public.inventory_transactions t`);
      sqlLines.push(`    WHERE t.item_id = i.id`);
      sqlLines.push(`      AND t.transaction_type = ${sqlLiteral(tx.transaction_type)}`);
      sqlLines.push(`      AND t.transaction_date = ${sqlLiteral(ts)}::timestamptz`);
      sqlLines.push(`      AND t.quantity = ${tx.quantity}`);
      sqlLines.push(`      AND COALESCE(t.reference_no, '') = ${sqlLiteral(tx.reference_no || '')}`);
      sqlLines.push(`  );`);
      totalSqlInserts++;
    });
    sqlLines.push('');
  }

  if (excludedCards.length > 0) {
    sqlLines.push('-- ============================================================================');
    sqlLines.push('-- EXCLUDED CARDS FOR MANUAL REVIEW (NOT INCLUDED IN TRANSACTION ABOVE):');
    for (const c of excludedCards) {
      sqlLines.push(`--   ${c.itemCode} | ${c.status} | ${c.notes} (${c.workbook} :: ${c.sheetName})`);
    }
    sqlLines.push('-- ============================================================================');
    sqlLines.push('');
  }

  sqlLines.push('COMMIT;');
  sqlLines.push('');

  fs.writeFileSync(SQL_PATH, sqlLines.join('\n'), 'utf8');

  console.log(`Parsed KEW.PS-3 cards: ${cards.length}`);
  console.log(`Verified cards:        ${verifiedCards.length}`);
  console.log(`Excluded cards:        ${excludedCards.length}`);
  console.log(`SQL INSERT statements: ${totalSqlInserts}`);
  console.log(`Wrote CSV report:      ${REPORT_PATH}`);
  console.log(`Wrote SQL import:      ${SQL_PATH}`);
  if (excludedCards.length > 0) {
    console.log('\nDiscrepancies detected:');
    for (const c of excludedCards) {
      console.log(`  - ${c.itemCode} (${c.sheetName}): [${c.status}] ${c.notes}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
