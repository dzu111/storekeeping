export type StockItemSummary = {
  id: number;
  no_kod: string;
  perihal_stok: string;
  almari: string;
  kategori: string;
  unit: string;
  harga_seunit: number;
  baki_semasa: number;
  nilai_stok: number;
  paras_min: number;
  paras_menokok: number;
  paras_maks: number;
  quarter_closes: number[];
  has_year_data: boolean;
};

export type StockStatusResult = {
  label: 'Tiada Stok' | 'Kritikal' | 'Rendah' | 'Sihat';
  badgeClass: string;
  dotClass: string;
  strokeColor: string;
};

/**
 * Pure helper to derive stock status per §7 contract.
 */
export function getStockStatus(item: Pick<StockItemSummary, 'baki_semasa' | 'paras_min' | 'paras_menokok'>): StockStatusResult {
  const baki = Number(item.baki_semasa ?? 0);
  const min = Number(item.paras_min ?? 0);
  const menokok = Number(item.paras_menokok ?? 0);

  if (baki <= 0) {
    return {
      label: 'Tiada Stok',
      badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
      dotClass: 'bg-slate-400',
      strokeColor: '#64748b',
    };
  }
  if (baki <= min) {
    return {
      label: 'Kritikal',
      badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
      dotClass: 'bg-rose-600',
      strokeColor: '#e11d48',
    };
  }
  if (baki <= menokok) {
    return {
      label: 'Rendah',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      dotClass: 'bg-amber-500',
      strokeColor: '#d97706',
    };
  }
  return {
    label: 'Sihat',
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dotClass: 'bg-emerald-600',
    strokeColor: '#059669',
  };
}

export function formatInt(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  return new Intl.NumberFormat('en-MY', { maximumFractionDigits: 0 }).format(Math.round(Number(value)));
}

export function formatCurrencyRM(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—';
  return (
    'RM ' +
    new Intl.NumberFormat('en-MY', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(Number(value))
  );
}

/**
 * Natural sort for Almari labels (e.g., "ALMARI 1", "ALMARI 2", "ALMARI 10").
 */
export function sortAlmariNaturally(list: string[]): string[] {
  return [...list].sort((a, b) => a.localeCompare(b, 'ms', { numeric: true, sensitivity: 'base' }));
}

/**
 * Computes SVG polyline & polygon coordinates for up to 8 quarterly closing balances.
 */
export function computeSparklineGeometry(
  values: number[],
  width = 100,
  height = 26,
  pad = 2
): { points: string; areaPoints: string } | null {
  if (!Array.isArray(values) || values.length < 2) return null;
  const clean = values.map((v) => (Number.isFinite(Number(v)) ? Number(v) : 0));
  const min = Math.min(...clean);
  const max = Math.max(...clean);
  const span = max - min || 1;

  const coords = clean.map((v, i) => {
    const x = pad + (i / (clean.length - 1)) * (width - pad * 2);
    const y = height - pad - ((v - min) / span) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const points = coords.join(' ');
  const areaPoints = `${pad},${height - pad} ${points} ${width - pad},${height - pad}`;
  return { points, areaPoints };
}