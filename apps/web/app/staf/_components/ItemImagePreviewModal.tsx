'use client';

import { useEffect, useRef, useState } from 'react';
import {
  getItemColorHint,
  isPlaceholderItemImage,
  resolveItemImageUrl,
} from '../../../lib/itemImages';
import type { CatalogItem } from '../_lib/staff';
import Icon from './Icon';

type ItemImagePreviewModalProps = {
  item: CatalogItem | null;
  onClose: () => void;
  onRequest: (item: CatalogItem) => void;
};

export default function ItemImagePreviewModal({
  item,
  onClose,
  onRequest,
}: ItemImagePreviewModalProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (item) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }
  }, [item]);

  // Fallback for browsers without native `closedby="any"` support (e.g. Safari)
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleNativeClose = () => {
      onClose();
    };

    const handleClick = (event: MouseEvent) => {
      if ('closedBy' in HTMLDialogElement.prototype) return;
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      const inside =
        rect.top <= event.clientY &&
        event.clientY <= rect.top + rect.height &&
        rect.left <= event.clientX &&
        event.clientX <= rect.left + rect.width;
      if (!inside) {
        dialog.close();
      }
    };

    dialog.addEventListener('close', handleNativeClose);
    dialog.addEventListener('click', handleClick);
    return () => {
      dialog.removeEventListener('close', handleNativeClose);
      dialog.removeEventListener('click', handleClick);
    };
  }, [onClose]);

  const resolvedUrl = resolveItemImageUrl(item?.image_url, false);
  const showImage = Boolean(resolvedUrl) && failedUrl !== resolvedUrl;
  const isPlaceholder = isPlaceholderItemImage(item?.image_url);
  const colorHint = isPlaceholder ? getItemColorHint(item?.name) : null;
  const isWhiteSwatch = colorHint?.toLowerCase() === '#ffffff';
  const outOfStock = (item?.current_stock ?? 0) <= 0;

  return (
    <dialog
      ref={dialogRef}
      {...({ closedby: 'any' } as Record<string, string>)}
      aria-labelledby="item-preview-title"
      className="staf-preview-dialog m-auto w-[calc(100%-2rem)] max-w-sm rounded-[24px] border border-[#ede9fe] bg-white p-0 text-[#1f2937] shadow-2xl"
    >
      {item && (
        <div className="p-5 animate-[staf-modal-in_180ms_ease-out]">
          <div className="mb-3 flex items-center justify-between gap-2">
            <span className="rounded-lg bg-[#f5f3ff] px-2.5 py-1 text-[11px] font-bold text-[#6d55b8]">
              {item.item_code || 'Katalog Stor'}
            </span>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup pratonton gambar"
              className="rounded-lg p-1.5 text-[#6b7280] transition hover:bg-[#f3f4f6] hover:text-[#1f2937]"
            >
              <Icon name="x" className="h-5 w-5" />
            </button>
          </div>

          <div className="relative mx-auto flex aspect-square w-full max-w-[280px] items-center justify-center overflow-hidden rounded-[20px] border border-[#ede9fe] bg-[#f6f4fb] p-4">
            {showImage && resolvedUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={resolvedUrl}
                alt={item.name}
                onError={() => setFailedUrl(resolvedUrl)}
                className="h-full w-full object-contain"
              />
            ) : (
              <span className="flex h-16 w-16 items-center justify-center rounded-full bg-[#ede9fe] text-[#6d55b8]">
                <Icon name="package" className="h-8 w-8" />
              </span>
            )}

            {isPlaceholder && (
              <span className="absolute bottom-2.5 left-2.5 rounded-full border border-[#e5e7eb] bg-white/90 px-2.5 py-0.5 text-[11px] font-semibold text-[#6b7280] backdrop-blur-xs">
                Imej Ilustrasi
              </span>
            )}

            {colorHint && (
              <span
                aria-hidden="true"
                style={{ backgroundColor: colorHint }}
                className={`absolute bottom-2.5 right-2.5 h-4 w-4 rounded-full shadow-xs ring-2 ring-white ${
                  isWhiteSwatch ? 'border border-[#cbd5e1]' : ''
                }`}
              />
            )}
          </div>

          <div className="mt-4 text-center">
            <h2
              id="item-preview-title"
              className="text-[17px] font-extrabold leading-snug text-[#1f2937]"
            >
              {item.name}
            </h2>
            <p
              className={`mt-1.5 text-[14px] font-bold ${
                outOfStock ? 'text-[#dc2626]' : 'text-[#5138a1]'
              }`}
            >
              {outOfStock
                ? 'Habis Stok (Baki: 0)'
                : `Baki: ${item.current_stock} ${item.unit || ''}`}
            </p>
          </div>

          <div className="mt-5 flex gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-[12px] bg-[#f3f4f6] py-2.5 text-[14px] font-bold text-[#4b5563] transition hover:bg-[#e5e7eb]"
            >
              Tutup
            </button>
            <button
              type="button"
              disabled={outOfStock}
              onClick={() => {
                const target = item;
                onClose();
                onRequest(target);
              }}
              className={`flex-1 rounded-[12px] py-2.5 text-[14px] font-bold transition ${
                outOfStock
                  ? 'cursor-not-allowed bg-[#e5e7eb] text-[#9ca3af]'
                  : 'bg-[#5138a1] text-white hover:bg-[#432b85] active:scale-[0.98]'
              }`}
            >
              Mohon
            </button>
          </div>
        </div>
      )}
    </dialog>
  );
}
