export default function StaffLoading() {
  return (
    <div className="flex min-h-screen w-full flex-col items-center justify-center gap-4 bg-[#f4effc] p-6">
      <div className="h-14 w-14 animate-spin rounded-full border-[6px] border-[#5138a1]/25 border-t-[#5138a1]" />
      <p className="text-xl font-bold text-slate-800">Sedang memuatkan...</p>
    </div>
  );
}
