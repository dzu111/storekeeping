import {
  formatCurrencyRM,
  formatInt,
  getStockStatus,
  StockItemSummary,
} from '../../_lib/stockRegisterHelpers';
import { Sparkline } from './Sparkline';
import { StatusChip } from './StatusChip';

export function ItemCard({
  item,
  onSelect,
}: {
  item: StockItemSummary;
  onSelect: (item: StockItemSummary) => void;
}) {
  const status = getStockStatus(item);
  const accessibleName = `Buka kad stok ${item.no_kod}, ${item.perihal_stok}`;

  return (
    <button
      type="button"
      onClick={() => onSelect(item)}
      aria-label={accessibleName}
      style={{ contentVisibility: 'auto', containIntrinsicSize: '214px' }}
      className="group flex h-full w-full cursor-pointer flex-col justify-between rounded-2xl border border-[#e9d5ff] bg-white p-4 text-left shadow-sm transition duration-150 ease-out hover:-translate-y-0.5 hover:border-[#6d55b8] hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5138a1] focus-visible:ring-offset-2 motion-reduce:transition-none motion-reduce:hover:translate-y-0"
    >
      <div>
        <div className="mb-2.5 flex items-center justify-between gap-2">
          <span className="rounded-md bg-[#f5f3ff] px-2 py-0.5 font-mono text-xs font-extrabold tracking-wide text-[#5138a1] tabular-nums">
            {item.no_kod || '—'}
          </span>
          <StatusChip item={item} />
        </div>

        <h3 className="line-clamp-2 min-h-[2.5rem] text-sm font-semibold leading-snug text-[#5138a1] group-hover:text-[#432b85]">
          {item.perihal_stok || '—'}
        </h3>

        <p className="mt-1 truncate text-xs text-slate-500">
          {item.almari || '—'} · {item.kategori || '—'}
        </p>
      </div>

      <div className="mt-3.5">
        <div className="mb-2.5 grid grid-cols-2 gap-3 border-t border-[#f5f3ff] pt-2.5">
          <div>
            <div className="text-base font-extrabold leading-tight text-[#5138a1] tabular-nums">
              {formatInt(item.baki_semasa)}{' '}
              <span className="text-[11px] font-semibold uppercase text-slate-500">
                {item.unit || ''}
              </span>
            </div>
            <div className="mt-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Baki
            </div>
          </div>

          <div>
            <div className="text-base font-extrabold leading-tight text-[#5138a1] tabular-nums">
              {formatCurrencyRM(item.nilai_stok)}
            </div>
            <div className="mt-0.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Nilai
            </div>
          </div>
        </div>

        <div className="h-6">
          <Sparkline values={item.quarter_closes} color={status.strokeColor} />
        </div>
      </div>
    </button>
  );
}

export function ItemCardSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex h-[214px] w-full animate-pulse flex-col justify-between rounded-2xl border border-[#ede9fe] bg-white p-4"
    >
      <div>
        <div className="mb-2.5 flex items-center justify-between">
          <div className="h-5 w-14 rounded-md bg-[#f5f3ff]" />
          <div className="h-5 w-16 rounded-full bg-[#f5f3ff]" />
        </div>
        <div className="h-4 w-4/5 rounded bg-[#f5f3ff]" />
        <div className="mt-1.5 h-4 w-3/5 rounded bg-[#f5f3ff]" />
        <div className="mt-2 h-3 w-2/5 rounded bg-[#f5f3ff]/80" />
      </div>

      <div>
        <div className="mb-2.5 grid grid-cols-2 gap-3 border-t border-[#f5f3ff] pt-2.5">
          <div>
            <div className="h-5 w-20 rounded bg-[#f5f3ff]" />
            <div className="mt-1 h-2.5 w-8 rounded bg-[#f5f3ff]/70" />
          </div>
          <div>
            <div className="h-5 w-24 rounded bg-[#f5f3ff]" />
            <div className="mt-1 h-2.5 w-8 rounded bg-[#f5f3ff]/70" />
          </div>
        </div>
        <div className="h-6 w-full rounded bg-[#f5f3ff]/60" />
      </div>
    </div>
  );
}