export const ITEM_IMAGE_BASE_URL = 'https://mdr-stor-sistem.vercel.app';
export const ITEM_IMAGES_STORAGE_BUCKET = 'item-images';

/**
 * Resolves an item's `image_url` for either web (relative `/images/items/...`)
 * or mobile (prefixed with the deployed web origin). Full `http://` or `https://`
 * URLs (such as Supabase Storage public URLs) are returned untouched.
 */
export function resolveItemImageUrl(
  url: string | null | undefined,
  isMobile = false
): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }

  if (trimmed.startsWith('/')) {
    return isMobile ? `${ITEM_IMAGE_BASE_URL}${trimmed}` : trimmed;
  }

  return trimmed;
}

/**
 * Returns true when the URL points to one of our bundled illustrative
 * category thumbnails under `/images/items/`.
 */
export function isPlaceholderItemImage(url: string | null | undefined): boolean {
  if (!url) return false;
  const trimmed = url.trim().toLowerCase();
  return trimmed.startsWith('/images/items/') || trimmed.includes('/images/items/');
}

const COLOR_RULES: ReadonlyArray<{ pattern: RegExp; hex: string }> = [
  { pattern: /\b(merah\s+jambu|pink)\b/i, hex: '#f472b6' },
  { pattern: /\bmagenta\b/i, hex: '#db2777' },
  { pattern: /\bcybergreen\b/i, hex: '#22c55e' },
  { pattern: /\b(hijau|green)\b/i, hex: '#16a34a' },
  { pattern: /\bcyan\b/i, hex: '#06b6d4' },
  { pattern: /\b(biru|blue)\b/i, hex: '#2563eb' },
  { pattern: /\b(emas|gold)\b/i, hex: '#eab308' },
  { pattern: /\blemon\b/i, hex: '#fde047' },
  { pattern: /\b(kuning|yellow)\b/i, hex: '#f59e0b' },
  { pattern: /\bpeach\b/i, hex: '#fdba74' },
  { pattern: /\b(oren|orange)\b/i, hex: '#f97316' },
  { pattern: /\b(merah|red)\b/i, hex: '#ef4444' },
  { pattern: /\b(ungu|purple)\b/i, hex: '#9333ea' },
  { pattern: /\b(hitam|black)\b/i, hex: '#1f2937' },
  { pattern: /\b(kelabu|grey|gray)\b/i, hex: '#9ca3af' },
  { pattern: /\b(putih|white)\b/i, hex: '#ffffff' },
];

/**
 * Returns a subtle hex swatch when the item name clearly specifies a colour
 * variant (e.g. "A4 Warna Cybergreen", "Pen Biru", "Stamp Pad Merah").
 */
export function getItemColorHint(itemName: string | null | undefined): string | null {
  if (!itemName) return null;
  for (const rule of COLOR_RULES) {
    if (rule.pattern.test(itemName)) {
      return rule.hex;
    }
  }
  return null;
}

/**
 * Extracts the storage object path inside `item-images` if `url` is a public
 * Supabase Storage URL for that bucket; returns null for static `/images/items/`
 * paths or external URLs so cleanup never touches static assets.
 */
export function extractItemImagesStoragePath(url: string | null | undefined): string | null {
  if (!url) return null;
  const marker = `/storage/v1/object/public/${ITEM_IMAGES_STORAGE_BUCKET}/`;
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  const rawPath = url.slice(idx + marker.length).split('?')[0];
  if (!rawPath) return null;
  try {
    return decodeURIComponent(rawPath);
  } catch {
    return rawPath;
  }
}
