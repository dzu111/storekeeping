'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { createClient } from '../../../lib/supabase/client';
import {
  fetchAllPaged,
  getCachedCabinets,
  getCachedCategories,
  getCachedDepartments,
} from '../_lib/adminLookupCache';
import {
  formatCurrencyRM,
  formatInt,
  sortAlmariNaturally,
} from '../_lib/stockRegisterHelpers';
import { buildMovementReportFilename } from '../../../lib/downloadFilenames';
import { printHtmlViaHiddenIframe } from '../../../lib/kewps3Html';

type ReportMode = 'PENERIMAAN' | 'KELUARAN';
type QuarterIndex = 0 | 1 | 2 | 3;

type FifoLayer = {
  qty: number;
  price: number;
};

type TxRecord = {
  id: number | string;
  item_id: number | string;
  transaction_type: string;
  quantity: number;
  unit_price: number;
  balance_after: number | null;
  supplier_name: string | null;
  remarks: string | null;
  reference_no: string | null;
  transaction_date: string;
  department_name: string | null;
};

type EnrichedTx = TxRecord & {
  yr: number;
  qtr: QuarterIndex;
  dateLabel: string;
  lineValue: number;
  runningBalance: number;
  snapshotValue: number;
};

type ItemReportRow = {
  id: number | string;
  no_kod: string;
  perihal_stok: string;
  unit: string;
  almari: string;
  kategori: string;
  openingQuarterQty: number;
  openingQuarterVal: number;
  closingQuarterQty: number;
  closingQuarterVal: number;
  currentLiveQty: number;
  currentLiveVal: number;
  qInQty: number;
  qInVal: number;
  qOutQty: number;
  qOutVal: number;
  bezaPenerimaan: number; // currentLiveQty - openingQuarterQty
  quarterTxs: EnrichedTx[];
};

const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;

const QUARTERS: {
  idx: QuarterIndex;
  code: string;
  excelLabel: string;
  label: string;
  months: string;
  dot: string;
  pillActive: string;
  headerBg: string;
  headerText: string;
  cellTint: string;
}[] = [
  {
    idx: 0,
    code: 'S1',
    excelLabel: 'SUKU PERTAMA',
    label: 'Suku 1 (Pertama)',
    months: 'Januari – Mac',
    dot: 'bg-emerald-600',
    pillActive: 'border-emerald-600 bg-emerald-600 text-white shadow-sm',
    headerBg: 'bg-emerald-50 border-emerald-200',
    headerText: 'text-emerald-900',
    cellTint: 'bg-emerald-50/35',
  },
  {
    idx: 1,
    code: 'S2',
    excelLabel: 'SUKU KEDUA',
    label: 'Suku 2 (Kedua)',
    months: 'April – Jun',
    dot: 'bg-sky-600',
    pillActive: 'border-sky-600 bg-sky-600 text-white shadow-sm',
    headerBg: 'bg-sky-50 border-sky-200',
    headerText: 'text-sky-900',
    cellTint: 'bg-sky-50/35',
  },
  {
    idx: 2,
    code: 'S3',
    excelLabel: 'SUKU KETIGA',
    label: 'Suku 3 (Ketiga)',
    months: 'Julai – September',
    dot: 'bg-violet-600',
    pillActive: 'border-violet-600 bg-violet-600 text-white shadow-sm',
    headerBg: 'bg-violet-50 border-violet-200',
    headerText: 'text-violet-900',
    cellTint: 'bg-violet-50/35',
  },
  {
    idx: 3,
    code: 'S4',
    excelLabel: 'SUKU KEEMPAT',
    label: 'Suku 4 (Keempat)',
    months: 'Oktober – Disember',
    dot: 'bg-rose-600',
    pillActive: 'border-rose-600 bg-rose-600 text-white shadow-sm',
    headerBg: 'bg-rose-50 border-rose-200',
    headerText: 'text-rose-900',
    cellTint: 'bg-rose-50/35',
  },
];

function parseMytInfo(iso: string) {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) {
    return { yr: new Date(Date.now() + MYT_OFFSET_MS).getUTCFullYear(), qtr: 0 as QuarterIndex, dateLabel: '—' };
  }
  const d = new Date(ms + MYT_OFFSET_MS);
  const yr = d.getUTCFullYear();
  const m = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const qtr = Math.min(3, Math.max(0, Math.floor((m - 1) / 3))) as QuarterIndex;
  return {
    yr,
    qtr,
    dateLabel: `${String(day).padStart(2, '0')}.${String(m).padStart(2, '0')}.${yr}`,
  };
}

function getCurrentMytYearAndQuarter(): { year: number; quarter: QuarterIndex } {
  const d = new Date(Date.now() + MYT_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    quarter: Math.min(3, Math.max(0, Math.floor(d.getUTCMonth() / 3))) as QuarterIndex,
  };
}

export default function QuarterlyMovementReport({
  preparedBy = 'Pentadbir Sistem Stor',
  fixedMode,
}: {
  preparedBy?: string;
  fixedMode?: ReportMode;
}) {
  const initialMyt = useMemo(() => getCurrentMytYearAndQuarter(), []);

  const [internalMode, setInternalMode] = useState<ReportMode>(fixedMode ?? 'PENERIMAAN');
  const mode: ReportMode = fixedMode ?? internalMode;
  const setMode = setInternalMode;
  const [selectedYear, setSelectedYear] = useState<number>(initialMyt.year);
  const [selectedQuarter, setSelectedQuarter] = useState<QuarterIndex>(initialMyt.quarter);
  const [selectedAlmari, setSelectedAlmari] = useState<string>('Semua');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showAllItems, setShowAllItems] = useState<boolean>(false);

  const [loading, setLoading] = useState<boolean>(true);
  const [exportingPdf, setExportingPdf] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [rawItems, setRawItems] = useState<any[]>([]);
  const [cabMap, setCabMap] = useState<Map<any, string>>(new Map());
  const [catMap, setCatMap] = useState<Map<any, string>>(new Map());
  const [txByItem, setTxByItem] = useState<Map<any, TxRecord[]>>(new Map());
  const [inspectRow, setInspectRow] = useState<ItemReportRow | null>(null);

  const availableYears = useMemo(() => {
    const end = Math.max(initialMyt.year, new Date(Date.now() + MYT_OFFSET_MS).getUTCFullYear());
    const list: number[] = [];
    for (let y = 2024; y <= end; y++) list.push(y);
    return list;
  }, [initialMyt.year]);

  const loadReportData = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const supabase = createClient();

      const [itemsRes, cabsData, catsData, deptsData, txRows] = await Promise.all([
        supabase
          .from('v_items_officer')
          .select(
            'id, item_code, name, unit, current_stock, minimum_stock, unit_price, category_id, cabinet_id, is_active'
          )
          .neq('is_active', false)
          .order('item_code', { ascending: true }),
        getCachedCabinets(supabase),
        getCachedCategories(supabase),
        getCachedDepartments(supabase),
        fetchAllPaged((from, to) =>
          supabase
            .from('inventory_transactions')
            .select(
              'id, item_id, transaction_type, quantity, unit_price, balance_after, supplier_name, remarks, reference_no, transaction_date, department_id'
            )
            .order('transaction_date', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to)
        ),
      ]);

      if (itemsRes.error) throw itemsRes.error;

      const cMap = new Map<any, string>();
      for (const c of cabsData) cMap.set(c.id, String(c.name ?? '').trim());

      const kMap = new Map<any, string>();
      for (const c of catsData) kMap.set(c.id, String(c.name ?? '').trim());

      const dMap = new Map<any, string>();
      for (const d of deptsData) dMap.set(d.id, String(d.name ?? '').trim());

      const groupedTx = new Map<any, TxRecord[]>();
      for (const t of txRows) {
        const arr = groupedTx.get(t.item_id) ?? [];
        arr.push({
          id: t.id,
          item_id: t.item_id,
          transaction_type: String(t.transaction_type ?? ''),
          quantity: Number(t.quantity ?? 0),
          unit_price: Number(t.unit_price ?? 0),
          balance_after: t.balance_after !== null ? Number(t.balance_after) : null,
          supplier_name: t.supplier_name ?? null,
          remarks: t.remarks ?? null,
          reference_no: t.reference_no ?? null,
          transaction_date: t.transaction_date,
          department_name: dMap.get(t.department_id) ?? null,
        });
        groupedTx.set(t.item_id, arr);
      }

      setRawItems(itemsRes.data ?? []);
      setCabMap(cMap);
      setCatMap(kMap);
      setTxByItem(groupedTx);
    } catch (err: any) {
      console.error('[QuarterlyMovementReport] Failed to load:', err);
      setErrorMsg(err?.message || 'Gagal memuatkan data penyata penerimaan & keluaran.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReportData();
  }, [loadReportData]);

  // Build FIFO-computed rows for the selected Year & Quarter
  const { allRows, almariList } = useMemo(() => {
    const almariSet = new Set<string>();
    const computed: ItemReportRow[] = [];

    for (const raw of rawItems) {
      const code = String(raw.item_code ?? '').trim();
      if (!code) continue;

      const almari = String(cabMap.get(raw.cabinet_id) ?? 'TIADA ALMARI')
        .trim()
        .toUpperCase();
      almariSet.add(almari);

      const kategori = String(catMap.get(raw.category_id) ?? 'Umum').trim();
      const unit = String(raw.unit ?? 'UNIT').trim().toUpperCase();
      const fallbackPrice = Number(raw.unit_price ?? 0);
      const txs = txByItem.get(raw.id) ?? [];

      const layers: FifoLayer[] = [];
      let runBal = 0;

      const sumLayerVal = () =>
        Number(layers.reduce((s, l) => s + l.qty * l.price, 0).toFixed(2));

      const enrichedAll: EnrichedTx[] = txs.map((t) => {
        const info = parseMytInfo(t.transaction_date);
        let lineVal = 0;

        if (t.quantity > 0) {
          const px = t.unit_price > 0 ? t.unit_price : fallbackPrice;
          lineVal = Number((t.quantity * px).toFixed(2));
          layers.push({ qty: t.quantity, price: px });
        } else if (t.quantity < 0) {
          let toDeduct = Math.abs(t.quantity);
          let deductedVal = 0;
          while (toDeduct > 0 && layers.length > 0) {
            const head = layers[0];
            if (head.qty <= toDeduct) {
              deductedVal += head.qty * head.price;
              toDeduct -= head.qty;
              layers.shift();
            } else {
              deductedVal += toDeduct * head.price;
              head.qty -= toDeduct;
              toDeduct = 0;
            }
          }
          if (toDeduct > 0) {
            deductedVal += toDeduct * (t.unit_price > 0 ? t.unit_price : fallbackPrice);
          }
          lineVal = Number(deductedVal.toFixed(2));
        }

        runBal = t.balance_after !== null ? t.balance_after : runBal + t.quantity;

        return {
          ...t,
          yr: info.yr,
          qtr: info.qtr,
          dateLabel: info.dateLabel,
          lineValue: lineVal,
          runningBalance: runBal,
          snapshotValue: sumLayerVal(),
        };
      });

      const currentLiveQty =
        enrichedAll.length > 0
          ? enrichedAll[enrichedAll.length - 1].runningBalance
          : Number(raw.current_stock ?? 0);
      const currentLiveVal =
        enrichedAll.length > 0
          ? enrichedAll[enrichedAll.length - 1].snapshotValue
          : Number((currentLiveQty * fallbackPrice).toFixed(2));

      // Transactions strictly before the selected (year, quarter)
      const beforeQuarter = enrichedAll.filter(
        (t) => t.yr < selectedYear || (t.yr === selectedYear && t.qtr < selectedQuarter)
      );
      const lastBefore = beforeQuarter.length > 0 ? beforeQuarter[beforeQuarter.length - 1] : null;

      const openingQuarterQty = lastBefore ? lastBefore.runningBalance : 0;
      const openingQuarterVal = lastBefore ? lastBefore.snapshotValue : 0;

      // Transactions inside the selected (year, quarter)
      const inQuarter = enrichedAll.filter(
        (t) => t.yr === selectedYear && t.qtr === selectedQuarter
      );

      const qInQty = inQuarter.filter((t) => t.quantity > 0).reduce((s, t) => s + t.quantity, 0);
      const qInVal = Number(
        inQuarter
          .filter((t) => t.quantity > 0)
          .reduce((s, t) => s + t.lineValue, 0)
          .toFixed(2)
      );

      const qOutQty = inQuarter
        .filter((t) => t.quantity < 0)
        .reduce((s, t) => s + Math.abs(t.quantity), 0);
      const qOutVal = Number(
        inQuarter
          .filter((t) => t.quantity < 0)
          .reduce((s, t) => s + t.lineValue, 0)
          .toFixed(2)
      );

      const lastInQuarter = inQuarter.length > 0 ? inQuarter[inQuarter.length - 1] : null;
      const closingQuarterQty = lastInQuarter ? lastInQuarter.runningBalance : openingQuarterQty;
      const closingQuarterVal = lastInQuarter ? lastInQuarter.snapshotValue : openingQuarterVal;

      computed.push({
        id: raw.id,
        no_kod: code,
        perihal_stok: String(raw.name ?? '—').trim(),
        unit,
        almari,
        kategori,
        openingQuarterQty,
        openingQuarterVal,
        closingQuarterQty,
        closingQuarterVal,
        currentLiveQty,
        currentLiveVal,
        qInQty,
        qInVal,
        qOutQty,
        qOutVal,
        bezaPenerimaan: currentLiveQty - openingQuarterQty,
        quarterTxs: inQuarter,
      });
    }

    return {
      allRows: computed,
      almariList: sortAlmariNaturally(Array.from(almariSet)),
    };
  }, [rawItems, cabMap, catMap, txByItem, selectedYear, selectedQuarter]);

  // Almari tab counts
  const almariCounts = useMemo(() => {
    const map = new Map<string, number>();
    map.set('Semua', allRows.length);
    for (const r of allRows) {
      map.set(r.almari, (map.get(r.almari) ?? 0) + 1);
    }
    return map;
  }, [allRows]);

  useEffect(() => {
    if (selectedAlmari !== 'Semua' && !almariList.includes(selectedAlmari)) {
      setSelectedAlmari('Semua');
    }
  }, [almariList, selectedAlmari]);

  const { scopeTotalCount, scopeMovedCount, filteredRows } = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const scoped = allRows.filter((row) => {
      if (selectedAlmari !== 'Semua' && row.almari !== selectedAlmari) return false;
      if (!q) return true;
      return (
        row.no_kod.toLowerCase().includes(q) ||
        row.perihal_stok.toLowerCase().includes(q) ||
        row.kategori.toLowerCase().includes(q)
      );
    });
    const moved = scoped.filter((row) =>
      mode === 'PENERIMAAN' ? row.qInQty > 0 : row.qOutQty > 0
    );
    return {
      scopeTotalCount: scoped.length,
      scopeMovedCount: moved.length,
      filteredRows: showAllItems ? scoped : moved,
    };
  }, [allRows, selectedAlmari, showAllItems, mode, searchQuery]);

  const totals = useMemo(() => {
    let sumCurrentQty = 0;
    let sumOpeningQty = 0;
    let sumClosingQty = 0;
    let sumClosingVal = 0;
    let sumQInQty = 0;
    let sumQInVal = 0;
    let sumQOutQty = 0;
    let sumQOutVal = 0;
    let activeItemCount = 0;

    for (const r of filteredRows) {
      sumCurrentQty += r.currentLiveQty;
      sumOpeningQty += r.openingQuarterQty;
      sumClosingQty += r.closingQuarterQty;
      sumClosingVal += r.closingQuarterVal;
      sumQInQty += r.qInQty;
      sumQInVal += r.qInVal;
      sumQOutQty += r.qOutQty;
      sumQOutVal += r.qOutVal;
      if ((mode === 'PENERIMAAN' ? r.qInQty : r.qOutQty) > 0) {
        activeItemCount++;
      }
    }

    return {
      sumCurrentQty,
      sumOpeningQty,
      sumClosingQty,
      sumClosingVal: Number(sumClosingVal.toFixed(2)),
      sumQInQty,
      sumQInVal: Number(sumQInVal.toFixed(2)),
      sumQOutQty,
      sumQOutVal: Number(sumQOutVal.toFixed(2)),
      activeItemCount,
    };
  }, [filteredRows, mode]);

  const activeQuarterMeta = QUARTERS[selectedQuarter];

  // Download official A4 Landscape PDF matching Majlis Daerah Raub format
  const handleDownloadPdf = async () => {
    if (filteredRows.length === 0) return;
    setExportingPdf(true);

    const almariTitle = selectedAlmari === 'Semua' ? 'SEMUA ALMARI' : selectedAlmari;
    const todayStr = new Date().toLocaleDateString('ms-MY', {
      timeZone: 'Asia/Kuala_Lumpur',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });

    try {
      const [{ jsPDF }, autoTableModule] = await Promise.all([
        import('jspdf'),
        import('jspdf-autotable'),
      ]);
      const autoTable = autoTableModule.default;

      const doc = new jsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: 'a4',
      });

      const pageWidth = doc.internal.pageSize.getWidth();
      const isPenerimaan = mode === 'PENERIMAAN';

      // Official Header Block (matching ALMARI 1.xlsx)
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.setTextColor(39, 76, 119);
      doc.text(
        isPenerimaan ? 'SENARAI PENERIMAAN STOK' : 'SENARAI KELUARAN STOK',
        14,
        14
      );

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9.5);
      doc.setTextColor(40, 40, 40);
      doc.text('Jabatan : Majlis Daerah Raub', 14, 20);
      doc.text('Bahagian : Jabatan Perbendaharaan (Stor Pusat)', 14, 25);

      doc.setFont('helvetica', 'bold');
      doc.text(
        `Almari : ${almariTitle}   |   Tahun : ${selectedYear}   |   ${activeQuarterMeta.excelLabel} (${activeQuarterMeta.months})`,
        14,
        30
      );

      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8);
      doc.setTextColor(71, 85, 105);
      const summaryNote = showAllItems
        ? `Menunjukkan semua ${formatInt(scopeTotalCount)} item aktif (${formatInt(scopeMovedCount)} mempunyai pergerakan dalam tempoh ini).`
        : `Menunjukkan ${formatInt(scopeMovedCount)} daripada ${formatInt(scopeTotalCount)} item aktif yang mempunyai pergerakan dalam tempoh ini.`;
      doc.text(summaryNote, 14, 34.5);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(100, 116, 139);
      doc.text(`Tarikh Cetakan: ${todayStr}`, pageWidth - 14, 14, { align: 'right' });

      if (isPenerimaan) {
        const head = [
          [
            { content: 'BIL', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
            { content: 'NO. KAD\nKAWALAN STOK', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
            { content: 'PERIHAL STOK', rowSpan: 2, styles: { halign: 'left', valign: 'middle' } },
            { content: 'BAKI\nSEMASA', rowSpan: 2, styles: { halign: 'right', valign: 'middle' } },
            { content: `BAKI AWAL\n${activeQuarterMeta.code} ${selectedYear}`, rowSpan: 2, styles: { halign: 'right', valign: 'middle' } },
            { content: 'BEZA', colSpan: 2, styles: { halign: 'center' } },
            { content: `TERIMAAN ${activeQuarterMeta.excelLabel} (${activeQuarterMeta.months.toUpperCase()})`, colSpan: 2, styles: { halign: 'center' } },
          ],
          [
            { content: 'KURANG', styles: { halign: 'right' } },
            { content: 'LEBIH', styles: { halign: 'right' } },
            { content: 'KUANTITI', styles: { halign: 'right' } },
            { content: 'NILAI (RM)', styles: { halign: 'right' } },
          ],
        ];

        const body = filteredRows.map((r, i) => {
          const kurang = r.bezaPenerimaan < 0 ? formatInt(Math.abs(r.bezaPenerimaan)) : '-';
          const lebih = r.bezaPenerimaan > 0 ? formatInt(r.bezaPenerimaan) : '-';
          return [
            i + 1,
            r.no_kod,
            r.perihal_stok,
            formatInt(r.currentLiveQty),
            formatInt(r.openingQuarterQty),
            kurang,
            lebih,
            formatInt(r.qInQty),
            r.qInVal.toFixed(2),
          ];
        });

        const foot = [
          [
            '',
            '',
            'JUMLAH KESELURUHAN',
            formatInt(totals.sumCurrentQty),
            formatInt(totals.sumOpeningQty),
            '',
            '',
            formatInt(totals.sumQInQty),
            totals.sumQInVal.toFixed(2),
          ],
        ];

        autoTable(doc, {
          startY: 38,
          head: head as any,
          body,
          foot,
          theme: 'grid',
          styles: { fontSize: 8, cellPadding: 2, textColor: [30, 41, 59] },
          headStyles: { fillColor: [39, 76, 119], textColor: 255, fontStyle: 'bold', fontSize: 7.5 },
          footStyles: { fillColor: [231, 236, 239], textColor: [39, 76, 119], fontStyle: 'bold' },
          columnStyles: {
            0: { halign: 'center', cellWidth: 11 },
            1: { halign: 'center', cellWidth: 26, fontStyle: 'bold' },
            2: { halign: 'left' },
            3: { halign: 'right', cellWidth: 22 },
            4: { halign: 'right', cellWidth: 24 },
            5: { halign: 'right', cellWidth: 20 },
            6: { halign: 'right', cellWidth: 20 },
            7: { halign: 'right', cellWidth: 24, fontStyle: 'bold' },
            8: { halign: 'right', cellWidth: 28, fontStyle: 'bold' },
          },
        });
      } else {
        const head = [
          [
            { content: 'BIL', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
            { content: 'NO. KAD\nKAWALAN STOK', rowSpan: 2, styles: { halign: 'center', valign: 'middle' } },
            { content: 'PERIHAL STOK', rowSpan: 2, styles: { halign: 'left', valign: 'middle' } },
            { content: `STOK AWAL\n${activeQuarterMeta.code} ${selectedYear}`, rowSpan: 2, styles: { halign: 'right', valign: 'middle' } },
            { content: 'BEZA\n(KELUAR)', rowSpan: 2, styles: { halign: 'right', valign: 'middle' } },
            { content: `BAKI AKHIR ${activeQuarterMeta.code}`, colSpan: 2, styles: { halign: 'center' } },
            { content: `KELUARAN ${activeQuarterMeta.excelLabel} (${activeQuarterMeta.months.toUpperCase()})`, colSpan: 2, styles: { halign: 'center' } },
          ],
          [
            { content: 'STOK', styles: { halign: 'right' } },
            { content: 'NILAI (RM)', styles: { halign: 'right' } },
            { content: 'KUANTITI', styles: { halign: 'right' } },
            { content: 'NILAI (RM)', styles: { halign: 'right' } },
          ],
        ];

        const body = filteredRows.map((r, i) => [
          i + 1,
          r.no_kod,
          r.perihal_stok,
          formatInt(r.openingQuarterQty),
          formatInt(r.qOutQty),
          formatInt(r.closingQuarterQty),
          r.closingQuarterVal.toFixed(2),
          formatInt(r.qOutQty),
          r.qOutVal.toFixed(2),
        ]);

        const foot = [
          [
            '',
            '',
            'JUMLAH KESELURUHAN',
            formatInt(totals.sumOpeningQty),
            formatInt(totals.sumQOutQty),
            formatInt(totals.sumClosingQty),
            totals.sumClosingVal.toFixed(2),
            formatInt(totals.sumQOutQty),
            totals.sumQOutVal.toFixed(2),
          ],
        ];

        autoTable(doc, {
          startY: 38,
          head: head as any,
          body,
          foot,
          theme: 'grid',
          styles: { fontSize: 8, cellPadding: 2, textColor: [30, 41, 59] },
          headStyles: { fillColor: [39, 76, 119], textColor: 255, fontStyle: 'bold', fontSize: 7.5 },
          footStyles: { fillColor: [231, 236, 239], textColor: [39, 76, 119], fontStyle: 'bold' },
          columnStyles: {
            0: { halign: 'center', cellWidth: 11 },
            1: { halign: 'center', cellWidth: 26, fontStyle: 'bold' },
            2: { halign: 'left' },
            3: { halign: 'right', cellWidth: 24 },
            4: { halign: 'right', cellWidth: 22 },
            5: { halign: 'right', cellWidth: 22 },
            6: { halign: 'right', cellWidth: 26 },
            7: { halign: 'right', cellWidth: 24, fontStyle: 'bold' },
            8: { halign: 'right', cellWidth: 28, fontStyle: 'bold' },
          },
        });
      }

      // Official Signature Block at bottom
      const finalY = ((doc as any).lastAutoTable?.finalY ?? 150) + 12;
      const sigY = finalY > 175 ? (doc.addPage(), 22) : finalY;

      doc.setFontSize(8.5);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(30, 41, 59);

      doc.text('Disediakan oleh:', 14, sigY);
      doc.line(14, sigY + 14, 85, sigY + 14);
      doc.setFont('helvetica', 'bold');
      doc.text(preparedBy, 14, sigY + 19);
      doc.setFont('helvetica', 'normal');
      doc.text('Pegawai Stor / Pentadbir Sistem', 14, sigY + 23.5);
      doc.text('Jabatan Perbendaharaan, Majlis Daerah Raub', 14, sigY + 28);

      doc.text('Disahkan oleh:', pageWidth - 95, sigY);
      doc.line(pageWidth - 95, sigY + 14, pageWidth - 14, sigY + 14);
      doc.setFont('helvetica', 'bold');
      doc.text('....................................................................', pageWidth - 95, sigY + 19);
      doc.setFont('helvetica', 'normal');
      doc.text('Ketua Bahagian / Pegawai Pengawal Stor', pageWidth - 95, sigY + 23.5);
      doc.text('Jabatan Perbendaharaan, Majlis Daerah Raub', pageWidth - 95, sigY + 28);

      const customBaseName = buildMovementReportFilename(
        mode,
        `${selectedYear}-${activeQuarterMeta.code}`,
        selectedAlmari
      );
      doc.save(`${customBaseName}.pdf`);
    } catch {
      // Fallback: isolated A4 Landscape HTML print via hidden iframe (custom filename via <title>)
      const escHtml = (v: unknown) =>
        String(v ?? '')
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;');
      const customBaseName = buildMovementReportFilename(
        mode,
        `${selectedYear}-${activeQuarterMeta.code}`,
        selectedAlmari
      );
      const isPenerimaan = mode === 'PENERIMAAN';
      const summaryNote = showAllItems
        ? `Menunjukkan semua ${formatInt(scopeTotalCount)} item aktif (${formatInt(scopeMovedCount)} mempunyai pergerakan dalam tempoh ini).`
        : `Menunjukkan ${formatInt(scopeMovedCount)} daripada ${formatInt(scopeTotalCount)} item aktif yang mempunyai pergerakan dalam tempoh ini.`;
      const rowsHtml = filteredRows
        .map((r, i) =>
          isPenerimaan
            ? `<tr>
                <td class="c">${i + 1}</td>
                <td class="c bold">${escHtml(r.no_kod)}</td>
                <td>${escHtml(r.perihal_stok)}</td>
                <td class="r">${formatInt(r.currentLiveQty)}</td>
                <td class="r">${formatInt(r.openingQuarterQty)}</td>
                <td class="r">${r.bezaPenerimaan < 0 ? formatInt(Math.abs(r.bezaPenerimaan)) : '-'}</td>
                <td class="r">${r.bezaPenerimaan > 0 ? formatInt(r.bezaPenerimaan) : '-'}</td>
                <td class="r bold">${formatInt(r.qInQty)}</td>
                <td class="r bold">${r.qInVal.toFixed(2)}</td>
              </tr>`
            : `<tr>
                <td class="c">${i + 1}</td>
                <td class="c bold">${escHtml(r.no_kod)}</td>
                <td>${escHtml(r.perihal_stok)}</td>
                <td class="r">${formatInt(r.openingQuarterQty)}</td>
                <td class="r">${formatInt(r.qOutQty)}</td>
                <td class="r">${formatInt(r.closingQuarterQty)}</td>
                <td class="r">${r.closingQuarterVal.toFixed(2)}</td>
                <td class="r bold">${formatInt(r.qOutQty)}</td>
                <td class="r bold">${r.qOutVal.toFixed(2)}</td>
              </tr>`
        )
        .join('');
      const fallbackHtml = `<!DOCTYPE html><html lang="ms"><head><meta charset="utf-8" /><title>${escHtml(customBaseName)}</title>
      <style>
        @page { size: A4 landscape; margin: 10mm 12mm; }
        * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        body { font-family: Arial, Helvetica, sans-serif; font-size: 8.5pt; color: #111; margin: 0; }
        h1 { margin: 0; font-size: 13pt; color: #1e293b; }
        .sub { margin: 2px 0 6px; font-size: 8.5pt; color: #334155; }
        table { width: 100%; border-collapse: collapse; margin-top: 6px; }
        thead { display: table-header-group; }
        tfoot { display: table-row-group; }
        tr { page-break-inside: avoid; }
        th, td { border: 1px solid #64748b; padding: 3.5px 5px; }
        th { background: #e2e8f0; font-weight: 700; text-align: center; font-size: 8pt; }
        .c { text-align: center; } .r { text-align: right; font-variant-numeric: tabular-nums; } .bold { font-weight: 700; }
        .tot td { background: #f1f5f9; font-weight: 700; border-top: 1.5px solid #1e293b; }
      </style></head><body>
        <h1>${isPenerimaan ? 'SENARAI PENERIMAAN STOK' : 'SENARAI KELUARAN STOK'}</h1>
        <div class="sub">Jabatan Perbendaharaan, Majlis Daerah Raub · Almari: ${escHtml(almariTitle)} · ${escHtml(activeQuarterMeta.excelLabel)} (${escHtml(activeQuarterMeta.months)} ${selectedYear}) · Tarikh Cetakan: ${escHtml(todayStr)}</div>
        <div class="sub"><i>${escHtml(summaryNote)}</i></div>
        <table>
          <thead><tr>
            <th>BIL</th><th>NO. KOD</th><th>PERIHAL STOK</th>
            ${isPenerimaan
              ? `<th>BAKI SEMASA</th><th>BAKI AWAL ${activeQuarterMeta.code}</th><th>KURANG</th><th>LEBIH</th><th>KUANTITI TERIMA</th><th>NILAI (RM)</th>`
              : `<th>STOK AWAL ${activeQuarterMeta.code}</th><th>BEZA (KELUAR)</th><th>BAKI AKHIR</th><th>NILAI BAKI (RM)</th><th>KUANTITI KELUAR</th><th>NILAI (RM)</th>`}
          </tr></thead>
          <tbody>${rowsHtml}</tbody>
          <tfoot><tr class="tot">
            <td colspan="3" class="r">JUMLAH KESELURUHAN</td>
            ${isPenerimaan
              ? `<td class="r">${formatInt(totals.sumCurrentQty)}</td><td class="r">${formatInt(totals.sumOpeningQty)}</td><td></td><td></td><td class="r">${formatInt(totals.sumQInQty)}</td><td class="r">${totals.sumQInVal.toFixed(2)}</td>`
              : `<td class="r">${formatInt(totals.sumOpeningQty)}</td><td class="r">${formatInt(totals.sumQOutQty)}</td><td class="r">${formatInt(totals.sumClosingQty)}</td><td class="r">${totals.sumClosingVal.toFixed(2)}</td><td class="r">${formatInt(totals.sumQOutQty)}</td><td class="r">${totals.sumQOutVal.toFixed(2)}</td>`}
          </tr></tfoot>
        </table>
      </body></html>`;
      printHtmlViaHiddenIframe(fallbackHtml);
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Top Title & PDF Download */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-widest text-[#6d55b8]">
            Dokumentasi &amp; Pelaporan Stor Pusat
          </p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-[#5138a1]">
            {fixedMode === 'PENERIMAAN'
              ? 'Senarai Penerimaan Stok'
              : fixedMode === 'KELUARAN'
              ? 'Senarai Keluaran Stok'
              : 'Penyata Penerimaan & Keluaran Stok'}
          </h1>
          <p className="mt-0.5 text-xs text-slate-600">
            Jabatan Perbendaharaan, Majlis Daerah Raub · Paparan suku tahunan mengikut almari (FIFO)
          </p>
        </div>

        <div className="flex items-center gap-2.5 print:hidden">
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={loading || exportingPdf || filteredRows.length === 0}
            className="inline-flex cursor-pointer items-center gap-2 rounded-2xl bg-[#5138a1] px-5 py-2.5 text-xs font-bold text-white shadow-md transition hover:bg-[#432b85] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <path d="M7 10l5 5 5-5" />
              <path d="M12 15V3" />
            </svg>
            <span>{exportingPdf ? 'Menjana PDF...' : 'Muat Turun PDF'}</span>
          </button>
        </div>
      </div>

      {/* Control Panel */}
      <div className="rounded-2xl border border-[#ede9fe] bg-white p-5 shadow-sm print:hidden">
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-end">
          {/* Step 1: Jenis Penyata (hidden when locked via fixedMode) */}
          {!fixedMode && (
            <div className="lg:col-span-5">
              <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-[#6d55b8]">
                1. Pilih Jenis Penyata
              </label>
              <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-[#e9d5ff] bg-[#f5f3ff] p-1">
                <button
                  type="button"
                  onClick={() => setMode('PENERIMAAN')}
                  className={`cursor-pointer rounded-xl px-3 py-2.5 text-xs font-extrabold transition ${
                    mode === 'PENERIMAAN'
                      ? 'bg-[#5138a1] text-white shadow-sm'
                      : 'text-[#5138a1] hover:bg-white/70'
                  }`}
                >
                  Senarai Penerimaan
                </button>
                <button
                  type="button"
                  onClick={() => setMode('KELUARAN')}
                  className={`cursor-pointer rounded-xl px-3 py-2.5 text-xs font-extrabold transition ${
                    mode === 'KELUARAN'
                      ? 'bg-[#5138a1] text-white shadow-sm'
                      : 'text-[#5138a1] hover:bg-white/70'
                  }`}
                >
                  Senarai Keluaran
                </button>
              </div>
            </div>
          )}

          {/* Tahun Kewangan */}
          <div className={fixedMode ? 'lg:col-span-4' : 'lg:col-span-2'}>
            <label
              htmlFor="report-year-select"
              className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-[#6d55b8]"
            >
              {fixedMode ? '1. Tahun' : '2. Tahun'}
            </label>
            <select
              id="report-year-select"
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="w-full cursor-pointer rounded-2xl border border-[#e9d5ff] bg-white px-3.5 py-2.5 text-xs font-extrabold text-[#5138a1] shadow-2xs focus:border-[#5138a1] focus:outline-none"
            >
              {availableYears.map((yr) => (
                <option key={yr} value={yr}>
                  Tahun {yr}
                </option>
              ))}
            </select>
          </div>

          {/* Suku Tahun (Single Quarter Focus) */}
          <div className={fixedMode ? 'lg:col-span-8' : 'lg:col-span-5'}>
            <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-[#6d55b8]">
              {fixedMode ? '2. Pilih Suku Tahun' : '3. Pilih Suku Tahun'}
            </label>
            <div className="grid grid-cols-4 gap-1.5">
              {QUARTERS.map((q) => {
                const active = q.idx === selectedQuarter;
                return (
                  <button
                    key={q.code}
                    type="button"
                    onClick={() => setSelectedQuarter(q.idx)}
                    className={`flex cursor-pointer flex-col items-center rounded-2xl border px-2 py-2 text-center transition ${
                      active
                        ? q.pillActive
                        : 'border-[#e9d5ff] bg-white text-[#5138a1] hover:bg-[#f5f3ff]/70'
                    }`}
                  >
                    <span className="text-xs font-extrabold">{q.code}</span>
                    <span
                      className={`text-[10px] font-medium ${
                        active ? 'text-white/90' : 'text-slate-500'
                      }`}
                    >
                      {q.months.split(' – ').map((m) => m.slice(0, 3)).join('–')}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Dynamic Almari Tabs + Search & Movement Filter */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#f5f3ff] pt-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSelectedAlmari('Semua')}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${
                selectedAlmari === 'Semua'
                  ? 'border-[#5138a1] bg-[#5138a1] text-white shadow-2xs'
                  : 'border-[#e9d5ff] bg-[#f5f3ff]/60 text-[#5138a1] hover:bg-[#e9d5ff]/30'
              }`}
            >
              <span>Semua Almari</span>
              <span
                className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                  selectedAlmari === 'Semua'
                    ? 'bg-white/20 text-white'
                    : 'bg-white text-[#5138a1]'
                }`}
              >
                {almariCounts.get('Semua') ?? 0}
              </span>
            </button>

            {almariList.map((alm) => {
              const active = selectedAlmari === alm;
              return (
                <button
                  key={alm}
                  type="button"
                  onClick={() => setSelectedAlmari(alm)}
                  className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${
                    active
                      ? 'border-[#5138a1] bg-[#5138a1] text-white shadow-2xs'
                      : 'border-[#e9d5ff] bg-white text-[#5138a1] hover:bg-[#f5f3ff]/70'
                  }`}
                >
                  <span>{alm}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] ${
                      active ? 'bg-white/20 text-white' : 'bg-[#f5f3ff] text-slate-600'
                    }`}
                  >
                    {almariCounts.get(alm) ?? 0}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-[#e9d5ff] bg-[#f5f3ff]/40 px-3 py-1.5 text-xs font-semibold text-[#5138a1]">
              <input
                type="checkbox"
                checked={showAllItems}
                onChange={(e) => setShowAllItems(e.target.checked)}
                className="accent-[#5138a1]"
              />
              <span>Tunjuk semua item (termasuk tiada pergerakan)</span>
            </label>

            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari kod atau perihal stok..."
              className="w-56 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs text-[#5138a1] placeholder:text-slate-400 focus:border-[#5138a1] focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* 4 Summary KPI Cards for Selected Mode + Quarter + Almari */}
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#ede9fe] bg-white p-4 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#6d55b8]">
            {mode === 'PENERIMAAN'
              ? `Kuantiti Terimaan (${activeQuarterMeta.code})`
              : `Kuantiti Keluaran (${activeQuarterMeta.code})`}
          </p>
          <p
            className={`mt-1.5 text-2xl font-extrabold tabular-nums ${
              mode === 'PENERIMAAN' ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {mode === 'PENERIMAAN'
              ? `+${formatInt(totals.sumQInQty)}`
              : `−${formatInt(totals.sumQOutQty)}`}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {activeQuarterMeta.months} {selectedYear}
          </p>
        </div>

        <div className="rounded-2xl border border-[#ede9fe] bg-white p-4 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#6d55b8]">
            {mode === 'PENERIMAAN'
              ? `Nilai Terimaan (${activeQuarterMeta.code})`
              : `Nilai Keluaran (${activeQuarterMeta.code})`}
          </p>
          <p className="mt-1.5 text-2xl font-extrabold text-[#5138a1] tabular-nums">
            {formatCurrencyRM(mode === 'PENERIMAAN' ? totals.sumQInVal : totals.sumQOutVal)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">Penilaian FIFO sebenar</p>
        </div>

        <div className="rounded-2xl border border-[#ede9fe] bg-white p-4 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#6d55b8]">
            Item Bergerak ({activeQuarterMeta.code})
          </p>
          <p className="mt-1.5 text-2xl font-extrabold text-[#5138a1] tabular-nums">
            {formatInt(totals.activeItemCount)}{' '}
            <span className="text-xs font-semibold text-slate-400">
              / {formatInt(filteredRows.length)} item
            </span>
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {selectedAlmari === 'Semua' ? 'Semua Almari' : selectedAlmari}
          </p>
        </div>

        <div className="rounded-2xl border border-[#ede9fe] bg-white p-4 shadow-sm">
          <p className="text-[10px] font-bold uppercase tracking-wider text-[#6d55b8]">
            Nilai Baki Akhir {activeQuarterMeta.code}
          </p>
          <p className="mt-1.5 text-2xl font-extrabold text-[#5138a1] tabular-nums">
            {formatCurrencyRM(totals.sumClosingVal)}
          </p>
          <p className="mt-1 text-[11px] text-slate-500 tabular-nums">
            Baki {formatInt(totals.sumClosingQty)} unit
          </p>
        </div>
      </div>

      {/* Main Official Report Sheet */}
      <div className="overflow-hidden rounded-2xl border border-[#ede9fe] bg-white shadow-sm">
        {/* Official Document Header Banner (matching ALMARI 1.xlsx) */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#e9d5ff]/70 bg-[#f4effc] px-6 py-4">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-extrabold uppercase tracking-wide text-[#5138a1]">
                {mode === 'PENERIMAAN'
                  ? 'SENARAI PENERIMAAN STOK'
                  : 'SENARAI KELUARAN STOK'}
              </h2>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-extrabold ${activeQuarterMeta.headerBg} ${activeQuarterMeta.headerText}`}
              >
                <span className={`h-2 w-2 rounded-full ${activeQuarterMeta.dot}`} />
                {activeQuarterMeta.excelLabel} ({activeQuarterMeta.months} {selectedYear})
              </span>
            </div>
            <p className="text-xs text-slate-600">
              Jabatan: <strong className="text-[#5138a1]">Majlis Daerah Raub</strong> · Bahagian:{' '}
              <strong className="text-[#5138a1]">Jabatan Perbendaharaan</strong> · Almari:{' '}
              <strong className="text-[#5138a1]">
                {selectedAlmari === 'Semua' ? 'SEMUA ALMARI' : selectedAlmari}
              </strong>
            </p>
            <p className="text-[11px] font-semibold text-[#6d55b8]">
              {showAllItems
                ? `Menunjukkan semua ${formatInt(scopeTotalCount)} item aktif (${formatInt(scopeMovedCount)} mempunyai pergerakan dalam tempoh ini).`
                : `Menunjukkan ${formatInt(scopeMovedCount)} daripada ${formatInt(scopeTotalCount)} item aktif yang mempunyai pergerakan dalam tempoh ini.`}
            </p>
          </div>

          <p className="text-[11px] text-slate-500 print:hidden">
            Klik mana-mana baris item untuk lihat perincian transaksi {activeQuarterMeta.code}
          </p>
        </div>

        {loading ? (
          <div className="py-16 text-center text-sm font-semibold text-[#6d55b8]">
            Menjana penyata {mode === 'PENERIMAAN' ? 'penerimaan' : 'keluaran'} stok...
          </div>
        ) : errorMsg ? (
          <div className="p-8 text-center">
            <p className="text-sm font-bold text-rose-700">{errorMsg}</p>
            <button
              type="button"
              onClick={loadReportData}
              className="mt-3 rounded-xl bg-[#5138a1] px-4 py-2 text-xs font-bold text-white"
            >
              Cuba Lagi
            </button>
          </div>
        ) : filteredRows.length === 0 ? (
          <div className="py-16 text-center text-xs text-slate-500">
            {!showAllItems && scopeTotalCount > 0
              ? mode === 'PENERIMAAN'
                ? 'Tiada penerimaan direkodkan dalam tempoh ini.'
                : 'Tiada pengeluaran direkodkan dalam tempoh ini.'
              : 'Tiada rekod stok sepadan dengan penapis yang dipilih.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            {mode === 'PENERIMAAN' ? (
              /* TABLE A: SENARAI PENERIMAAN (Exact match to ALMARI 1.xlsx) */
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#e9d5ff] bg-[#5138a1] text-[11px] font-bold uppercase text-white">
                    <th rowSpan={2} className="border-r border-white/15 px-3 py-2.5 text-center">
                      BIL
                    </th>
                    <th rowSpan={2} className="border-r border-white/15 px-3 py-2.5">
                      NO. KAD KAWALAN STOK
                    </th>
                    <th rowSpan={2} className="border-r border-white/15 px-3 py-2.5">
                      PERIHAL STOK
                    </th>
                    <th rowSpan={2} className="border-r border-white/15 px-3 py-2.5 text-right">
                      BAKI SEMASA
                    </th>
                    <th rowSpan={2} className="border-r border-white/15 px-3 py-2.5 text-right">
                      BAKI AWAL {activeQuarterMeta.code}
                    </th>
                    <th
                      colSpan={2}
                      className="border-b border-r border-white/15 px-3 py-1.5 text-center"
                    >
                      BEZA
                    </th>
                    <th
                      colSpan={2}
                      className={`border-b px-3 py-1.5 text-center ${activeQuarterMeta.headerBg} ${activeQuarterMeta.headerText}`}
                    >
                      TERIMAAN — {activeQuarterMeta.excelLabel} ({activeQuarterMeta.months})
                    </th>
                  </tr>
                  <tr className="border-b border-[#e9d5ff] bg-[#432b85] text-[10px] font-bold uppercase text-white">
                    <th className="border-r border-white/15 px-3 py-1.5 text-right text-rose-200">
                      KURANG
                    </th>
                    <th className="border-r border-white/15 px-3 py-1.5 text-right text-emerald-200">
                      LEBIH
                    </th>
                    <th
                      className={`border-r border-slate-200 px-3 py-1.5 text-right ${activeQuarterMeta.headerBg} ${activeQuarterMeta.headerText}`}
                    >
                      KUANTITI
                    </th>
                    <th
                      className={`px-3 py-1.5 text-right ${activeQuarterMeta.headerBg} ${activeQuarterMeta.headerText}`}
                    >
                      NILAI (RM)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80">
                  {filteredRows.map((r, idx) => {
                    const kurang = r.bezaPenerimaan < 0 ? Math.abs(r.bezaPenerimaan) : null;
                    const lebih = r.bezaPenerimaan > 0 ? r.bezaPenerimaan : null;
                    return (
                      <tr
                        key={r.id}
                        onClick={() => setInspectRow(r)}
                        className="cursor-pointer transition hover:bg-[#e9d5ff]/20"
                      >
                        <td className="border-r border-slate-100 px-3 py-2.5 text-center font-semibold text-slate-500 tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="border-r border-slate-100 px-3 py-2.5 font-mono font-bold text-[#5138a1]">
                          {r.no_kod}
                        </td>
                        <td className="border-r border-slate-100 px-3 py-2.5 font-semibold text-slate-800">
                          <div>{r.perihal_stok}</div>
                          {selectedAlmari === 'Semua' && (
                            <span className="text-[10px] font-medium text-slate-400">
                              {r.almari}
                            </span>
                          )}
                        </td>
                        <td className="border-r border-slate-100 px-3 py-2.5 text-right font-bold text-[#5138a1] tabular-nums">
                          {formatInt(r.currentLiveQty)}
                        </td>
                        <td className="border-r border-slate-100 px-3 py-2.5 text-right text-slate-600 tabular-nums">
                          {formatInt(r.openingQuarterQty)}
                        </td>
                        <td className="border-r border-slate-100 px-3 py-2.5 text-right font-semibold text-rose-600 tabular-nums">
                          {kurang !== null ? `−${formatInt(kurang)}` : '—'}
                        </td>
                        <td className="border-r border-slate-100 px-3 py-2.5 text-right font-semibold text-emerald-600 tabular-nums">
                          {lebih !== null ? `+${formatInt(lebih)}` : '—'}
                        </td>
                        <td
                          className={`border-r border-slate-100 px-3 py-2.5 text-right font-extrabold tabular-nums ${
                            activeQuarterMeta.cellTint
                          } ${r.qInQty > 0 ? 'text-emerald-700' : 'text-slate-400'}`}
                        >
                          {r.qInQty > 0 ? formatInt(r.qInQty) : '0'}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-extrabold tabular-nums ${
                            activeQuarterMeta.cellTint
                          } ${r.qInVal > 0 ? 'text-[#5138a1]' : 'text-slate-400'}`}
                        >
                          {r.qInVal.toFixed(2)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-[#5138a1] bg-[#f5f3ff] text-xs font-extrabold text-[#5138a1]">
                    <td colSpan={3} className="border-r border-slate-300 px-3 py-3 text-right">
                      JUMLAH KESELURUHAN ({activeQuarterMeta.excelLabel})
                    </td>
                    <td className="border-r border-slate-300 px-3 py-3 text-right tabular-nums">
                      {formatInt(totals.sumCurrentQty)}
                    </td>
                    <td className="border-r border-slate-300 px-3 py-3 text-right tabular-nums">
                      {formatInt(totals.sumOpeningQty)}
                    </td>
                    <td colSpan={2} className="border-r border-slate-300 px-3 py-3 text-center text-[11px] text-slate-500">
                      —
                    </td>
                    <td className="border-r border-slate-300 px-3 py-3 text-right text-emerald-800 tabular-nums">
                      {formatInt(totals.sumQInQty)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      RM {totals.sumQInVal.toFixed(2)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            ) : (
              /* TABLE B: SENARAI KELUARAN (Exact match to ALMARI 1.xlsx) */
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#e9d5ff] bg-[#5138a1] text-[11px] font-bold uppercase text-white">
                    <th rowSpan={2} className="border-r border-white/15 px-3 py-2.5 text-center">
                      BIL
                    </th>
                    <th rowSpan={2} className="border-r border-white/15 px-3 py-2.5">
                      NO. KAD KAWALAN STOK
                    </th>
                    <th rowSpan={2} className="border-r border-white/15 px-3 py-2.5">
                      PERIHAL STOK
                    </th>
                    <th rowSpan={2} className="border-r border-white/15 px-3 py-2.5 text-right">
                      STOK AWAL {activeQuarterMeta.code}
                    </th>
                    <th rowSpan={2} className="border-r border-white/15 px-3 py-2.5 text-right">
                      BEZA (KELUAR)
                    </th>
                    <th
                      colSpan={2}
                      className="border-b border-r border-white/15 px-3 py-1.5 text-center"
                    >
                      BAKI AKHIR {activeQuarterMeta.code}
                    </th>
                    <th
                      colSpan={2}
                      className={`border-b px-3 py-1.5 text-center ${activeQuarterMeta.headerBg} ${activeQuarterMeta.headerText}`}
                    >
                      KELUARAN — {activeQuarterMeta.excelLabel} ({activeQuarterMeta.months})
                    </th>
                  </tr>
                  <tr className="border-b border-[#e9d5ff] bg-[#432b85] text-[10px] font-bold uppercase text-white">
                    <th className="border-r border-white/15 px-3 py-1.5 text-right">STOK</th>
                    <th className="border-r border-white/15 px-3 py-1.5 text-right">NILAI (RM)</th>
                    <th
                      className={`border-r border-slate-200 px-3 py-1.5 text-right ${activeQuarterMeta.headerBg} ${activeQuarterMeta.headerText}`}
                    >
                      KUANTITI
                    </th>
                    <th
                      className={`px-3 py-1.5 text-right ${activeQuarterMeta.headerBg} ${activeQuarterMeta.headerText}`}
                    >
                      NILAI (RM)
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80">
                  {filteredRows.map((r, idx) => (
                    <tr
                      key={r.id}
                      onClick={() => setInspectRow(r)}
                      className="cursor-pointer transition hover:bg-[#e9d5ff]/20"
                    >
                      <td className="border-r border-slate-100 px-3 py-2.5 text-center font-semibold text-slate-500 tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="border-r border-slate-100 px-3 py-2.5 font-mono font-bold text-[#5138a1]">
                        {r.no_kod}
                      </td>
                      <td className="border-r border-slate-100 px-3 py-2.5 font-semibold text-slate-800">
                        <div>{r.perihal_stok}</div>
                        {selectedAlmari === 'Semua' && (
                          <span className="text-[10px] font-medium text-slate-400">
                            {r.almari}
                          </span>
                        )}
                      </td>
                      <td className="border-r border-slate-100 px-3 py-2.5 text-right text-slate-600 tabular-nums">
                        {formatInt(r.openingQuarterQty)}
                      </td>
                      <td className="border-r border-slate-100 px-3 py-2.5 text-right font-semibold text-rose-600 tabular-nums">
                        {r.qOutQty > 0 ? formatInt(r.qOutQty) : '0'}
                      </td>
                      <td className="border-r border-slate-100 px-3 py-2.5 text-right font-bold text-[#5138a1] tabular-nums">
                        {formatInt(r.closingQuarterQty)}
                      </td>
                      <td className="border-r border-slate-100 px-3 py-2.5 text-right font-semibold text-slate-700 tabular-nums">
                        {r.closingQuarterVal.toFixed(2)}
                      </td>
                      <td
                        className={`border-r border-slate-100 px-3 py-2.5 text-right font-extrabold tabular-nums ${
                          activeQuarterMeta.cellTint
                        } ${r.qOutQty > 0 ? 'text-rose-700' : 'text-slate-400'}`}
                      >
                        {r.qOutQty > 0 ? formatInt(r.qOutQty) : '0'}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right font-extrabold tabular-nums ${
                          activeQuarterMeta.cellTint
                        } ${r.qOutVal > 0 ? 'text-[#5138a1]' : 'text-slate-400'}`}
                      >
                        {r.qOutVal.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-[#5138a1] bg-[#f5f3ff] text-xs font-extrabold text-[#5138a1]">
                    <td colSpan={3} className="border-r border-slate-300 px-3 py-3 text-right">
                      JUMLAH KESELURUHAN ({activeQuarterMeta.excelLabel})
                    </td>
                    <td className="border-r border-slate-300 px-3 py-3 text-right tabular-nums">
                      {formatInt(totals.sumOpeningQty)}
                    </td>
                    <td className="border-r border-slate-300 px-3 py-3 text-right text-rose-800 tabular-nums">
                      {formatInt(totals.sumQOutQty)}
                    </td>
                    <td className="border-r border-slate-300 px-3 py-3 text-right tabular-nums">
                      {formatInt(totals.sumClosingQty)}
                    </td>
                    <td className="border-r border-slate-300 px-3 py-3 text-right tabular-nums">
                      {totals.sumClosingVal.toFixed(2)}
                    </td>
                    <td className="border-r border-slate-300 px-3 py-3 text-right text-rose-800 tabular-nums">
                      {formatInt(totals.sumQOutQty)}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums">
                      RM {totals.sumQOutVal.toFixed(2)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            )}
          </div>
        )}
      </div>

      {/* Interactive Drill-Down Modal when clicking an Item Row */}
      {inspectRow && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#5138a1]/60 p-4 backdrop-blur-xs"
          onClick={() => setInspectRow(null)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl border border-[#ede9fe] bg-white p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-slate-100 pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-[#f5f3ff] px-2.5 py-0.5 font-mono text-xs font-extrabold text-[#5138a1]">
                    {inspectRow.no_kod}
                  </span>
                  <span className="rounded-full bg-[#e9d5ff]/30 px-2.5 py-0.5 text-[11px] font-bold text-[#5138a1]">
                    {inspectRow.almari}
                  </span>
                </div>
                <h3 className="mt-1.5 text-lg font-extrabold text-[#5138a1]">
                  {inspectRow.perihal_stok}
                </h3>
                <p className="text-xs text-slate-500">
                  Perincian transaksi {activeQuarterMeta.label} ({activeQuarterMeta.months}{' '}
                  {selectedYear})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectRow(null)}
                className="rounded-xl bg-[#f5f3ff] px-3 py-1.5 text-xs font-bold text-[#5138a1] hover:bg-[#e9d5ff]/50"
              >
                Tutup
              </button>
            </div>

            <div className="mt-4 max-h-80 space-y-2 overflow-y-auto pr-1">
              {inspectRow.quarterTxs.length === 0 ? (
                <p className="py-10 text-center text-xs text-slate-500">
                  Tiada transaksi direkodkan dalam {activeQuarterMeta.label} {selectedYear}.
                </p>
              ) : (
                inspectRow.quarterTxs.map((t) => {
                  const isIn = t.quantity > 0;
                  const party = isIn
                    ? t.supplier_name || t.remarks || 'PEMBEKAL'
                    : t.department_name || t.remarks || 'KELUARAN STOR';
                  return (
                    <div
                      key={t.id}
                      className={`flex items-center justify-between gap-3 rounded-2xl border border-slate-100 border-l-4 px-4 py-3 text-xs ${
                        isIn ? 'border-l-emerald-600 bg-emerald-50/30' : 'border-l-rose-600 bg-rose-50/30'
                      }`}
                    >
                      <div>
                        <p className="font-mono text-[11px] font-bold text-slate-600">
                          {t.dateLabel} · {t.reference_no || t.transaction_type}
                        </p>
                        <p className="mt-0.5 font-bold text-slate-800">{party}</p>
                        <p className="text-[11px] text-slate-500">
                          {isIn ? 'Terimaan' : 'Keluaran'} · {formatCurrencyRM(t.lineValue)}
                        </p>
                      </div>
                      <div className="text-right tabular-nums">
                        <p
                          className={`text-sm font-extrabold ${
                            isIn ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {isIn ? `+${formatInt(t.quantity)}` : `−${formatInt(Math.abs(t.quantity))}`}
                        </p>
                        <p className="text-[10px] font-semibold text-slate-500">
                          Baki: {formatInt(t.runningBalance)} {inspectRow.unit}
                        </p>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}