import { useState } from 'react'
import { download, qs } from '../../api'
import { Btn, Empty, ErrorBox, Field, PageHead, Spinner, Tabs, useApi, useUi, errMsg } from '../../ui'
import { BarChart, LineChart } from '../../charts'
import { fmtDate, fmtMoney, monthStart, todayTk } from '../../format'
import { Icon } from '../../icons'
import { EXPENSE_CATEGORIES, GROUP_STATUS, METHODS } from '../../../shared/labels'

const GROUPS: Record<string, string> = { attendance: 'Davomat', finance: 'Moliya', teachers: 'O‘qituvchilar', groups: 'Guruhlar' }
const cell = (v: any, type: string) => {
  if (v === null || v === undefined || v === '') return '—'
  if (type === 'money') return fmtMoney(v)
  if (type === 'date') return /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? fmtDate(String(v)) : String(v)
  if (type === 'percent') return `${v}%`
  return String(v)
}

export default function Reports() {
  const { toast } = useUi()
  const list = useApi<any>('/api/reports')
  const subjects = useApi<any>('/api/subjects'), teachers = useApi<any>('/api/teachers/options'), groups = useApi<any>('/api/groups?limit=100&include_archived=1')
  const [grp, setGrp] = useState('attendance'), [key, setKey] = useState('att_period')
  const [p, setP] = useState<any>({ from: monthStart(), to: todayTk(), group_id: '', teacher_id: '', subject_id: '', granularity: '', method: '', status: '', category: '', min_absent: '' })
  const [busy, setBusy] = useState('')
  const def = list.data?.items.find((r: any) => r.key === key)
  const params = Object.fromEntries(Object.entries(p).filter(([k, v]) => v && (k === 'from' || k === 'to' || def?.filters.includes(k))))
  const { data, loading, error, reload } = useApi<any>(def ? `/api/reports/${key}${qs(params)}` : null)
  if (list.loading) return <Spinner />
  if (list.error) return <ErrorBox error={list.error} retry={list.reload} />
  const items = list.data.items.filter((r: any) => r.group === grp)
  const has = (f: string) => def?.filters.includes(f)
  const exp = async (fmt: string) => { setBusy(fmt); try { await download(`/api/reports/${key}${qs({ ...params, format: fmt })}`, `${key}.${fmt}`) } catch (e) { toast(errMsg(e), 'error') } finally { setBusy('') } }
  const set = (k: string, v: string) => setP({ ...p, [k]: v })
  return <>
    <PageHead title="Hisobotlar" sub="Sana oralig‘i va filtrlar bo‘yicha; PDF, Excel va CSV ga yuklab olish" />
    <div className="card"><Tabs value={grp} onChange={g => { setGrp(g); setKey(list.data.items.find((r: any) => r.group === g).key) }} tabs={Object.entries(GROUPS).map(([k, v]) => ({ key: k, label: v }))} /></div>
    <div className="card card-pad mt stack">
      <Field label="Hisobot turi"><select className="select" value={key} onChange={e => setKey(e.target.value)}>{items.map((r: any) => <option key={r.key} value={r.key}>{r.title}</option>)}</select></Field>
      <div className="form-grid">
        <Field label="Dan"><input type="date" className="input" value={p.from} onChange={e => set('from', e.target.value)} /></Field>
        <Field label="Gacha"><input type="date" className="input" value={p.to} onChange={e => set('to', e.target.value)} /></Field>
        {has('granularity') && <Field label="Guruhlash"><select className="select" value={p.granularity} onChange={e => set('granularity', e.target.value)}><option value="">Standart</option><option value="day">Kunlar</option><option value="week">Haftalar</option><option value="month">Oylar</option></select></Field>}
        {has('group_id') && <Field label="Guruh"><select className="select" value={p.group_id} onChange={e => set('group_id', e.target.value)}><option value="">Barchasi</option>{(groups.data?.items ?? []).map((g: any) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></Field>}
        {has('teacher_id') && <Field label="O‘qituvchi"><select className="select" value={p.teacher_id} onChange={e => set('teacher_id', e.target.value)}><option value="">Barchasi</option>{(teachers.data?.items ?? []).map((t: any) => <option key={t.id} value={t.id}>{t.last_name} {t.first_name}</option>)}</select></Field>}
        {has('subject_id') && <Field label="Fan"><select className="select" value={p.subject_id} onChange={e => set('subject_id', e.target.value)}><option value="">Barchasi</option>{(subjects.data?.items ?? []).map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>}
        {has('method') && <Field label="To‘lov usuli"><select className="select" value={p.method} onChange={e => set('method', e.target.value)}><option value="">Barchasi</option>{Object.entries(METHODS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>}
        {has('category') && <Field label="Xarajat turi"><select className="select" value={p.category} onChange={e => set('category', e.target.value)}><option value="">Barchasi</option>{Object.entries(EXPENSE_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>}
        {has('min_absent') && <Field label="Kamida necha marta kelmagan"><input type="number" min={0} className="input" value={p.min_absent} onChange={e => set('min_absent', e.target.value)} /></Field>}
        {has('status') && (key === 'rep_groups' ? <Field label="Holat"><select className="select" value={p.status} onChange={e => set('status', e.target.value)}><option value="">Barchasi</option>{Object.entries(GROUP_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          : key === 'fin_debts' ? <Field label="Holat"><select className="select" value={p.status} onChange={e => set('status', e.target.value)}><option value="">Barchasi</option><option value="unpaid">To‘lov qilinmagan</option><option value="partial">Chala to‘lov</option></select></Field>
          : <Field label="Holat"><select className="select" value={p.status} onChange={e => set('status', e.target.value)}><option value="">Barchasi</option><option value="confirmed">Tasdiqlangan</option><option value="voided">Bekor qilingan</option></select></Field>)}
      </div>
      <div className="row wrap"><Btn variant="secondary" onClick={() => exp('pdf')} loading={busy === 'pdf'}><Icon name="download" size={18} />PDF</Btn><Btn variant="secondary" onClick={() => exp('xlsx')} loading={busy === 'xlsx'}><Icon name="download" size={18} />Excel</Btn><Btn variant="secondary" onClick={() => exp('csv')} loading={busy === 'csv'}><Icon name="download" size={18} />CSV</Btn></div>
    </div>
    <div className="mt">{loading && !data ? <Spinner /> : error || !data ? <ErrorBox error={error || 'Xatolik'} retry={reload} /> : <>
      <div className="grid c4 mb stack-m">{data.summary.map((s: any, i: number) => <div key={i} className="stat"><div className="stat-label">{s.label}</div><div className="stat-value" style={{ fontSize: 22 }}>{cell(s.value, s.type)}</div></div>)}</div>
      {data.chart && data.chart.labels.length > 0 && <div className="card card-pad mb"><h3 className="mb-sm">{data.chart.title}</h3>{data.chart.type === 'line' ? <LineChart labels={data.chart.labels} values={data.chart.values} unit={data.chart.unit ?? ''} /> : <BarChart labels={data.chart.labels} values={data.chart.values} money={data.chart.unit !== 'count'} />}</div>}
      <div className="card">{data.rows.length === 0 ? <Empty icon="📄" title="Tanlangan davr uchun ma’lumot yo‘q" /> : <div className="table-wrap"><table className="table"><thead><tr>{data.columns.map((c: any) => <th key={c.key} className={c.type === 'text' || c.type === 'date' ? '' : 'num'}>{c.label}</th>)}</tr></thead><tbody>{data.rows.slice(0, 200).map((r: any, i: number) => <tr key={i}>{data.columns.map((c: any) => <td key={c.key} className={c.type === 'text' || c.type === 'date' ? '' : 'num'}>{cell(r[c.key], c.type)}</td>)}</tr>)}</tbody></table>{data.rows.length > 200 && <div className="card-body muted small">Birinchi 200 qator ko‘rsatildi. To‘liq ma’lumot uchun yuklab oling ({data.rows.length} qator).</div>}</div>}</div></>}</div>
  </>
}
