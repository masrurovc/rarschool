import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import './styles.css'
import App from './App'
import { AuthProvider } from './auth'
import { UiProvider } from './ui'
import { registerServiceWorker } from './pwa'

registerServiceWorker()

createRoot(document.getElementById('root')!).render(
  <StrictMode><BrowserRouter><UiProvider><AuthProvider><App /></AuthProvider></UiProvider></BrowserRouter></StrictMode>
)

// Matnni belgilash, ikki marta bosib tanlash va sudrab olishni bloklash (kiritish maydonlaridan tashqari)
const editable = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest('input, textarea, [contenteditable="true"]')
;['selectstart', 'dragstart'].forEach(ev => document.addEventListener(ev, e => { if (!editable(e.target)) e.preventDefault() }))
