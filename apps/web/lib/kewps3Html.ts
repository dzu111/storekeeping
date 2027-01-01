// kewps3Html.ts
// Formal, compact KEW.PS-3 (Kad Kawalan Stok) A4 Landscape print template.
// Uses isolated hidden-iframe printing (zero heavy PDF libraries, zero dashboard DOM leaks).

import {
  buildKewps3BulkFilename,
  buildKewps3SingleFilename,
  extractHtmlTitle,
  printWindowWithCustomTitle,
} from './downloadFilenames';

export type Kewps3TimelineMode = 'FULL_YEAR' | 'QUARTER' | 'DATE_RANGE';

export type Kewps3TimelineFilter = {
  mode: Kewps3TimelineMode;
  year: number;
  quarter?: 1 | 2 | 3 | 4;
  startDate?: string; // YYYY-MM-DD (MYT)
  endDate?: string;   // YYYY-MM-DD (MYT)
};

export type Kewps3ItemMeta = {
  id: number | string;
  no_kod: string;
  perihal_stok: string;
  unit: string;
  almari: string;
  kategori: string;
  harga_seunit: number;
  baki_semasa: number;
  paras_min: number;
  paras_menokok: number;
  paras_maks: number;
};

export type Kewps3TxInput = {
  id: number | string;
  transaction_type: string;
  quantity: number;
  unit_price: number;
  balance_after: number | null;
  supplier_name: string | null;
  remarks: string | null;
  reference_no: string | null;
  transaction_date: string;
  department_name: string | null;
  model_label?: 'Model Lama' | 'Model Baru' | string | null;
};

type FifoLayer = { qty: number; price: number };

const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;

const esc = (v: unknown): string =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const fmtInt = (v: number): string =>
  new Intl.NumberFormat('en-MY', { maximumFractionDigits: 0 }).format(Math.round(v));

const fmtRM = (v: number): string =>
  `RM ${new Intl.NumberFormat('en-MY', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(v || 0))}`;

const fmtNum2 = (v: number): string =>
  new Intl.NumberFormat('en-MY', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(v || 0));

function formatMytDate(iso: string): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '-';
  const d = new Date(ms + MYT_OFFSET_MS);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

function formatNowMyt(): string {
  const d = new Date(Date.now() + MYT_OFFSET_MS);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  return `${dd}.${mm}.${yyyy}`;
}

function parseMytBoundaryMs(ymd: string, endOfDay: boolean): number {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return endOfDay ? Number.MAX_SAFE_INTEGER : 0;
  const utcMs = endOfDay
    ? Date.UTC(y, m - 1, d, 23, 59, 59, 999)
    : Date.UTC(y, m - 1, d, 0, 0, 0, 0);
  return utcMs - MYT_OFFSET_MS;
}

export function buildKewps3TimelineMeta(timeline: Kewps3TimelineFilter): {
  label: string;
  slug: string;
  startMs: number;
  endMs: number;
} {
  if (timeline.mode === 'QUARTER') {
    const q = timeline.quarter ?? 1;
    const startMonth = (q - 1) * 3 + 1;
    const endMonth = q * 3;
    const lastDay = new Date(Date.UTC(timeline.year, endMonth, 0)).getUTCDate();
    const startYmd = `${timeline.year}-${String(startMonth).padStart(2, '0')}-01`;
    const endYmd = `${timeline.year}-${String(endMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
    const qNames: Record<number, string> = {
      1: 'Suku 1 (Jan–Mac)',
      2: 'Suku 2 (Apr–Jun)',
      3: 'Suku 3 (Jul–Sep)',
      4: 'Suku 4 (Okt–Dis)',
    };
    return {
      label: `${qNames[q]} ${timeline.year}`,
      slug: `${timeline.year}-S${q}`,
      startMs: parseMytBoundaryMs(startYmd, false),
      endMs: parseMytBoundaryMs(endYmd, true),
    };
  }

  if (timeline.mode === 'DATE_RANGE' && timeline.startDate && timeline.endDate) {
    const startMs = parseMytBoundaryMs(timeline.startDate, false);
    const endMs = parseMytBoundaryMs(timeline.endDate, true);
    const fmt = (ymd: string) => {
      const [y, m, d] = ymd.split('-');
      return `${d}.${m}.${y}`;
    };
    return {
      label: `${fmt(timeline.startDate)} – ${fmt(timeline.endDate)}`,
      slug: `${timeline.startDate}_hingga_${timeline.endDate}`,
      startMs: Math.min(startMs, endMs),
      endMs: Math.max(startMs, endMs),
    };
  }

  return {
    label: `Tahun Penuh ${timeline.year}`,
    slug: `Tahun-${timeline.year}`,
    startMs: parseMytBoundaryMs(`${timeline.year}-01-01`, false),
    endMs: parseMytBoundaryMs(`${timeline.year}-12-31`, true),
  };
}

function formatPlainFifoBreakdown(layers: FifoLayer[], fallbackPrice: number): string {
  const nonEmpty = layers.filter((l) => l.qty > 0);
  if (nonEmpty.length === 0) {
    return `@ ${fmtRM(fallbackPrice)}`;
  }

  const grouped: FifoLayer[] = [];
  for (const l of nonEmpty) {
    const existing = grouped.find((g) => Math.abs(g.price - l.price) < 0.0001);
    if (existing) existing.qty += l.qty;
    else grouped.push({ qty: l.qty, price: l.price });
  }

  if (grouped.length === 1) {
    return `@ ${fmtRM(grouped[0].price)}`;
  }

  return grouped.map((g) => `(${fmtInt(g.qty)} × ${fmtRM(g.price)})`).join(' + ');
}

export type ComputedKewps3Card = {
  item: Kewps3ItemMeta;
  timelineLabel: string;
  openingQty: number;
  openingValue: number;
  rows: Array<{
    id: number | string;
    dateLabel: string;
    docNo: string;
    party: string;
    modelLabel: 'Model Lama' | 'Model Baru';
    isIn: boolean;
    inQty: number;
    inUnitPrice: number;
    inTotal: number;
    outQty: number;
    outTotal: number;
    balQty: number;
    balVal: number;
  }>;
  totalInQty: number;
  totalInVal: number;
  totalOutQty: number;
  totalOutVal: number;
  closingQty: number;
  closingValue: number;
  closingBreakdown: string;
  hasModelBaru: boolean;
  hasMovement: boolean;
};

export function computeKewps3CardData(
  item: Kewps3ItemMeta,
  transactions: Kewps3TxInput[],
  timeline: Kewps3TimelineFilter
): ComputedKewps3Card {
  const meta = buildKewps3TimelineMeta(timeline);

  const sorted = [...transactions].sort((a, b) => {
    const diff = Date.parse(a.transaction_date) - Date.parse(b.transaction_date);
    if (diff !== 0) return diff;
    return Number(a.id) - Number(b.id);
  });

  const layersByModel: Record<'Model Lama' | 'Model Baru', FifoLayer[]> = {
    'Model Lama': [],
    'Model Baru': [],
  };
  let runningQty = 0;

  const allLayers = (): FifoLayer[] => [
    ...layersByModel['Model Lama'],
    ...layersByModel['Model Baru'],
  ];
  const sumLayerVal = () =>
    Number(allLayers().reduce((s, l) => s + l.qty * l.price, 0).toFixed(2));

  let openingQty = 0;
  let openingValue = 0;
  let openingSet = false;
  let hasPriorTx = false;
  let hasModelBaru = false;

  const periodRows: ComputedKewps3Card['rows'] = [];
  let totalInQty = 0;
  let totalInVal = 0;
  let totalOutQty = 0;
  let totalOutVal = 0;
  let lastSnapshotLayers: FifoLayer[] = [];

  for (const t of sorted) {
    const txMs = Date.parse(t.transaction_date);
    if (txMs > meta.endMs) break;

    const modelLabel: 'Model Lama' | 'Model Baru' =
      t.model_label === 'Model Baru' ? 'Model Baru' : 'Model Lama';
    if (modelLabel === 'Model Baru') hasModelBaru = true;

    const modelLayers = layersByModel[modelLabel];
    const isIn = t.quantity > 0;
    let lineValue = 0;

    if (txMs >= meta.startMs && !openingSet) {
      openingQty = runningQty;
      openingValue = sumLayerVal();
      openingSet = true;
    }

    if (isIn) {
      const px = t.unit_price > 0 ? t.unit_price : item.harga_seunit;
      lineValue = Number((t.quantity * px).toFixed(2));
      modelLayers.push({ qty: t.quantity, price: px });
    } else if (t.quantity < 0) {
      let toDeduct = Math.abs(t.quantity);
      let deductedVal = 0;
      while (toDeduct > 0 && modelLayers.length > 0) {
        const head = modelLayers[0];
        if (head.qty <= toDeduct) {
          deductedVal += head.qty * head.price;
          toDeduct -= head.qty;
          modelLayers.shift();
        } else {
          deductedVal += toDeduct * head.price;
          head.qty -= toDeduct;
          toDeduct = 0;
        }
      }
      if (toDeduct > 0) {
        const fallbackPx = t.unit_price > 0 ? t.unit_price : item.harga_seunit;
        deductedVal += toDeduct * fallbackPx;
      }
      lineValue = Number(deductedVal.toFixed(2));
    }

    runningQty = t.balance_after !== null ? t.balance_after : runningQty + t.quantity;
    const snapVal = sumLayerVal();
    lastSnapshotLayers = allLayers().map((l) => ({ ...l }));

    if (txMs < meta.startMs) {
      hasPriorTx = true;
      openingQty = runningQty;
      openingValue = snapVal;
    } else {
      const party = isIn
        ? t.transaction_type === 'OPENING'
          ? 'Baki Bawa Hadapan'
          : (t.supplier_name || t.remarks || 'TERIMAAN STOK').trim()
        : (t.department_name || t.remarks || 'KELUARAN STOR').trim();

      const docNo = (t.reference_no || t.transaction_type || '-').trim();

      if (isIn) {
        totalInQty += t.quantity;
        totalInVal = Number((totalInVal + lineValue).toFixed(2));
      } else {
        totalOutQty += Math.abs(t.quantity);
        totalOutVal = Number((totalOutVal + lineValue).toFixed(2));
      }

      periodRows.push({
        id: t.id,
        dateLabel: formatMytDate(t.transaction_date),
        docNo,
        party,
        modelLabel,
        isIn,
        inQty: isIn ? t.quantity : 0,
        inUnitPrice: isIn ? (t.unit_price > 0 ? t.unit_price : item.harga_seunit) : 0,
        inTotal: isIn ? lineValue : 0,
        outQty: isIn ? 0 : Math.abs(t.quantity),
        outTotal: isIn ? 0 : lineValue,
        balQty: runningQty,
        balVal: snapVal,
      });
    }
  }

  const closingQty =
    periodRows.length > 0
      ? periodRows[periodRows.length - 1].balQty
      : hasPriorTx
      ? openingQty
      : sorted.length === 0
      ? item.baki_semasa
      : openingQty;

  const closingValue =
    periodRows.length > 0
      ? periodRows[periodRows.length - 1].balVal
      : hasPriorTx
      ? openingValue
      : sorted.length === 0
      ? Number((item.baki_semasa * item.harga_seunit).toFixed(2))
      : openingValue;

  const effectiveLayers: FifoLayer[] =
    lastSnapshotLayers.length > 0
      ? lastSnapshotLayers
      : closingQty > 0
      ? [{ qty: closingQty, price: item.harga_seunit }]
      : [];

  return {
    item,
    timelineLabel: meta.label,
    openingQty,
    openingValue,
    rows: periodRows,
    totalInQty,
    totalInVal,
    totalOutQty,
    totalOutVal,
    closingQty,
    closingValue,
    closingBreakdown: formatPlainFifoBreakdown(effectiveLayers, item.harga_seunit),
    hasModelBaru,
    hasMovement: periodRows.length > 0,
  };
}

function renderCardSection(
  card: ComputedKewps3Card,
  preparedBy: string,
  printedDate: string,
  withPageBreak: boolean
): string {
  const showModelCol = card.hasModelBaru;
  const colSpanBase = showModelCol ? 4 : 3;

  const bodyRows =
    card.rows.length === 0
      ? `<tr>
          <td colspan="${showModelCol ? 11 : 10}" class="c muted" style="padding:10px;">
            Tiada transaksi direkodkan dalam tempoh ${esc(card.timelineLabel)}.
          </td>
        </tr>`
      : card.rows
          .map(
            (r) => `
        <tr>
          <td class="c mono nw">${esc(r.dateLabel)}</td>
          <td class="c mono">${esc(r.docNo)}</td>
          <td class="party">${esc(r.party)}</td>
          ${showModelCol ? `<td class="c nw">${esc(r.modelLabel)}</td>` : ''}
          <td class="r num">${r.inQty > 0 ? fmtInt(r.inQty) : ''}</td>
          <td class="r num">${r.inQty > 0 ? fmtNum2(r.inUnitPrice) : ''}</td>
          <td class="r num">${r.inQty > 0 ? fmtNum2(r.inTotal) : ''}</td>
          <td class="r num">${r.outQty > 0 ? fmtInt(r.outQty) : ''}</td>
          <td class="r num">${r.outQty > 0 ? fmtNum2(r.outTotal) : ''}</td>
          <td class="r num bold">${fmtInt(r.balQty)}</td>
          <td class="r num bold">${fmtNum2(r.balVal)}</td>
        </tr>`
          )
          .join('');

  return `
  <section class="card-sheet${withPageBreak ? ' page-break' : ''}">
    <div class="top-bar">
      <div>
        <div class="doc-title">KAD KAWALAN STOK</div>
        <div class="doc-sub">STOR PUSAT, JABATAN PERBENDAHARAAN — MAJLIS DAERAH RAUB</div>
      </div>
      <div class="top-right">
        <div class="form-code">KEW.PS-3</div>
        <div class="doc-period">Tempoh: <b>${esc(card.timelineLabel)}</b></div>
      </div>
    </div>

    <table class="meta-grid">
      <tr>
        <td class="mk" style="width:11%">No. Kod</td>
        <td class="mv mono bold" style="width:14%">${esc(card.item.no_kod)}</td>
        <td class="mk" style="width:12%">Perihal Stok</td>
        <td class="mv bold" style="width:33%">${esc(card.item.perihal_stok)}</td>
        <td class="mk" style="width:14%">Unit Pengukuran</td>
        <td class="mv" style="width:16%">${esc(card.item.unit)}</td>
      </tr>
      <tr>
        <td class="mk">Almari / Lokasi</td>
        <td class="mv">${esc(card.item.almari)}</td>
        <td class="mk">Kategori</td>
        <td class="mv">${esc(card.item.kategori)}</td>
        <td class="mk">Paras (Min/Menokok/Maks)</td>
        <td class="mv mono">${card.item.paras_min} / ${card.item.paras_menokok} / ${card.item.paras_maks}</td>
      </tr>
      <tr>
        <td class="mk">Baki Semasa</td>
        <td class="mv bold">${fmtInt(card.closingQty)} ${esc(card.item.unit)}</td>
        <td class="mk">Nilai Stok Semasa</td>
        <td class="mv bold" colspan="3">${fmtRM(card.closingValue)} <span class="muted">(${esc(card.closingBreakdown)})</span></td>
      </tr>
    </table>

    <div class="sec-title">BAHAGIAN B — TRANSAKSI STOK</div>

    <table class="ledger">
      <thead>
        <tr>
          <th rowspan="2" style="width:8%">Tarikh</th>
          <th rowspan="2" style="width:13%">No. Dokumen</th>
          <th rowspan="2">Daripada / Kepada</th>
          ${showModelCol ? '<th rowspan="2" style="width:9%">Model</th>' : ''}
          <th colspan="3">Terimaan</th>
          <th colspan="2">Keluaran</th>
          <th colspan="2">Baki</th>
        </tr>
        <tr>
          <th style="width:6.5%">Kuantiti</th>
          <th style="width:7.5%">Seunit (RM)</th>
          <th style="width:8%">Jumlah (RM)</th>
          <th style="width:6.5%">Kuantiti</th>
          <th style="width:8%">Jumlah (RM)</th>
          <th style="width:6.5%">Kuantiti</th>
          <th style="width:8.5%">Jumlah (RM)</th>
        </tr>
      </thead>
      <tbody>
        <tr class="opening-row">
          <td colspan="${colSpanBase}" class="bold">Baki Dibawa Ke Hadapan (Sebelum ${esc(card.timelineLabel)})</td>
          <td class="r"></td>
          <td class="r"></td>
          <td class="r"></td>
          <td class="r"></td>
          <td class="r"></td>
          <td class="r num bold">${fmtInt(card.openingQty)}</td>
          <td class="r num bold">${fmtNum2(card.openingValue)}</td>
        </tr>
        ${bodyRows}
      </tbody>
      <tfoot>
        <tr class="total-row">
          <td colspan="${colSpanBase}" class="r bold">JUMLAH / BAKI AKHIR (${card.rows.length} TRANSAKSI)</td>
          <td class="r num bold">${fmtInt(card.totalInQty)}</td>
          <td class="r"></td>
          <td class="r num bold">${fmtNum2(card.totalInVal)}</td>
          <td class="r num bold">${fmtInt(card.totalOutQty)}</td>
          <td class="r num bold">${fmtNum2(card.totalOutVal)}</td>
          <td class="r num bold">${fmtInt(card.closingQty)}</td>
          <td class="r num bold">${fmtNum2(card.closingValue)}</td>
        </tr>
      </tfoot>
    </table>

    <div class="sign-strip">
      <div class="sign-box">
        <div class="sign-role">Disediakan oleh:</div>
        <div class="sign-line"></div>
        <div class="sign-meta"><b>Nama:</b> ${esc(preparedBy)}</div>
        <div class="sign-meta"><b>Jawatan:</b> Pegawai Stor / Pentadbir Sistem</div>
        <div class="sign-meta"><b>Tarikh:</b> ${esc(printedDate)}</div>
      </div>
      <div class="sign-box">
        <div class="sign-role">Disahkan oleh:</div>
        <div class="sign-line"></div>
        <div class="sign-meta"><b>Nama:</b> ..................................................................</div>
        <div class="sign-meta"><b>Jawatan:</b> Ketua Bahagian / Pegawai Pengawal Stor</div>
        <div class="sign-meta"><b>Tarikh:</b> ..................................................................</div>
      </div>
    </div>
  </section>`;
}

const KEWPS3_STYLES = `
  @page { size: A4 landscape; margin: 10mm 12mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { margin: 0; padding: 0; background: #fff; color: #111827; font-family: Arial, Helvetica, sans-serif; font-size: 9pt; line-height: 1.3; }
  .card-sheet { width: 100%; }
  .page-break { page-break-before: always; break-before: page; }
  .top-bar { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 1.8px solid #1e293b; padding-bottom: 5px; margin-bottom: 7px; }
  .doc-title { font-size: 13pt; font-weight: 800; letter-spacing: 0.4px; color: #0f172a; }
  .doc-sub { font-size: 8.5pt; font-weight: 600; color: #334155; margin-top: 1px; }
  .top-right { text-align: right; }
  .form-code { font-size: 11pt; font-weight: 800; color: #0f172a; }
  .doc-period { font-size: 8.5pt; color: #334155; margin-top: 2px; }
  .meta-grid { width: 100%; border-collapse: collapse; margin-bottom: 8px; font-size: 8.5pt; }
  .meta-grid td { border: 1px solid #94a3b8; padding: 3.5px 6px; vertical-align: top; }
  .meta-grid .mk { background: #f1f5f9; font-weight: 700; color: #1e293b; white-space: nowrap; }
  .meta-grid .mv { background: #fff; color: #0f172a; }
  .sec-title { font-size: 9pt; font-weight: 800; letter-spacing: 0.3px; color: #0f172a; margin: 0 0 4px 0; page-break-after: avoid; break-after: avoid; }
  table.ledger { width: 100%; border-collapse: collapse; font-size: 8.5pt; }
  table.ledger thead { display: table-header-group; }
  table.ledger tfoot { display: table-row-group; }
  table.ledger tr { page-break-inside: avoid; break-inside: avoid; }
  table.ledger th, table.ledger td { border: 1px solid #64748b; padding: 3.5px 5px; vertical-align: top; }
  table.ledger th { background: #e2e8f0; color: #0f172a; font-weight: 700; text-align: center; font-size: 8pt; }
  .opening-row td { background: #f8fafc; font-style: italic; }
  .total-row td { background: #f1f5f9; border-top: 1.5px solid #1e293b; font-size: 8.5pt; }
  .party { word-break: break-word; overflow-wrap: anywhere; white-space: normal; }
  .c { text-align: center; }
  .r { text-align: right; }
  .nw { white-space: nowrap; }
  .mono { font-family: 'Courier New', Courier, monospace; font-size: 8.2pt; }
  .num { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .bold { font-weight: 700; }
  .muted { color: #475569; font-weight: 400; }
  .sign-strip { display: flex; justify-content: space-between; gap: 24px; margin-top: 14px; page-break-inside: avoid; break-inside: avoid; }
  .sign-box { flex: 1; font-size: 8.5pt; color: #1e293b; }
  .sign-role { font-weight: 700; margin-bottom: 22px; }
  .sign-line { border-bottom: 1px dotted #334155; margin-bottom: 4px; max-width: 260px; }
  .sign-meta { line-height: 1.45; }
`;

export function buildKewps3SingleHtml(
  card: ComputedKewps3Card,
  timeline: Kewps3TimelineFilter,
  preparedBy = 'Pentadbir Sistem Stor'
): string {
  const meta = buildKewps3TimelineMeta(timeline);
  const docTitle = buildKewps3SingleFilename(
    card.item.no_kod,
    card.item.perihal_stok,
    meta.slug
  );
  const printedDate = formatNowMyt();

  return `<!DOCTYPE html>
<html lang="ms">
<head>
  <meta charset="utf-8" />
  <title>${esc(docTitle)}</title>
  <style>${KEWPS3_STYLES}</style>
</head>
<body>
  ${renderCardSection(card, preparedBy, printedDate, false)}
</body>
</html>`;
}

export function buildKewps3BulkHtml(
  cards: ComputedKewps3Card[],
  timeline: Kewps3TimelineFilter,
  almari?: string | null,
  preparedBy = 'Pentadbir Sistem Stor'
): string {
  const meta = buildKewps3TimelineMeta(timeline);
  const docTitle = buildKewps3BulkFilename(meta.slug, almari);
  const printedDate = formatNowMyt();

  const sections = cards
    .map((card, idx) => renderCardSection(card, preparedBy, printedDate, idx > 0))
    .join('\n');

  return `<!DOCTYPE html>
<html lang="ms">
<head>
  <meta charset="utf-8" />
  <title>${esc(docTitle)}</title>
  <style>${KEWPS3_STYLES}</style>
</head>
<body>
  ${sections}
</body>
</html>`;
}

/**
 * Prints an isolated HTML document via a hidden iframe so browser chrome/dashboard DOM
 * never leaks into the output and the iframe's <title> controls the Save-as-PDF filename.
 */
export function printHtmlViaHiddenIframe(html: string): void {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.setAttribute('aria-hidden', 'true');
  document.body.appendChild(iframe);

  const cleanup = () => {
    setTimeout(() => {
      if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
    }, 1500);
  };

  iframe.onload = () => {
    try {
      const win = iframe.contentWindow;
      if (!win) {
        cleanup();
        return;
      }
      const title = extractHtmlTitle(html);
      printWindowWithCustomTitle(win, title, cleanup);
      // Extra fallback cleanup in case afterprint does not fire
      setTimeout(cleanup, 60000);
    } catch {
      cleanup();
    }
  };

  iframe.srcdoc = html;
}
