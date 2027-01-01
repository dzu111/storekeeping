'use client';

import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const DISMISS_KEY = 'mdr_pwa_banner_dismissed';

export default function InstallPwaBanner({ variant = 'staf' }: { variant?: 'staf' | 'login' }) {
  const [hidden, setHidden] = useState(true);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isIosSafari, setIsIosSafari] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone);
    if (isStandalone) return;

    try {
      if (window.localStorage.getItem(DISMISS_KEY) === '1') return;
    } catch {
      // Ignore storage access errors in restricted browsers
    }

    const ua = window.navigator.userAgent;
    const isIos =
      /iphone|ipad|ipod/i.test(ua) ||
      (/macintosh/i.test(ua) && window.navigator.maxTouchPoints > 1);
    const iosSafari = isIos && /safari/i.test(ua) && !/crios|fxios|edgios|opios/i.test(ua);

    if (iosSafari) {
      setIsIosSafari(true);
      setHidden(false);
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setHidden(false);
    };

    const onInstalled = () => {
      setDeferredPrompt(null);
      setHidden(true);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const handleDismiss = () => {
    setHidden(true);
    try {
      window.localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // Ignore storage access errors
    }
  };

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setHidden(true);
      }
    } finally {
      setDeferredPrompt(null);
    }
  };

  if (hidden || (!deferredPrompt && !isIosSafari)) return null;

  const wrapperClass =
    variant === 'login'
      ? 'mt-5 rounded-2xl border border-[#5138a1]/20 bg-white/90 p-3.5 shadow-sm backdrop-blur-sm print:hidden'
      : 'mx-5 mb-4 rounded-[20px] border border-[#ddd6fe] bg-[#f5f3ff] p-4 shadow-[0_2px_8px_rgba(81,56,161,0.08)] print:hidden';

  return (
    <div className={wrapperClass} role="region" aria-label="Pasang aplikasi Stor MDR">
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#5138a1] text-white">
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-4 w-4"
            aria-hidden="true"
          >
            <path d="M12 3v12" />
            <path d="m7 10 5 5 5-5" />
            <path d="M5 21h14" />
          </svg>
        </div>

        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-extrabold text-[#1f2937]">Aplikasi Web Stor MDR</p>
          {deferredPrompt ? (
            <>
              <p className="mt-0.5 text-[12px] text-[#4b5563]">
                Akses lebih pantas terus dari skrin utama peranti anda.
              </p>
              <button
                type="button"
                onClick={handleInstall}
                className="mt-2.5 inline-flex items-center justify-center rounded-xl bg-[#5138a1] px-3.5 py-2 text-[12px] font-bold text-white transition hover:bg-[#432b85] active:scale-[0.98]"
              >
                Pasang Aplikasi di Skrin Utama
              </button>
            </>
          ) : (
            <p className="mt-0.5 text-[12px] font-medium text-[#4b5563]">
              Tekan Kongsi (Share) → Tambah ke Skrin Utama
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Tutup peringatan pasang aplikasi"
          className="rounded-lg p-1 text-[#6b7280] transition hover:bg-black/5 hover:text-[#1f2937]"
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-4 w-4"
            aria-hidden="true"
          >
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
          </svg>
        </button>
      </div>
    </div>
  );
}
