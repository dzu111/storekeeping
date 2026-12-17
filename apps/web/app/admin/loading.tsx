export default function AdminLoading() {
  return (
    <div className="flex min-h-screen bg-[#f5f3ff] text-slate-800">
      <aside className="flex w-72 flex-col justify-between bg-[#5138a1] p-6 text-white shadow-xl">
        <div>
          <div className="border-b border-[#e9d5ff]/25 pb-5">
            <div className="h-3 w-32 animate-pulse rounded bg-[#6d55b8]/40" />
            <div className="mt-2 h-6 w-44 animate-pulse rounded bg-white/20" />
            <div className="mt-1.5 h-3 w-28 animate-pulse rounded bg-[#e9d5ff]/30" />
          </div>
          <div className="mt-6 space-y-2.5">
            {Array.from({ length: 8 }).map((_, idx) => (
              <div key={idx} className="h-11 w-full animate-pulse rounded-2xl bg-white/10" />
            ))}
          </div>
        </div>
        <div className="border-t border-[#e9d5ff]/25 pt-5">
          <div className="mb-4 h-14 w-full animate-pulse rounded-2xl bg-[#6d55b8]/25" />
          <div className="h-10 w-full animate-pulse rounded-2xl bg-rose-600/60" />
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto p-8">
        <div className="mx-auto max-w-6xl space-y-6">
          <div className="flex items-center justify-between">
            <div className="space-y-2">
              <div className="h-7 w-72 animate-pulse rounded-xl bg-[#5138a1]/15" />
              <div className="h-3.5 w-96 animate-pulse rounded bg-slate-300/70" />
            </div>
            <div className="h-8 w-36 animate-pulse rounded-full bg-white" />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="h-32 animate-pulse rounded-3xl border border-[#e9d5ff]/70 bg-white p-5 shadow-sm"
              />
            ))}
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="h-24 animate-pulse rounded-3xl border border-[#6d55b8]/30 bg-white/80 p-6 shadow-sm"
              />
            ))}
          </div>

          <div className="h-64 animate-pulse rounded-3xl border border-[#e9d5ff]/70 bg-white p-6 shadow-sm" />
        </div>
      </main>
    </div>
  );
}
