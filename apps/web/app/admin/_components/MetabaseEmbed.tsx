'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';

type EmbedResponse = {
  configured: boolean;
  online?: boolean;
  embedUrl?: string;
  expiresAt?: number;
};

type MetabaseEmbedProps = {
  initialEmbedUrl?: string | null;
  initialExpiresAt?: number | null;
  onFallbackToNative?: () => void;
};

// Refresh token ~5 minutes before JWT exp (minimum 60s)
const REFRESH_LEAD_MS = 5 * 60 * 1000;

function MetabaseEmbedInner({
  initialEmbedUrl = null,
  initialExpiresAt = null,
  onFallbackToNative,
}: MetabaseEmbedProps) {
  const [embedUrl, setEmbedUrl] = useState<string | null>(initialEmbedUrl);
  const [configured, setConfigured] = useState<boolean>(true);
  const [loading, setLoading] = useState<boolean>(!initialEmbedUrl);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [iframeKey, setIframeKey] = useState<number>(0);

  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasInitializedRef = useRef<boolean>(false);
  const onFallbackRef = useRef(onFallbackToNative);
  onFallbackRef.current = onFallbackToNative;

  const scheduleRefresh = useCallback((expiresAt: number | null | undefined, triggerRefresh: () => void) => {
    if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    if (!expiresAt) return;
    const msUntilRefresh = Math.max(60_000, expiresAt - Date.now() - REFRESH_LEAD_MS);
    refreshTimerRef.current = setTimeout(() => {
      triggerRefresh();
    }, msUntilRefresh);
  }, []);

  const fetchToken = useCallback(
    async (isManual = false) => {
      if (isManual) setLoading(true);
      setErrorMsg(null);

      try {
        const res = await fetch('/api/metabase/embed', { cache: 'no-store' });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const data = (await res.json()) as EmbedResponse;

        if (!data.configured || data.online === false || !data.embedUrl) {
          if (onFallbackRef.current) {
            onFallbackRef.current();
            return;
          }
          setConfigured(data.configured);
          setEmbedUrl(null);
          if (data.configured && data.online === false) {
            setErrorMsg('Pelayan Metabase BI sedang luar talian.');
          }
          return;
        }

        setConfigured(true);
        setEmbedUrl(data.embedUrl);
        if (isManual) {
          setIframeKey((k) => k + 1);
        }

        scheduleRefresh(data.expiresAt, () => {
          void fetchToken(false);
        });
      } catch {
        if (onFallbackRef.current) {
          onFallbackRef.current();
          return;
        }
        setErrorMsg('Gagal menyambung ke pelayan Metabase BI. Pastikan servis Metabase sedang aktif.');
      } finally {
        setLoading(false);
      }
    },
    [scheduleRefresh]
  );

  // Guard initial load with useRef so parent re-renders NEVER refetch or reload the iframe
  useEffect(() => {
    if (hasInitializedRef.current) return;
    hasInitializedRef.current = true;

    if (initialEmbedUrl) {
      setEmbedUrl(initialEmbedUrl);
      setLoading(false);
      scheduleRefresh(initialExpiresAt, () => {
        void fetchToken(false);
      });
    } else {
      void fetchToken(false);
    }

    return () => {
      if (refreshTimerRef.current) clearTimeout(refreshTimerRef.current);
    };
  }, [fetchToken, initialEmbedUrl, initialExpiresAt, scheduleRefresh]);

  if (loading && !embedUrl) {
    return (
      <div className="space-y-3 rounded-2xl border border-[#ede9fe] bg-white p-5 shadow-xs">
        <div className="h-6 w-56 animate-pulse rounded-lg bg-[#5138a1]/15" />
        <div className="h-[680px] w-full animate-pulse rounded-xl bg-[#f5f3ff]" />
      </div>
    );
  }

  if (!configured) {
    return (
      <div className="rounded-2xl border border-dashed border-[#e9d5ff] bg-white p-6 text-center shadow-xs">
        <p className="text-sm font-bold text-[#5138a1]">Metabase BI Belum Dikonfigurasi</p>
        <p className="mx-auto mt-1 max-w-lg text-xs text-slate-600">
          Tetapkan <code className="rounded bg-[#f5f3ff] px-1.5 py-0.5 font-mono text-[#5138a1]">METABASE_SITE_URL</code>,{' '}
          <code className="rounded bg-[#f5f3ff] px-1.5 py-0.5 font-mono text-[#5138a1]">METABASE_SECRET_KEY</code>, dan{' '}
          <code className="rounded bg-[#f5f3ff] px-1.5 py-0.5 font-mono text-[#5138a1]">METABASE_DASHBOARD_ID</code> di persekitaran pelayan untuk mengaktifkan papan pemuka Metabase.
        </p>
      </div>
    );
  }

  if (errorMsg) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-bold">Metabase BI Tidak Dapat Dicapai</p>
            <p className="mt-0.5 text-xs text-amber-800">{errorMsg}</p>
          </div>
          <button
            type="button"
            onClick={() => void fetchToken(true)}
            className="rounded-xl bg-[#5138a1] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#432b85]"
          >
            Muat Semula
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-[#ede9fe] bg-white p-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-semibold text-slate-600">
          Papan pemuka interaktif <strong className="text-[#5138a1]">Metabase BI</strong> (token bertandatangan HS256 diperbaharui secara automatik)
        </p>
        <button
          type="button"
          onClick={() => void fetchToken(true)}
          className="rounded-xl border border-[#e9d5ff] bg-[#f5f3ff] px-3 py-1.5 text-xs font-bold text-[#5138a1] transition hover:bg-[#ede9fe]"
        >
          Muat Semula
        </button>
      </div>

      {embedUrl && (
        <iframe
          key={iframeKey}
          title="Metabase BI — Analitik Stor MDR"
          src={embedUrl}
          onError={() => onFallbackRef.current?.()}
          className="min-h-[820px] w-full rounded-xl border border-slate-200 bg-white"
          allowTransparency
        />
      )}
    </div>
  );
}

const MetabaseEmbed = React.memo(MetabaseEmbedInner);
export default MetabaseEmbed;
