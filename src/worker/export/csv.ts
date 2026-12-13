import type { ReportResult } from '../reports'

const fmtCell = (v: any, type: string): string => {
  if (v === null || v === undefined) return ''
  let s = String(v)
  if (type === 'text' && /^[=+\-@\t\r]/.test(s)) s = "'" + s // CSV/formula injection himoyasi
  return /[",;\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s
}

/** UTF-8 (BOM bilan) — Excel o‘zbekcha belgilarni (o‘, g‘, ʼ) to‘g‘ri ko‘rsatadi. */
export function toCsv(r: ReportResult): Uint8Array {
  const lines: string[] = []
  lines.push(r.columns.map(c => fmtCell(c.label, 'head')).join(','))
  for (const row of r.rows) lines.push(r.columns.map(c => fmtCell(row[c.key], c.type)).join(','))
  const totals = r.columns.some(c => c.total)
  if (totals) lines.push(r.columns.map((c, i) => i === 0 ? 'Jami' : c.total ? String(r.rows.reduce((s, x) => s + (Number(x[c.key]) || 0), 0)) : '').join(','))
  return new TextEncoder().encode('﻿' + lines.join('\r\n') + '\r\n')
}
