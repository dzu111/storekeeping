-- Additive, non-destructive migration for item thumbnails & Admin photo upload.
-- 1. Ensure public.items.image_url exists.
ALTER TABLE public.items
  ADD COLUMN IF NOT EXISTS image_url text;

-- 2. Create public-read, Admin-write Storage bucket for real item photos.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'item-images',
  'item-images',
  true,
  2097152,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO NOTHING;

-- 3. Idempotent RLS policies on storage.objects scoped strictly to item-images.
DROP POLICY IF EXISTS "Public read item-images" ON storage.objects;
CREATE POLICY "Public read item-images"
  ON storage.objects
  FOR SELECT
  TO public
  USING (bucket_id = 'item-images');

DROP POLICY IF EXISTS "Admin insert item-images" ON storage.objects;
CREATE POLICY "Admin insert item-images"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'item-images' AND public.is_admin());

DROP POLICY IF EXISTS "Admin update item-images" ON storage.objects;
CREATE POLICY "Admin update item-images"
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (bucket_id = 'item-images' AND public.is_admin())
  WITH CHECK (bucket_id = 'item-images' AND public.is_admin());

DROP POLICY IF EXISTS "Admin delete item-images" ON storage.objects;
CREATE POLICY "Admin delete item-images"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (bucket_id = 'item-images' AND public.is_admin());

-- 4. Seed bundled illustrative thumbnails for items where image_url IS NULL
--    (never overwrites real photos already uploaded by Admin).
UPDATE public.items
SET image_url = CASE
  WHEN item_code IN ('A2-1', 'A2-3', 'T-16', 'T-17', 'A1-41', 'A1-52', 'A1-20', 'T-12')
    THEN '/images/items/kertas-a4-putih.png'
  WHEN item_code IN ('A2-2', 'A5-01', 'A5-02', 'A5-03', 'A5-04', 'A5-05', 'A5-06', 'A5-07', 'A5-08', 'A5-09', 'A5-10', 'A5-11')
    THEN '/images/items/kertas-warna.png'
  WHEN item_code IN ('A2-46', 'A2-47')
    THEN '/images/items/gulungan-kertas.png'
  WHEN item_code IN ('T-13', 'T-18', 'T-19', 'T-20', 'T-21', 'T-22', 'T-23', 'T-24')
    THEN '/images/items/sampul-surat.png'
  WHEN item_code IN ('A1-32', 'A1-33', 'A2-56', 'A1-3', 'A1-4')
    THEN '/images/items/pensil-pemadam.png'
  WHEN item_code IN ('A1-1', 'A1-46', 'A1-47', 'A1-48', 'A1-50', 'A1-51', 'A2-42')
    THEN '/images/items/stapler-pelubang.png'
  WHEN item_code IN ('A1-34', 'A1-36', 'A1-37', 'A1-38', 'A1-39', 'A1-43', 'A1-44', 'A2-36', 'A2-40', 'A2-55', 'A2-6', 'A2-7')
    THEN '/images/items/klip-pengepit.png'
  WHEN item_code IN ('A1-6', 'A2-10', 'A2-11', 'A2-12', 'A2-13', 'A2-14', 'A2-16', 'A2-17', 'A2-35', 'A2-9', 'A2-37', 'A2-38', 'A2-39')
    THEN '/images/items/gam-pita-pelekat.png'
  WHEN item_code IN ('A1-40', 'A1-49', 'A2-25', 'A2-26', 'A2-27', 'A2-28', 'A2-29', 'A2-30', 'A2-31', 'A2-31(S)')
    THEN '/images/items/cop-stamp-pad.png'
  WHEN item_code IN ('A1-21', 'A1-25', 'A1-26', 'A1-27', 'A1-28', 'A1-30', 'A1-31', 'A2-41', 'A2-43', 'A2-44')
    THEN '/images/items/peralatan-pejabat.png'
  WHEN item_code IN ('A2-49', 'A2-52')
    THEN '/images/items/bateri.png'
  WHEN item_code IN ('T-10', 'T-14', 'T-15')
    THEN '/images/items/beg-kertas-woven.png'
  WHEN item_code IN ('A4-03', 'A4-04', 'A4-05', 'A4-06', 'A4-07', 'A4-08', 'A4-10', 'T-09')
    THEN '/images/items/buku-rekod.png'
  WHEN item_code IN ('A1-24', 'A4-13', 'A4-14', 'A4-16', 'A4-17', 'A4-18', 'A4-19', 'T-08', 'T-11')
    THEN '/images/items/cenderahati-bendera.png'
  ELSE image_url
END
WHERE image_url IS NULL
  AND item_code IN (
    'A2-1', 'A2-3', 'T-16', 'T-17', 'A1-41', 'A1-52', 'A1-20', 'T-12',
    'A2-2', 'A5-01', 'A5-02', 'A5-03', 'A5-04', 'A5-05', 'A5-06', 'A5-07', 'A5-08', 'A5-09', 'A5-10', 'A5-11',
    'A2-46', 'A2-47',
    'T-13', 'T-18', 'T-19', 'T-20', 'T-21', 'T-22', 'T-23', 'T-24',
    'A1-32', 'A1-33', 'A2-56', 'A1-3', 'A1-4',
    'A1-1', 'A1-46', 'A1-47', 'A1-48', 'A1-50', 'A1-51', 'A2-42',
    'A1-34', 'A1-36', 'A1-37', 'A1-38', 'A1-39', 'A1-43', 'A1-44', 'A2-36', 'A2-40', 'A2-55', 'A2-6', 'A2-7',
    'A1-6', 'A2-10', 'A2-11', 'A2-12', 'A2-13', 'A2-14', 'A2-16', 'A2-17', 'A2-35', 'A2-9', 'A2-37', 'A2-38', 'A2-39',
    'A1-40', 'A1-49', 'A2-25', 'A2-26', 'A2-27', 'A2-28', 'A2-29', 'A2-30', 'A2-31', 'A2-31(S)',
    'A1-21', 'A1-25', 'A1-26', 'A1-27', 'A1-28', 'A1-30', 'A1-31', 'A2-41', 'A2-43', 'A2-44',
    'A2-49', 'A2-52',
    'T-10', 'T-14', 'T-15',
    'A4-03', 'A4-04', 'A4-05', 'A4-06', 'A4-07', 'A4-08', 'A4-10', 'T-09',
    'A1-24', 'A4-13', 'A4-14', 'A4-16', 'A4-17', 'A4-18', 'A4-19', 'T-08', 'T-11'
  );
