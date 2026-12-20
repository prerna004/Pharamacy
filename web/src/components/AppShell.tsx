import React, { useEffect, useRef, useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Bot,
  Building2,
  ClipboardList,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Package,
  RefreshCw,
  Search,
  Settings,
  ShoppingCart,
  Sun,
  Truck,
  UserCheck,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { apiRequest } from '../lib/api';
import { flushOfflineQueue, listPendingOfflineEvents } from '../lib/offlineStore';
import { AiCopilotDrawer } from './AiCopilotDrawer';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  perms: string[];
}

const NAV_ITEMS: NavItem[] = [
  { to: '/overview', label: 'Overview', icon: LayoutDashboard, perms: ['dashboard:view'] },
  { to: '/pos', label: 'New Sale', icon: ShoppingCart, perms: ['pos:bill'] },
  { to: '/inventory', label: 'Inventory', icon: Package, perms: ['inventory:read'] },
  { to: '/purchases', label: 'Purchases', icon: ClipboardList, perms: ['purchases:read'] },
  { to: '/prescriptions', label: 'Prescriptions', icon: FileText, perms: ['rx:read', 'rx:upload'] },
  { to: '/patients', label: 'Patients', icon: Users, perms: ['patients:read'] },
  { to: '/hospital', label: 'Hospital Pharmacy', icon: Building2, perms: ['hospital:read'] },
  { to: '/reports', label: 'Reports', icon: BarChart3, perms: ['compliance:read', 'insurance:read', 'reports:financial'] },
  { to: '/deliveries', label: 'Deliveries', icon: Truck, perms: ['delivery:read'] },
  { to: '/patient-portal', label: 'My Refills', icon: UserCheck, perms: ['patient:portal'] },
  { to: '/settings', label: 'Settings', icon: Settings, perms: ['admin:users', 'admin:stores', 'sync:use'] },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, stores, activeStoreId, switchStore, logout, can } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  const [isOnline, setIsOnline] = useState(() => navigator.onLine);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [syncing, setSyncing] = useState(false);

  const [globalQuery, setGlobalQuery] = useState('');
  const [searchResults, setSearchResults] = useState<Array<{ id: string; brand_name: string; salt_composition: string; strength: string }>>([]);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const refreshPendingSync = async () => {
    const evs = await listPendingOfflineEvents();
    setPendingSyncCount(evs.length);
  };

  useEffect(() => {
    void refreshPendingSync();
    const onOnline = () => {
      setIsOnline(true);
      void handleSyncNow();
    };
    const onOffline = () => setIsOnline(false);
    const onQueueUpdated = () => void refreshPendingSync();

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    window.addEventListener('pharmaos-sync-updated', onQueueUpdated);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      window.removeEventListener('pharmaos-sync-updated', onQueueUpdated);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const q = globalQuery.trim();
    if (q.length < 2) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await apiRequest<{ items: Array<{ id: string; brand_name: string; salt_composition: string; strength: string }> }>(
          `/catalog/search?q=${encodeURIComponent(q)}&limit=6`
        );
        setSearchResults(res.items);
      } catch {
        setSearchResults([]);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [globalQuery]);

  const handleSyncNow = async () => {
    setSyncing(true);
    try {
      await flushOfflineQueue();
      await refreshPendingSync();
    } catch {
      // Remain queued for next retry
    } finally {
      setSyncing(false);
    }
  };

  const visibleNav = NAV_ITEMS.filter((item) => item.perms.some((p) => can(p)));
  const canSwitchStore =
    user && ['ORG_ADMIN', 'PHARMACY_OWNER', 'AUDITOR', 'PROCUREMENT_MANAGER', 'STORE_MANAGER'].includes(user.role);

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Mobile overlay */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/40 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Collapsible Sidebar */}
      <aside
        className={`no-print fixed lg:static inset-y-0 left-0 z-40 flex flex-col border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 transition-all duration-150 ${
          collapsed ? 'w-16' : 'w-60'
        } ${mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        <div className="h-14 flex items-center justify-between px-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5 overflow-hidden">
            <div className="h-8 w-8 rounded-lg bg-teal-700 text-white flex items-center justify-center shrink-0">
              <Activity className="h-4 w-4" />
            </div>
            {!collapsed && (
              <div className="truncate">
                <div className="text-sm font-semibold tracking-tight">PharmaOS</div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Stage 4 Enterprise</div>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label="Toggle sidebar"
            className="hidden lg:inline-flex p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Menu className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="lg:hidden p-1.5 rounded-md text-slate-500"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 p-2 space-y-1 overflow-y-auto" aria-label="Main navigation">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                onClick={() => setMobileOpen(false)}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-2.5 py-2 rounded-lg text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-teal-50 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                  }`
                }
                title={collapsed ? item.label : undefined}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </NavLink>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
          {!collapsed && stores.length > 0 && (
            <div className="sm:hidden">
              <label htmlFor="mobile-store-select" className="block text-[10px] uppercase tracking-wider text-slate-400 mb-1">
                Active Store
              </label>
              <select
                id="mobile-store-select"
                disabled={!canSwitchStore}
                value={activeStoreId}
                onChange={(e) => switchStore(e.target.value)}
                className="w-full text-xs font-medium px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-75"
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </div>
          )}
          {!collapsed && user && (
            <div className="mb-1">
              <div className="text-xs font-semibold truncate">{user.fullName}</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{user.role.replace(/_/g, ' ')}</div>
            </div>
          )}
          <button
            type="button"
            onClick={() => void logout().then(() => navigate('/login'))}
            className="w-full flex items-center justify-center gap-2 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <LogOut className="h-3.5 w-3.5" />
            {!collapsed && <span>Sign out</span>}
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="no-print h-14 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-1 max-w-xl">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
              className="lg:hidden p-1.5 rounded-md border border-slate-200 dark:border-slate-700"
            >
              <Menu className="h-4 w-4" />
            </button>

            <div className="relative flex-1">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                type="search"
                value={globalQuery}
                onChange={(e) => setGlobalQuery(e.target.value)}
                placeholder="Search medicine or barcode..."
                className="w-full pl-9 pr-3 py-1.5 text-xs sm:text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
              {searchResults.length > 0 && (
                <div className="absolute left-0 right-0 mt-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-lg z-50 divide-y divide-slate-100 dark:divide-slate-800">
                  {searchResults.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setGlobalQuery('');
                        setSearchResults([]);
                        navigate(can('pos:bill') ? `/pos?q=${encodeURIComponent(item.brand_name)}` : '/inventory');
                      }}
                      className="w-full text-left px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-between"
                    >
                      <div>
                        <div className="text-sm font-medium">{item.brand_name}</div>
                        <div className="text-xs text-slate-500">
                          {item.salt_composition} ({item.strength})
                        </div>
                      </div>
                      <span className="text-xs text-teal-700 dark:text-teal-400 font-medium">Open</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Store Selector */}
            {stores.length > 0 && (
              <select
                aria-label="Active store"
                disabled={!canSwitchStore}
                value={activeStoreId}
                onChange={(e) => switchStore(e.target.value)}
                className="hidden sm:block text-xs font-medium px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 disabled:opacity-75"
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            )}

            {/* Connectivity & Sync Status */}
            <div
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${
                isOnline
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-900'
                  : 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-900'
              }`}
            >
              {isOnline ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
              <span className="hidden md:inline">{isOnline ? 'Online' : 'Offline Mode'}</span>
              {pendingSyncCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleSyncNow()}
                  disabled={!isOnline || syncing}
                  className="ml-1 inline-flex items-center gap-1 underline"
                  title="Sync pending offline CRDT transactions"
                >
                  <RefreshCw className={`h-3 w-3 ${syncing ? 'animate-spin' : ''}`} />
                  {pendingSyncCount} pending
                </button>
              )}
            </div>

            {can('agents:read') && (
              <button
                type="button"
                onClick={() => setCopilotOpen(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-teal-700 text-white hover:bg-teal-800"
              >
                <Bot className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">AI Copilot</span>
              </button>
            )}

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle color theme"
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main className="flex-1 p-3 sm:p-4 md:p-6 pb-20 lg:pb-6 max-w-[1600px] w-full mx-auto">{children}</main>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile quick navigation"
        className="no-print lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur border-t border-slate-200 dark:border-slate-800 pb-[env(safe-area-inset-bottom)]"
      >
        <div className="flex items-stretch justify-around h-14">
          {visibleNav.slice(0, 4).map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `flex-1 flex flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-medium transition-colors ${
                    isActive
                      ? 'text-teal-700 dark:text-teal-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`
                }
              >
                <Icon className="h-4 w-4" />
                <span className="truncate max-w-[68px]">{item.label}</span>
              </NavLink>
            );
          })}
          {visibleNav.length > 4 && (
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="flex-1 flex flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-medium text-slate-500 dark:text-slate-400"
            >
              <Menu className="h-4 w-4" />
              <span>More</span>
            </button>
          )}
        </div>
      </nav>

      <AiCopilotDrawer open={copilotOpen} onClose={() => setCopilotOpen(false)} />
    </div>
  );
}
