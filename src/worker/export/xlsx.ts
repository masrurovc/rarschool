// Minimal, bog‘liqliksiz XLSX yozuvchi (fflate bilan zip). Sarlavha, formatlar, filtr, jami qator, alohida varaq.
import { zipSync, strToU8 } from 'fflate'
import type { ReportResult, Col } from '../reports'

const esc = (s: unknown) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const colName = (i: number) => { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26) } return s }
const serial = (iso: string) => Math.round(Date.parse(iso.slice(0, 10) + 'T00:00:00Z') / 86400000) + 25569

// Uslublar indeksi: 0 oddiy, 1 sarlavha, 2 matn, 3 butun, 4 pul, 5 foiz, 6 sana, 7 jami-matn, 8 jami-pul, 9 jami-butun, 10 sarlavha-katta, 11 meta, 12 jami-foiz
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0"/><numFmt numFmtId="165" formatCode="0.0&quot;%&quot;"/><numFmt numFmtId="166" formatCode="dd.mm.yyyy"/></numFmts>
<fonts count="5"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="16"/><color rgb="FF221435"/><name val="Calibri"/></font><font><i/><sz val="10"/><color rgb="FF6B6478"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF221435"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF1E9D8"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top style="thin"><color rgb="FF221435"/></top><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="13">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment horizontal="left"/></xf>
<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="164" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="1" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="165" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
</cellXfs>
</styleSheet>`

const cell = (ref: string, v: any, style: number, type?: 'n' | 's' | 'f') => {
  if (v === null || v === undefined || v === '') return `<c r="${ref}" s="${style}"/>`
  if (type === 'f') return `<c r="${ref}" s="${style}"><f>${esc(v.f)}</f><v>${v.v}</v></c>`
  if (type === 'n') return `<c r="${ref}" s="${style}"><v>${v}</v></c>`
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`
}
const styleOf = (c: Col) => c.type === 'money' ? 4 : c.type === 'int' ? 3 : c.type === 'percent' ? 5 : c.type === 'date' ? 6 : 2
const totalStyle = (c: Col) => c.type === 'money' ? 8 : c.type === 'int' ? 9 : c.type === 'percent' ? 12 : 7

function dataSheet(r: ReportResult): string {
  const cols = r.columns
  const head = 1 // sarlavha 1-qatorda (filtr uchun qulay)
  let xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
  xml += `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${head}" topLeftCell="A${head + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
  const widths = cols.map((c, i) => {
    const maxLen = Math.max(c.label.length, ...r.rows.slice(0, 300).map(x => String(x[c.key] ?? '').length))
    return Math.min(48, Math.max(c.type === 'text' ? 14 : 12, maxLen + 3))
  })
  xml += `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>`
  xml += `<row r="${head}" ht="28" customHeight="1">${cols.map((c, i) => cell(colName(i) + head, c.label, 1)).join('')}</row>`
  r.rows.forEach((row, ri) => {
    const n = head + 1 + ri
    xml += `<row r="${n}">` + cols.map((c, i) => {
      const v = row[c.key]; const ref = colName(i) + n
      if (v === null || v === undefined || v === '') return cell(ref, null, styleOf(c))
      if (c.type === 'text') return cell(ref, v, 2)
      if (c.type === 'date') return /^\d{4}-\d{2}-\d{2}/.test(String(v)) ? cell(ref, serial(String(v)), 6, 'n') : cell(ref, v, 2)
      const num = Number(v); return Number.isFinite(num) ? cell(ref, num, styleOf(c), 'n') : cell(ref, v, 2)
    }).join('') + `</row>`
  })
  const first = head + 1, last = head + r.rows.length
  let lastRow = Math.max(last, head)
  if (cols.some(c => c.total) && r.rows.length) {
    const n = last + 1; lastRow = n
    xml += `<row r="${n}">` + cols.map((c, i) => {
      const ref = colName(i) + n
      if (i === 0) return cell(ref, 'Jami', 7)
      if (c.total) return cell(ref, { f: `SUBTOTAL(109,${colName(i)}${first}:${colName(i)}${last})`, v: r.rows.reduce((a, x) => a + (Number(x[c.key]) || 0), 0) }, totalStyle(c), 'f')
      return cell(ref, null, 7)
    }).join('') + `</row>`
  }
  xml += `</sheetData>`
  if (r.rows.length) xml += `<autoFilter ref="A${head}:${colName(cols.length - 1)}${last}"/>`
  xml += `<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup orientation="landscape" fitToHeight="0"/></worksheet>`
  return xml
}

function infoSheet(r: ReportResult, generated: string): string {
  const rows: string[] = []
  let n = 1
  const add = (cells: string) => rows.push(`<row r="${n++}">${cells}</row>`)
  add(cell('A1', 'Rar Med School', 10, 's')); add(cell(`A${n}`, r.title, 2)); 
  const tpl = r.key.startsWith('template')
  if (!tpl) { add(cell(`A${n}`, 'Shakllantirilgan:', 11) + cell(`B${n}`, generated, 2)); add(cell(`A${n}`, 'Davr:', 11) + cell(`B${n}`, `${r.from} — ${r.to}`, 2)) }
  for (const f of r.filters) add(cell(`A${n}`, f.label + ':', 11) + cell(`B${n}`, f.value, 2))
  n++
  add(cell(`A${n}`, tpl ? 'Yo‘riqnoma' : 'Asosiy ko‘rsatkichlar', 7) + cell(`B${n}`, '', 7))
  for (const s of r.summary) {
    const st = s.type === 'money' ? 4 : s.type === 'percent' ? 5 : 3
    add(cell(`A${n}`, s.label, 2) + (typeof s.value === 'number' ? cell(`B${n}`, s.value, st, 'n') : cell(`B${n}`, s.value, 2)))
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols><col min="1" max="1" width="34" customWidth="1"/><col min="2" max="2" width="30" customWidth="1"/></cols><sheetData>${rows.join('')}</sheetData></worksheet>`
}

export function toXlsx(r: ReportResult, generated: string): Uint8Array {
  const sheetName = (s: string) => s.replace(/[\\/?*\[\]:]/g, ' ').slice(0, 31)
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${esc(sheetName(r.title))}" sheetId="1" r:id="rId1"/><sheet name="Ko‘rsatkichlar" sheetId="2" r:id="rId2"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${esc(sheetName(r.title))}'!$A$1:$${colName(r.columns.length - 1)}$${Math.max(1, r.rows.length + 1)}</definedName></definedNames></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml': strToU8(STYLES),
    'xl/worksheets/sheet1.xml': strToU8(dataSheet(r)),
    'xl/worksheets/sheet2.xml': strToU8(infoSheet(r, generated))
  }
  return zipSync(files, { level: 6 })
}
