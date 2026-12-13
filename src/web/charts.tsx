import { fmtMoney } from './format'

const COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)', 'var(--chart-5)']
const nice = (max: number) => { if (max <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(max))); const n = max / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p }
const short = (n: number) => n >= 1e9 ? (n / 1e9).toFixed(1).replace('.0', '') + ' mlrd' : n >= 1e6 ? (n / 1e6).toFixed(1).replace('.0', '') + ' mln' : n >= 1e3 ? Math.round(n / 1e3) + ' ming' : String(n)

export function BarChart({ labels, values, height = 220, money = true, unit = '', color = 'var(--chart-1)' }: { labels: string[]; values: number[]; height?: number; money?: boolean; unit?: string; color?: string }) {
  const W = 640, H = height, L = 62, B = 28, T = 10, R = 8
  const max = nice(Math.max(...values, 1)), iw = W - L - R, ih = H - T - B, step = iw / Math.max(values.length, 1), bw = Math.min(34, step * 0.62)
  const every = Math.ceil(values.length / 12)
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Ustunli grafik">
      {[0, 1, 2, 3, 4].map(i => { const y = T + ih - (ih * i) / 4; const v = (max * i) / 4; return <g key={i}><line x1={L} x2={W - R} y1={y} y2={y} stroke="var(--border)" strokeWidth="1" /><text x={L - 6} y={y + 4} textAnchor="end">{money ? short(v) : v + unit}</text></g> })}
      {values.map((v, i) => { const h = (v / max) * ih; const x = L + step * i + (step - bw) / 2; return <g key={i}><rect x={x} y={T + ih - h} width={bw} height={Math.max(h, v > 0 ? 2 : 0)} rx="5" fill={color}><title>{`${labels[i]}: ${money ? fmtMoney(v) + ' so‘m' : v + unit}`}</title></rect>{i % every === 0 && <text x={x + bw / 2} y={H - 8} textAnchor="middle">{labels[i].length > 9 ? labels[i].slice(0, 8) + "…" : labels[i]}</text>}</g> })}
    </svg>
  )
}

export function LineChart({ labels, values, height = 220, unit = '%', max: maxIn }: { labels: string[]; values: number[]; height?: number; unit?: string; max?: number }) {
  const W = 640, H = height, L = 56, B = 28, T = 10, R = 10, iw = W - L - R, ih = H - T - B
  const max = maxIn ?? nice(Math.max(...values, 1))
  const pts = values.map((v, i) => [L + (values.length < 2 ? iw / 2 : (iw * i) / (values.length - 1)), T + ih - (v / max) * ih] as const)
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ')
  const area = pts.length ? `${path} L${pts[pts.length - 1][0]},${T + ih} L${pts[0][0]},${T + ih} Z` : ''
  const every = Math.ceil(values.length / 8)
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label="Chiziqli grafik">
      <defs><linearGradient id="lg" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#c9a96a" stopOpacity=".35" /><stop offset="1" stopColor="#c9a96a" stopOpacity="0" /></linearGradient></defs>
      {[0, 1, 2, 3, 4].map(i => { const y = T + ih - (ih * i) / 4; return <g key={i}><line x1={L} x2={W - R} y1={y} y2={y} stroke="var(--border)" /><text x={L - 6} y={y + 4} textAnchor="end">{Math.round((max * i) / 4)}{unit}</text></g> })}
      {area && <path d={area} fill="url(#lg)" />}
      <path d={path} fill="none" stroke="var(--chart-1)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
      {pts.map((p, i) => <g key={i}><circle cx={p[0]} cy={p[1]} r="3.5" fill="#fff" stroke="var(--chart-2)" strokeWidth="2"><title>{`${labels[i]}: ${values[i]}${unit}`}</title></circle>{i % every === 0 && <text x={p[0]} y={H - 8} textAnchor="middle">{labels[i].slice(5)}</text>}</g>)}
    </svg>
  )
}

export function Donut({ items, size = 180, money = true }: { items: { label: string; value: number }[]; size?: number; money?: boolean }) {
  const total = items.reduce((s, i) => s + i.value, 0), r = 62, c = 2 * Math.PI * r
  let off = 0
  return (
    <div className="row wrap" style={{ gap: 20, justifyContent: 'center' }}>
      <svg width={size} height={size} viewBox="0 0 180 180" role="img" aria-label="Doira diagramma">
        <circle cx="90" cy="90" r={r} fill="none" stroke="var(--primary-50)" strokeWidth="26" />
        {total > 0 && items.map((it, i) => { const len = (it.value / total) * c; const el = <circle key={i} cx="90" cy="90" r={r} fill="none" stroke={COLORS[i % 5]} strokeWidth="26" strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-off} transform="rotate(-90 90 90)"><title>{`${it.label}: ${fmtMoney(it.value)}`}</title></circle>; off += len; return el })}
        <text x="90" y="86" textAnchor="middle" style={{ fontSize: 11 }}>Jami</text>
        <text x="90" y="106" textAnchor="middle" style={{ fontSize: 15, fontWeight: 800, fill: 'var(--primary)' }}>{money ? short(total) : total}</text>
      </svg>
      <div className="legend" style={{ flexDirection: 'column' }}>{items.map((it, i) => <span key={i}><i style={{ background: COLORS[i % 5] }} />{it.label}: <b>{money ? fmtMoney(it.value) : it.value}</b>{total > 0 && ` (${Math.round((it.value / total) * 100)}%)`}</span>)}</div>
    </div>
  )
}
