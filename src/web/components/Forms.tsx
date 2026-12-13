import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { Btn, DayPicker, Field, Modal, MoneyInput, PhoneInput, useApi, useSubmit, useUi } from '../ui'
import { todayTk } from '../format'

// ───────────── Guruh formasi ─────────────
export function GroupFormModal({ group, isAdmin, onClose, onSaved }: { group?: any; isAdmin: boolean; onClose: () => void; onSaved: (id?: number) => void }) {
  const edit = !!group
  const { toast } = useUi()
  const teachers = useApi<any>(isAdmin ? '/api/teachers/options' : null)
  const mySubjects = useApi<any>(!isAdmin ? '/api/subjects' : null)
  const { busy, error, run, setError } = useSubmit()
  const sched = group?.schedule ?? []
  const [f, setF] = useState({
    name: group?.name ?? '', teacher_ids: (group?.teachers ?? []).map((t: any) => t.id) as number[], primary: (group?.teachers ?? []).find((t: any) => t.is_primary)?.id as number | undefined,
    subject_id: group?.subject_id as number | undefined, price: String(group?.monthly_price ?? ''), days: sched.map((s: any) => s.weekday) as number[],
    start_time: sched[0]?.start_time ?? '15:00', end_time: sched[0]?.end_time ?? '16:30', start_date: group?.start_date ?? todayTk(), end_date: group?.end_date ?? '',
    room: group?.room ?? '', capacity: String(group?.capacity ?? 15), note: group?.note ?? '', status: group?.status ?? 'active', price_from: todayTk()
  })
  const set = (k: string, v: any) => setF(x => ({ ...x, [k]: v }))
  const priceChanged = edit && Number(f.price) !== group.monthly_price

  // Fan: tanlangan o‘qituvchilarning umumiy fanlaridan avtomatik
  const common = useMemo(() => {
    if (!isAdmin) return (mySubjects.data?.items ?? []) as { id: number; name: string }[]
    const sel = (teachers.data?.items ?? []).filter((t: any) => f.teacher_ids.includes(t.id))
    if (!sel.length) return []
    return sel[0].subjects.filter((s: any) => sel.every((t: any) => t.subjects.some((x: any) => x.id === s.id))) as { id: number; name: string }[]
  }, [isAdmin, teachers.data, mySubjects.data, f.teacher_ids])
  useEffect(() => { if (common.length === 1) set('subject_id', common[0].id); else if (f.subject_id && !common.some(c => c.id === f.subject_id)) set('subject_id', undefined) }, [common]) // eslint-disable-line

  const teacherRestricted = !isAdmin && edit
  const submit = async () => {
    if (f.name.trim().length < 2) return setError('Guruh nomini kiriting')
    if (!f.days.length) return setError('Dars kunlarini tanlang')
    if (!f.price && !teacherRestricted) return setError('Oylik narxni kiriting')
    if (isAdmin && !f.teacher_ids.length) return setError('Kamida bitta o‘qituvchini tanlang')
    const common_ = { name: f.name.trim(), days: f.days, start_time: f.start_time, end_time: f.end_time, room: f.room || null, capacity: Number(f.capacity), note: f.note || null }
    const r = await run(async () => {
      if (edit) {
        const body: any = teacherRestricted ? common_ : { ...common_, monthly_price: Number(f.price), start_date: f.start_date, end_date: f.end_date || null, status: f.status, teacher_ids: f.teacher_ids, primary_teacher_id: f.primary ?? f.teacher_ids[0], subject_id: f.subject_id }
        if (!teacherRestricted && priceChanged) body.price_effective_from = f.price_from
        await api.patch(`/api/groups/${group.id}`, body); return group.id
      }
      const body: any = { ...common_, monthly_price: Number(f.price), start_date: f.start_date, end_date: f.end_date || null, subject_id: f.subject_id }
      if (isAdmin) Object.assign(body, { teacher_ids: f.teacher_ids, primary_teacher_id: f.primary ?? f.teacher_ids[0], status: f.status })
      return (await api.post('/api/groups', body)).id
    })
    if (r) { toast(edit ? 'Guruh yangilandi' : 'Guruh yaratildi', 'success'); onSaved(r) }
  }
  const subjName = common.find(c => c.id === f.subject_id)?.name

  return (
    <Modal title={edit ? 'Guruhni tahrirlash' : 'Yangi guruh'} wide onClose={onClose} footer={<><Btn variant="secondary" onClick={onClose}>Bekor qilish</Btn><Btn loading={busy} onClick={submit}>Saqlash</Btn></>}>
      <div className="form-grid">
        {error && <div className="alert error full" role="alert">{error}</div>}
        <Field label="Guruh nomi" full><input className="input" value={f.name} onChange={e => set('name', e.target.value)} placeholder="Masalan: Biologiya 1-guruh" maxLength={100} /></Field>
        {isAdmin && (
          <Field label="O‘qituvchi(lar)" full hint="Fan o‘qituvchining biriktirilgan fanidan avtomatik olinadi">
            <div className="stack gap-sm" style={{ border: '1px solid var(--border-strong)', borderRadius: 10, padding: 10, maxHeight: 190, overflowY: 'auto' }}>
              {(teachers.data?.items ?? []).filter((t: any) => t.is_active || f.teacher_ids.includes(t.id)).map((t: any) => (
                <div key={t.id} className="row between"><label className="check"><input type="checkbox" checked={f.teacher_ids.includes(t.id)} onChange={e => set('teacher_ids', e.target.checked ? [...f.teacher_ids, t.id] : f.teacher_ids.filter((x: number) => x !== t.id))} />{t.last_name} {t.first_name} <span className="muted small">({t.subjects.map((s: any) => s.name).join(', ') || 'fan yo‘q'})</span></label>
                  {f.teacher_ids.includes(t.id) && f.teacher_ids.length > 1 && <label className="check small"><input type="radio" name="primary" checked={(f.primary ?? f.teacher_ids[0]) === t.id} onChange={() => set('primary', t.id)} />asosiy</label>}</div>
              ))}
            </div>
          </Field>
        )}
        <Field label="Fan" hint={isAdmin ? (f.teacher_ids.length && !common.length ? undefined : 'O‘qituvchi fanidan avtomatik') : 'Sizga biriktirilgan fandan avtomatik'} error={isAdmin && f.teacher_ids.length > 0 && !common.length ? 'Tanlangan o‘qituvchilarning fanlari mos kelmaydi' : null}>
          {common.length > 1 ? <select className="select" value={f.subject_id ?? ''} onChange={e => set('subject_id', Number(e.target.value) || undefined)}><option value="">Fanni tanlang…</option>{common.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
            : <input className="input" readOnly value={subjName ?? (isAdmin ? 'O‘qituvchi tanlang' : '—')} style={{ background: 'var(--surface-2)' }} />}
        </Field>
        <Field label="Oylik to‘lov narxi (so‘m)"><MoneyInput value={f.price} onChange={v => set('price', v)} placeholder="500 000" /></Field>
        {priceChanged && <Field label="Yangi narx qaysi sanadan kuchga kiradi" hint="Avvalgi oylar uchun eski narx saqlanadi (narx shu sana oyidan boshlab qo‘llanadi)"><input type="date" className="input" value={f.price_from} onChange={e => set('price_from', e.target.value)} /></Field>}
        <Field label="Dars kunlari" full><DayPicker value={f.days} onChange={v => set('days', v)} /></Field>
        <Field label="Boshlanish vaqti"><input type="time" className="input" value={f.start_time} onChange={e => set('start_time', e.target.value)} /></Field>
        <Field label="Tugash vaqti"><input type="time" className="input" value={f.end_time} onChange={e => set('end_time', e.target.value)} /></Field>
        {!teacherRestricted && <><Field label="Guruh boshlanish sanasi"><input type="date" className="input" value={f.start_date} onChange={e => set('start_date', e.target.value)} /></Field>
          <Field label="Guruh tugash sanasi (ixtiyoriy)"><input type="date" className="input" value={f.end_date} onChange={e => set('end_date', e.target.value)} /></Field></>}
        <Field label="Xona / auditoriya (ixtiyoriy)"><input className="input" value={f.room} onChange={e => set('room', e.target.value)} maxLength={60} /></Field>
        <Field label="Guruh sig‘imi"><input className="input" type="number" inputMode="numeric" min={1} max={500} value={f.capacity} onChange={e => set('capacity', e.target.value)} /></Field>
        {isAdmin && edit && <Field label="Holati"><select className="select" value={f.status} onChange={e => set('status', e.target.value)}><option value="active">Faol</option><option value="full">To‘ldirilgan</option><option value="frozen">Muzlatilgan</option><option value="completed">Yakunlangan</option><option value="archived">Arxivlangan</option></select></Field>}
        <Field label="Izoh (ixtiyoriy)" full><textarea className="textarea" value={f.note} onChange={e => set('note', e.target.value)} maxLength={1000} /></Field>
      </div>
    </Modal>
  )
}

// ───────────── O‘quvchi formasi ─────────────
export function StudentFormModal({ student, groupId, isAdmin, onClose, onSaved }: { student?: any; groupId?: number; isAdmin: boolean; onClose: () => void; onSaved: (id?: number) => void }) {
  const edit = !!student
  const { toast } = useUi()
  const groups = useApi<any>(isAdmin && !edit ? '/api/groups?limit=200' : null)
  const { busy, error, run, setError } = useSubmit()
  const [f, setF] = useState({ first_name: student?.first_name ?? '', last_name: student?.last_name ?? '', phone: student?.phone ?? '', father_phone: student?.father_phone ?? '', mother_phone: student?.mother_phone ?? '', group_id: groupId ? String(groupId) : '', force: false, note: student?.internal_note ?? '' })
  const set = (k: string, v: any) => setF(x => ({ ...x, [k]: v }))
  const selGroup = (groups.data?.items ?? []).find((g: any) => String(g.id) === f.group_id)
  const full = selGroup && selGroup.students_count >= selGroup.capacity
  const submit = async () => {
    if (!f.first_name.trim() || !f.last_name.trim()) return setError('Ism va familiyani kiriting')
    const body: any = { first_name: f.first_name.trim(), last_name: f.last_name.trim(), phone: f.phone || null, father_phone: f.father_phone || null, mother_phone: f.mother_phone || null }
    const r = await run(async () => {
      if (edit) { body.internal_note = f.note || null; await api.patch(`/api/students/${student.id}`, body); return student.id }
      if (f.group_id) body.group_id = Number(f.group_id)
      if (isAdmin && f.force) body.force_capacity = true
      return (await api.post('/api/students', body)).id
    })
    if (r) { toast(edit ? 'Ma‘lumotlar yangilandi' : 'O‘quvchi qo‘shildi', 'success'); onSaved(r) }
  }
  return (
    <Modal title={edit ? 'O‘quvchini tahrirlash' : 'Yangi o‘quvchi'} onClose={onClose} footer={<><Btn variant="secondary" onClick={onClose}>Bekor qilish</Btn><Btn loading={busy} onClick={submit}>Saqlash</Btn></>}>
      <div className="form-grid">
        {error && <div className="alert error full" role="alert">{error}</div>}
        <Field label="Ismi"><input className="input" value={f.first_name} onChange={e => set('first_name', e.target.value)} autoComplete="off" autoFocus /></Field>
        <Field label="Familiyasi"><input className="input" value={f.last_name} onChange={e => set('last_name', e.target.value)} autoComplete="off" /></Field>
        <Field label="O‘zining telefoni" full><PhoneInput value={f.phone} onChange={v => set('phone', v)} /></Field>
        <Field label="Otasining telefoni"><PhoneInput value={f.father_phone} onChange={v => set('father_phone', v)} /></Field>
        <Field label="Onasining telefoni"><PhoneInput value={f.mother_phone} onChange={v => set('mother_phone', v)} /></Field>
        {isAdmin && !edit && (
          <Field label="Guruh" full hint="Tanlanmasa o‘quvchi “biriktirilmagan” holatda saqlanadi">
            <select className="select" value={f.group_id} onChange={e => set('group_id', e.target.value)}><option value="">— Guruhsiz —</option>{(groups.data?.items ?? []).map((g: any) => <option key={g.id} value={g.id}>{g.name} ({g.students_count}/{g.capacity}) — {g.subject_name}</option>)}</select>
            {full && <label className="check" style={{ marginTop: 8 }}><input type="checkbox" checked={f.force} onChange={e => set('force', e.target.checked)} />Guruh to‘lgan — limitni oshirib qo‘shish</label>}
          </Field>
        )}
        {!isAdmin && !edit && <div className="muted small full">Qabul qilingan sana avtomatik: bugun. O‘quvchi shu guruhga biriktiriladi.</div>}
        {isAdmin && edit && <Field label="Ichki izoh" full><textarea className="textarea" value={f.note} onChange={e => set('note', e.target.value)} maxLength={2000} /></Field>}
      </div>
    </Modal>
  )
}
