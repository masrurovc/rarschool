import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api } from '../api'
import { useAuth } from '../auth'
import { Badge, Btn, DebtText, Empty, ErrorBox, Field, Modal, MoneyInput, PageHead, PayBadge, Spinner, Stat, StudentStatusBadge, Tabs, useApi, useSubmit, useUi, errMsg } from '../ui'
import { fmtDate, fmtDateTime, fmtPeriod, fmtPhone, fullName, som, todayTk } from '../format'
import { ATT_STATUS, METHODS } from '../../shared/labels'
import { StudentFormModal } from '../components/Forms'
import { PaymentFormModal } from '../components/Pickers'
import { Icon } from '../icons'

const attKind: Record<string, string> = { present: 'success', late: 'warning', absent: 'danger', excused: 'info' }

function ActionModal({ title, onClose, onSubmit, children, submitText = 'Saqlash', danger }: { title: string; onClose: () => void; onSubmit: () => Promise<any>; children: React.ReactNode; submitText?: string; danger?: boolean }) {
  const { busy, error, run } = useSubmit()
  return <Modal title={title} onClose={onClose} footer={<><Btn variant="secondary" onClick={onClose}>Bekor qilish</Btn><Btn variant={danger ? 'danger' : 'primary'} loading={busy} onClick={() => run(onSubmit)}>{submitText}</Btn></>}><div className="stack">{error && <div className="alert error" role="alert">{error}</div>}{children}</div></Modal>
}

export default function StudentProfile() {
  const { id } = useParams(); const { me } = useAuth(); const nav = useNavigate(); const { toast, confirm } = useUi()
  const isAdmin = me!.role === 'ADMIN'
  const { data, loading, error, reload } = useApi<any>(`/api/students/${id}`)
  const groups = useApi<any>(isAdmin ? '/api/groups?limit=200' : null)
  const [tab, setTab] = useState('general')
  const [modal, setModal] = useState<null | 'edit' | 'pay' | 'join' | 'transfer' | 'remove' | 'freeze' | 'price' | 'void' | 'refund' | 'debt'>(null)
  const [target, setTarget] = useState<any>(null)
  const [f, setF] = useState<any>({})
  if (loading && !data) return <Spinner />
  if (error || !data) return <ErrorBox error={error || 'Topilmadi'} retry={reload} />
  const s = data.student
  const active = data.memberships.filter((m: any) => !m.left_at)
  const open = (m: typeof modal, init: any = {}, tgt: any = null) => { setF(init); setTarget(tgt); setModal(m) }
  const done = (msg: string) => { toast(msg, 'success'); setModal(null); reload() }
  const gOptions = (groups.data?.items ?? []).filter((g: any) => g.status !== 'archived')
  const attBadge = (st: string) => <Badge kind={attKind[st]}>{ATT_STATUS[st]}</Badge>
  const archive = async () => { if (await confirm({ title: s.status === 'archived' ? 'Arxivdan qaytarish' : 'O‘quvchini arxivlash', message: s.status === 'archived' ? undefined : 'Barcha guruhlardan chiqariladi, tarix saqlanadi.', danger: s.status !== 'archived', confirmText: s.status === 'archived' ? 'Qaytarish' : 'Arxivlash' })) { try { await api.post(`/api/students/${id}/${s.status === 'archived' ? 'restore' : 'archive'}`); done('Bajarildi') } catch (e) { toast(errMsg(e), 'error') } } }
  const endFreeze = async (fr: any) => { if (await confirm({ title: 'Qayta faollashtirish', message: 'Muzlatish bekor qilinadi, o‘quvchi davomat ro‘yxatiga qaytadi.', confirmText: 'Faollashtirish' })) { try { await api.post(`/api/students/${id}/freezes/${fr.id}/end`); done('O‘quvchi qayta faollashtirildi') } catch (e) { toast(errMsg(e), 'error') } } }
  const tabs = isAdmin ? [{ key: 'general', label: 'Umumiy' }, { key: 'attendance', label: 'Davomat' }, { key: 'payments', label: 'To‘lovlar' }, { key: 'freeze', label: 'Muzlatish va narx' }] : [{ key: 'general', label: 'Umumiy' }, { key: 'attendance', label: 'Davomat' }]
  const sm = data.attendance_summary

  return (
    <>
      <div className="row" style={{ marginBottom: 8 }}><Btn variant="ghost" size="sm" onClick={() => nav(-1)}><Icon name="back" size={18} />Orqaga</Btn></div>
      <PageHead title={fullName(s)} sub={<span className="row wrap" style={{ gap: 8 }}><StudentStatusBadge status={s.status} />{data.frozen_now && <Badge kind="frozen" dot>Muzlatilgan</Badge>}<span>Qabul: {fmtDate(s.admitted_at)}</span></span>}
        actions={isAdmin ? <>
          <Btn onClick={() => open('pay', {}, null)}><Icon name="wallet" size={18} />To‘lov qabul qilish</Btn>
          <Btn variant="secondary" onClick={() => open('edit')}><Icon name="edit" size={18} />Tahrirlash</Btn>
          <Btn variant="secondary" onClick={() => open('join', { group_id: '' })}><Icon name="plus" size={18} />Guruhga qo‘shish</Btn>
        </> : undefined} />
      <div className="grid c4 mb stack-m">
        <Stat label="Jami to‘langan" value={som(data.totals.paid)} /><Stat label="Jami qarzdorlik" value={som(data.totals.debt)} danger={data.totals.debt > 0} />
        <Stat label="Davomat" value={sm?.total ? `${Math.round(((sm.present + sm.late) / sm.total) * 100)}%` : '—'} sub={`${sm?.total ?? 0} ta dars belgisi`} />
        <Stat label="Kelmagan" value={sm?.absent ?? 0} sub={`Sababli: ${sm?.excused ?? 0} • Kechikkan: ${sm?.late ?? 0}`} />
      </div>
      <div className="card">
        <Tabs value={tab} onChange={setTab} tabs={tabs} />
        {tab === 'general' && <div className="card-body stack">
          <dl className="kv"><dt>Telefon</dt><dd>{s.phone ? <a href={`tel:${s.phone}`}>{fmtPhone(s.phone)}</a> : '—'}</dd><dt>Otasining telefoni</dt><dd>{s.father_phone ? <a href={`tel:${s.father_phone}`}>{fmtPhone(s.father_phone)}</a> : '—'}</dd><dt>Onasining telefoni</dt><dd>{s.mother_phone ? <a href={`tel:${s.mother_phone}`}>{fmtPhone(s.mother_phone)}</a> : '—'}</dd>{isAdmin && <><dt>Ichki izoh</dt><dd style={{ fontWeight: 400 }}>{s.internal_note || '—'}</dd></>}</dl>
          <div className="divider" /><h3>Joriy guruhlar</h3>
          {active.length === 0 ? <div className="muted">Hozir hech qaysi guruhda emas</div> : active.map((m: any) => {
            const b = data.balances.find((x: any) => x.group_id === m.group_id)
            return <div key={m.id} className="card card-pad stack gap-sm"><div className="row between wrap"><div><Link to={`${isAdmin ? '/admin' : '/teacher'}/groups/${m.group_id}`}><b>{m.group_name}</b></Link> <span className="muted small">• {m.subject_name} • {som(m.monthly_price)}/oy • {fmtDate(m.joined_at)} dan</span></div>
              <div className="row">{b && <><PayBadge status={data.frozen_now ? 'frozen' : b.status} /><DebtText status={b.status} debt={b.debt} /></>}</div></div>
              {isAdmin && <div className="row wrap"><Btn size="sm" variant="secondary" onClick={() => open('transfer', { to: '', note: '', date: todayTk() }, m)}><Icon name="swap" size={16} />Boshqa guruhga ko‘chirish</Btn><Btn size="sm" variant="secondary" onClick={() => open('remove', { reason: 'removed', date: todayTk() }, m)}>Guruhdan chiqarish</Btn></div>}</div>
          })}
          <h3>Guruhlar tarixi</h3>
          <div className="table-wrap"><table className="table"><thead><tr><th>Guruh</th><th>Kirgan</th><th>Chiqqan</th><th>Sabab</th></tr></thead><tbody>{data.memberships.map((m: any) => <tr key={m.id}><td>{m.group_name}</td><td>{fmtDate(m.joined_at)}</td><td>{fmtDate(m.left_at)}</td><td>{m.left_at ? ({ transferred: `Ko‘chirildi → ${m.moved_to_name ?? ''}`, removed: 'Chiqarildi', completed: 'Kursni tugatdi', archived: 'Arxivlandi' } as any)[m.end_reason] : <Badge kind="success">Faol</Badge>}</td></tr>)}</tbody></table></div>
          {isAdmin && <div className="row wrap"><Btn variant="danger-ghost" size="sm" onClick={archive}><Icon name="archive" size={16} />{s.status === 'archived' ? 'Arxivdan qaytarish' : 'Arxivga o‘tkazish'}</Btn></div>}
        </div>}
        {tab === 'attendance' && (data.attendance.length === 0 ? <Empty icon="list" title="Davomat yozuvlari yo‘q" /> : <div className="cards-list">{data.attendance.map((a: any, i: number) => <div key={i} className="list-card"><div className="row between"><b>{fmtDate(a.lesson_date)}</b>{attBadge(a.status)}</div><span className="muted small">{a.group_name}</span></div>)}</div>)}
        {tab === 'payments' && isAdmin && <div>
          <div className="card-body stack"><div className="row between wrap"><h3>Oylik majburiyatlar</h3><Btn size="sm" variant="secondary" onClick={() => open('debt', { group_id: String(active[0]?.group_id ?? data.memberships[0]?.group_id ?? ''), period: '', amount: '', note: '' })} disabled={!data.memberships.length}><Icon name="plus" size={16} />Oldingi qarz / tuzatish</Btn></div>
            {data.obligations.length === 0 ? <div className="muted">Majburiyat yo‘q</div> : <div className="table-wrap"><table className="table"><thead><tr><th>Davr</th><th>Guruh</th><th className="num">Majburiyat</th><th className="num">To‘langan</th><th className="num">Qarz</th></tr></thead><tbody>{data.obligations.map((o: any) => <tr key={o.group_id + o.period}><td>{fmtPeriod(o.period)}{o.manual ? <span className="badge-manual" title={o.note ?? ''}>qo‘lda</span> : null}</td><td>{data.memberships.find((m: any) => m.group_id === o.group_id)?.group_name}</td><td className="num">{som(o.amount)}</td><td className="num">{som(o.paid)}</td><td className="num" style={{ color: o.debt > 0 ? 'var(--danger)' : undefined, fontWeight: 700 }}>{som(o.debt)}</td></tr>)}</tbody></table></div>}
            <h3>To‘lovlar tarixi</h3>
            {data.payments.length === 0 ? <div className="muted">To‘lovlar yo‘q</div> : <div className="table-wrap"><table className="table"><thead><tr><th>Sana</th><th>Guruh</th><th>Usul</th><th className="num">Summa</th><th>Chek №</th><th>Holat</th><th /></tr></thead><tbody>{data.payments.map((p: any) => <tr key={p.id}><td>{fmtDate(p.paid_at)}</td><td>{p.group_name}{p.period ? <span className="badge-manual">{fmtPeriod(p.period)}</span> : null}</td><td>{METHODS[p.method]}</td><td className="num">{som(p.amount)}{p.refunded > 0 && p.status === 'confirmed' && <div className="xs" style={{ color: 'var(--danger)' }}>qaytarilgan: {som(p.refunded)}</div>}</td><td>{p.receipt_no}</td><td>{p.status === 'voided' ? <Badge kind="danger">Bekor qilingan</Badge> : <Badge kind="success">Tasdiqlangan</Badge>}</td>
              <td className="nowrap">{p.status === 'confirmed' && <><Btn size="sm" variant="ghost" onClick={() => open('refund', { amount: String(p.amount - p.refunded), reason: '' }, p)} disabled={p.refunded >= p.amount}>Qaytarish</Btn><Btn size="sm" variant="danger-ghost" onClick={() => open('void', { reason: '' }, p)}>Bekor qilish</Btn></>}</td></tr>)}</tbody></table></div>}
          </div></div>}
        {tab === 'freeze' && isAdmin && <div className="card-body stack">
          <div className="row between wrap"><h3>Muzlatish tarixi</h3><Btn size="sm" onClick={() => open('freeze', { start: todayTk(), end: '', reason: '', note: '', rule: 'no_charge' })} disabled={s.status === 'archived'}><Icon name="freeze" size={16} />Muzlatish</Btn></div>
          {data.freezes.length === 0 ? <div className="muted">Muzlatish bo‘lmagan</div> : data.freezes.map((fr: any) => <div key={fr.id} className="card card-pad row between wrap"><div><b>{fmtDate(fr.start_date)} — {fmtDate(fr.end_date)}</b> <Badge kind={fr.status === 'active' ? 'frozen' : ''}>{fr.status === 'active' ? 'Faol' : fr.status === 'ended' ? 'Tugatilgan' : 'Bekor qilingan'}</Badge><div className="muted small">{fr.reason || 'Sabab ko‘rsatilmagan'}{fr.note ? ` • ${fr.note}` : ''} • {fr.billing_rule === 'no_charge' ? 'qarz hisoblanmaydi' : 'qarz hisoblanadi'}</div></div>{fr.status === 'active' && fr.end_date >= todayTk() && <Btn size="sm" variant="secondary" onClick={() => endFreeze(fr)}>Qayta faollashtirish</Btn>}</div>)}
          <div className="divider" /><div className="row between wrap"><h3>Individual narx / chegirma</h3><Btn size="sm" onClick={() => open('price', { group_id: active[0]?.group_id ?? '', price: '', reason: '', from: todayTk() })} disabled={!data.memberships.length}><Icon name="plus" size={16} />Narx belgilash</Btn></div>
          {data.pricing.length === 0 ? <div className="muted">Individual narx belgilanmagan (guruh narxi qo‘llanadi)</div> : <div className="table-wrap"><table className="table"><thead><tr><th>Guruh</th><th className="num">Narx</th><th>Kuchga kirish</th><th>Sabab</th><th /></tr></thead><tbody>{data.pricing.map((p: any) => <tr key={p.id} style={p.cancelled_at ? { opacity: .5 } : undefined}><td>{p.group_name ?? 'Barcha guruhlar'}</td><td className="num">{som(p.price)}</td><td>{fmtDate(p.effective_from)}</td><td>{p.reason || '—'}</td><td>{p.cancelled_at ? <Badge>Bekor</Badge> : <Btn size="sm" variant="ghost" onClick={async () => { if (await confirm({ title: 'Individual narxni bekor qilish', danger: true, confirmText: 'Bekor qilish' })) { await api.post(`/api/students/${id}/pricing/${p.id}/cancel`); done('Bekor qilindi') } }}>Bekor qilish</Btn>}</td></tr>)}</tbody></table></div>}
        </div>}
      </div>

      {modal === 'edit' && <StudentFormModal student={s} isAdmin onClose={() => setModal(null)} onSaved={() => done('Saqlandi')} />}
      {modal === 'pay' && <PaymentFormModal student={{ id: s.id, first_name: s.first_name, last_name: s.last_name }} onClose={() => setModal(null)} onSaved={() => done('To‘lov qabul qilindi')} />}
      {modal === 'join' && <ActionModal title="Guruhga qo‘shish" onClose={() => setModal(null)} onSubmit={async () => { await api.post(`/api/students/${id}/join`, { group_id: Number(f.group_id), force_capacity: f.force }); done('Guruhga qo‘shildi') }}>
        <Field label="Guruh"><select className="select" value={f.group_id} onChange={e => setF({ ...f, group_id: e.target.value })}><option value="">Tanlang…</option>{gOptions.filter((g: any) => !active.some((m: any) => m.group_id === g.id)).map((g: any) => <option key={g.id} value={g.id}>{g.name} ({g.students_count}/{g.capacity})</option>)}</select></Field>
        <label className="check"><input type="checkbox" checked={!!f.force} onChange={e => setF({ ...f, force: e.target.checked })} />Guruh to‘lgan bo‘lsa limitni oshirish</label></ActionModal>}
      {modal === 'transfer' && target && <ActionModal title={`“${target.group_name}” dan ko‘chirish`} onClose={() => setModal(null)} submitText="Ko‘chirish" onSubmit={async () => { await api.post(`/api/students/${id}/transfer`, { from_group_id: target.group_id, to_group_id: Number(f.to), date: f.date, force_capacity: f.force, note: f.note || null }); done('O‘quvchi ko‘chirildi') }}>
        <div className="alert info">Eski guruhdagi davomat va to‘lov tarixi saqlanadi. Yangi guruh uchun yangi narx qo‘llanadi.</div>
        <Field label="Yangi guruh"><select className="select" value={f.to} onChange={e => setF({ ...f, to: e.target.value })}><option value="">Tanlang…</option>{gOptions.filter((g: any) => g.id !== target.group_id && !active.some((m: any) => m.group_id === g.id)).map((g: any) => <option key={g.id} value={g.id}>{g.name} ({g.students_count}/{g.capacity}) — {som(g.monthly_price)}</option>)}</select></Field>
        <Field label="Ko‘chirish sanasi"><input type="date" className="input" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></Field>
        <label className="check"><input type="checkbox" checked={!!f.force} onChange={e => setF({ ...f, force: e.target.checked })} />Guruh to‘lgan bo‘lsa limitni oshirish</label></ActionModal>}
      {modal === 'remove' && target && <ActionModal danger title={`“${target.group_name}” dan chiqarish`} submitText="Tasdiqlash" onClose={() => setModal(null)} onSubmit={async () => { await api.post(`/api/students/${id}/remove`, { group_id: target.group_id, reason: f.reason, date: f.date }); done('Bajarildi') }}>
        <Field label="Amal"><select className="select" value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })}><option value="removed">Guruhdan chiqarish</option><option value="completed">Kursni tugatgan sifatida belgilash</option></select></Field>
        <Field label="Sana"><input type="date" className="input" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></Field><div className="hint">O‘quvchi o‘chirilmaydi — barcha tarix saqlanadi va uni qayta guruhga qo‘shish mumkin.</div></ActionModal>}
      {modal === 'freeze' && <ActionModal title="O‘quvchini muzlatish" onClose={() => setModal(null)} submitText="Muzlatish" onSubmit={async () => { if (!f.end) throw new Error('Tugash sanasini kiriting'); await api.post(`/api/students/${id}/freezes`, { start_date: f.start, end_date: f.end, reason: f.reason || null, note: f.note || null, billing_rule: f.rule }); done('O‘quvchi muzlatildi') }}>
        <div className="form-grid"><Field label="Boshlanish sanasi"><input type="date" className="input" value={f.start} onChange={e => setF({ ...f, start: e.target.value })} /></Field><Field label="Tugash sanasi"><input type="date" className="input" value={f.end} min={f.start} onChange={e => setF({ ...f, end: e.target.value })} /></Field></div>
        <Field label="Sabab"><input className="input" value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} maxLength={200} /></Field>
        <Field label="Izoh"><input className="input" value={f.note} onChange={e => setF({ ...f, note: e.target.value })} maxLength={500} /></Field>
        <Field label="To‘lov hisoblash qoidasi"><select className="select" value={f.rule} onChange={e => setF({ ...f, rule: e.target.value })}><option value="no_charge">Muzlatilgan davrda yangi abonement qarzi hisoblanmaydi (standart)</option><option value="charge">Muzlatilgan davr uchun ham to‘lov hisoblanadi</option></select></Field></ActionModal>}
      {modal === 'debt' && <ActionModal title="Oldingi qarz / oy majburiyatini tuzatish" onClose={() => setModal(null)} onSubmit={async () => { if (!f.group_id) throw new Error('Guruhni tanlang'); if (!f.period) throw new Error('Oyni tanlang'); if (f.amount === '' || f.amount == null) throw new Error('Summani kiriting'); await api.post('/api/payments/obligations', { student_id: Number(id), group_id: Number(f.group_id), period: f.period, amount: Number(f.amount), note: f.note || null }); done('Majburiyat saqlandi') }}>
        <div className="alert info">Tizimdan oldingi yoki noto‘g‘ri hisoblangan oy uchun to‘lanishi kerak summani kiriting. Shu oyning avvalgi majburiyati o‘rniga yoziladi (0 kiritsangiz — qarz yo‘q). To‘lovlar eng eski oydan boshlab avtomatik yopiladi.</div>
        <Field label="Guruh"><select className="select" value={f.group_id} onChange={e => setF({ ...f, group_id: e.target.value })}>{[...new Map(data.memberships.map((m: any) => [m.group_id, m])).values()].map((m: any) => <option key={m.group_id} value={m.group_id}>{m.group_name}</option>)}</select></Field>
        <Field label="Oy"><input type="month" className="input" max={todayTk().slice(0, 7)} value={f.period} onChange={e => setF({ ...f, period: e.target.value })} /></Field>
        <Field label="Shu oy uchun to‘lanishi kerak summa (so‘m)"><MoneyInput value={f.amount} onChange={v => setF({ ...f, amount: v })} /></Field>
        <Field label="Izoh"><input className="input" value={f.note} maxLength={300} onChange={e => setF({ ...f, note: e.target.value })} placeholder="Masalan: tizimgacha qolgan qarz" /></Field></ActionModal>}
      {modal === 'price' && <ActionModal title="Individual narx belgilash" onClose={() => setModal(null)} onSubmit={async () => { await api.post(`/api/students/${id}/pricing`, { group_id: f.group_id ? Number(f.group_id) : null, price: Number(f.price), reason: f.reason || null, effective_from: f.from }); done('Narx saqlandi') }}>
        <Field label="Guruh"><select className="select" value={f.group_id} onChange={e => setF({ ...f, group_id: e.target.value })}><option value="">Barcha guruhlar</option>{active.map((m: any) => <option key={m.group_id} value={m.group_id}>{m.group_name} ({som(m.monthly_price)})</option>)}</select></Field>
        <Field label="Oylik narx (so‘m)"><MoneyInput value={f.price} onChange={v => setF({ ...f, price: v })} /></Field>
        <Field label="Kuchga kirish sanasi" hint="Narx shu sana oyidan boshlab qo‘llanadi; avvalgi oylar o‘zgarmaydi"><input type="date" className="input" value={f.from} onChange={e => setF({ ...f, from: e.target.value })} /></Field>
        <Field label="Chegirma sababi"><input className="input" value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} maxLength={200} /></Field></ActionModal>}
      {(modal === 'void' || modal === 'refund') && target && <ActionModal danger title={modal === 'void' ? 'To‘lovni bekor qilish' : 'To‘lovni qaytarish'} submitText={modal === 'void' ? 'Bekor qilish' : 'Qaytarish'} onClose={() => setModal(null)} onSubmit={async () => { await api.post(`/api/payments/${target.id}/${modal}`, modal === 'refund' ? { amount: Number(f.amount), reason: f.reason } : { reason: f.reason }); done(modal === 'void' ? 'To‘lov bekor qilindi' : 'To‘lov qaytarildi') }}>
        <div className="alert warn">To‘lov o‘chirilmaydi — alohida operatsiya sifatida yoziladi. Bajargan shaxs va sabab saqlanadi.</div>
        {modal === 'refund' && <Field label="Qaytariladigan summa"><MoneyInput value={f.amount} onChange={v => setF({ ...f, amount: v })} /></Field>}
        <Field label="Sabab (majburiy)"><textarea className="textarea" value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} maxLength={300} /></Field></ActionModal>}
    </>
  )
}
