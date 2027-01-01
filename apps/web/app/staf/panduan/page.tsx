'use client';

// 1:1 mirror of the Panduan Pengguna screen inside apps/mobile/screens/MainLayout.tsx
export default function StaffPanduanPage() {
  return (
    <div className="p-5 pb-16 animate-[staf-fade-in_220ms_ease-out]">
      <div className="rounded-[24px] bg-white p-[22px] shadow-[0_4px_8px_rgba(0,0,0,0.05)]">
        <h2 className="text-[20px] font-black text-[#1f2937]">Panduan Ringkas Sistem Stor MDR</h2>
        <p className="mt-1 mb-[18px] text-[13px] font-bold text-[#5138a1]">
          Tatacara permohonan &amp; pengesahan stok (KEW.PS-8)
        </p>

        <div className="mb-3 rounded-[14px] border border-[#e5e7eb] bg-[#f9fafb] p-3.5">
          <h3 className="mb-1 text-[14px] font-extrabold text-[#1f2937]">1. Pilih Barangan dari Katalog</h3>
          <p className="text-[13px] leading-[19px] text-[#4b5563]">
            Buka menu &ldquo;Kategori Katalog&rdquo;, cari item mengikut nama atau No. Kod, masukkan kuantiti serta ruangan Catatan (KEW.PS-8) jika perlu, dan tambah ke troli.
          </p>
        </div>

        <div className="mb-3 rounded-[14px] border border-[#e5e7eb] bg-[#f9fafb] p-3.5">
          <h3 className="mb-1 text-[14px] font-extrabold text-[#1f2937]">2. Hantar Permohonan Stok</h3>
          <p className="text-[13px] leading-[19px] text-[#4b5563]">
            Tekan ikon troli di penjuru kanan atas, semak senarai serta catatan setiap item, kemudian tekan &ldquo;Hantar Permohonan&rdquo;. Permohonan anda akan dihantar kepada Pegawai Stor untuk semakan dan kelulusan.
          </p>
        </div>

        <div className="mb-3 rounded-[14px] border border-[#e5e7eb] bg-[#f9fafb] p-3.5">
          <h3 className="mb-1 text-[14px] font-extrabold text-[#1f2937]">3. Pengesahan Penerimaan Barangan</h3>
          <p className="text-[13px] leading-[19px] text-[#4b5563]">
            Setelah permohonan bertukar status kepada &ldquo;Diluluskan · Sedia Diambil&rdquo;, ambil barangan di Stor Pusat dan tekan &ldquo;Sahkan Penerimaan&rdquo;. Jika kuantiti fizikal kurang daripada diluluskan, laraskan kuantiti diterima dan isi ruangan Catatan perbezaan.
          </p>
        </div>

        <div className="rounded-[14px] border border-[#e5e7eb] bg-[#f9fafb] p-3.5">
          <h3 className="mb-1 text-[14px] font-extrabold text-[#1f2937]">4. Lupa Kata Laluan</h3>
          <p className="text-[13px] leading-[19px] text-[#4b5563]">
            Di skrin Log Masuk, tekan &ldquo;Lupa Kata Laluan?&rdquo; dan masukkan e-mel berdaftar. Klik pautan pemulihan dalam e-mel atau masukkan kod OTP pemulihan terus di aplikasi untuk menetapkan kata laluan baharu.
          </p>
        </div>
      </div>
    </div>
  );
}
