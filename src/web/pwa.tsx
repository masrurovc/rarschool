import { useEffect, useState } from 'react'
import { Btn, Modal } from './ui'
import { Icon } from './icons'

// "Ilova sifatida o‘rnatish" (PWA): Chrome/Edge/Android — haqiqiy o‘rnatish oynasi; iOS/Safari — yo‘riqnoma.
let deferred: any = null
const subs = new Set<() => void>()
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; subs.forEach(f => f()) })
  window.addEventListener('appinstalled', () => { deferred = null; subs.forEach(f => f()) })
}
export function registerServiceWorker() {
  if ('serviceWorker' in navigator && import.meta.env.PROD) window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}) })
}
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true
const ua = () => navigator.userAgent
const isIos = () => /iphone|ipad|ipod/i.test(ua()) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

export function useInstall() {
  const [, force] = useState(0)
  useEffect(() => { const f = () => force(n => n + 1); subs.add(f); return () => { subs.delete(f) } }, [])
  return { installed: isStandalone(), canPrompt: !!deferred, prompt: async () => { if (!deferred) return false; deferred.prompt(); const r = await deferred.userChoice; deferred = null; subs.forEach(f => f()); return r.outcome === 'accepted' } }
}

export function InstallButton({ className = 'btn secondary', label = 'Ilovani o‘rnatish', onDone }: { className?: string; label?: string; onDone?: () => void }) {
  const { installed, canPrompt, prompt } = useInstall()
  const [help, setHelp] = useState(false)
  if (installed) return null
  const click = async () => { if (canPrompt) { await prompt(); onDone?.() } else setHelp(true) }
  const ios = isIos(), android = /android/i.test(ua()), safariMac = /safari/i.test(ua()) && !/chrome|chromium|edg/i.test(ua()) && !ios
  return <>
    <button type="button" className={className} onClick={click}><Icon name="download" size={18} />{label}</button>
    {help && <Modal title="Ilovani o‘rnatish" onClose={() => { setHelp(false); onDone?.() }} narrow footer={<Btn onClick={() => { setHelp(false); onDone?.() }}>Tushundim</Btn>}>
      <ol className="steps">
        {ios ? <>
          <li>Safari brauzerida shu sahifani oching (Chrome emas).</li>
          <li>Pastdagi <b>Ulashish</b> tugmasini bosing (kvadratdan chiqqan strelka).</li>
          <li><b>«Ekranga qo‘shish»</b> (Add to Home Screen) ni tanlang.</li>
          <li><b>Qo‘shish</b> ni bosing — «Rar Med» ilovasi ish stolida paydo bo‘ladi.</li>
        </> : android ? <>
          <li>Brauzer menyusini (⋮) oching.</li>
          <li><b>«Ilovani o‘rnatish»</b> yoki <b>«Bosh ekranga qo‘shish»</b> ni tanlang.</li>
          <li>Tasdiqlang — ilova ish stolida paydo bo‘ladi.</li>
        </> : safariMac ? <>
          <li>Safari menyusida <b>Fayl → Dockka qo‘shish</b> (Add to Dock) ni tanlang.</li>
        </> : <>
          <li>Brauzer manzil satrining o‘ng tomonidagi <b>o‘rnatish</b> belgisini (⊕ yoki monitor) bosing.</li>
          <li>Yoki menyu (⋮) → <b>«Rar Med Boshqaruv» ni o‘rnatish</b>.</li>
        </>}
      </ol>
    </Modal>}
  </>
}
