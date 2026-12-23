'use client';

import { Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { createClient } from '../../../lib/supabase/client';

function TabPanelSkeleton() {
  return (
    <div className="space-y-4">
      <div className="h-8 w-64 animate-pulse rounded-xl bg-[#5138a1]/15" />
      <div className="h-12 w-full animate-pulse rounded-2xl bg-white" />
      <div className="h-72 w-full animate-pulse rounded-2xl border border-[#ede9fe] bg-white" />
    </div>
  );
}

const AdminUserManager = dynamic(() => import('./AdminUserManager'), {
  loading: () => <TabPanelSkeleton />,
});
const AdminKewps8Manager = dynamic(() => import('./AdminKewps8Manager'), {
  loading: () => <TabPanelSkeleton />,
});
const StockReceiptAndKewps3 = dynamic(() => import('./StockReceiptAndKewps3'), {
  loading: () => <TabPanelSkeleton />,
});
const KadStokPage = dynamic(() => import('./KadStokPage'), {
  loading: () => <TabPanelSkeleton />,
});
const QuarterlyMovementReport = dynamic(() => import('./QuarterlyMovementReport'), {
  loading: () => <TabPanelSkeleton />,
});
const AdminSettingsPanel = dynamic(() => import('./AdminSettingsPanel'), {
  loading: () => <TabPanelSkeleton />,
});
const AdminArkibBorang = dynamic(() => import('./AdminArkibBorang'), {
  loading: () => <TabPanelSkeleton />,
});
const AdminAnalyticsDashboard = dynamic(() => import('./AdminAnalyticsDashboard'), {
  loading: () => <TabPanelSkeleton />,
});
const MetabaseEmbed = dynamic(() => import('./MetabaseEmbed'), {
  loading: () => <TabPanelSkeleton />,
});
const AdminAuditLogPanel = dynamic(() => import('./AdminAuditLogPanel'), {
  loading: () => <TabPanelSkeleton />,
});

export type AdminTab =
  | 'OVERVIEW'
  | 'KEWPS8'
  | 'ARKIB_BORANG'
  | 'RECEIPTS'
  | 'kad-stok'
  | 'PENERIMAAN'
  | 'KELUARAN'
  | 'USERS'
  | 'AUDIT_LOGS'
  | 'SETTINGS';

export type AdminStats = {
  totalItems: number;
  lowStockItems: number;
  outOfStockItems: number;
  totalUsers: number;
  totalOfficers: number;
  pendingRequests: number;
  missingBpsi: number;
};

type AdminShellClientProps = {
  adminId: string;
  adminName: string;
  adminJawatan: string;
  activeYear: number;
  initialTab: AdminTab;
  initialStats: AdminStats;
};

const SIDEBAR_STORAGE_KEY = 'mdr_admin_sidebar_collapsed';

const iconProps = {
  className: 'h-5 w-5 shrink-0',
  fill: 'none',
  viewBox: '0 0 24 24',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
};

const Icons = {
  overview: (
    <svg {...iconProps}>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
  ),
  kewps8: (
    <svg {...iconProps}>
      <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
    </svg>
  ),
  archive: (
    <svg {...iconProps}>
      <path d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4" />
    </svg>
  ),
  receipts: (
    <svg {...iconProps}>
      <path d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
    </svg>
  ),
  kadStok: (
    <svg {...iconProps}>
      <path d="M4 6h16M4 10h16M4 14h10M4 18h10M18 14v6m-3-3h6" />
    </svg>
  ),
  penerimaan: (
    <svg {...iconProps}>
      <path d="M12 4v12m0 0l-4-4m4 4l4-4M4 18h16" />
    </svg>
  ),
  keluaran: (
    <svg {...iconProps}>
      <path d="M12 16V4m0 0l-4 4m4-4l4 4M4 20h16" />
    </svg>
  ),
  users: (
    <svg {...iconProps}>
      <path d="M17 20h5v-2a4 4 0 00-4-4h-1m-4 6H2v-2a4 4 0 014-4h7a4 4 0 014 4v2zM9 10a4 4 0 100-8 4 4 0 000 8zm8-1a3 3 0 100-6 3 3 0 000 6z" />
    </svg>
  ),
  audit: (
    <svg {...iconProps}>
      <path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
    </svg>
  ),
  settings: (
    <svg {...iconProps}>
      <path d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  ),
  logout: (
    <svg {...iconProps}>
      <path d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
    </svg>
  ),
  chevronLeft: (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
    </svg>
  ),
  chevronRight: (
    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
    </svg>
  ),
  menu: (
    <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
    </svg>
  ),
  close: (
    <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
    </svg>
  ),
};

type NavItem = {
  id: AdminTab;
  label: string;
  icon: ReactNode;
  badge?: number;
};

type NavGroup = {
  heading: string;
  items: NavItem[];
};

export default function AdminShellClient({
  adminId,
  adminName,
  adminJawatan,
  activeYear,
  initialTab,
  initialStats,
}: AdminShellClientProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<AdminTab>(initialTab);
  const [analyticsView, setAnalyticsView] = useState<'NATIVE' | 'METABASE'>('NATIVE');
  const [metabaseConfigured, setMetabaseConfigured] = useState<boolean>(false);
  const [metabaseOnline, setMetabaseOnline] = useState<boolean>(false);
  const [metabaseEmbedUrl, setMetabaseEmbedUrl] = useState<string | null>(null);
  const [metabaseExpiresAt, setMetabaseExpiresAt] = useState<number | null>(null);
  const metabaseProbedRef = useRef<boolean>(false);
  const [stats, setStats] = useState<AdminStats>(initialStats);
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  // Restore desktop collapsed state from localStorage
  useEffect(() => {
    try {
      if (localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1') {
        setCollapsed(true);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  // Close mobile drawer on Escape
  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  const loadSummary = useCallback(async () => {
    const supabase = createClient();

    const [itemsRes, usersRes, pendingRes, missingBpsiRes] = await Promise.all([
      supabase.from('items').select('id, current_stock, minimum_stock, is_active'),
      supabase.from('users').select('id, role, is_active'),
      supabase
        .from('requests')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'Pending'),
      supabase
        .from('requests')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'Received')
        .or('bpsi_no.is.null,bpsi_no.eq.'),
    ]);

    const items = itemsRes.data ?? [];
    const users = usersRes.data ?? [];

    const nextStats: AdminStats = {
      totalItems: items.length,
      lowStockItems: items.filter(
        (i) => i.is_active !== false && i.current_stock > 0 && i.current_stock <= i.minimum_stock
      ).length,
      outOfStockItems: items.filter((i) => i.is_active !== false && i.current_stock === 0).length,
      totalUsers: users.length,
      totalOfficers: users.filter((u) => (u.role || '').toLowerCase() === 'officer').length,
      pendingRequests: pendingRes.count ?? 0,
      missingBpsi: missingBpsiRes.error ? 0 : (missingBpsiRes.count ?? 0),
    };

    // Avoid unnecessary parent re-renders when counts have not changed
    setStats((prev) =>
      prev.totalItems === nextStats.totalItems &&
      prev.lowStockItems === nextStats.lowStockItems &&
      prev.outOfStockItems === nextStats.outOfStockItems &&
      prev.totalUsers === nextStats.totalUsers &&
      prev.totalOfficers === nextStats.totalOfficers &&
      prev.pendingRequests === nextStats.pendingRequests &&
      prev.missingBpsi === nextStats.missingBpsi
        ? prev
        : nextStats
    );
  }, []);

  // Live Supabase Realtime subscription + window/tab focus sync
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel('admin-shell-live')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'requests' }, () => {
        loadSummary();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'request_items' }, () => {
        loadSummary();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications' }, () => {
        loadSummary();
      })
      .subscribe();

    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        loadSummary();
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      supabase.removeChannel(channel);
    };
  }, [loadSummary]);

  // Check once on mount whether Metabase Static Embedding is configured and reachable.
  // Runs asynchronously so Recharts (Analitik Asas) renders immediately without waiting.
  useEffect(() => {
    if (metabaseProbedRef.current) return;
    metabaseProbedRef.current = true;
    let active = true;
    fetch('/api/metabase/embed', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { configured: false, online: false }))
      .then((d: { configured?: boolean; online?: boolean; embedUrl?: string; expiresAt?: number }) => {
        if (!active) return;
        const isConfigured = Boolean(d?.configured);
        const isOnline = isConfigured && Boolean(d?.online) && Boolean(d?.embedUrl);
        setMetabaseConfigured(isConfigured);
        setMetabaseOnline(isOnline);
        if (isOnline && d.embedUrl) {
          setMetabaseEmbedUrl(d.embedUrl);
          setMetabaseExpiresAt(d.expiresAt ?? null);
          setAnalyticsView('METABASE');
        } else {
          setAnalyticsView('NATIVE');
        }
      })
      .catch(() => {
        // Stay cleanly on Analitik Asas
        if (active) {
          setMetabaseOnline(false);
          setAnalyticsView('NATIVE');
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const handleMetabaseFallback = useCallback(() => {
    setMetabaseOnline(false);
    setAnalyticsView('NATIVE');
  }, []);

  const handleLogout = async () => {
    const supabase = createClient();
    await supabase.auth.signOut();
    router.replace('/');
  };

  const selectTab = (tab: AdminTab) => {
    setActiveTab(tab);
    setMobileOpen(false);
  };

  const navGroups: NavGroup[] = [
    {
      heading: 'UTAMA',
      items: [{ id: 'OVERVIEW', label: 'Ringkasan Sistem', icon: Icons.overview }],
    },
    {
      heading: 'PERMOHONAN STOK',
      items: [
        {
          id: 'KEWPS8',
          label: 'Borang Permohonan Stok',
          icon: Icons.kewps8,
          badge: stats.missingBpsi > 0 ? stats.missingBpsi : undefined,
        },
        { id: 'ARKIB_BORANG', label: 'Arkib Borang KEW.PS-8', icon: Icons.archive },
      ],
    },
    {
      heading: 'PENGURUSAN STOK & LEJAR',
      items: [
        { id: 'RECEIPTS', label: 'Terimaan Stok Baharu', icon: Icons.receipts },
        {
          id: 'kad-stok',
          label: 'Kad Stok',
          icon: Icons.kadStok,
          badge:
            stats.lowStockItems + stats.outOfStockItems > 0
              ? stats.lowStockItems + stats.outOfStockItems
              : undefined,
        },
        { id: 'PENERIMAAN', label: 'Penerimaan', icon: Icons.penerimaan },
        { id: 'KELUARAN', label: 'Pengeluaran', icon: Icons.keluaran },
      ],
    },
    {
      heading: 'PENTADBIRAN',
      items: [
        {
          id: 'USERS',
          label: 'Pengguna & Peranan',
          icon: Icons.users,
          badge: stats.totalUsers > 0 ? stats.totalUsers : undefined,
        },
        { id: 'AUDIT_LOGS', label: 'Log Audit', icon: Icons.audit },
        { id: 'SETTINGS', label: 'Tetapan Sistem', icon: Icons.settings },
      ],
    },
  ];

  const activeItemLabel =
    navGroups.flatMap((g) => g.items).find((item) => item.id === activeTab)?.label ?? 'Panel Admin';

  const renderSidebarContent = (isCompact: boolean, isMobileDrawer = false) => (
    <div className="flex h-full flex-col justify-between">
      <div className="flex min-h-0 flex-1 flex-col">
        {/* Brand Header */}
        <div
          className={`flex items-center border-b border-white/15 pb-4 ${
            isCompact ? 'flex-col gap-2 px-2' : 'justify-between gap-2 px-1'
          }`}
        >
          <div className={`flex min-w-0 items-center gap-2.5 ${isCompact ? 'justify-center' : ''}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo-mdr.png"
              alt="Logo Majlis Daerah Raub"
              className="h-9 w-9 shrink-0 object-contain"
            />
            {!isCompact && (
              <div className="min-w-0">
                <p className="truncate text-[10px] font-bold uppercase tracking-widest text-[#e9d5ff]">
                  Majlis Daerah Raub
                </p>
                <h1 className="truncate text-base font-extrabold tracking-tight text-white">
                  Sistem Stor MDR
                </h1>
              </div>
            )}
          </div>

          {isMobileDrawer ? (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Tutup menu"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white transition hover:bg-white/20"
            >
              {Icons.close}
            </button>
          ) : (
            <button
              type="button"
              onClick={toggleCollapsed}
              title={isCompact ? 'Kembangkan sidebar' : 'Kecilkan sidebar'}
              aria-label={isCompact ? 'Kembangkan sidebar' : 'Kecilkan sidebar'}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/10 text-[#e9d5ff] transition hover:bg-white/20 hover:text-white"
            >
              {isCompact ? Icons.chevronRight : Icons.chevronLeft}
            </button>
          )}
        </div>

        {/* Categorized Navigation */}
        <nav
          aria-label="Navigasi Pentadbir"
          className="mt-4 flex-1 space-y-4 overflow-y-auto pr-0.5"
        >
          {navGroups.map((group, gIdx) => (
            <div key={group.heading}>
              {isCompact ? (
                gIdx > 0 && <div className="mx-2 mb-3 border-t border-white/15" />
              ) : (
                <p className="mb-1.5 px-3 text-[10px] font-bold uppercase tracking-widest text-[#e9d5ff]/75">
                  {group.heading}
                </p>
              )}

              <div className="space-y-1">
                {group.items.map((item) => {
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={isCompact ? item.label : undefined}
                      aria-current={isActive ? 'page' : undefined}
                      onClick={() => selectTab(item.id)}
                      className={`group relative flex w-full items-center rounded-2xl transition-all ${
                        isCompact
                          ? 'justify-center px-2 py-2.5'
                          : 'justify-between gap-2 px-3.5 py-2.5 text-left'
                      } ${
                        isActive
                          ? 'bg-[#f5f3ff] font-bold text-[#5138a1] shadow-sm'
                          : 'font-semibold text-[#f5f3ff]/85 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      <span className={`flex min-w-0 items-center ${isCompact ? '' : 'gap-3'}`}>
                        <span
                          className={
                            isActive
                              ? 'text-[#5138a1]'
                              : 'text-[#e9d5ff] group-hover:text-white'
                          }
                        >
                          {item.icon}
                        </span>
                        {!isCompact && <span className="truncate text-xs">{item.label}</span>}
                      </span>

                      {item.badge !== undefined && !isCompact && (
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-extrabold ${
                            isActive
                              ? 'bg-[#5138a1] text-white'
                              : 'bg-[#e9d5ff] text-[#5138a1]'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}

                      {item.badge !== undefined && isCompact && (
                        <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-amber-400" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>
      </div>

      {/* Footer: Profile & Logout */}
      <div className="mt-4 border-t border-white/15 pt-4">
        {!isCompact && (
          <div className="mb-3 rounded-2xl border border-white/10 bg-white/10 px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-xs font-bold text-white">{adminName}</p>
              <span className="shrink-0 rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold text-[#e9d5ff]">
                {activeYear}
              </span>
            </div>
            <p className="truncate text-[11px] text-[#e9d5ff]/90">{adminJawatan}</p>
          </div>
        )}
        <button
          type="button"
          onClick={handleLogout}
          title={isCompact ? 'Log Keluar' : undefined}
          className={`flex w-full items-center justify-center gap-2 rounded-2xl bg-rose-600 px-3 py-2.5 text-xs font-bold text-white transition hover:bg-rose-700`}
        >
          {Icons.logout}
          {!isCompact && <span>Log Keluar</span>}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen flex-col bg-[#f5f3ff] text-slate-800 lg:flex-row">
      {/* Mobile / Tablet Top Header (< lg) */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 shadow-xs lg:hidden print:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Buka menu pentadbir"
            aria-expanded={mobileOpen}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#5138a1] transition hover:bg-slate-100"
          >
            {Icons.menu}
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo-mdr.png"
            alt="Logo Majlis Daerah Raub"
            className="h-8 w-8 shrink-0 object-contain"
          />
          <div className="min-w-0">
            <p className="truncate text-sm font-extrabold text-[#5138a1]">{activeItemLabel}</p>
            <p className="truncate text-[10px] font-semibold text-[#6d55b8]">Panel Pentadbir MDR</p>
          </div>
        </div>

        <span className="shrink-0 rounded-full border border-[#e9d5ff] bg-[#f4f8fc] px-2.5 py-1 text-[11px] font-bold text-[#5138a1]">
          {activeYear}
        </span>
      </header>

      {/* Mobile / Tablet Slide-Over Drawer (< lg) */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Menu Pentadbir"
        >
          <div
            onClick={() => setMobileOpen(false)}
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs"
            aria-hidden="true"
          />
          <aside className="fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] bg-[#5138a1] p-5 text-white shadow-2xl">
            {renderSidebarContent(false, true)}
          </aside>
        </div>
      )}

      {/* Desktop Collapsible Sidebar (>= lg) */}
      <aside
        className={`sticky top-0 hidden h-screen shrink-0 flex-col bg-[#5138a1] p-4 text-white shadow-xl transition-all duration-200 lg:flex print:hidden ${
          collapsed ? 'w-20' : 'w-68'
        }`}
      >
        {renderSidebarContent(collapsed, false)}
      </aside>

      {/* Main Content — Platinum Canvas */}
      <main className="min-w-0 flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
        <div className="mx-auto max-w-6xl">
          {activeTab === 'OVERVIEW' && (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-2xl font-bold text-[#5138a1]">Ringkasan Sistem</h2>
                  <p className="text-xs text-slate-600">
                    Pemantauan keseluruhan inventori stor, borang permohonan stok, dan kakitangan berdaftar.
                  </p>
                </div>
                <span className="rounded-full border border-[#e9d5ff] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#5138a1] shadow-xs">
                  Tahun Semasa: <strong className="text-[#6d55b8]">{activeYear}</strong>
                </span>
              </div>

              {/* 4 KPI Cards */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-2xl border border-[#ede9fe] bg-white p-5 shadow-xs">
                  <p className="text-xs font-semibold uppercase text-[#6d55b8]">Belum Ada No. BPSI</p>
                  <p className="mt-2 text-3xl font-extrabold text-[#5138a1]">{stats.missingBpsi}</p>
                  <button
                    type="button"
                    onClick={() => selectTab('KEWPS8')}
                    className="mt-3 text-xs font-bold text-[#6d55b8] transition hover:text-[#5138a1] hover:underline"
                  >
                    Isi No. BPSI &rarr;
                  </button>
                </div>

                <div className="rounded-2xl border border-[#ede9fe] bg-white p-5 shadow-xs">
                  <p className="text-xs font-semibold uppercase text-[#6d55b8]">Jumlah Item Katalog</p>
                  <p className="mt-2 text-3xl font-extrabold text-[#5138a1]">{stats.totalItems}</p>
                  <button
                    type="button"
                    onClick={() => selectTab('kad-stok')}
                    className="mt-3 text-xs font-bold text-[#6d55b8] transition hover:text-[#5138a1] hover:underline"
                  >
                    Buka Kad Stok &rarr;
                  </button>
                </div>

                <div className="rounded-2xl border border-[#ede9fe] bg-white p-5 shadow-xs">
                  <p className="text-xs font-semibold uppercase text-[#6d55b8]">Stok Kritikal / Habis</p>
                  <p className="mt-2 text-3xl font-extrabold text-rose-600">
                    {stats.lowStockItems + stats.outOfStockItems}
                  </p>
                  <button
                    type="button"
                    onClick={() => selectTab('RECEIPTS')}
                    className="mt-3 text-xs font-bold text-[#6d55b8] transition hover:text-[#5138a1] hover:underline"
                  >
                    {stats.outOfStockItems} habis · {stats.lowStockItems} rendah · Rekod terimaan &rarr;
                  </button>
                </div>

                <div className="rounded-2xl border border-[#ede9fe] bg-white p-5 shadow-xs">
                  <p className="text-xs font-semibold uppercase text-[#6d55b8]">Kakitangan Berdaftar</p>
                  <p className="mt-2 text-3xl font-extrabold text-[#5138a1]">{stats.totalUsers}</p>
                  <button
                    type="button"
                    onClick={() => selectTab('USERS')}
                    className="mt-3 text-xs font-bold text-[#6d55b8] transition hover:text-[#5138a1] hover:underline"
                  >
                    {stats.totalOfficers} Pegawai · {stats.pendingRequests} menunggu &rarr;
                  </button>
                </div>
              </div>

              {/* Analitik & Laporan Pengurusan (Native Recharts + Google Sheets Mirror Link) */}
              {(() => {
                const dataStudioUrl = (process.env.NEXT_PUBLIC_DATA_STUDIO_EMBED_URL ?? '').trim();
                const lejarSheetsUrl = (process.env.NEXT_PUBLIC_LEJAR_SHEETS_URL ?? '').trim();

                return (
                  <section className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#ede9fe] bg-white px-5 py-4 shadow-xs">
                      <div>
                        <h3 className="text-lg font-extrabold text-[#5138a1]">
                          Analitik &amp; Laporan Pengurusan
                        </h3>
                        <p className="text-xs text-slate-600">
                          Papan pemuka interaktif aliran stok, penggunaan jabatan &amp; kesihatan inventori (FIFO).
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {metabaseConfigured && (
                          <div className="inline-flex rounded-xl border border-[#e9d5ff] bg-[#f5f3ff] p-0.5 text-xs font-bold">
                            <button
                              type="button"
                              onClick={() => setAnalyticsView('NATIVE')}
                              className={`rounded-lg px-3 py-1.5 transition ${
                                analyticsView === 'NATIVE'
                                  ? 'bg-[#5138a1] text-white shadow-xs'
                                  : 'text-[#5138a1] hover:bg-[#ede9fe]'
                              }`}
                            >
                              Analitik Asas
                            </button>
                            <button
                              type="button"
                              disabled={!metabaseOnline}
                              onClick={() => {
                                if (metabaseOnline) setAnalyticsView('METABASE');
                              }}
                              title={
                                metabaseOnline
                                  ? 'Papan pemuka interaktif Metabase BI'
                                  : 'Metabase tempatan tidak aktif — menggunakan Recharts'
                              }
                              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition ${
                                analyticsView === 'METABASE' && metabaseOnline
                                  ? 'bg-[#5138a1] text-white shadow-xs'
                                  : metabaseOnline
                                    ? 'text-[#5138a1] hover:bg-[#ede9fe]'
                                    : 'cursor-not-allowed text-slate-400'
                              }`}
                            >
                              <span>Metabase BI</span>
                              {!metabaseOnline && (
                                <span className="rounded-full bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                                  Offline
                                </span>
                              )}
                            </button>
                          </div>
                        )}
                        {dataStudioUrl && (
                          <a
                            href={dataStudioUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-xl border border-[#e9d5ff] bg-[#f5f3ff] px-3.5 py-2 text-xs font-bold text-[#5138a1] transition hover:bg-[#ede9fe]"
                          >
                            Buka Data Studio &nearr;
                          </a>
                        )}
                        {lejarSheetsUrl && (
                          <a
                            href={lejarSheetsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[#5138a1] px-4 py-2 text-xs font-bold text-white shadow-xs transition hover:bg-[#432b85]"
                          >
                            Buka Lejar Penuh (Google Sheets) &nearr;
                          </a>
                        )}
                      </div>
                    </div>

                    {/* Keep MetabaseEmbed mounted once online; switch with sizing-safe off-screen CSS instead of unmounting or display:none */}
                    <div className="relative overflow-hidden">
                      <div
                        className={
                          analyticsView === 'NATIVE' || !metabaseOnline
                            ? 'relative z-10 opacity-100'
                            : 'pointer-events-none absolute inset-0 -z-10 h-[860px] overflow-hidden opacity-0'
                        }
                        aria-hidden={analyticsView === 'METABASE' && metabaseOnline}
                      >
                        <AdminAnalyticsDashboard />
                      </div>
                      {metabaseOnline && (
                        <div
                          className={
                            analyticsView === 'METABASE'
                              ? 'relative z-10 opacity-100'
                              : 'pointer-events-none absolute inset-0 -z-10 h-[860px] overflow-hidden opacity-0'
                          }
                          aria-hidden={analyticsView !== 'METABASE'}
                        >
                          <MetabaseEmbed
                            initialEmbedUrl={metabaseEmbedUrl}
                            initialExpiresAt={metabaseExpiresAt}
                            onFallbackToNative={handleMetabaseFallback}
                          />
                        </div>
                      )}
                    </div>
                  </section>
                );
              })()}
            </div>
          )}

          {activeTab === 'KEWPS8' && (
            <AdminKewps8Manager
              onSaved={loadSummary}
              onOpenArchive={() => selectTab('ARKIB_BORANG')}
            />
          )}

          {activeTab === 'ARKIB_BORANG' && <AdminArkibBorang />}

          {activeTab === 'RECEIPTS' && <StockReceiptAndKewps3 />}

          {activeTab === 'kad-stok' && (
            <Suspense fallback={<TabPanelSkeleton />}>
              <KadStokPage onCatalogChanged={loadSummary} />
            </Suspense>
          )}

          {activeTab === 'PENERIMAAN' && (
            <QuarterlyMovementReport preparedBy={adminName} fixedMode="PENERIMAAN" />
          )}

          {activeTab === 'KELUARAN' && (
            <QuarterlyMovementReport preparedBy={adminName} fixedMode="KELUARAN" />
          )}

          {activeTab === 'USERS' && adminId && <AdminUserManager currentAdminId={adminId} />}

          {activeTab === 'AUDIT_LOGS' && <AdminAuditLogPanel />}

          {activeTab === 'SETTINGS' && adminId && <AdminSettingsPanel adminId={adminId} />}
        </div>
      </main>
    </div>
  );
}
