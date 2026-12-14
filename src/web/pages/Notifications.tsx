import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, qs } from '../api'
import { useAuth } from '../auth'
import { Btn, Empty, ErrorBox, Field, Modal, PageHead, Pager, Spinner, useApi, useSubmit, useUi } from '../ui'
import { timeAgo } from '../format'
import { Icon } from '../icons'

function AnnounceModal({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const teachers = useApi<any>('/api/teachers/options')
  const [f, setF] = useState({ title: '', body: '', target: '' })
  const { busy, error, run, setError } = useSubmit(); const { toast } = useUi()
  const send = async () => {
    if (f.title.trim().length < 2 || f.body.trim().length < 2) return setError('Sarlavha va matnni kiriting')
    const r = await run(() => api.post('/api/announcements', { title: f.title.trim(), body: f.body.trim(), target_user_id: f.target ? Number(f.target) : null }))
    if (r) { toast(`E‘lon ${r.recipients} ta o‘qituvchiga yuborildi`, 'success'); onSent() }
  }
  return (
    <Modal title="E‘lon yuborish" onClose={onClose} footer={<><Btn variant="secondary" onClick={onClose}>Bekor qilish</Btn><Btn loading={busy} onClick={send}>Yuborish</Btn></>}>
      <div className="stack">
        {error && <div className="alert error">{error}</div>}
        <Field label="Kimga"><select className="select" value={f.target} onChange={e => setF({ ...f, target: e.target.value })}><option value="">Barcha o‘qituvchilarga</option>{(teachers.data?.items ?? []).filter((t: any) => t.is_active).map((t: any) => <option key={t.id} value={t.id}>{t.last_name} {t.first_name}</option>)}</select></Field>
        <Field label="Sarlavha"><input className="input" value={f.title} maxLength={120} onChange={e => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Matn"><textarea className="textarea" value={f.body} maxLength={2000} onChange={e => setF({ ...f, body: e.target.value })} /></Field>
      </div>
    </Modal>
  )
}

export default function Notifications() {
  const { me, refreshUnread } = useAuth(); const nav = useNavigate()
  const [page, setPage] = useState(1), [unread, setUnread] = useState(false), [sort, setSort] = useState<'desc' | 'asc'>('desc'), [ann, setAnn] = useState(false)
  const { data, loading, error, reload } = useApi<any>(`/api/notifications${qs({ page, unread: unread ? 1 : '', sort, limit: 20 })}`, [page, unread, sort])
  const { toast } = useUi()
  const open = async (n: any) => {
    if (!n.is_read) { await api.post(`/api/notifications/${n.id}/read`).catch(() => {}); refreshUnread(); reload() }
    if (n.link) nav(n.link)
  }
  const readAll = async () => { await api.post('/api/notifications/read-all'); toast('Barchasi o‘qilgan deb belgilandi', 'success'); refreshUnread(); reload() }
  return (
    <>
      <PageHead title="Bildirishnomalar" sub={data ? `O‘qilmagan: ${data.unread}` : undefined} actions={<>{me?.role === 'ADMIN' && <Btn variant="gold" onClick={() => setAnn(true)}><Icon name="megaphone" size={18} />E‘lon yuborish</Btn>}<Btn variant="secondary" onClick={readAll} disabled={!data?.unread}><Icon name="check" size={18} />Barchasini o‘qilgan qilish</Btn></>} />
      <div className="card">
        <div className="toolbar">
          <label className="check"><input type="checkbox" checked={unread} onChange={e => { setUnread(e.target.checked); setPage(1) }} />Faqat o‘qilmaganlar</label>
          <select className="select" value={sort} onChange={e => setSort(e.target.value as any)}><option value="desc">Avval yangilari</option><option value="asc">Avval eskilari</option></select>
        </div>
        {loading && !data ? <Spinner /> : error ? <ErrorBox error={error} retry={reload} /> : !data?.items.length ? <Empty icon="bell" title="Bildirishnomalar yo‘q" /> : data.items.map((n: any) => (
          <div key={n.id} className={`notif ${n.is_read ? 'read' : 'unread'}`} onClick={() => open(n)} role="button" tabIndex={0} onKeyDown={e => e.key === 'Enter' && open(n)}>
            <span className="dot" /><div className="grow"><div className="row between" style={{ alignItems: 'flex-start' }}><b>{n.title}</b><span className="xs muted nowrap">{timeAgo(n.created_at)}</span></div>{n.body && <div className="small muted" style={{ marginTop: 2 }}>{n.body}</div>}</div>{n.link && <Icon name="chevron" size={18} />}
          </div>
        ))}
        {data && <Pager page={page} limit={20} total={data.total} onPage={setPage} />}
      </div>
      {ann && <AnnounceModal onClose={() => setAnn(false)} onSent={() => { setAnn(false); reload() }} />}
    </>
  )
}
