import { Hono } from 'hono'
import type { AppEnv } from '../env'
import { requireAuth, requireRole } from '../auth'
import { buildReport, REPORTS, ReportParams } from '../reports'
import { toCsv } from '../export/csv'
import { toXlsx } from '../export/xlsx'
import { toPdf } from '../export/pdf'
import { bad, todayTk } from '../util'
import { audit } from '../audit'

const app = new Hono<AppEnv>()
app.use('*', requireAuth, requireRole('ADMIN'))

const params = (c: any): ReportParams => {
  const q = c.req.query() as Record<string, string>
  const { format: _f, ...rest } = q
  return rest
}

app.get('/', (c) => c.json({ items: REPORTS }))

const generatedStamp = () => {
  const d = new Date(Date.now() + 5 * 3600_000).toISOString()
  return `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)} ${d.slice(11, 16)}`
}

let fontCache: Promise<{ regular: Uint8Array; bold: Uint8Array; logo: Uint8Array }> | null = null
async function assets(c: any) {
  fontCache ??= (async () => {
    const get = async (p: string) => {
      const r = await c.env.ASSETS.fetch(new Request('https://assets.local' + p))
      if (!r.ok) throw new Error('Resurs topilmadi: ' + p)
      return new Uint8Array(await r.arrayBuffer())
    }
    return { regular: await get('/fonts/DejaVuSans.ttf'), bold: await get('/fonts/DejaVuSans-Bold.ttf'), logo: await get('/logo-pdf.png') }
  })().catch(e => { fontCache = null; throw e })
  return fontCache
}

app.get('/:key', async (c) => {
  const key = c.req.param('key')
  const res = await buildReport(c.env.DB, key, params(c))
  const format = c.req.query('format')
  if (!format || format === 'json') return c.json(res)
  const stamp = generatedStamp()
  const fname = `${key}_${res.from}_${res.to}`
  let bytes: Uint8Array, type: string, ext: string
  if (format === 'csv') { bytes = toCsv(res); type = 'text/csv; charset=utf-8'; ext = 'csv' }
  else if (format === 'xlsx') { bytes = toXlsx(res, stamp); type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'; ext = 'xlsx' }
  else if (format === 'pdf') { bytes = await toPdf(res, stamp, await assets(c)); type = 'application/pdf'; ext = 'pdf' }
  else throw bad('Format noto‘g‘ri (pdf, xlsx, csv)')
  await audit(c.env.DB, c, { action: 'report.export', entity: 'report', entityId: key, details: { format, from: res.from, to: res.to, rows: res.rows.length } })
  return new Response(bytes, { headers: { 'Content-Type': type, 'Content-Disposition': `attachment; filename="${fname}.${ext}"`, 'Cache-Control': 'no-store' } })
})

export default app
