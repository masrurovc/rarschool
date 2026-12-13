export interface Env {
  DB: D1Database
  ASSETS: Fetcher
  // Click Business (ixtiyoriy). Qo‘yilmasa avtomatik to‘lov o‘chiq turadi.
  CLICK_SERVICE_ID?: string
  CLICK_MERCHANT_ID?: string
  CLICK_MERCHANT_USER_ID?: string
  CLICK_SECRET_KEY?: string
}

export interface SessionUser {
  id: number
  login: string
  role: 'ADMIN' | 'TEACHER'
  first_name: string
  last_name: string
  must_change_password: number
}

export type AppVars = {
  user: SessionUser
  sessionId: number
  csrf: string
  ip: string
  ua: string
}

export type AppEnv = { Bindings: Env; Variables: AppVars }
