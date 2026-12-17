'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '../../../lib/supabase/client';
import { formatDateTime } from '../_lib/staff';
import Icon from './Icon';

type Notif = {
  id: number;
  request_id: number | null;
  type: string | null;
  title: string | null;
  message: string | null;
  created_at: string;
};

// Users may only SELECT their own rows (policy "User read own notifications") and have no
// UPDATE policy, so "read" state is kept locally as a last-seen timestamp per browser.
export default function NotificationBell({ userId }: { userId: string }) {
  const router = useRouter();
  const [items, setItems] = useState<Notif[]>([]);
  const [open, setOpen] = useState(false);
  const [lastSeen, setLastSeen] = useState<number>(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const seenKey = `mdr_staf_notif_seen_${userId}`;

  const load = useCallback(async () => {
    const supabase = createClient();
    const { data } = await supabase
      .from('notifications')
      .select('id, request_id, type, title, message, created_at')
      .eq('recipient_user_id', userId) // explicit: officers/admins can read role-wide notifications too
      .order('created_at', { ascending: false })
      .limit(20);
    setItems((data as Notif[]) ?? []);
  }, [userId]);

  useEffect(() => {
    setLastSeen(Number(localStorage.getItem(seenKey) ?? 0));
    load();

    const supabase = createClient();
    const channel = supabase
      .channel(`staf-notif-${userId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'notifications', filter: `recipient_user_id=eq.${userId}` },
        (payload) => {
          setItems((prev) => [payload.new as Notif, ...prev].slice(0, 20));
          router.refresh();
        }
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [load, seenKey, userId, router]);

  // Close on outside click / Escape
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const unread = items.filter((n) => new Date(n.created_at).getTime() > lastSeen).length;

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) {
      const now = Date.now();
      localStorage.setItem(seenKey, String(now));
      // keep highlight for this opening; badge clears
      setTimeout(() => setLastSeen(now), 4000);
    }
  };

  const go = (n: Notif) => {
    setOpen(false);
    router.push(n.request_id ? `/staf/permohonan#permohonan-${n.request_id}` : '/staf/permohonan');
  };

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        onClick={toggle}
        aria-label={`Notifikasi${unread ? ` (${unread} baharu)` : ''}`}
        aria-expanded={open}
        className="relative flex h-12 w-12 items-center justify-center rounded-2xl border-2 border-slate-200 bg-white text-slate-800 hover:border-[#5138a1] hover:text-[#5138a1]"
      >
        <Icon name="bell" className="h-6 w-6" />
        {unread > 0 && (
          <span className="absolute -right-1.5 -top-1.5 flex h-6 min-w-6 items-center justify-center rounded-full border-2 border-white bg-red-600 px-1 text-xs font-bold text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 z-50 mt-2 w-[min(92vw,26rem)] overflow-hidden rounded-2xl border-2 border-slate-200 bg-white shadow-2xl">
          <div className="flex items-center justify-between border-b-2 border-slate-100 px-5 py-4">
            <p className="text-lg font-extrabold text-slate-900">Notifikasi</p>
            <button type="button" onClick={load} className="flex items-center gap-1 rounded-xl px-3 py-2 text-base font-bold text-[#3b2780] hover:bg-[#f5f3ff]">
              <Icon name="refresh" className="h-4 w-4" /> Muat Semula
            </button>
          </div>
          {items.length === 0 ? (
            <p className="px-5 py-8 text-center text-base text-slate-700">Tiada notifikasi buat masa ini.</p>
          ) : (
            <ul className="max-h-[60vh] overflow-y-auto">
              {items.map((n) => {
                const isNew = new Date(n.created_at).getTime() > lastSeen;
                return (
                  <li key={n.id}>
                    <button
                      type="button"
                      onClick={() => go(n)}
                      className={`block w-full border-b border-slate-100 px-5 py-4 text-left hover:bg-slate-50 ${isNew ? 'bg-[#f5f3ff]' : ''}`}
                    >
                      <p className="flex items-center gap-2 text-base font-bold text-slate-900">
                        {isNew && <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-red-600" aria-label="Baharu" />}
                        {n.title || 'Makluman'}
                      </p>
                      {n.message && <p className="mt-1 text-base leading-snug text-slate-800">{n.message}</p>}
                      <p className="mt-1 text-sm text-slate-600">{formatDateTime(n.created_at)}</p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
