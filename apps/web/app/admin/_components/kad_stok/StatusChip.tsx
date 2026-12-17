import { getStockStatus, StockItemSummary } from '../../_lib/stockRegisterHelpers';

export function StatusChip({
  item,
}: {
  item: Pick<StockItemSummary, 'baki_semasa' | 'paras_min' | 'paras_menokok'>;
}) {
  const status = getStockStatus(item);
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-bold tracking-wide ${status.badgeClass}`}
    >
      <span aria-hidden="true" className={`h-1.5 w-1.5 rounded-full ${status.dotClass}`} />
      <span>{status.label}</span>
    </span>
  );
}