import { MONTHS } from '../shared/labels'
export const fmtMoney = (n: number | null | undefined) => (n == null ? '—' : String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '))
export const som = (n: number | null | undefined) => `${fmtMoney(n)} so‘m`
export const fmtDate = (d?: string | null) => (d ? `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}` : '—')
export const fmtDateTime = (iso?: string | null) => {
  if (!iso) return '—'
  const d = new Date(new Date(iso).getTime() + 5 * 3600_000).toISOString()
  return `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)} ${d.slice(11, 16)}`
}
export const timeAgo = (iso: string) => {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return 'hozir'; if (s < 3600) return `${Math.floor(s / 60)} daq. oldin`; if (s < 86400) return `${Math.floor(s / 3600)} soat oldin`
  return fmtDateTime(iso)
}
export const todayTk = () => new Date(Date.now() + 5 * 3600_000).toISOString().slice(0, 10)
export const addDays = (d: string, n: number) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)
export const monthStart = (d = todayTk()) => d.slice(0, 7) + '-01'
export const fmtPeriod = (p: string) => `${MONTHS[Number(p.slice(5, 7))]} ${p.slice(0, 4)}`
export const fmtPhone = (p?: string | null) => p ? p.replace(/^\+998(\d{2})(\d{3})(\d{2})(\d{2})$/, '+998 $1 $2 $3 $4') : '—'
export const fullName = (o: { first_name: string; last_name: string }) => `${o.last_name} ${o.first_name}`
export const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36))
export const scheduleText = (s: { weekday: number; start_time: string; end_time: string }[]) => {
  if (!s?.length) return '—'
  const names = ['', 'Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya']
  return `${s.map(x => names[x.weekday]).join(', ')} • ${s[0].start_time}–${s[0].end_time}`
}
