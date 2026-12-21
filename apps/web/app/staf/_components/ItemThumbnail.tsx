'use client';

import { useState } from 'react';
import {
  getItemColorHint,
  isPlaceholderItemImage,
  resolveItemImageUrl,
} from '../../../lib/itemImages';
import Icon from './Icon';

type ItemThumbnailProps = {
  imageUrl?: string | null;
  itemName: string;
  variant: 'card' | 'list';
  outOfStock?: boolean;
  showTrendingBadge?: boolean;
  onPress?: () => void;
};

export default function ItemThumbnail({
  imageUrl,
  itemName,
  variant,
  outOfStock = false,
  showTrendingBadge = false,
  onPress,
}: ItemThumbnailProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const resolvedUrl = resolveItemImageUrl(imageUrl, false);
  const showImage = Boolean(resolvedUrl) && failedUrl !== resolvedUrl;

  const isPlaceholder = isPlaceholderItemImage(imageUrl);
  const colorHint = isPlaceholder ? getItemColorHint(itemName) : null;
  const isWhiteSwatch = colorHint?.toLowerCase() === '#ffffff';

  const frameClass =
    variant === 'card'
      ? 'relative mb-2.5 flex h-[92px] w-full items-center justify-center overflow-hidden rounded-[14px] border border-[#ede9fe]/80 bg-[#f6f4fb] p-2 transition hover:border-[#d8b4fe] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5138a1]'
      : 'relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-[14px] border border-[#ede9fe] bg-[#f6f4fb] p-1.5 transition hover:border-[#d8b4fe] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5138a1]';

  const content = (
    <>
      {showImage && resolvedUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={resolvedUrl}
          alt={itemName}
          loading="lazy"
          decoding="async"
          onError={() => setFailedUrl(resolvedUrl)}
          className={`h-full w-full object-contain ${outOfStock ? 'opacity-65 grayscale-[20%]' : ''}`}
        />
      ) : (
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#ede9fe]/70 text-[#7c65c9]">
          <Icon name="package" className={variant === 'card' ? 'h-5 w-5' : 'h-[18px] w-[18px]'} />
        </span>
      )}

      {/* Soft-peach trending arrow badge floating top-left on Utama carousel cards */}
      {variant === 'card' && showTrendingBadge && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute left-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full shadow-xs ${
            outOfStock ? 'bg-[#f3f4f6] text-[#9ca3af]' : 'bg-[#fef2f2] text-[#ef4444]'
          }`}
        >
          <Icon name={outOfStock ? 'slash' : 'trendingUp'} className="h-3.5 w-3.5" />
        </span>
      )}

      {/* Out-of-stock pill top-right on Utama carousel cards */}
      {variant === 'card' && outOfStock && (
        <span className="pointer-events-none absolute right-1.5 top-1.5 rounded-[7px] border border-[#fecaca] bg-[#fef2f2]/95 px-1.5 py-0.5 text-[9px] font-extrabold text-[#dc2626]">
          Habis Stok
        </span>
      )}

      {/* Subtle color swatch dot for placeholder images on color-named items */}
      {colorHint && (
        <span
          aria-hidden="true"
          style={{ backgroundColor: colorHint }}
          className={`pointer-events-none absolute bottom-1.5 right-1.5 h-3 w-3 rounded-full shadow-xs ring-2 ring-white ${
            isWhiteSwatch ? 'border border-[#cbd5e1]' : ''
          }`}
        />
      )}
    </>
  );

  if (onPress) {
    return (
      <button
        type="button"
        onClick={onPress}
        aria-label={`Lihat gambar ${itemName}`}
        className={`${frameClass} cursor-pointer`}
      >
        {content}
      </button>
    );
  }

  return <div className={frameClass}>{content}</div>;
}
