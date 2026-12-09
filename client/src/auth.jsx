import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import api from './api.js';

export const R = { SA: 'SUPER_ADMIN', EA: 'EXAM_ADMIN', OP: 'OPERATOR', EX: 'EXAMINER', CT: 'CONTROLLER', AU: 'AUDITOR' };
const Ctx = createContext(null);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(undefined); // undefined = still checking
  useEffect(() => {
    (async () => {
      try { setUser((await api.get('/auth/me')).data.user); }
      catch { try { setUser((await api.post('/auth/refresh')).data.user); } catch { setUser(null); } }
    })();
    const expired = () => setUser(null);
    window.addEventListener('auth:expired', expired);
    return () => window.removeEventListener('auth:expired', expired);
  }, []);
  const login = useCallback(async (email, password) => { setUser((await api.post('/auth/login', { email, password })).data.user); }, []);
  const logout = useCallback(async () => { try { await api.post('/auth/logout'); } finally { setUser(null); } }, []);
  const has = useCallback((...roles) => !!user?.roles.some((r) => roles.includes(r)), [user]);
  return <Ctx.Provider value={{ user, login, logout, has }}>{children}</Ctx.Provider>;
}
