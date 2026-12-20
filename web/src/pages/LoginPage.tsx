import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, AlertCircle, Lock, Mail, Server } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiError, getApiBaseUrl, setApiBaseUrl } from '../lib/api';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [apiBase, setApiBase] = useState(() => getApiBaseUrl());
  const [serverStatus, setServerStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [testingServer, setTestingServer] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSaveAndTestServer = async () => {
    const cleaned = apiBase.trim().replace(/\/+$/, '');
    setApiBaseUrl(cleaned);
    setApiBase(cleaned);
    setTestingServer(true);
    setServerStatus(null);
    try {
      const res = await fetch(`${cleaned}/api/v1/health`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { status?: string; stores?: number };
      setServerStatus({
        ok: true,
        msg: `Connected (${data.status ?? 'ok'}, ${data.stores ?? 0} stores)`,
      });
    } catch {
      setServerStatus({
        ok: false,
        msg: cleaned
          ? `Could not reach ${cleaned}/api/v1/health. Check URL, Wi-Fi, or firewall.`
          : 'No server URL set. Enter your backend URL (e.g. http://192.168.x.x:4000).',
      });
    } finally {
      setTestingServer(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!email.trim() || !password) {
      setError('Enter your registered email and password.');
      return;
    }

    setSubmitting(true);
    try {
      const user = await login(email.trim(), password);
      navigate(user.defaultRoute || '/overview', { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else if (!getApiBaseUrl() && (window.location.protocol === 'capacitor:' || window.navigator.userAgent.includes('Android'))) {
        setError('No backend server connected. Open "Server Connection" below and enter your PharmaOS server URL (e.g. http://192.168.x.x:4000 or https://...).');
      } else {
        setError('Unable to reach server. Check your connection and Server Connection URL below.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 p-4">
      <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 md:p-8 shadow-sm">
        <div className="flex items-center gap-3 mb-6">
          <div className="h-10 w-10 rounded-lg bg-teal-700 text-white flex items-center justify-center">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">PharmaOS Stage 4</h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Retail Pharmacy & Hospital Dispensary Operating System
            </p>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 p-3 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-start gap-2"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <label htmlFor="login-email" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Work Email
            </label>
            <div className="relative">
              <Mail className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="login-email"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@pharmaos.in"
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          </div>

          <div>
            <label htmlFor="login-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
              Password
            </label>
            <div className="relative">
              <Lock className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="login-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter your password"
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-sm font-medium transition-colors disabled:opacity-50"
          >
            {submitting ? 'Signing in...' : 'Sign in'}
          </button>
        </form>

        <div className="mt-6 pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3 text-[11px] text-slate-500 dark:text-slate-400">
          <p>
            Role-based access control and tenant isolation are enforced server-side across all 14 pharmacy, hospital, and administrative roles.
          </p>
          <details className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3">
            <summary className="cursor-pointer font-medium text-slate-700 dark:text-slate-200">
              Demo Environment Accounts &amp; Passcode
            </summary>
            <div className="mt-2 space-y-1.5">
              <div>
                Passcode for all demo roles:{' '}
                <code className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-slate-100 select-all">
                  PharmaOS@2026
                </code>
              </div>
              <div className="grid grid-cols-1 gap-1 pt-1">
                <div><strong>Pharmacy Owner:</strong> <code className="select-all">owner@pharmaos.in</code></div>
                <div><strong>Registered Pharmacist:</strong> <code className="select-all">pharmacist@pharmaos.in</code></div>
                <div><strong>Cashier:</strong> <code className="select-all">cashier@pharmaos.in</code></div>
                <div><strong>Hospital Pharmacist:</strong> <code className="select-all">hpharm@pharmaos.in</code></div>
                <div><strong>Doctor / Nurse:</strong> <code className="select-all">doctor@pharmaos.in</code> / <code className="select-all">nurse@pharmaos.in</code></div>
                <div><strong>Insurance / Inventory:</strong> <code className="select-all">billing@pharmaos.in</code> / <code className="select-all">inventory@pharmaos.in</code></div>
                <div><strong>Delivery / Patient:</strong> <code className="select-all">delivery@pharmaos.in</code> / <code className="select-all">patient@pharmaos.in</code></div>
              </div>
            </div>
          </details>

          <details className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-3">
            <summary className="cursor-pointer font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
              <Server className="h-3.5 w-3.5 text-teal-700 dark:text-teal-400" />
              Server Connection (Mobile / Standalone App)
            </summary>
            <div className="mt-2 space-y-2">
              <label htmlFor="api-base-url" className="block text-[11px] text-slate-500 dark:text-slate-400">
                Leave blank for same-origin web server, or enter your hosted PharmaOS URL (e.g. https://pharma.yourdomain.com).
              </label>
              <div className="flex gap-2">
                <input
                  id="api-base-url"
                  type="url"
                  value={apiBase}
                  onChange={(e) => setApiBase(e.target.value)}
                  placeholder="https://api.yourpharmacy.in"
                  className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
                />
                <button
                  type="button"
                  disabled={testingServer}
                  onClick={() => void handleSaveAndTestServer()}
                  className="px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-medium hover:bg-teal-800 disabled:opacity-50 shrink-0"
                >
                  {testingServer ? 'Testing...' : 'Test & Save'}
                </button>
              </div>
              {serverStatus && (
                <div
                  className={`text-[11px] font-medium ${
                    serverStatus.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {serverStatus.msg}
                </div>
              )}
            </div>
          </details>
        </div>
      </div>
    </div>
  );
}
