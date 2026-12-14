import { useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api, download } from '../../api'
import { Badge, Btn, PageHead, useApi, useUi, errMsg } from '../../ui'
import { Icon } from '../../icons'

const TYPES: { key: string; title: string; icon: string; desc: string; order: number }[] = [
  { key: 'teachers', title: 'O‘qituvchilar', icon: '🧑‍🏫', desc: 'Ism, login, vaqtinchalik parol, fanlar', order: 1 },
  { key: 'groups', title: 'Guruhlar', icon: '👥', desc: 'Nom, o‘qituvchi, narx, jadval, sig‘im', order: 2 },
  { key: 'students', title: 'O‘quvchilar', icon: '🎓', desc: 'Ism, telefonlar, guruh', order: 3 },
  { key: 'payments', title: 'To‘lovlar', icon: '💳', desc: 'O‘quvchi, guruh, summa, sana, usul', order: 4 },
  { key: 'expenses', title: 'Xarajatlar', icon: '🧾', desc: 'Tur, summa, sana, manba', order: 5 }
]

const csvOfErrors = (errs: { row: number; errors: string[] }[]) => '﻿' + ['Qator,Xatolik', ...errs.map(e => `${e.row},"${e.errors.join('; ').replace(/"/g, '""')}"`)].join('\n')

export default function ImportPage() {
  const [sp, setSp] = useSearchParams(); const { toast } = useUi()
  const type = TYPES.find(t => t.key === sp.get('type'))?.key ?? 'teachers'
  const info = useApi<any>('/api/import')
  const [file, setFile] = useState<File | null>(null), [check, setCheck] = useState<any>(null), [busy, setBusy] = useState(''), [err, setErr] = useState('')
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null), [result, setResult] = useState<any>(null)
  const ref = useRef<HTMLInputElement>(null)
  const meta = TYPES.find(t => t.key === type)!
  const cols = info.data?.items.find((i: any) => i.key === type)?.columns ?? []
  const reset = () => { setFile(null); setCheck(null); setResult(null); setErr(''); setProgress(null); if (ref.current) ref.current.value = '' }
  const form = (mode: string, extra: Record<string, string> = {}) => { const fd = new FormData(); fd.append('file', file!); fd.append('mode', mode); for (const [k, v] of Object.entries(extra)) fd.append(k, v); return fd }
  const doCheck = async () => { setBusy('check'); setErr(''); setResult(null); try { setCheck(await api.upload(`/api/import/${type}`, form('check'))) } catch (e) { setCheck(null); setErr(errMsg(e)) } finally { setBusy('') } }
  const doCommit = async () => {
    setBusy('commit'); setErr(''); let off = 0, imported = 0, duplicates = 0; const errors: any[] = []
    try {
      for (;;) {
        const r = await api.upload(`/api/import/${type}`, form('commit', { offset: String(off) }))
        imported += r.imported; duplicates += r.duplicates; errors.push(...r.errors); off = r.next_offset
        setProgress({ done: off, total: r.total })
        if (r.done || !r.next_offset) break
      }
      setResult({ imported, duplicates, errors }); setCheck(null); toast(`${imported} ta yozuv import qilindi`, 'success')
    } catch (e) { setErr(`${errMsg(e)} (${imported} ta yozuv avval import qilingan edi — qayta yuklashdan oldin ro‘yxatni tekshiring)`) } finally { setBusy(''); setProgress(null) }
  }
  const dl = () => download(`/api/import/${type}/template`, `${type}-import-shablon.xlsx`).catch(e => toast(errMsg(e), 'error'))
  const bad = check?.rows.filter((r: any) => !r.ok) ?? []

  return <>
    <PageHead title="Import" sub="Ro‘yxatlarni Excel shablon orqali ommaviy yuklash" />
    <div className="grid c3 mb" role="tablist">{TYPES.map(t => <button key={t.key} role="tab" aria-selected={t.key === type} className={`card card-pad linkcard ${t.key === type ? 'selected' : ''}`} style={{ textAlign: 'left', borderColor: t.key === type ? 'var(--gold)' : undefined, outline: t.key === type ? '2px solid var(--gold)' : undefined }} onClick={() => { setSp({ type: t.key }); reset() }}>
      <div style={{ fontSize: 26 }}>{t.icon}</div><b>{t.title}</b><div className="muted small">{t.desc}</div></button>)}</div>

    <div className="card card-pad stack">
      <h3>{meta.title}: 3 qadam</h3>
      <div className="alert info">Tavsiya etilgan tartib: <b>o‘qituvchilar → guruhlar → o‘quvchilar → to‘lovlar</b>. Xarajatlar mustaqil. Har bir keyingi ro‘yxat oldingisiga bog‘lanadi.</div>
      <div className="stack gap-sm"><b>1. Shablonni yuklab oling</b>
        <div className="row wrap"><Btn variant="secondary" onClick={dl}><Icon name="download" size={18} />{meta.title} shabloni (.xlsx)</Btn></div>
        <div className="muted small">Ustunlar: {cols.map((c: any) => <Badge key={c.label} kind={c.required ? 'gold' : ''}>{c.label.replace(/ \*$/, '')}{c.required ? ' *' : ''}</Badge>)} Shablonning 2-varag‘ida har bir ustun uchun yo‘riqnoma bor.</div></div>
      <div className="stack gap-sm"><b>2. To‘ldirib yuklang</b>
        <input ref={ref} type="file" accept=".xlsx,.csv" className="input" aria-label="Import fayli" onChange={e => { setFile(e.target.files?.[0] ?? null); setCheck(null); setResult(null); setErr('') }} />
        <div><Btn loading={busy === 'check'} disabled={!file || !!busy} onClick={doCheck}>Tekshirish</Btn></div></div>
      {err && <div className="alert error" role="alert">{err}</div>}

      {check && <div className="stack"><b>3. Natijani ko‘rib chiqing</b>
        <div className="row wrap"><Badge kind="success">To‘g‘ri: {check.valid}</Badge><Badge kind={check.invalid ? 'danger' : ''}>Xatolik: {check.invalid}</Badge><Badge>Jami qator: {check.total}</Badge></div>
        {bad.length > 0 && <div className="table-wrap" style={{ maxHeight: 320, overflow: 'auto' }}><table className="table"><thead><tr><th>Qator</th><th>Yozuv</th><th>Xatolik</th></tr></thead><tbody>{bad.map((r: any) => <tr key={r.row}><td>{r.row}</td><td>{r.label}</td><td style={{ color: 'var(--danger)' }}>{r.errors.join('; ')}</td></tr>)}</tbody></table></div>}
        {check.valid > 0 ? <div className="row wrap"><Btn loading={busy === 'commit'} disabled={!!busy} onClick={doCommit}>{check.valid} ta yozuvni import qilish</Btn>{bad.length > 0 && <span className="muted small">Xatoli qatorlar import qilinmaydi — faylni to‘g‘rilab, ularni qayta yuklashingiz mumkin.</span>}</div> : <div className="alert warn">Import qilinadigan to‘g‘ri qator yo‘q. Faylni to‘g‘rilab, qayta tekshiring.</div>}
        {progress && <div><div className="progress"><i style={{ width: `${(progress.done / progress.total) * 100}%` }} /></div><div className="muted small">{progress.done} / {progress.total} qator qayta ishlandi…</div></div>}</div>}

      {result && <div className="stack"><div className={`alert ${result.errors.length ? 'warn' : 'success'}`}>Import yakunlandi: <b>{result.imported}</b> ta qo‘shildi{result.duplicates ? `, ${result.duplicates} ta avvaldan bor edi` : ''}{result.errors.length ? `, ${result.errors.length} ta qator o‘tkazib yuborildi` : ''}.</div>
        {result.errors.length > 0 && <><div className="table-wrap" style={{ maxHeight: 280, overflow: 'auto' }}><table className="table"><thead><tr><th>Qator</th><th>Xatolik</th></tr></thead><tbody>{result.errors.map((e: any) => <tr key={e.row}><td>{e.row}</td><td>{e.errors.join('; ')}</td></tr>)}</tbody></table></div>
          <div><Btn variant="secondary" onClick={() => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csvOfErrors(result.errors)], { type: 'text/csv;charset=utf-8' })); a.download = `${type}-import-xatolar.csv`; a.click() }}><Icon name="download" size={18} />Xatolar hisobotini yuklab olish</Btn></div></>}
        <div><Btn variant="secondary" onClick={reset}>Yangi fayl yuklash</Btn></div></div>}
    </div>
  </>
}
