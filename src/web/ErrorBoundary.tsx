import { Component, ReactNode } from 'react'

const isChunkErr = (e: any) => /dynamically imported module|Importing a module script failed|Loading chunk|error loading dynamically/i.test(String(e?.message || e))
/** Yangi versiya chiqqanda eski fayl topilmasa — sahifa bir marta o‘zi yangilanadi (qotib qolmaydi). */
export function reloadOnce() {
  const k = 'rar-reload', last = Number(sessionStorage.getItem(k) || 0)
  if (Date.now() - last < 15_000) return false
  sessionStorage.setItem(k, String(Date.now()))
  navigator.serviceWorker?.getRegistrations?.().then(rs => rs.forEach(r => r.update())).catch(() => {})
  location.reload(); return true
}
window.addEventListener('vite:preloadError', (e) => { e.preventDefault(); reloadOnce() })

export class ErrorBoundary extends Component<{ children: ReactNode; compact?: boolean }, { err: any }> {
  state = { err: null as any }
  static getDerivedStateFromError(err: any) { return { err } }
  componentDidCatch(err: any) { if (isChunkErr(err)) reloadOnce() }
  render() {
    if (!this.state.err) return this.props.children
    return <div className={this.props.compact ? '' : 'boot-error'}><div className="card card-pad stack" role="alert">
      <h3>Sahifani ochib bo‘lmadi</h3><p className="muted">Yangilanish chiqqan yoki aloqa uzilgan bo‘lishi mumkin.</p>
      <div className="row wrap"><button className="btn" onClick={() => location.reload()}>Qayta yuklash</button><button className="btn secondary" onClick={() => this.setState({ err: null })}>Yana urinish</button></div>
    </div></div>
  }
}
