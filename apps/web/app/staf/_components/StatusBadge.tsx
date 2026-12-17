import { STATUS_STYLE, STATUS_TEXT } from '../_lib/staff';

export default function StatusBadge({ status, large = false }: { status: string; large?: boolean }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border-2 font-extrabold ${large ? 'px-4 py-1.5 text-base' : 'px-3 py-1 text-sm'} ${
        STATUS_STYLE[status] ?? STATUS_STYLE.Pending
      }`}
    >
      {STATUS_TEXT[status] ?? status}
    </span>
  );
}
