// PDF hisobot: logotip, KPI, grafik, jadval, sahifa raqamlari. Shrift: DejaVu Sans (o‘zbekcha ʻ belgilarini qo‘llaydi).
import { PDFDocument, rgb, PDFFont, PDFPage } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import type { ReportResult, Col } from '../reports'

const PURPLE = rgb(0.133, 0.078, 0.208), GOLD = rgb(0.82, 0.733, 0.584), INK = rgb(0.13, 0.11, 0.17), MUTED = rgb(0.42, 0.39, 0.47)
const LINE = rgb(0.88, 0.86, 0.83), ZEBRA = rgb(0.972, 0.962, 0.945), CREAM = rgb(0.945, 0.914, 0.847)

const nf = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
export function fmtValue(v: any, c: { type: string }): string {
  if (v === null || v === undefined || v === '') return ''
  if (c.type === 'money') return nf(Number(v))
  if (c.type === 'int') return nf(Number(v))
  if (c.type === 'percent') return Number(v).toFixed(1) + '%'
  if (c.type === 'date' && /^\d{4}-\d{2}-\d{2}/.test(String(v))) { const [y, m, d] = String(v).slice(0, 10).split('-'); return `${d}.${m}.${y}` }
  return String(v)
}

function fit(font: PDFFont, text: string, size: number, maxW: number): string {
  if (font.widthOfTextAtSize(text, size) <= maxW) return text
  let t = text
  while (t.length > 1 && font.widthOfTextAtSize(t + '…', size) > maxW) t = t.slice(0, -1)
  return t + '…'
}
function wrap(font: PDFFont, text: string, size: number, maxW: number, maxLines = 3): string[] {
  const words = text.split(/\s+/); const lines: string[] = []; let cur = ''
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w
    if (font.widthOfTextAtSize(t, size) <= maxW) cur = t
    else { if (cur) lines.push(cur); cur = w }
  }
  if (cur) lines.push(cur)
  const out = lines.slice(0, maxLines).map(l => fit(font, l, size, maxW))
  if (lines.length > maxLines) out[maxLines - 1] = fit(font, out[maxLines - 1] + '…', size, maxW)
  return out.length ? out : ['']
}

export async function toPdf(r: ReportResult, generated: string, assets: { regular: Uint8Array; bold: Uint8Array; logo: Uint8Array }): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  pdf.registerFontkit(fontkit)
  pdf.setTitle(r.title); pdf.setAuthor('Rar Med School'); pdf.setCreator('Rar Med School')
  const font = await pdf.embedFont(assets.regular, { subset: true })
  const bold = await pdf.embedFont(assets.bold, { subset: true })
  const logo = await pdf.embedPng(assets.logo)
  const landscape = r.columns.length > 6
  const W = landscape ? 841.89 : 595.28, H = landscape ? 595.28 : 841.89
  const M = 36, contentW = W - 2 * M
  let page: PDFPage, y = 0
  const pages: PDFPage[] = []

  const newPage = (first = false) => {
    page = pdf.addPage([W, H]); pages.push(page)
    if (first) return
    page.drawRectangle({ x: 0, y: H - 34, width: W, height: 34, color: PURPLE })
    page.drawImage(logo, { x: M, y: H - 30, width: 26, height: 26 })
    page.drawText('Rar Med School', { x: M + 34, y: H - 21, size: 10, font: bold, color: GOLD })
    page.drawText(fit(font, r.title, 9, contentW - 180), { x: W - M - Math.min(font.widthOfTextAtSize(r.title, 9), contentW - 180), y: H - 21, size: 9, font, color: rgb(1, 1, 1) })
    y = H - 56
  }

  // ── Birinchi sahifa sarlavhasi ──
  newPage(true)
  page!.drawRectangle({ x: 0, y: H - 96, width: W, height: 96, color: PURPLE })
  page!.drawImage(logo, { x: M, y: H - 84, width: 68, height: 68 })
  page!.drawText('RAR MED SCHOOL', { x: M + 84, y: H - 44, size: 20, font: bold, color: GOLD })
  page!.drawText('Davomat va to‘lov boshqaruv platformasi', { x: M + 84, y: H - 62, size: 9.5, font, color: rgb(0.85, 0.82, 0.9) })
  y = H - 96 - 28
  page!.drawText(fit(bold, r.title, 17, contentW), { x: M, y, size: 17, font: bold, color: PURPLE })
  y -= 18
  const meta: string[] = [`Davr: ${fmtValue(r.from, { type: 'date' })} — ${fmtValue(r.to, { type: 'date' })}`, `Shakllantirilgan: ${generated}`, ...r.filters.map(f => `${f.label}: ${f.value}`)]
  page!.drawText(fit(font, meta.join('   •   '), 9, contentW), { x: M, y, size: 9, font, color: MUTED })
  y -= 22

  // ── KPI ──
  if (r.summary.length) {
    const per = Math.min(r.summary.length, landscape ? 5 : 4), gap = 8
    const bw = (contentW - gap * (per - 1)) / per
    r.summary.slice(0, per * 2).forEach((s, i) => {
      const row = Math.floor(i / per), col = i % per
      const x = M + col * (bw + gap), top = y - row * 52
      page!.drawRectangle({ x, y: top - 44, width: bw, height: 44, color: ZEBRA, borderColor: LINE, borderWidth: 0.6 })
      page!.drawRectangle({ x, y: top - 44, width: 3, height: 44, color: GOLD })
      page!.drawText(fit(font, s.label, 8, bw - 14), { x: x + 10, y: top - 16, size: 8, font, color: MUTED })
      const val = typeof s.value === 'number' ? fmtValue(s.value, { type: s.type }) + (s.type === 'money' ? ' so‘m' : '') : String(s.value)
      page!.drawText(fit(bold, val, 13, bw - 14), { x: x + 10, y: top - 34, size: 13, font: bold, color: PURPLE })
    })
    y -= Math.ceil(Math.min(r.summary.length, per * 2) / per) * 52 + 6
  }

  // ── Grafik ──
  if (r.chart && r.chart.values.length) {
    const ch = 130
    if (y - ch - 30 < 60) newPage()
    page!.drawText(fit(bold, r.chart.title, 10, contentW), { x: M, y, size: 10, font: bold, color: INK })
    y -= 8
    const gx = M + 40, gw = contentW - 48, gy = y - ch + 18, gh = ch - 40
    const vals = r.chart.values, max = Math.max(...vals, 1), min = Math.min(0, ...vals), range = max - min || 1
    for (let i = 0; i <= 4; i++) {
      const yy = gy + (gh * i) / 4
      page!.drawLine({ start: { x: gx, y: yy }, end: { x: gx + gw, y: yy }, thickness: 0.4, color: LINE })
      const lab = nf(min + (range * i) / 4) + (r.chart.unit ?? '')
      page!.drawText(lab, { x: gx - 4 - font.widthOfTextAtSize(lab, 6.5), y: yy - 2, size: 6.5, font, color: MUTED })
    }
    const n = vals.length, step = gw / n
    const yOf = (v: number) => gy + ((v - min) / range) * gh
    if (r.chart.type === 'bar') {
      const bw = Math.min(40, step * 0.6)
      vals.forEach((v, i) => {
        const x = gx + step * i + (step - bw) / 2, y0 = yOf(0), y1 = yOf(v)
        page!.drawRectangle({ x, y: Math.min(y0, y1), width: bw, height: Math.max(0.5, Math.abs(y1 - y0)), color: i % 2 ? GOLD : PURPLE })
      })
    } else {
      for (let i = 1; i < n; i++) page!.drawLine({ start: { x: gx + step * (i - 1) + step / 2, y: yOf(vals[i - 1]) }, end: { x: gx + step * i + step / 2, y: yOf(vals[i]) }, thickness: 1.6, color: PURPLE })
      vals.forEach((v, i) => page!.drawCircle({ x: gx + step * i + step / 2, y: yOf(v), size: 2, color: GOLD }))
    }
    const every = Math.ceil(n / Math.floor(gw / 46))
    r.chart.labels.forEach((l, i) => {
      if (i % every) return
      const t = fit(font, fmtValue(l, { type: /^\d{4}-\d{2}-\d{2}$/.test(l) ? 'date' : 'text' }), 6.5, Math.max(30, step * every - 4))
      page!.drawText(t, { x: gx + step * i + step / 2 - font.widthOfTextAtSize(t, 6.5) / 2, y: gy - 11, size: 6.5, font, color: MUTED })
    })
    y -= ch + 16
  }

  // ── Jadval ──
  const cols = r.columns
  const weights = cols.map(c => c.type === 'text' ? Math.min(3, Math.max(1.2, Math.max(c.label.length, ...r.rows.slice(0, 60).map(x => String(x[c.key] ?? '').length)) / 12)) : c.type === 'money' ? 1.35 : c.type === 'date' ? 1.1 : 0.9)
  const tw = weights.reduce((a, b) => a + b, 0)
  const widths = weights.map(w => (w / tw) * contentW)
  const fs = cols.length > 8 ? 7.2 : 8
  const pad = 4
  const drawHeader = () => {
    page!.drawRectangle({ x: M, y: y - 22, width: contentW, height: 22, color: PURPLE })
    let x = M
    cols.forEach((c, i) => {
      const lines = wrap(bold, c.label, fs, widths[i] - pad * 2, 2)
      lines.forEach((ln, li) => {
        const w = bold.widthOfTextAtSize(ln, fs)
        const tx = c.type === 'text' ? x + pad : x + widths[i] - pad - w
        page!.drawText(ln, { x: tx, y: y - 9 - li * (fs + 1) - (lines.length === 1 ? 4 : 0), size: fs, font: bold, color: rgb(1, 1, 1) })
      })
      x += widths[i]
    })
    y -= 22
  }
  if (y < 110) newPage()
  if (!r.rows.length) {
    page!.drawText('Tanlangan davr va filtrlar bo‘yicha ma‘lumot topilmadi.', { x: M, y: y - 10, size: 10, font, color: MUTED })
  } else {
    drawHeader()
    const drawRow = (vals: string[], idx: number, isTotal = false) => {
      const lines = cols.map((c, i) => c.type === 'text' ? wrap(isTotal ? bold : font, vals[i], fs, widths[i] - pad * 2, 3) : [fit(isTotal ? bold : font, vals[i], fs, widths[i] - pad * 2)])
      const rh = Math.max(...lines.map(l => l.length)) * (fs + 2) + 6
      if (y - rh < 48) { newPage(); drawHeader() }
      if (isTotal) page!.drawRectangle({ x: M, y: y - rh, width: contentW, height: rh, color: CREAM })
      else if (idx % 2) page!.drawRectangle({ x: M, y: y - rh, width: contentW, height: rh, color: ZEBRA })
      let x = M
      cols.forEach((c, i) => {
        lines[i].forEach((ln, li) => {
          const f = isTotal ? bold : font
          const w = f.widthOfTextAtSize(ln, fs)
          page!.drawText(ln, { x: c.type === 'text' ? x + pad : x + widths[i] - pad - w, y: y - fs - 3 - li * (fs + 2), size: fs, font: f, color: INK })
        })
        x += widths[i]
      })
      page!.drawLine({ start: { x: M, y: y - rh }, end: { x: M + contentW, y: y - rh }, thickness: 0.3, color: LINE })
      y -= rh
    }
    const MAX_ROWS = 2500
    r.rows.slice(0, MAX_ROWS).forEach((row, i) => drawRow(cols.map(c => fmtValue(row[c.key], c)), i))
    if (cols.some(c => c.total)) drawRow(cols.map((c, i) => i === 0 ? 'Jami' : c.total ? fmtValue(r.rows.reduce((s, x) => s + (Number(x[c.key]) || 0), 0), c) : ''), 0, true)
    if (r.rows.length > MAX_ROWS) { y -= 6; page!.drawText(`Eslatma: PDF da dastlabki ${MAX_ROWS} qator ko‘rsatildi. To‘liq ro‘yxat uchun XLSX/CSV dan foydalaning.`, { x: M, y: y - 8, size: 8, font, color: MUTED }) }
  }

  // ── Pastki qism: sahifa raqamlari ──
  pages.forEach((pg, i) => {
    pg.drawLine({ start: { x: M, y: 30 }, end: { x: W - M, y: 30 }, thickness: 0.5, color: LINE })
    pg.drawText('Rar Med School • ' + r.title, { x: M, y: 18, size: 7.5, font, color: MUTED })
    const t = `Sahifa ${i + 1} / ${pages.length}`
    pg.drawText(t, { x: W - M - font.widthOfTextAtSize(t, 7.5), y: 18, size: 7.5, font, color: MUTED })
  })
  return pdf.save()
}
