import { useId } from 'react';
import { computeSparklineGeometry } from '../../_lib/stockRegisterHelpers';

export function Sparkline({
  values,
  color = '#5138a1',
}: {
  values: number[];
  color?: string;
}) {
  const gradId = useId();
  const geom = computeSparklineGeometry(values, 100, 26, 2);
  if (!geom) return null;

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 100 26"
      preserveAspectRatio="none"
      className="block h-6 w-full overflow-visible"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.18" />
          <stop offset="100%" stopColor={color} stopOpacity="0.01" />
        </linearGradient>
      </defs>
      <polygon points={geom.areaPoints} fill={`url(#${gradId})`} />
      <polyline
        points={geom.points}
        fill="none"
        stroke={color}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}