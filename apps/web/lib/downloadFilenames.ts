// Centralized custom download & print filename builders for apps/web.
// Ensures no printable PDF or CSV ever falls back to "Sistem Stor · Majlis Daerah Raub.pdf".

export function sanitizeFilenamePart(
  value: string | null | undefined,
  maxLen = 40
): string {
  const cleaned = String(value ?? '')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/[\s_]+/g, '-')
    .replace(/[^A-Za-z0-9.-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');

  if (!cleaned) return 'Rekod';
  return cleaned.slice(0, maxLen).replace(/^[-.]+|[-.]+$/g, '') || 'Rekod';
}

export function buildKewps3SingleFilename(
  itemCode: string,
  itemName: string,
  timelineSlug: string
): string {
  const code = sanitizeFilenamePart(itemCode, 20);
  const name = sanitizeFilenamePart(itemName, 36);
  const period = sanitizeFilenamePart(timelineSlug, 28);
  return `KEW-PS-3_${code}_${name}_${period}`;
}

export function buildKewps3BulkFilename(
  timelineSlug: string,
  almari?: string | null
): string {
  const period = sanitizeFilenamePart(timelineSlug, 28);
  const scope =
    almari && almari !== 'Semua' && almari.toUpperCase() !== 'SEMUA ALMARI'
      ? sanitizeFilenamePart(almari, 24)
      : 'Semua-Item';
  return `KEW-PS-3_${scope}_${period}`;
}

export function buildKewps8Filename(
  bpsiNo: string | null | undefined,
  isoDate: string
): string {
  const ref = sanitizeFilenamePart(bpsiNo || 'DRAF', 28);
  const datePart = sanitizeFilenamePart(isoDate, 16);
  return `KEW-PS-8_${ref}_${datePart}`;
}

export function buildMovementReportFilename(
  mode: 'PENERIMAAN' | 'KELUARAN',
  timelineSlug: string,
  almari?: string | null
): string {
  const prefix = mode === 'PENERIMAAN' ? 'Laporan-Penerimaan' : 'Laporan-Pengeluaran';
  const period = sanitizeFilenamePart(timelineSlug, 24);
  const almariPart =
    almari && almari !== 'Semua' && almari.toUpperCase() !== 'SEMUA ALMARI'
      ? `_${sanitizeFilenamePart(almari, 20)}`
      : '';
  return `${prefix}${almariPart}_${period}`;
}

export function buildKadStokCsvFilename(year: number): string {
  return `Daftar-Kad-Stok_${year}.csv`;
}

export function buildAnnualReportFilename(
  subView: 'STOCK_STATEMENT' | 'BPSI_REGISTER',
  year: number,
  quarterFilter: string
): string {
  const prefix = subView === 'STOCK_STATEMENT' ? 'Penyata-Stok' : 'Daftar-BPSI';
  const qPart = sanitizeFilenamePart(quarterFilter, 12);
  return `${prefix}_${year}_${qPart}`;
}

export function extractHtmlTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!match) return null;
  const decoded = match[1]
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();
  return decoded || null;
}

/**
 * Temporarily swaps the parent window's `document.title` to the custom filename
 * right before triggering print so Chrome's Save-as-PDF dialog uses the custom name
 * instead of the portal title, then restores it on `afterprint` (with a safe fallback).
 */
export function printWindowWithCustomTitle(
  targetWin: Window | null | undefined,
  customFilename: string | null | undefined,
  onAfterPrint?: () => void
): void {
  if (!targetWin) {
    onAfterPrint?.();
    return;
  }

  const prevTitle = document.title;
  const cleanTitle = String(customFilename ?? '')
    .trim()
    .replace(/\.pdf$/i, '');

  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    document.title = prevTitle;
    window.removeEventListener('afterprint', restore);
    try {
      targetWin.removeEventListener('afterprint', restore);
    } catch {
      // Cross-frame guard
    }
    onAfterPrint?.();
  };

  if (cleanTitle) {
    document.title = cleanTitle;
  }

  window.addEventListener('afterprint', restore, { once: true });
  try {
    targetWin.addEventListener('afterprint', restore, { once: true });
  } catch {
    // Ignore cross-frame listener errors
  }

  try {
    targetWin.focus();
    targetWin.print();
  } finally {
    // Fallback restore in case afterprint does not fire
    window.setTimeout(restore, 2000);
  }
}
