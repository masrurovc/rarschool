import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react'
import { api, setCsrf } from './api'

export interface Me { id: number; login: string; role: 'ADMIN' | 'TEACHER'; first_name: string; last_name: string; must_change_password: boolean }
interface AuthCtx { me: Me | null; loading: boolean; login: (l: string, p: string) => Promise<Me>; logout: () => Promise<void>; refresh: () => Promise<void>; unread: number; refreshUnread: () => void }
const Ctx = createContext<AuthCtx>(null as any)
export const useAuth = () => useContext(Ctx)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null)
  const [loading, setLoading] = useState(true)
  const [unread, setUnread] = useState(0)
  const refresh = useCallback(async () => {
    try { const r = await api.get<{ user: Me; csrf: string }>('/api/auth/me'); setCsrf(r.csrf); setMe(r.user) } catch { setMe(null) } finally { setLoading(false) }
  }, [])
  useEffect(() => { refresh() }, [refresh])
  useEffect(() => {
    const out = () => setMe(null); const must = () => refresh()
    window.addEventListener('auth:expired', out); window.addEventListener('auth:must-change', must)
    return () => { window.removeEventListener('auth:expired', out); window.removeEventListener('auth:must-change', must) }
  }, [refresh])
  const refreshUnread = useCallback(() => { api.get<{ unread: number }>('/api/notifications/unread-count').then(r => setUnread(r.unread)).catch(() => {}) }, [])
  // Yengil polling (WebSocket kerak emas): ko‘rinib turgan sahifada har 40 soniyada
  useEffect(() => {
    if (!me || me.must_change_password) return
    refreshUnread()
    const t = setInterval(() => { if (!document.hidden) refreshUnread() }, 40_000)
    const vis = () => { if (!document.hidden) refreshUnread() }
    document.addEventListener('visibilitychange', vis)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis) }
  }, [me, refreshUnread])
  const login = async (l: string, p: string) => {
    const r = await api.post<{ user: Me; csrf: string }>('/api/auth/login', { login: l, password: p })
    setCsrf(r.csrf); setMe(r.user); return r.user
  }
  const logout = async () => { try { await api.post('/api/auth/logout') } catch { /* sessiya allaqachon tugagan */ } setMe(null); setCsrf('') }
  return <Ctx.Provider value={{ me, loading, login, logout, refresh, unread, refreshUnread }}>{children}</Ctx.Provider>
}
