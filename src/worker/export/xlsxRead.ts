// Minimal XLSX o‘quvchi (import uchun): birinchi varaq, umumiy satrlar, inline satrlar.
import { unzipSync, strFromU8 } from 'fflate'

const unesc = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&')
const colIdx = (ref: string) => { const m = /^([A-Z]+)/.exec(ref)!; let n = 0; for (const ch of m[1]) n = n * 26 + ch.charCodeAt(0) - 64; return n - 1 }

export function readXlsx(data: Uint8Array): string[][] {
  let files: Record<string, Uint8Array>
  try { files = unzipSync(data, { filter: f => /^xl\/(worksheets\/sheet\d+\.xml|sharedStrings\.xml|workbook\.xml)$/.test(f.name) && f.originalSize < 20_000_000 }) }
  catch { throw new Error('Fayl Excel (.xlsx) formatida emas yoki buzilgan') }
  const shared: string[] = []
  if (files['xl/sharedStrings.xml']) {
    for (const m of strFromU8(files['xl/sharedStrings.xml']).matchAll(/<si>([\s\S]*?)<\/si>/g)) {
      shared.push(unesc([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join('')))
    }
  }
  const name = Object.keys(files).filter(f => /worksheets\/sheet\d+\.xml$/.test(f)).sort()[0]
  if (!name) throw new Error('Excel faylda varaq topilmadi')
  const rows: string[][] = []
  for (const rm of strFromU8(files[name]).matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: string[] = []
    for (const cm of rm[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1], inner = cm[2] ?? ''
      const ref = /r="([A-Z]+\d+)"/.exec(attrs)?.[1]; if (!ref) continue
      const t = /t="(\w+)"/.exec(attrs)?.[1]
      let v = ''
      if (t === 's') v = shared[Number(/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1])] ?? ''
      else if (t === 'inlineStr') v = unesc([...inner.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join(''))
      else v = unesc(/<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? '')
      row[colIdx(ref)] = v.trim()
    }
    rows.push(Array.from(row, x => x ?? ''))
  }
  return rows
}

export function parseCsv(text: string): string[][] {
  text = text.replace(/^﻿/, '')
  const delim = (text.split('\n')[0].match(/;/g)?.length ?? 0) > (text.split('\n')[0].match(/,/g)?.length ?? 0) ? ';' : ','
  const rows: string[][] = []; let row: string[] = [], cur = '', q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++ } else q = false } else cur += ch }
    else if (ch === '"') q = true
    else if (ch === delim) { row.push(cur.trim()); cur = '' }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cur.trim()); rows.push(row); row = []; cur = '' }
    else cur += ch
  }
  if (cur || row.length) { row.push(cur.trim()); rows.push(row) }
  return rows.filter(r => r.some(c => c))
}
