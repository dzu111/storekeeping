'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { buildAnnualReportFilename } from '../../../lib/downloadFilenames';
import { createClient } from '../../../lib/supabase/client';
import { fetchAllPaged } from '../_lib/adminLookupCache';
import {
  getCurrentMytYear,
  getMytYearBounds,
} from '../../../lib/myDate';

type QuarterFilter = 'ALL' | 'Q1' | 'Q2' | 'Q3' | 'Q4';
type ReportSubView = 'STOCK_STATEMENT' | 'BPSI_REGISTER';

const QUARTER_OPTIONS: { id: QuarterFilter; label: string; months: [number, number] }[] = [
  { id: 'ALL', label: 'Semua Suku (Tahunan)', months: [1, 12] },
  { id: 'Q1', label: 'Q1 (Jan – Mac)', months: [1, 3] },
  { id: 'Q2', label: 'Q2 (Apr – Jun)', months: [4, 6] },
  { id: 'Q3', label: 'Q3 (Jul – Sep)', months: [7, 9] },
  { id: 'Q4', label: 'Q4 (Okt – Dis)', months: [10, 12] },
];

const formatMytDateTime = (value?: string | null) =>
  value
    ? new Intl.DateTimeFormat('ms-MY', {
        timeZone: 'Asia/Kuala_Lumpur',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(value))
    : '-';

const formatMytDate = (value?: string | null) =>
  value
    ? new Intl.DateTimeFormat('ms-MY', {
        timeZone: 'Asia/Kuala_Lumpur',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      }).format(new Date(value))
    : '-';

function getMytMonth(iso?: string | null): number | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  const myt = d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' }); // YYYY-MM-DD
  return Number(myt.slice(5, 7));
}

function getQuarterFromMonth(m: number | null): 'Q1' | 'Q2' | 'Q3' | 'Q4' | null {
  if (!m) return null;
  if (m <= 3) return 'Q1';
  if (m <= 6) return 'Q2';
  if (m <= 9) return 'Q3';
  return 'Q4';
}

const escHtml = (v: unknown): string =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

type ItemRow = {
  id: number;
  item_code: string;
  name: string;
  unit: string;
  current_stock: number;
  unit_price: number | null;
  is_active: boolean | null;
};

type ClosingRow = {
  closing_year: number;
  item_id: number;
  kod: string;
  opening_qty: number;
  total_in: number;
  total_out: number;
  closing_qty: number;
  closing_fifo_value: number;
  closed_at: string;
};

type TxRow = {
  id: number;
  item_id: number;
  transaction_type?: string | null;
  quantity: number;
  unit_price?: number | null;
  balance_after: number;
  reference_no?: string | null;
  remarks?: string | null;
  transaction_date: string;
};

type RequestAuditRow = {
  id: number;
  status: string;
  bpsi_no: string | null;
  request_date: string | null;
  approved_at: string | null;
  received_at: string | null;
  departments: { name: string; department_code: string | null } | { name: string; department_code: string | null }[] | null;
  requester: { full_name: string } | { full_name: string }[] | null;
};

export default function AnnualClosingReport() {
  const currentYear = getCurrentMytYear();
  const years = useMemo(
    () => Array.from({ length: Math.max(0, currentYear - 2026 + 1) }, (_, index) => 2026 + index),
    [currentYear]
  );

  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [quarterFilter, setQuarterFilter] = useState<QuarterFilter>('ALL');
  const [subView, setSubView] = useState<ReportSubView>('STOCK_STATEMENT');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [closingRunning, setClosingRunning] = useState(false);
  const [message, setMessage] = useState('');

  const [items, setItems] = useState<ItemRow[]>([]);
  const [prevClosings, setPrevClosings] = useState<ClosingRow[]>([]);
  const [currentClosings, setCurrentClosings] = useState<ClosingRow[]>([]);
  const [yearTxs, setYearTxs] = useState<TxRow[]>([]);
  const [yearRequests, setYearRequests] = useState<RequestAuditRow[]>([]);
  const [loadedRequestsYear, setLoadedRequestsYear] = useState<number | null>(null);

  const loadReport = useCallback(async (year: number) => {
    setLoading(true);
    setMessage('');
    const supabase = createClient();
    const { startIso, endIso } = getMytYearBounds(year);

    const [itemsRes, prevRes, currCloseRes, txRows] = await Promise.all([
      supabase
        .from('v_items_officer')
        .select('id, item_code, name, unit, current_stock, unit_price, is_active')
        .order('item_code', { ascending: true }),
      supabase
        .from('annual_stock_closings')
        .select('*')
        .eq('closing_year', year - 1),
      supabase
        .from('annual_stock_closings')
        .select('*')
        .eq('closing_year', year),
      fetchAllPaged<TxRow>((from, to) =>
        supabase
          .from('inventory_transactions')
          .select('id, item_id, transaction_type, quantity, unit_price, balance_after, reference_no, remarks, transaction_date')
          .gte('transaction_date', startIso)
          .lte('transaction_date', endIso)
          .order('transaction_date', { ascending: true })
          .order('id', { ascending: true })
          .range(from, to)
      ),
    ]);

    setItems(itemsRes.data ?? []);
    setPrevClosings(prevRes.data ?? []);
    setCurrentClosings(currCloseRes.data ?? []);
    setYearTxs(txRows);
    setLoadedRequestsYear(null);
    setLoading(false);
  }, []);

  useEffect(() => {
    loadReport(selectedYear);
  }, [selectedYear, loadReport]);

  // Lazy-load BPSI register requests only when the BPSI_REGISTER sub-view is opened
  useEffect(() => {
    if (subView !== 'BPSI_REGISTER' || loadedRequestsYear === selectedYear) return;
    let cancelled = false;
    (async () => {
      const supabase = createClient();
      const { startIso, endIso } = getMytYearBounds(selectedYear);
      const reqRes = await supabase
        .from('requests')
        .select('id, status, bpsi_no, request_date, approved_at, received_at, departments(name, department_code), requester:users!requests_user_id_fkey(full_name)')
        .gte('request_date', startIso)
        .lte('request_date', endIso)
        .neq('status', 'Cancelled')
        .order('id', { ascending: true })
        .limit(5000);
      if (!cancelled) {
        setYearRequests((reqRes.data as RequestAuditRow[]) ?? []);
        setLoadedRequestsYear(selectedYear);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [subView, selectedYear, loadedRequestsYear]);

  const handleManualCloseYear = async (targetYear: number) => {
    setClosingRunning(true);
    setMessage('');
    const supabase = createClient();
    const { error } = await supabase.rpc('run_annual_stock_closing', {
      p_target_year: targetYear,
    });
    if (error) {
      setMessage(`Ralat penutupan tahun ${targetYear}: ${error.message}`);
    } else {
      setMessage(`Penutupan stok tahun ${targetYear} berjaya disahkan dan disimpan.`);
      await loadReport(selectedYear);
    }
    setClosingRunning(false);
  };

  // Map item_id -> ItemRow for quick lookups in transaction registers
  const itemMap = useMemo(() => new Map(items.map((it) => [it.id, it])), [items]);

  // Stock Statement Rows (Sorted ascending by KOD / item_code)
  const reportRows = useMemo(() => {
    const prevMap = new Map(prevClosings.map((c) => [c.item_id, c]));
    const frozenMap = new Map(currentClosings.map((c) => [c.item_id, c]));
    const txByItem = new Map<number, TxRow[]>();

    for (const tx of yearTxs) {
      const list = txByItem.get(tx.item_id) ?? [];
      list.push(tx);
      txByItem.set(tx.item_id, list);
    }

    const q = search.trim().toLowerCase();
    const qBounds = QUARTER_OPTIONS.find((opt) => opt.id === quarterFilter)?.months ?? [1, 12];

    return items
      .filter((item) => {
        if (!q) return true;
        return (
          item.item_code.toLowerCase().includes(q) ||
          item.name.toLowerCase().includes(q)
        );
      })
      .map((item) => {
        const frozen = frozenMap.get(item.id);
        const unitPrice = Number(item.unit_price ?? 0);

        // Full-year locked snapshot
        if (frozen && quarterFilter === 'ALL') {
          const frozenVal = Number(frozen.closing_fifo_value ?? 0);
          const effectiveVal =
            frozenVal === 0 && frozen.closing_qty > 0 && unitPrice > 0
              ? frozen.closing_qty * unitPrice
              : frozenVal;

          return {
            item,
            openingQty: frozen.opening_qty,
            totalIn: frozen.total_in,
            totalOut: frozen.total_out,
            closingQty: frozen.closing_qty,
            closingValue: effectiveVal,
            isFrozen: true,
            closedAt: frozen.closed_at,
          };
        }

        const txs = txByItem.get(item.id) ?? [];
        const prev = prevMap.get(item.id);

        // Base opening balance at Jan 1 of selectedYear
        let jan1Opening = 0;
        if (prev) {
          jan1Opening = prev.closing_qty;
        } else if (txs.length > 0) {
          jan1Opening = txs[0].balance_after - txs[0].quantity;
        } else if (selectedYear === currentYear) {
          jan1Opening = item.current_stock;
        }

        // Partition transactions into pre-quarter vs. selected quarter
        const preTxs = txs.filter((t) => {
          const m = getMytMonth(t.transaction_date);
          return m !== null && m < qBounds[0];
        });
        const activeTxs = txs.filter((t) => {
          const m = getMytMonth(t.transaction_date);
          return m !== null && m >= qBounds[0] && m <= qBounds[1];
        });

        const preDelta = preTxs.reduce((sum, t) => sum + t.quantity, 0);
        const openingQty = jan1Opening + preDelta;
        const totalIn = activeTxs.reduce((sum, t) => (t.quantity > 0 ? sum + t.quantity : sum), 0);
        const totalOut = activeTxs.reduce((sum, t) => (t.quantity < 0 ? sum + Math.abs(t.quantity) : sum), 0);
        const closingQty = openingQty + totalIn - totalOut;
        const closingValue = closingQty * unitPrice;

        return {
          item,
          openingQty,
          totalIn,
          totalOut,
          closingQty,
          closingValue,
          isFrozen: false,
          closedAt: null,
        };
      });
  }, [items, prevClosings, currentClosings, yearTxs, search, quarterFilter, selectedYear, currentYear]);

  const totals = useMemo(() => {
    return reportRows.reduce(
      (acc, r) => ({
        opening: acc.opening + r.openingQty,
        in: acc.in + r.totalIn,
        out: acc.out + r.totalOut,
        closing: acc.closing + r.closingQty,
        value: acc.value + r.closingValue,
      }),
      { opening: 0, in: 0, out: 0, closing: 0, value: 0 }
    );
  }, [reportRows]);

  // BPSI Register Rows (Sorted ascending by department_code then No. BPSI / request ID)
  const bpsiRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return yearRequests
      .filter((r) => {
        if (quarterFilter !== 'ALL' && getQuarterFromMonth(getMytMonth(r.request_date)) !== quarterFilter) {
          return false;
        }
        if (!q) return true;
        const dept = Array.isArray(r.departments) ? r.departments[0] : r.departments;
        const reqUser = Array.isArray(r.requester) ? r.requester[0] : r.requester;
        return (
          String(r.id).includes(q) ||
          (r.bpsi_no ?? '').toLowerCase().includes(q) ||
          (dept?.department_code ?? '').toLowerCase().includes(q) ||
          (dept?.name ?? '').toLowerCase().includes(q) ||
          (reqUser?.full_name ?? '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const deptA = (Array.isArray(a.departments) ? a.departments[0] : a.departments)?.department_code ?? 'ZZZ';
        const deptB = (Array.isArray(b.departments) ? b.departments[0] : b.departments)?.department_code ?? 'ZZZ';
        if (deptA !== deptB) return deptA.localeCompare(deptB);
        return (a.bpsi_no ?? `~${a.id}`).localeCompare(b.bpsi_no ?? `~${b.id}`);
      });
  }, [yearRequests, quarterFilter, search]);

  // Stock-In Receipt Ledger Rows (RECEIVE / OPENING sorted ascending by item_code then date)
  const receiptTxRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return yearTxs
      .filter((tx) => tx.quantity > 0)
      .filter((tx) => {
        if (quarterFilter !== 'ALL' && getQuarterFromMonth(getMytMonth(tx.transaction_date)) !== quarterFilter) {
          return false;
        }
        if (!q) return true;
        const item = itemMap.get(tx.item_id);
        return (
          (tx.reference_no ?? '').toLowerCase().includes(q) ||
          (tx.remarks ?? '').toLowerCase().includes(q) ||
          (item?.item_code ?? '').toLowerCase().includes(q) ||
          (item?.name ?? '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const codeA = itemMap.get(a.item_id)?.item_code ?? '';
        const codeB = itemMap.get(b.item_id)?.item_code ?? '';
        if (codeA !== codeB) return codeA.localeCompare(codeB);
        return a.id - b.id;
      });
  }, [yearTxs, quarterFilter, search, itemMap]);

  const bpsiSummary = useMemo(() => {
    const receivedAll = bpsiRows.filter((r) => r.status === 'Received');
    const withBpsi = receivedAll.filter((r) => Boolean((r.bpsi_no ?? '').trim())).length;
    const missingBpsi = receivedAll.length - withBpsi;
    const totalReceiptValue = receiptTxRows.reduce((sum, tx) => {
      const itemPrice = Number(itemMap.get(tx.item_id)?.unit_price ?? 0);
      const effectivePrice = Number(tx.unit_price ?? 0) > 0 ? Number(tx.unit_price) : itemPrice;
      return sum + tx.quantity * effectivePrice;
    }, 0);

    return {
      totalRequests: bpsiRows.length,
      withBpsi,
      missingBpsi,
      receiptCount: receiptTxRows.length,
      totalReceiptValue,
    };
  }, [bpsiRows, receiptTxRows, itemMap]);

  const isYearClosed = currentClosings.length > 0;

  // CSV Export Handler
  const handleExportCsv = () => {
    const csvCell = (val: unknown) => {
      const s = String(val ?? '');
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const lines: string[] = [];
    if (subView === 'STOCK_STATEMENT') {
      lines.push('KOD,Perihal Stok,Unit,Baki Awal,Terima,Keluar,Baki Akhir,Nilai Baki (RM)');
      for (const r of reportRows) {
        lines.push(
          `${csvCell(r.item.item_code)},${csvCell(r.item.name)},${csvCell(r.item.unit)},${r.openingQty},${r.totalIn},${r.totalOut},${r.closingQty},${r.closingValue.toFixed(2)}`
        );
      }
      lines.push(
        `JUMLAH,"JUMLAH KESELURUHAN (${reportRows.length} ITEM)",-,${totals.opening},${totals.in},${totals.out},${totals.closing},${totals.value.toFixed(2)}`
      );
    } else {
      lines.push('No. BPSI,ID Permohonan,Kod Jabatan,Jabatan,Pemohon,Status,Tarikh Mohon,Tarikh Terima');
      for (const r of bpsiRows) {
        const dept = Array.isArray(r.departments) ? r.departments[0] : r.departments;
        const reqUser = Array.isArray(r.requester) ? r.requester[0] : r.requester;
        lines.push(
          `${csvCell(r.bpsi_no || 'BELUM DIISI')},#${r.id},${csvCell(dept?.department_code || '-')},${csvCell(dept?.name || '-')},${csvCell(reqUser?.full_name || '-')},${csvCell(r.status)},${csvCell(formatMytDate(r.request_date))},${csvCell(formatMytDate(r.received_at))}`
        );
      }
    }

    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${buildAnnualReportFilename(subView, selectedYear, quarterFilter)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // A4 Landscape Audit Print Handler
  const handlePrintAuditReport = () => {
    const win = window.open('', '_blank', 'width=1200,height=800');
    if (!win) return;

    const quarterLabel = QUARTER_OPTIONS.find((q) => q.id === quarterFilter)?.label ?? 'Tahunan';
    const generatedAt = formatMytDateTime(new Date().toISOString());

    const tableHtml =
      subView === 'STOCK_STATEMENT'
        ? `
        <table>
          <thead>
            <tr>
              <th style="width:10%">KOD</th>
              <th style="width:36%">PERIHAL STOK</th>
              <th style="width:8%">UNIT</th>
              <th style="width:9%">BAKI AWAL</th>
              <th style="width:9%">TERIMA</th>
              <th style="width:9%">KELUAR</th>
              <th style="width:9%">BAKI AKHIR</th>
              <th style="width:10%">NILAI (RM)</th>
            </tr>
          </thead>
          <tbody>
            ${reportRows
              .map(
                (r) => `
              <tr>
                <td class="c bold">${escHtml(r.item.item_code)}</td>
                <td>${escHtml(r.item.name)}</td>
                <td class="c">${escHtml(r.item.unit)}</td>
                <td class="r">${r.openingQty}</td>
                <td class="r">${r.totalIn}</td>
                <td class="r">${r.totalOut}</td>
                <td class="r bold">${r.closingQty}</td>
                <td class="r">${r.closingValue.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
              </tr>`
              )
              .join('')}
            <tr class="total-row">
              <td colspan="3" class="r bold">JUMLAH KESELURUHAN (${reportRows.length} ITEM)</td>
              <td class="r bold">${totals.opening}</td>
              <td class="r bold">${totals.in}</td>
              <td class="r bold">${totals.out}</td>
              <td class="r bold">${totals.closing}</td>
              <td class="r bold">${totals.value.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            </tr>
          </tbody>
        </table>`
        : `
        <table>
          <thead>
            <tr>
              <th style="width:14%">NO. BPSI</th>
              <th style="width:8%">ID</th>
              <th style="width:10%">KOD JAB.</th>
              <th style="width:24%">JABATAN</th>
              <th style="width:20%">PEMOHON</th>
              <th style="width:12%">STATUS</th>
              <th style="width:12%">TARIKH TERIMA</th>
            </tr>
          </thead>
          <tbody>
            ${bpsiRows
              .map((r) => {
                const dept = Array.isArray(r.departments) ? r.departments[0] : r.departments;
                const reqUser = Array.isArray(r.requester) ? r.requester[0] : r.requester;
                return `
                <tr>
                  <td class="c bold">${escHtml(r.bpsi_no || 'BELUM DIISI')}</td>
                  <td class="c">#${r.id}</td>
                  <td class="c bold">${escHtml(dept?.department_code || '-')}</td>
                  <td>${escHtml(dept?.name || '-')}</td>
                  <td>${escHtml(reqUser?.full_name || '-')}</td>
                  <td class="c">${escHtml(r.status)}</td>
                  <td class="c">${escHtml(formatMytDate(r.received_at || r.request_date))}</td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>`;

    win.document.write(`<!DOCTYPE html>
<html lang="ms"><head><meta charset="utf-8" />
<title>${escHtml(buildAnnualReportFilename(subView, selectedYear, quarterFilter))}</title>
<style>
  @page { size: A4 landscape; margin: 12mm; }
  * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font-family: Arial, Helvetica, sans-serif; font-size: 8.5pt; color: #111; margin: 0; }
  .hdr { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #5138a1; padding-bottom: 6px; margin-bottom: 10px; }
  .hdr h1 { margin: 0; font-size: 13pt; color: #5138a1; }
  .hdr p { margin: 2px 0 0; font-size: 8.5pt; color: #475569; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #334155; padding: 4px 6px; }
  th { background: #f5f3ff; color: #5138a1; font-weight: 700; text-align: center; font-size: 8pt; }
  tr { page-break-inside: avoid; }
  .total-row td { background: #f5f3ff; border-top: 2px solid #5138a1; font-size: 9pt; }
  .c { text-align: center; }
  .r { text-align: right; }
  .bold { font-weight: 700; }
  .signs { display: flex; justify-content: space-between; margin-top: 22px; page-break-inside: avoid; }
  .sign-box { width: 42%; border-top: 1px dotted #111; padding-top: 6px; font-size: 8.5pt; }
</style></head>
<body>
  <div class="hdr">
    <div>
      <h1>MAJLIS DAERAH RAUB — STOR PUSAT</h1>
      <p>${subView === 'STOCK_STATEMENT' ? 'PENYATA KEDUDUKAN & NILAI STOK TAHUNAN' : 'DAFTAR RASMI BORANG PERMOHONAN STOK (NO. BPSI)'} · TAHUN ${selectedYear} (${escHtml(quarterLabel)})</p>
    </div>
    <div style="text-align:right;font-size:8pt;color:#475569;">
      <div>Susunan: KOD Menaik</div>
      <div>Dijana: ${escHtml(generatedAt)} MYT</div>
    </div>
  </div>
  ${tableHtml}
  <div class="signs">
    <div class="sign-box"><b>Disediakan Oleh (Pegawai Stor):</b><br/><br/>Nama &amp; Cop Rasmi:<br/>Tarikh:</div>
    <div class="sign-box"><b>Disahkan Oleh (Ketua Jabatan / Perbendaharaan):</b><br/><br/>Nama &amp; Cop Rasmi:<br/>Tarikh:</div>
  </div>
</body></html>`);
    win.document.close();
    win.document.title = buildAnnualReportFilename(subView, selectedYear, quarterFilter);
    win.focus();
    setTimeout(() => win.print(), 250);
  };

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[#ede9fe] bg-white p-6 shadow-sm">
        <div>
          <h2 className="text-xl font-bold text-[#5138a1]">
            Penyata Tahunan &amp; Daftar BPSI ({selectedYear})
          </h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Susunan menaik mengikut KOD · Baki dibawa ke hadapan secara automatik setiap 1 Januari (Asia/Kuala_Lumpur).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              subView === 'STOCK_STATEMENT'
                ? 'Cari KOD atau nama item...'
                : 'Cari No. BPSI, TERIMA, KOD jabatan...'
            }
            className="rounded-xl border border-[#e9d5ff] bg-[#f5f3ff]/40 px-3.5 py-2 text-xs font-medium text-[#5138a1] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#6d55b8]"
          />

          <select
            value={selectedYear}
            onChange={(e) => setSelectedYear(Number(e.target.value))}
            className="rounded-xl border border-[#6d55b8] bg-white px-3.5 py-2 text-xs font-bold text-[#5138a1] focus:outline-none focus:ring-2 focus:ring-[#6d55b8]"
          >
            {years.map((yr) => (
              <option key={yr} value={yr}>
                Tahun {yr}
              </option>
            ))}
          </select>

          <select
            value={quarterFilter}
            onChange={(e) => setQuarterFilter(e.target.value as QuarterFilter)}
            className="rounded-xl border border-[#6d55b8] bg-white px-3.5 py-2 text-xs font-bold text-[#5138a1] focus:outline-none focus:ring-2 focus:ring-[#6d55b8]"
          >
            {QUARTER_OPTIONS.map((qOpt) => (
              <option key={qOpt.id} value={qOpt.id}>
                {qOpt.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={loading}
            className="rounded-xl border border-[#6d55b8] bg-white px-3.5 py-2 text-xs font-bold text-[#5138a1] transition hover:bg-[#e9d5ff]/25 disabled:opacity-50"
          >
            Eksport CSV
          </button>

          <button
            type="button"
            onClick={handlePrintAuditReport}
            disabled={loading}
            className="rounded-xl bg-[#6d55b8] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#5138a1] disabled:opacity-50"
          >
            Cetak Audit (A4)
          </button>

          {selectedYear < currentYear && !isYearClosed && (
            <button
              type="button"
              disabled={closingRunning}
              onClick={() => handleManualCloseYear(selectedYear)}
              className="rounded-xl bg-[#5138a1] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#432b85] disabled:opacity-50"
            >
              {closingRunning ? 'Menutup Akaun...' : `Kunci Baki Akhir ${selectedYear}`}
            </button>
          )}
        </div>
      </div>

      {message && (
        <div className="rounded-2xl border border-[#6d55b8] bg-[#e9d5ff]/30 px-4 py-3 text-xs font-semibold text-[#5138a1]">
          {message}
        </div>
      )}

      {/* Sub-view Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2 rounded-2xl border border-[#e9d5ff] bg-white p-1.5 shadow-sm">
          <button
            type="button"
            onClick={() => setSubView('STOCK_STATEMENT')}
            className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
              subView === 'STOCK_STATEMENT'
                ? 'bg-[#5138a1] text-white shadow'
                : 'text-[#5138a1] hover:bg-[#e9d5ff]/25'
            }`}
          >
            Penyata Kedudukan Stok ({reportRows.length} Item)
          </button>
          <button
            type="button"
            onClick={() => setSubView('BPSI_REGISTER')}
            className={`flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition ${
              subView === 'BPSI_REGISTER'
                ? 'bg-[#5138a1] text-white shadow'
                : 'text-[#5138a1] hover:bg-[#e9d5ff]/25'
            }`}
          >
            <span>Daftar BPSI &amp; Rekod Terimaan ({bpsiRows.length})</span>
            {bpsiSummary.missingBpsi > 0 && (
              <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[10px] font-extrabold text-[#5138a1]">
                {bpsiSummary.missingBpsi} Tiada BPSI
              </span>
            )}
          </button>
        </div>

        <span
          className={`rounded-full px-3.5 py-1.5 text-[11px] font-bold ${
            isYearClosed && quarterFilter === 'ALL'
              ? 'bg-[#5138a1] text-white'
              : 'border border-[#e9d5ff] bg-white text-[#5138a1]'
          }`}
        >
          {isYearClosed && quarterFilter === 'ALL'
            ? `Rekod Dikunci (${formatMytDateTime(currentClosings[0]?.closed_at)})`
            : `Paparan: ${selectedYear} · ${QUARTER_OPTIONS.find((q) => q.id === quarterFilter)?.label}`}
        </span>
      </div>

      {/* VIEW 1: STOCK STATEMENT */}
      {subView === 'STOCK_STATEMENT' ? (
        <>
          {/* Summary Strip */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            <div className="rounded-2xl border border-[#ede9fe] bg-white p-4 shadow-sm">
              <p className="text-[11px] font-bold uppercase text-[#6d55b8]">Baki Bawa Hadapan</p>
              <p className="mt-1 text-2xl font-extrabold text-[#5138a1]">{totals.opening}</p>
            </div>
            <div className="rounded-2xl border border-[#ede9fe] bg-white p-4 shadow-sm">
              <p className="text-[11px] font-bold uppercase text-[#6d55b8]">Terima ({quarterFilter === 'ALL' ? selectedYear : quarterFilter})</p>
              <p className="mt-1 text-2xl font-extrabold text-emerald-700">+{totals.in}</p>
            </div>
            <div className="rounded-2xl border border-[#ede9fe] bg-white p-4 shadow-sm">
              <p className="text-[11px] font-bold uppercase text-[#6d55b8]">Keluar ({quarterFilter === 'ALL' ? selectedYear : quarterFilter})</p>
              <p className="mt-1 text-2xl font-extrabold text-rose-600">-{totals.out}</p>
            </div>
            <div className="rounded-2xl border border-[#ede9fe] bg-white p-4 shadow-sm">
              <p className="text-[11px] font-bold uppercase text-[#6d55b8]">Baki Akhir</p>
              <p className="mt-1 text-2xl font-extrabold text-[#5138a1]">{totals.closing}</p>
            </div>
            <div className="rounded-2xl border border-[#e9d5ff]/80 bg-[#5138a1] p-4 text-white shadow-sm">
              <p className="text-[11px] font-bold uppercase text-[#e9d5ff]">Nilai Baki (RM)</p>
              <p className="mt-1 text-2xl font-extrabold">
                {totals.value.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
            </div>
          </div>

          {/* Main Audit Table */}
          <div className="overflow-hidden rounded-2xl border border-[#ede9fe] bg-white shadow-sm">
            <div className="flex items-center justify-between border-b border-[#f5f3ff] px-6 py-4">
              <p className="text-xs font-bold text-[#5138a1]">
                Senarai Item ({reportRows.length} daripada {items.length} item · KOD Menaik)
              </p>
            </div>

            {loading ? (
              <div className="p-10 text-center text-xs font-semibold text-[#6d55b8]">
                Memuatkan penyata tahun {selectedYear}...
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#f5f3ff]/70 text-[11px] font-bold uppercase tracking-wider text-[#5138a1]">
                    <tr>
                      <th className="px-4 py-3">KOD</th>
                      <th className="px-4 py-3">Perihal Stok</th>
                      <th className="px-4 py-3 text-center">Unit</th>
                      <th className="px-4 py-3 text-right">Baki Awal</th>
                      <th className="px-4 py-3 text-right">Terima</th>
                      <th className="px-4 py-3 text-right">Keluar</th>
                      <th className="px-4 py-3 text-right">Baki Akhir</th>
                      <th className="px-4 py-3 text-right">Nilai (RM)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f5f3ff]">
                    {reportRows.map((row) => (
                      <tr key={row.item.id} className="transition hover:bg-[#e9d5ff]/15">
                        <td className="px-4 py-3 font-mono font-bold text-[#5138a1]">{row.item.item_code}</td>
                        <td className="px-4 py-3 font-medium text-slate-700">{row.item.name}</td>
                        <td className="px-4 py-3 text-center text-slate-500">{row.item.unit}</td>
                        <td className="px-4 py-3 text-right font-semibold text-slate-600">{row.openingQty}</td>
                        <td className="px-4 py-3 text-right font-semibold text-emerald-700">
                          {row.totalIn > 0 ? `+${row.totalIn}` : '0'}
                        </td>
                        <td className="px-4 py-3 text-right font-semibold text-rose-600">
                          {row.totalOut > 0 ? `-${row.totalOut}` : '0'}
                        </td>
                        <td className="px-4 py-3 text-right font-extrabold text-[#5138a1]">{row.closingQty}</td>
                        <td className="px-4 py-3 text-right font-semibold text-[#6d55b8]">
                          {row.closingValue.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-[#5138a1] bg-[#f5f3ff]/80 text-xs font-extrabold text-[#5138a1]">
                      <td colSpan={3} className="px-4 py-3.5 text-right uppercase">
                        Jumlah Keseluruhan ({reportRows.length} Item)
                      </td>
                      <td className="px-4 py-3.5 text-right">{totals.opening}</td>
                      <td className="px-4 py-3.5 text-right text-emerald-700">+{totals.in}</td>
                      <td className="px-4 py-3.5 text-right text-rose-600">-{totals.out}</td>
                      <td className="px-4 py-3.5 text-right">{totals.closing}</td>
                      <td className="px-4 py-3.5 text-right">
                        {totals.value.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </div>
        </>
      ) : (
        /* VIEW 2: ANNUAL BPSI & STOCK-IN RECEIPT REGISTER */
        <div className="space-y-6">
          {/* BPSI & Receipt Summary Strip */}
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
            <div className="rounded-2xl border border-[#ede9fe] bg-white p-4 shadow-sm">
              <p className="text-[11px] font-bold uppercase text-[#6d55b8]">Jumlah Permohonan</p>
              <p className="mt-1 text-2xl font-extrabold text-[#5138a1]">{bpsiSummary.totalRequests}</p>
            </div>
            <div className="rounded-2xl border border-[#ede9fe] bg-white p-4 shadow-sm">
              <p className="text-[11px] font-bold uppercase text-[#6d55b8]">Lengkap No. BPSI</p>
              <p className="mt-1 text-2xl font-extrabold text-emerald-700">{bpsiSummary.withBpsi}</p>
            </div>
            <div className="rounded-2xl border border-[#ede9fe] bg-white p-4 shadow-sm">
              <p className="text-[11px] font-bold uppercase text-[#6d55b8]">Belum Ada No. BPSI</p>
              <p className="mt-1 text-2xl font-extrabold text-amber-600">{bpsiSummary.missingBpsi}</p>
            </div>
            <div className="rounded-2xl border border-[#ede9fe] bg-white p-4 shadow-sm">
              <p className="text-[11px] font-bold uppercase text-[#6d55b8]">Rekod Terimaan Stok</p>
              <p className="mt-1 text-2xl font-extrabold text-[#5138a1]">{bpsiSummary.receiptCount}</p>
            </div>
            <div className="rounded-2xl border border-[#e9d5ff]/80 bg-[#5138a1] p-4 text-white shadow-sm">
              <p className="text-[11px] font-bold uppercase text-[#e9d5ff]">Nilai Terimaan (RM)</p>
              <p className="mt-1 text-2xl font-extrabold">
                {bpsiSummary.totalReceiptValue.toLocaleString('en-MY', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
              </p>
            </div>
          </div>

          {/* Table A: Daftar No. BPSI Mengikut KOD Jabatan */}
          <div className="overflow-hidden rounded-2xl border border-[#ede9fe] bg-white shadow-sm">
            <div className="border-b border-[#f5f3ff] px-6 py-4">
              <h3 className="text-sm font-bold text-[#5138a1]">
                Daftar No. BPSI &amp; Pengeluaran Stok ({bpsiRows.length} Rekod · Susunan KOD Jabatan Menaik)
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#f5f3ff]/70 text-[11px] font-bold uppercase tracking-wider text-[#5138a1]">
                  <tr>
                    <th className="px-4 py-3">No. BPSI</th>
                    <th className="px-4 py-3">ID</th>
                    <th className="px-4 py-3">KOD &amp; Jabatan</th>
                    <th className="px-4 py-3">Pemohon</th>
                    <th className="px-4 py-3 text-center">Status</th>
                    <th className="px-4 py-3 text-center">Tarikh Mohon</th>
                    <th className="px-4 py-3 text-center">Tarikh Terima</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f5f3ff]">
                  {bpsiRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                        Tiada rekod permohonan bagi tempoh ini.
                      </td>
                    </tr>
                  ) : (
                    bpsiRows.map((r) => {
                      const dept = Array.isArray(r.departments) ? r.departments[0] : r.departments;
                      const reqUser = Array.isArray(r.requester) ? r.requester[0] : r.requester;
                      const needsBpsi = r.status === 'Received' && !(r.bpsi_no ?? '').trim();
                      return (
                        <tr key={r.id} className="transition hover:bg-[#e9d5ff]/15">
                          <td className="px-4 py-3 font-mono font-bold">
                            {r.bpsi_no ? (
                              <span className="rounded-lg border border-[#e9d5ff] bg-[#f5f3ff]/70 px-2.5 py-1 text-[#5138a1]">
                                {r.bpsi_no}
                              </span>
                            ) : needsBpsi ? (
                              <span className="rounded-lg bg-amber-100 px-2.5 py-1 text-amber-800">
                                Belum Diisi
                              </span>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono font-semibold text-[#6d55b8]">#{r.id}</td>
                          <td className="px-4 py-3">
                            <span className="font-bold text-[#5138a1]">
                              {dept?.department_code ? `${dept.department_code} · ` : ''}
                            </span>
                            <span className="text-slate-700">{dept?.name || '-'}</span>
                          </td>
                          <td className="px-4 py-3 font-medium text-[#5138a1]">{reqUser?.full_name || '-'}</td>
                          <td className="px-4 py-3 text-center">
                            <span
                              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                                r.status === 'Received'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : r.status === 'Rejected'
                                  ? 'bg-rose-100 text-rose-800'
                                  : 'bg-[#e9d5ff]/45 text-[#5138a1]'
                              }`}
                            >
                              {r.status}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-center text-slate-600">{formatMytDate(r.request_date)}</td>
                          <td className="px-4 py-3 text-center text-slate-600">{formatMytDate(r.received_at)}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Table B: Daftar Terimaan Stok Masuk (TERIMA / BAKI-AWAL) */}
          <div className="overflow-hidden rounded-2xl border border-[#ede9fe] bg-white shadow-sm">
            <div className="border-b border-[#f5f3ff] px-6 py-4">
              <h3 className="text-sm font-bold text-[#5138a1]">
                Daftar Rekod Terimaan Stok Masuk ({receiptTxRows.length} Transaksi · Susunan KOD Item Menaik)
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#f5f3ff]/70 text-[11px] font-bold uppercase tracking-wider text-[#5138a1]">
                  <tr>
                    <th className="px-4 py-3">No. Rujukan Terimaan</th>
                    <th className="px-4 py-3">KOD Item</th>
                    <th className="px-4 py-3">Perihal Stok</th>
                    <th className="px-4 py-3 text-right">Kuantiti Masuk</th>
                    <th className="px-4 py-3 text-right">Nilai (RM)</th>
                    <th className="px-4 py-3">Catatan / LO</th>
                    <th className="px-4 py-3 text-center">Tarikh</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#f5f3ff]">
                  {receiptTxRows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                        Tiada rekod terimaan stok bagi tempoh ini.
                      </td>
                    </tr>
                  ) : (
                    receiptTxRows.map((tx) => {
                      const item = itemMap.get(tx.item_id);
                      const effectivePrice =
                        Number(tx.unit_price ?? 0) > 0
                          ? Number(tx.unit_price)
                          : Number(item?.unit_price ?? 0);
                      const rowValue = tx.quantity * effectivePrice;
                      return (
                        <tr key={tx.id} className="transition hover:bg-[#e9d5ff]/15">
                          <td className="px-4 py-3 font-mono font-bold text-[#5138a1]">
                            {tx.reference_no || `TX-${tx.id}`}
                          </td>
                          <td className="px-4 py-3 font-mono font-bold text-[#6d55b8]">
                            {item?.item_code || '-'}
                          </td>
                          <td className="px-4 py-3 font-medium text-[#5138a1]">{item?.name || '-'}</td>
                          <td className="px-4 py-3 text-right font-bold text-emerald-700">
                            +{tx.quantity} {item?.unit || ''}
                          </td>
                          <td className="px-4 py-3 text-right font-semibold text-[#5138a1]">
                            {rowValue.toFixed(2)}
                          </td>
                          <td className="px-4 py-3 text-slate-600">{tx.remarks || '-'}</td>
                          <td className="px-4 py-3 text-center text-slate-600">
                            {formatMytDate(tx.transaction_date)}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}