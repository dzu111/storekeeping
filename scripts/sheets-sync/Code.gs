/**
 * ============================================================================
 * Lejar Induk Stor MDR — KEW.PS-3 (One-Way Read-Only Google Sheets Mirror)
 * Majlis Daerah Raub — Jabatan Perbendaharaan
 * ============================================================================
 * Sumber Tunggal: Supabase Edge Function `sheets-ledger-export`
 * Arah Sinkronisasi: SATU HALA SAHAJA (Supabase -> Google Sheets).
 * Tiada perubahan dari Google Sheets dihantar balik ke Supabase.
 *
 * Script Properties diperlukan (Project Settings -> Script Properties):
 *   - SUPABASE_SYNC_URL  : https://<project-ref>.supabase.co/functions/v1/sheets-ledger-export
 *   - SHEETS_SYNC_SECRET : <rahsia yang sama dengan Supabase Edge Function Secret>
 * ============================================================================
 */

var TAB_DATA_LEJAR = 'DATA_LEJAR';
var TAB_RINGKASAN = 'RINGKASAN_STOK';
var TAB_PAPAN_KAD = 'PAPAN_KAD_KEWPS3';
var HEADER_BG = '#5138a1';
var HEADER_FG = '#ffffff';
var TINT_BG = '#f5f3ff';

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('Stor MDR')
    .addItem('Muat Semula Lejar Sekarang', 'syncStorMdrLedger')
    .addItem('Pasang Trigger Automatik (Setiap Jam)', 'installHourlyTrigger')
    .addItem('Kunci Tab Baca-Sahaja', 'protectSyncedSheets')
    .addToUi();
}

/**
 * Sinkronisasi utama satu-hala daripada Supabase ke Google Sheets.
 */
function syncStorMdrLedger() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) {
    Logger.log('Sinkronisasi sedang berjalan di proses lain. Melangkau.');
    return;
  }

  try {
    var props = PropertiesService.getScriptProperties();
    var syncUrl = (props.getProperty('SUPABASE_SYNC_URL') || '').trim();
    var syncSecret = (props.getProperty('SHEETS_SYNC_SECRET') || '').trim();

    if (!syncUrl || !syncSecret) {
      throw new Error(
        'Sila tetapkan Script Properties SUPABASE_SYNC_URL dan SHEETS_SYNC_SECRET dahulu (lihat SETUP.md).'
      );
    }

    var response = UrlFetchApp.fetch(syncUrl, {
      method: 'get',
      headers: { 'x-sync-key': syncSecret },
      muteHttpExceptions: true,
    });

    var code = response.getResponseCode();
    if (code !== 200) {
      throw new Error('Gagal menarik data Supabase (HTTP ' + code + '): ' + response.getContentText());
    }

    var payload = JSON.parse(response.getContentText());
    var ledger = payload.ledger || [];
    var stockHealth = payload.stock_health || [];
    var cabinets = payload.cabinets || [];
    var syncedAt = Utilities.formatDate(new Date(), 'Asia/Kuala_Lumpur', 'dd.MM.yyyy HH:mm:ss');

    var ss = SpreadsheetApp.getActiveSpreadsheet();

    writeDataLejar_(ss, ledger, syncedAt);
    writeRingkasanStok_(ss, stockHealth, syncedAt);
    writeCabinetTabs_(ss, ledger, cabinets, syncedAt);
    ensurePapanKadKewps3_(ss, cabinets, stockHealth, syncedAt);

    SpreadsheetApp.flush();
    Logger.log(
      'Sinkronisasi selesai (' + syncedAt + '): ' + ledger.length + ' baris lejar, ' + stockHealth.length + ' item.'
    );
  } finally {
    lock.releaseLock();
  }
}

function getOrCreateSheet_(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  return sh;
}

function sanitizeTabName_(raw) {
  return String(raw || 'LAIN_LAIN')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 30);
}

/**
 * 1. DATA_LEJAR — semua baris daripada v_kewps3_ledger
 */
function writeDataLejar_(ss, ledger, syncedAt) {
  var sh = getOrCreateSheet_(ss, TAB_DATA_LEJAR);
  sh.clearContents();
  sh.clearFormats();

  var headers = [
    'transaction_id',
    'tahun',
    'bulan',
    'suku',
    'is_opening',
    'tarikh',
    'tarikh_papar',
    'almari',
    'no_kod',
    'nama_item',
    'kategori',
    'unit',
    'no_dokumen',
    'jenis_transaksi',
    'daripada_kepada',
    'jabatan_kod',
    'terimaan_kuantiti',
    'terimaan_seunit',
    'terimaan_jumlah',
    'keluaran_kuantiti',
    'keluaran_jumlah',
    'baki_kuantiti',
    'baki_jumlah',
  ];

  var rows = [headers];
  for (var i = 0; i < ledger.length; i++) {
    var r = ledger[i];
    rows.push([
      r.transaction_id,
      r.tahun,
      r.bulan,
      r.suku,
      r.is_opening ? 'TRUE' : 'FALSE',
      r.tarikh,
      r.tarikh_papar,
      r.almari,
      r.no_kod,
      r.nama_item,
      r.kategori,
      r.unit,
      r.no_dokumen,
      r.jenis_transaksi,
      r.daripada_kepada,
      r.jabatan_kod || '',
      Number(r.terimaan_kuantiti || 0),
      Number(r.terimaan_seunit || 0),
      Number(r.terimaan_jumlah || 0),
      Number(r.keluaran_kuantiti || 0),
      Number(r.keluaran_jumlah || 0),
      Number(r.baki_kuantiti || 0),
      Number(r.baki_jumlah || 0),
    ]);
  }

  sh.getRange(1, 1, rows.length, headers.length).setValues(rows);
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, headers.length)
    .setBackground(HEADER_BG)
    .setFontColor(HEADER_FG)
    .setFontWeight('bold');

  if (rows.length > 1) {
    sh.getRange(2, 18, rows.length - 1, 2).setNumberFormat('#,##0.00');
    sh.getRange(2, 21, rows.length - 1, 1).setNumberFormat('#,##0.00');
    sh.getRange(2, 23, rows.length - 1, 1).setNumberFormat('#,##0.00');
  }
  sh.getRange(1, headers.length + 1).setValue('Dikemaskini: ' + syncedAt).setFontSize(9).setFontColor('#6b7280');
}

/**
 * 2. RINGKASAN_STOK — daripada v_analytics_stock_health
 */
function writeRingkasanStok_(ss, stockHealth, syncedAt) {
  var sh = getOrCreateSheet_(ss, TAB_RINGKASAN);
  sh.clearContents();
  sh.clearFormats();
  sh.clearConditionalFormatRules();

  var headers = [
    'Almari',
    'No. Kod',
    'Perihal Stok',
    'Kategori',
    'Unit',
    'Aktif',
    'Baki Semasa',
    'Paras Minimum',
    'Status Stok',
    'Harga Rujukan (RM)',
    'Nilai Stok FIFO (RM)',
    'Tarikh Keluar Terakhir',
    'Hari Tanpa Pengeluaran',
  ];

  var rows = [headers];
  for (var i = 0; i < stockHealth.length; i++) {
    var r = stockHealth[i];
    rows.push([
      r.almari,
      r.no_kod,
      r.nama_item,
      r.kategori,
      r.unit,
      r.is_active ? 'Aktif' : 'Tidak Aktif',
      Number(r.current_stock || 0),
      Number(r.minimum_stock || 0),
      r.status_stok,
      Number(r.harga_rujukan || 0),
      Number(r.nilai_stok_rm || 0),
      r.tarikh_keluar_terakhir || '-',
      r.hari_tanpa_pengeluaran === null || r.hari_tanpa_pengeluaran === undefined ? '-' : Number(r.hari_tanpa_pengeluaran),
    ]);
  }

  sh.getRange(1, 1, rows.length, headers.length).setValues(rows);
  sh.setFrozenRows(1);
  sh.getRange(1, 1, 1, headers.length)
    .setBackground(HEADER_BG)
    .setFontColor(HEADER_FG)
    .setFontWeight('bold');

  if (rows.length > 1) {
    sh.getRange(2, 10, rows.length - 1, 2).setNumberFormat('#,##0.00');
    var statusRange = sh.getRange(2, 9, rows.length - 1, 1);
    var rules = [
      SpreadsheetApp.newConditionalFormatRule()
        .whenTextEqualTo('Habis')
        .setBackground('#ffe4e6')
        .setFontColor('#be123c')
        .setRanges([statusRange])
        .build(),
      SpreadsheetApp.newConditionalFormatRule()
        .whenTextEqualTo('Kritikal')
        .setBackground('#fef3c7')
        .setFontColor('#b45309')
        .setRanges([statusRange])
        .build(),
      SpreadsheetApp.newConditionalFormatRule()
        .whenTextEqualTo('Sihat')
        .setBackground('#d1fae5')
        .setFontColor('#047857')
        .setRanges([statusRange])
        .build(),
    ];
    sh.setConditionalFormatRules(rules);
  }

  sh.getRange(1, headers.length + 1).setValue('Dikemaskini: ' + syncedAt).setFontSize(9).setFontColor('#6b7280');
}

/**
 * 3. Tab mengikut Almari (ALMARI_1..ALMARI_5, RAK_FAIL_TERBUKA, dsb.)
 */
function writeCabinetTabs_(ss, ledger, cabinets, syncedAt) {
  var byAlmari = {};
  for (var i = 0; i < ledger.length; i++) {
    var row = ledger[i];
    var key = String(row.almari || 'TIADA ALMARI');
    if (!byAlmari[key]) byAlmari[key] = [];
    byAlmari[key].push(row);
  }

  var headers = [
    'Tarikh',
    'Suku',
    'No. Kod',
    'Perihal Stok',
    'No. PK/BTB/BPSI',
    'Terima Daripada / Keluar Kepada',
    'Terimaan Qty',
    'Seunit (RM)',
    'Terimaan (RM)',
    'Keluaran Qty',
    'Keluaran (RM)',
    'Baki Qty',
    'Baki (RM)',
  ];

  for (var c = 0; c < cabinets.length; c++) {
    var almariName = cabinets[c];
    var tabName = sanitizeTabName_(almariName);
    var sh = getOrCreateSheet_(ss, tabName);
    sh.clearContents();
    sh.clearFormats();

    var items = byAlmari[almariName] || [];
    var rows = [
      ['LEJAR KEW.PS-3 — ' + almariName, '', '', '', '', '', '', '', '', '', '', 'Kemaskini:', syncedAt],
      headers,
    ];

    for (var j = 0; j < items.length; j++) {
      var r = items[j];
      rows.push([
        r.tarikh_papar,
        r.suku,
        r.no_kod,
        r.nama_item,
        r.no_dokumen,
        r.daripada_kepada,
        Number(r.terimaan_kuantiti || 0) || '',
        Number(r.terimaan_kuantiti || 0) > 0 ? Number(r.terimaan_seunit || 0) : '',
        Number(r.terimaan_kuantiti || 0) > 0 ? Number(r.terimaan_jumlah || 0) : '',
        Number(r.keluaran_kuantiti || 0) || '',
        Number(r.keluaran_kuantiti || 0) > 0 ? Number(r.keluaran_jumlah || 0) : '',
        Number(r.baki_kuantiti || 0),
        Number(r.baki_jumlah || 0),
      ]);
    }

    sh.getRange(1, 1, rows.length, headers.length).setValues(rows);
    sh.setFrozenRows(2);
    sh.getRange(1, 1, 1, headers.length).setBackground(TINT_BG).setFontWeight('bold').setFontColor(HEADER_BG);
    sh.getRange(2, 1, 1, headers.length).setBackground(HEADER_BG).setFontColor(HEADER_FG).setFontWeight('bold');

    if (rows.length > 2) {
      sh.getRange(3, 8, rows.length - 2, 2).setNumberFormat('#,##0.00');
      sh.getRange(3, 11, rows.length - 2, 1).setNumberFormat('#,##0.00');
      sh.getRange(3, 13, rows.length - 2, 1).setNumberFormat('#,##0.00');
    }
  }
}

/**
 * 4. PAPAN_KAD_KEWPS3 — Paparan Kad Stok interaktif (100% formula live daripada DATA_LEJAR)
 */
function ensurePapanKadKewps3_(ss, cabinets, stockHealth, syncedAt) {
  var sh = getOrCreateSheet_(ss, TAB_PAPAN_KAD);
  var existingKod = sh.getRange('C4').getValue();
  var defaultKod = existingKod || (stockHealth.length > 0 ? stockHealth[0].no_kod : 'A1-1');

  sh.clearContents();
  sh.clearFormats();

  // Header KEW.PS-3
  sh.getRange('A1').setValue('LAMPIRAN A — KEW.PS-3 (PAPARAN BACA-SAHAJA)').setFontSize(13).setFontWeight('bold').setFontColor(HEADER_BG);
  sh.getRange('I1').setValue('Kemaskini: ' + syncedAt).setFontSize(9).setFontColor('#6b7280');

  sh.getRange('A3:B3').setValues([['Pilih Tahun:', 2026]]).setFontWeight('bold');
  sh.getRange('A4:C4').setValues([['Pilih No. Kod:', '', defaultKod]]).setFontWeight('bold');
  sh.getRange('C4').setBackground('#fef3c7').setBorder(true, true, true, true, false, false);

  // Dropdown validation for No. Kod from RINGKASAN_STOK!B2:B
  var ringkasan = ss.getSheetByName(TAB_RINGKASAN);
  if (ringkasan && stockHealth.length > 0) {
    var rule = SpreadsheetApp.newDataValidation()
      .requireValueInRange(ringkasan.getRange(2, 2, stockHealth.length, 1), true)
      .setAllowInvalid(false)
      .build();
    sh.getRange('C4').setDataValidation(rule);
  }

  // Metadata Item (VLOOKUP/INDEX-MATCH dari RINGKASAN_STOK)
  sh.getRange('E3:F3').setValues([['Perihal Stok:', '=IFERROR(INDEX(RINGKASAN_STOK!C:C, MATCH(C4, RINGKASAN_STOK!B:B, 0)), "-")']]);
  sh.getRange('E4:F4').setValues([['Almari / Unit:', '=IFERROR(INDEX(RINGKASAN_STOK!A:A, MATCH(C4, RINGKASAN_STOK!B:B, 0)) & " · " & INDEX(RINGKASAN_STOK!E:E, MATCH(C4, RINGKASAN_STOK!B:B, 0)), "-")']]);
  sh.getRange('I3:J3').setValues([['Baki Semasa:', '=IFERROR(INDEX(RINGKASAN_STOK!G:G, MATCH(C4, RINGKASAN_STOK!B:B, 0)), 0)']]);
  sh.getRange('I4:J4').setValues([['Nilai FIFO (RM):', '=IFERROR(INDEX(RINGKASAN_STOK!K:K, MATCH(C4, RINGKASAN_STOK!B:B, 0)), 0)']]);
  sh.getRange('J4').setNumberFormat('#,##0.00');

  // Bahagian A: Ringkasan Suku Tahun
  sh.getRange('A6').setValue('BAHAGIAN A — RINGKASAN SUKU TAHUN (TAHUN DIPILIH)').setFontWeight('bold').setFontColor(HEADER_BG);
  sh.getRange('A7:E7')
    .setValues([['Suku', 'Terimaan Qty', 'Terimaan (RM)', 'Keluaran Qty', 'Keluaran (RM)']])
    .setBackground(HEADER_BG)
    .setFontColor(HEADER_FG)
    .setFontWeight('bold');

  var sukuRows = [
    ['Suku 1', '=SUMIFS(DATA_LEJAR!Q:Q, DATA_LEJAR!I:I, $C$4, DATA_LEJAR!B:B, $B$3, DATA_LEJAR!D:D, "Suku 1")', '=SUMIFS(DATA_LEJAR!S:S, DATA_LEJAR!I:I, $C$4, DATA_LEJAR!B:B, $B$3, DATA_LEJAR!D:D, "Suku 1")', '=SUMIFS(DATA_LEJAR!T:T, DATA_LEJAR!I:I, $C$4, DATA_LEJAR!B:B, $B$3, DATA_LEJAR!D:D, "Suku 1")', '=SUMIFS(DATA_LEJAR!U:U, DATA_LEJAR!I:I, $C$4, DATA_LEJAR!B:B, $B$3, DATA_LEJAR!D:D, "Suku 1")'],
    ['Suku 2', '=SUMIFS(DATA_LEJAR!Q:Q, DATA_LEJAR!I:I, $C$4, DATA_LEJAR!B:B, $B$3, DATA_LEJAR!D:D, "Suku 2")', '=SUMIFS(DATA_LEJAR!S:S, DATA_LEJAR!I:I, $C$4, DATA_LEJAR!B:B, $B$3, DATA_LEJAR!D:D, "Suku 2")', '=SUMIFS(DATA_LEJAR!T:T, DATA_LEJAR!I:I, $C$4, DATA_LEJAR!B:B, $B$3, DATA_LEJAR!D:D, "Suku 2")', '=SUMIFS(DATA_LEJAR!U:U, DATA_LEJAR!I:I, $C$4, DATA_LEJAR!B:B, $B$3, DATA_LEJAR!D:D, "Suku 2")'],
    ['Suku 3', '=SUMIFS(DATA_LEJAR!Q:Q, DATA_LEJAR!I:I, $C$4, DATA_LEJAR!B:B, $B$3, DATA_LEJAR!D:D, "Suku 3")', '=SUMIFS(DATA_LEJAR!S:S, DATA_LEJAR!I:I, $C$4, DATA_LEJAR!B:B, $B$3, DATA_LEJAR!D:D, "Suku 3")', '=SUMIFS(DATA_LEJAR!T:T, DATA_LEJAR!I:I, $C$4, DATA_LEJAR!B:B, $B$3, DATA_LEJAR!D:D, "Suku 3")', '=SUMIFS(DATA_LEJAR!U:U, DATA_LEJAR!I:I, $C$4, DATA_LEJAR!B:B, $B$3, DATA_LEJAR!D:D, "Suku 3")'],
    ['Suku 4', '=SUMIFS(DATA_LEJAR!Q:Q, DATA_LEJAR!I:I, $C$4, DATA_LEJAR!B:B, $B$3, DATA_LEJAR!D:D, "Suku 4")', '=SUMIFS(DATA_LEJAR!S:S, DATA_LEJAR!I:I, $C$4, DATA_LEJAR!B:B, $B$3, DATA_LEJAR!D:D, "Suku 4")', '=SUMIFS(DATA_LEJAR!T:T, DATA_LEJAR!I:I, $C$4, DATA_LEJAR!B:B, $B$3, DATA_LEJAR!D:D, "Suku 4")', '=SUMIFS(DATA_LEJAR!U:U, DATA_LEJAR!I:I, $C$4, DATA_LEJAR!B:B, $B$3, DATA_LEJAR!D:D, "Suku 4")'],
  ];
  sh.getRange(8, 1, 4, 5).setValues(sukuRows);
  sh.getRange(8, 3, 4, 1).setNumberFormat('#,##0.00');
  sh.getRange(8, 5, 4, 1).setNumberFormat('#,##0.00');

  // Bahagian B: Transaksi Stok (11 lajur KEW.PS-3)
  sh.getRange('A13').setValue('BAHAGIAN B — TRANSAKSI STOK (KEW.PS-3)').setFontWeight('bold').setFontColor(HEADER_BG);
  sh.getRange('A14:K14')
    .setValues([[
      'Tarikh',
      'No. PK/BTB/BPSI',
      'Terima Daripada / Keluar Kepada',
      'Terimaan Qty',
      'Seunit (RM)',
      'Terimaan (RM)',
      'Keluaran Qty',
      'Keluaran (RM)',
      'Baki Qty',
      'Baki (RM)',
      'Suku',
    ]])
    .setBackground(HEADER_BG)
    .setFontColor(HEADER_FG)
    .setFontWeight('bold');

  sh.getRange('A15').setFormula(
    '=IFERROR(FILTER({DATA_LEJAR!G2:G, DATA_LEJAR!M2:M, DATA_LEJAR!O2:O, DATA_LEJAR!Q2:Q, DATA_LEJAR!R2:R, DATA_LEJAR!S2:S, DATA_LEJAR!T2:T, DATA_LEJAR!U2:U, DATA_LEJAR!V2:V, DATA_LEJAR!W2:W, DATA_LEJAR!D2:D}, DATA_LEJAR!I2:I=$C$4), "Tiada transaksi untuk kod ini.")'
  );
  sh.getRange('E15:F200').setNumberFormat('#,##0.00');
  sh.getRange('H15:H200').setNumberFormat('#,##0.00');
  sh.getRange('J15:J200').setNumberFormat('#,##0.00');
}

/**
 * Pasang trigger automatik setiap 1 jam.
 */
function installHourlyTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === 'syncStorMdrLedger') {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger('syncStorMdrLedger').timeBased().everyHours(1).create();
  SpreadsheetApp.getUi().alert('Trigger automatik setiap jam berjaya dipasang.');
}

/**
 * Kunci tab data & almari supaya staf hanya boleh melihat (kecuali sel pemilih C4 & B3 di PAPAN_KAD_KEWPS3).
 */
function protectSyncedSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var me = Session.getEffectiveUser();
  var sheets = ss.getSheets();

  for (var i = 0; i < sheets.length; i++) {
    var sh = sheets[i];
    var protections = sh.getProtections(SpreadsheetApp.ProtectionType.SHEET);
    for (var p = 0; p < protections.length; p++) {
      if (protections[p].canEdit()) protections[p].remove();
    }

    var protection = sh.protect().setDescription('Baca-sahaja (Disinkronkan dari Supabase)');
    protection.addEditor(me);
    protection.removeEditors(protection.getEditors());
    if (protection.canDomainEdit()) protection.setDomainEdit(false);

    if (sh.getName() === TAB_PAPAN_KAD) {
      protection.setUnprotectedRanges([sh.getRange('B3'), sh.getRange('C4')]);
    }
  }
  SpreadsheetApp.getUi().alert('Semua tab telah dikunci sebagai baca-sahaja (kecuali pemilih Tahun/No. Kod di PAPAN_KAD_KEWPS3).');
}
