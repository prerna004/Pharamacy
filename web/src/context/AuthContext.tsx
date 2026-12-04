import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, getActiveStoreId, getAuthToken, setActiveStoreId, setAuthToken } from '../lib/api';

export interface AuthUser {
  id: string;
  organizationId: string;
  storeId: string;
  departmentId: string | null;
  email: string;
  fullName: string;
  role: string;
  pharmacistRegNo?: string | null;
  doctorRegNo?: string | null;
  patientId?: string | null;
  permissions: string[];
  maxDiscountBps: number;
  defaultRoute: string;
}

export interface StoreInfo {
  id: string;
  name: string;
  code: string;
  store_type: string;
  city: string;
  state: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  stores: StoreInfo[];
  activeStoreId: string;
  loading: boolean;
  login: (email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  switchStore: (storeId: string) => void;
  can: (...permissions: string[]) => boolean;
  refreshMe: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [stores, setStores] = useState<StoreInfo[]>([]);
  const [activeStoreId, setStoreState] = useState<string>(() => getActiveStoreId() ?? '');
  const [loading, setLoading] = useState<boolean>(true);

  const refreshMe = useCallback(async () => {
    const token = getAuthToken();
    if (!token) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const res = await apiRequest<{ user: AuthUser; stores: StoreInfo[] }>('/auth/me');
      setUser(res.user);
      setStores(res.stores);
      const nextStore = getActiveStoreId() || res.user.storeId;
      setActiveStoreId(nextStore);
      setStoreState(nextStore);
    } catch {
      setAuthToken(null);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshMe();
  }, [refreshMe]);

  const login = async (email: string, password: string): Promise<AuthUser> => {
    const res = await apiRequest<{ token: string; user: AuthUser; stores: StoreInfo[] }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setAuthToken(res.token);
    setActiveStoreId(res.user.storeId);
    setStoreState(res.user.storeId);
    setUser(res.user);
    setStores(res.stores);
    return res.user;
  };

  const logout = async () => {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network errors on logout
    }
    setAuthToken(null);
    setActiveStoreId(null);
    setUser(null);
    setStores([]);
  };

  const switchStore = (storeId: string) => {
    setActiveStoreId(storeId);
    setStoreState(storeId);
    window.location.reload();
  };

  const can = useCallback(
    (...permissions: string[]) => {
      if (!user) return false;
      return permissions.some((p) => user.permissions.includes(p));
    },
    [user]
  );

  return (
    <AuthContext.Provider value={{ user, stores, activeStoreId, loading, login, logout, switchStore, can, refreshMe }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
