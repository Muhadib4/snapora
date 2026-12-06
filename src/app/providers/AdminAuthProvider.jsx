import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { adminRequest, apiRequest } from "../../services/api";

const AdminAuthContext = createContext(null);

export function AdminAuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(false);

  const clearSession = useCallback(() => setSession(null), []);

  useEffect(() => {
    const expire = () => clearSession();
    window.addEventListener("snapora:admin-unauthorized", expire);
    return () => window.removeEventListener("snapora:admin-unauthorized", expire);
  }, [clearSession]);

  useEffect(() => {
    if (!session) return undefined;
    const delay = Math.max(0, new Date(session.expiresAt).getTime() - Date.now());
    const timer = window.setTimeout(clearSession, delay);
    return () => window.clearTimeout(timer);
  }, [session, clearSession]);

  const login = useCallback(async (username, password) => {
    setLoading(true);
    try {
      const result = await apiRequest("/api/admin/login", {
        method: "POST",
        body: { username, password },
      });
      setSession(result);
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    const current = session;
    clearSession();
    if (!current) return;
    try {
      await adminRequest(current.token, "/api/admin/logout", { method: "POST" });
    } catch (error) {
      if (error.status !== 401) throw error;
    }
  }, [session, clearSession]);

  const value = useMemo(() => ({
    authenticated: Boolean(session),
    loading,
    token: session?.token || null,
    expiresAt: session?.expiresAt || null,
    login,
    logout,
  }), [session, loading, login, logout]);

  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>;
}

export function useAdminAuth() {
  const context = useContext(AdminAuthContext);
  if (!context) throw new Error("useAdminAuth must be used inside AdminAuthProvider.");
  return context;
}

export function useAdminApi() {
  const { token } = useAdminAuth();
  return useCallback(async (path, options) => {
    try {
      return await adminRequest(token, path, options);
    } catch (error) {
      if (error.status === 401) window.dispatchEvent(new Event("snapora:admin-unauthorized"));
      throw error;
    }
  }, [token]);
}
