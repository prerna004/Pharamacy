import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Activity, AlertCircle, Lock, Mail } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiError } from '../lib/api';

export function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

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
      } else {
        setError('Unable to reach server. Check your connection and try again.');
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
        </div>
      </div>
    </div>
  );
}
