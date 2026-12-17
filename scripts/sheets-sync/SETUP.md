# Panduan Pemasangan — Google Sheets Mirror (Lejar Induk Stor MDR)

Skrip ini menyinkronkan data **satu-hala (baca-sahaja)** daripada Supabase (`sheets-ledger-export`) ke Google Sheets dalam susun atur KEW.PS-3 yang biasa digunakan oleh staf Jabatan Perbendaharaan MDR.

## Langkah 1: Tetapkan Secret di Supabase Edge Function
1. Jana satu kata laluan rawak yang kuat (contoh: 32+ aksara) untuk `SHEETS_SYNC_SECRET`.
2. Di Supabase Dashboard -> **Edge Functions** -> **Secrets**, tambah:
   - `SHEETS_SYNC_SECRET` = `<rahsia-rawak-anda>`
3. Endpoint rasmi yang telah di-deploy:
   `https://nejqmpsykyrknqnxfrzw.supabase.co/functions/v1/sheets-ledger-export`

## Langkah 2: Cipta Google Spreadsheet & Tampal Apps Script
1. Cipta Google Spreadsheet baharu bertajuk **`Lejar Induk Stor MDR — KEW.PS-3`**.
2. Pergi ke **Extensions** -> **Apps Script**.
3. Padam kod lalai dalam `Code.gs`, kemudian tampal keseluruhan kandungan `scripts/sheets-sync/Code.gs` dan tekan **Save**.
4. Di menu kiri Apps Script, buka **Project Settings** -> **Script Properties** -> **Add script property**:
   - `SUPABASE_SYNC_URL` = `https://nejqmpsykyrknqnxfrzw.supabase.co/functions/v1/sheets-ledger-export`
   - `SHEETS_SYNC_SECRET` = `<rahsia-rawak-yang-sama>`

## Langkah 3: Jalankan Sinkronisasi Pertama & Kunci Baca-Sahaja
1. Muat semula tab Google Sheets anda; menu baharu **`Stor MDR`** akan muncul di bar atas.
2. Klik **`Stor MDR` -> `Muat Semula Lejar Sekarang`** (benarkan kebenaran Google pada kali pertama).
3. Klik **`Stor MDR` -> `Pasang Trigger Automatik (Setiap Jam)`** supaya lejar dikemaskini secara automatik setiap jam.
4. Klik **`Stor MDR` -> `Kunci Tab Baca-Sahaja`** dan kongsi Google Sheet kepada staf dengan akses **Viewer** (atau hanya beri kebenaran memilih `No. Kod` di `PAPAN_KAD_KEWPS3`).

## Langkah 4: Sambungkan Pautan di Portal Admin (`apps/web`)
Tambah URL Google Sheet (dan URL embed Google Data Studio) ke dalam `apps/web/.env.local`:
```env
NEXT_PUBLIC_DATA_STUDIO_EMBED_URL="https://lookerstudio.google.com/embed/reporting/..."
NEXT_PUBLIC_LEJAR_SHEETS_URL="https://docs.google.com/spreadsheets/d/..."
```
