export type ThemeMode = 'light' | 'dark'

/** Длительность изогнутой волны смены темы слева направо (в духе south-voice). */
export const THEME_WAVE_DURATION_MS = 1500

const WAVE_STEPS = 22
const CREST_STEPS = 18
const CREST_VIEW_W = 240
const CREST_VIEW_H = 720
const SVG_NS = 'http://www.w3.org/2000/svg'

let activeCleanup: (() => void) | null = null

function easeInOutCubic(t: number): number {
  const c = Math.max(0, Math.min(1, t))
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2
}

/**
 * S-кривая для clip-path слоя со СТАРОЙ темой:
 * справа от кривой остаётся старый снимок, слева открывается живой портал в новой теме.
 */
function buildWaveRightPolygon(xPct: number, ampPct: number, phase: number): string {
  const pts: string[] = ['100% 0%']
  for (let i = 0; i <= WAVE_STEPS; i++) {
    const y = (i / WAVE_STEPS) * 100
    const sway = Math.sin((y / 100) * Math.PI * 2 + phase) * ampPct
    pts.push(`${(xPct + sway).toFixed(2)}% ${y.toFixed(2)}%`)
  }
  pts.push('100% 100%')
  return `polygon(${pts.join(',')})`
}

function updateCrestPaths(
  crestBand: SVGPathElement,
  crestEdge: SVGPathElement,
  ampPx: number,
  phase: number,
): void {
  const center = CREST_VIEW_W / 2
  const pts: [number, number][] = []
  for (let i = 0; i <= CREST_STEPS; i++) {
    const t = i / CREST_STEPS
    const y = t * CREST_VIEW_H
    const x = center + Math.sin(t * Math.PI * 2 + phase) * ampPx
    pts.push([x, y])
  }
  const edgeD = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
  const front = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${(x + 42).toFixed(1)},${y.toFixed(1)}`).join(' ')
  const back = pts
    .slice()
    .reverse()
    .map(([x, y]) => `L${(x - 86).toFixed(1)},${y.toFixed(1)}`)
    .join(' ')
  crestEdge.setAttribute('d', edgeD)
  crestBand.setAttribute('d', `${front} ${back} Z`)
}

function createEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v)
  return el
}

function createCrestOverlay(crestW: number, next: ThemeMode) {
  const node = document.createElement('div')
  node.style.position = 'absolute'
  node.style.top = '-4%'
  node.style.left = '0'
  node.style.width = `${crestW}px`
  node.style.height = '108%'
  node.style.pointerEvents = 'none'
  node.style.opacity = '0'
  node.style.willChange = 'transform, opacity'

  const svg = createEl('svg', {
    viewBox: `0 0 ${CREST_VIEW_W} ${CREST_VIEW_H}`,
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
  })
  svg.style.display = 'block'
  svg.style.width = '100%'
  svg.style.height = '100%'
  svg.style.overflow = 'visible'

  // Фирменная ледяная синяя палитра «Север» (для светлой и тёмной волны)
  const cMid = next === 'dark' ? '#38bdf8' : '#60a5fa'
  const cBright = next === 'dark' ? '#bae6fd' : '#dbeafe'
  const cEdge = next === 'dark' ? '#0ea5e9' : '#095ec8'

  const defs = createEl('defs', {})
  const glow = createEl('linearGradient', { id: 'sever-theme-wave-glow', x1: '0', y1: '0', x2: '1', y2: '0' })
  glow.appendChild(createEl('stop', { offset: '0%', 'stop-color': cEdge, 'stop-opacity': '0' }))
  glow.appendChild(createEl('stop', { offset: '46%', 'stop-color': cEdge, 'stop-opacity': '0.20' }))
  glow.appendChild(createEl('stop', { offset: '68%', 'stop-color': cBright, 'stop-opacity': '0.38' }))
  glow.appendChild(createEl('stop', { offset: '100%', 'stop-color': cMid, 'stop-opacity': '0' }))

  const line = createEl('linearGradient', { id: 'sever-theme-wave-line', x1: '0', y1: '0', x2: '0', y2: '1' })
  line.appendChild(createEl('stop', { offset: '0%', 'stop-color': cEdge, 'stop-opacity': '0' }))
  line.appendChild(createEl('stop', { offset: '18%', 'stop-color': cMid, 'stop-opacity': '0.72' }))
  line.appendChild(createEl('stop', { offset: '50%', 'stop-color': cBright, 'stop-opacity': '0.95' }))
  line.appendChild(createEl('stop', { offset: '82%', 'stop-color': cMid, 'stop-opacity': '0.72' }))
  line.appendChild(createEl('stop', { offset: '100%', 'stop-color': cEdge, 'stop-opacity': '0' }))

  defs.appendChild(glow)
  defs.appendChild(line)

  const band = createEl('path', { fill: 'url(#sever-theme-wave-glow)', opacity: '0.92' })
  const edge = createEl('path', { fill: 'none', stroke: 'url(#sever-theme-wave-line)', 'stroke-width': '2.4' })

  svg.appendChild(defs)
  svg.appendChild(band)
  svg.appendChild(edge)
  node.appendChild(svg)
  return { node, band, edge }
}

function stripDuplicateIds(root: HTMLElement): void {
  root.removeAttribute('id')
  root.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'))
}

function copyScrollPositions(source: HTMLElement, clone: HTMLElement): void {
  const srcAll = source.querySelectorAll<HTMLElement>('*')
  const dstAll = clone.querySelectorAll<HTMLElement>('*')
  const len = Math.min(srcAll.length, dstAll.length)
  for (let i = 0; i < len; i++) {
    const src = srcAll[i]
    if (src && (src.scrollTop !== 0 || src.scrollLeft !== 0)) {
      const dst = dstAll[i]
      if (dst) {
        dst.scrollTop = src.scrollTop
        dst.scrollLeft = src.scrollLeft
      }
    }
  }
}

/**
 * Переключает светлую/тёмную тему с изогнутой S-волной слева направо (1.5 с, как в south-voice).
 * Работает во всех браузерах (Chrome, Safari, Firefox) без зависимости от View Transitions API.
 */
export function applyThemeWithWave(next: ThemeMode, applyTheme: (mode: ThemeMode) => void): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    applyTheme(next)
    return
  }

  const prev: ThemeMode = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'
  if (prev === next) {
    applyTheme(next)
    return
  }

  if (activeCleanup) {
    activeCleanup()
    activeCleanup = null
  }

  const reduced =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const target = document.querySelector<HTMLElement>('.shell')
  if (reduced || !target || target.offsetWidth === 0 || target.offsetHeight === 0) {
    applyTheme(next)
    return
  }

  const vw = window.innerWidth
  const vh = window.innerHeight
  const winScrollY = window.scrollY
  const winScrollX = window.scrollX

  // Полноэкранный снимок СТАРОЙ темы (фон + клон .shell с сохранением прокрутки)
  const overlay = document.createElement('div')
  overlay.setAttribute('data-theme', prev)
  overlay.setAttribute('aria-hidden', 'true')
  overlay.className = 'theme-wave-layer'
  overlay.style.position = 'fixed'
  overlay.style.inset = '0'
  overlay.style.zIndex = '9998'
  overlay.style.pointerEvents = 'none'
  overlay.style.overflow = 'hidden'
  overlay.style.background =
    'radial-gradient(80% 75% at 20% 0%, var(--sky), transparent 84%), linear-gradient(155deg, var(--wash), var(--canvas))'
  overlay.style.color = 'var(--text)'
  overlay.style.colorScheme = prev
  overlay.style.willChange = 'clip-path'
  overlay.style.clipPath = buildWaveRightPolygon(-12, 0, 0)

  const clone = target.cloneNode(true) as HTMLElement
  stripDuplicateIds(clone)
  clone.style.animation = 'none'
  clone.style.transition = 'none'
  clone.style.transform = `translate(${-winScrollX}px, ${-winScrollY}px)`
  clone.style.width = `${target.offsetWidth}px`
  clone.style.minHeight = `${Math.max(vh, target.offsetHeight)}px`
  overlay.appendChild(clone)

  // Если открыто модальное окно — клонируем его в слой старой темы для цельной волны
  const openDialog = document.querySelector<HTMLDialogElement>('dialog[open]')
  let dialogCloneWrap: HTMLDivElement | null = null
  if (openDialog) {
    const dRect = openDialog.getBoundingClientRect()
    dialogCloneWrap = document.createElement('div')
    dialogCloneWrap.style.position = 'fixed'
    dialogCloneWrap.style.inset = '0'
    dialogCloneWrap.style.background = '#05152d55'
    dialogCloneWrap.style.backdropFilter = 'blur(7px)'
    const dClone = openDialog.cloneNode(true) as HTMLElement
    stripDuplicateIds(dClone)
    dClone.style.position = 'fixed'
    dClone.style.margin = '0'
    dClone.style.left = `${dRect.left}px`
    dClone.style.top = `${dRect.top}px`
    dClone.style.width = `${dRect.width}px`
    dClone.style.height = `${dRect.height}px`
    dClone.style.animation = 'none'
    dClone.style.transition = 'none'
    dialogCloneWrap.appendChild(dClone)
    overlay.appendChild(dialogCloneWrap)
    copyScrollPositions(openDialog, dClone)
  }

  // Светящийся гребень волны поверх границы
  const crestWrap = document.createElement('div')
  crestWrap.setAttribute('aria-hidden', 'true')
  crestWrap.style.position = 'fixed'
  crestWrap.style.inset = '0'
  crestWrap.style.zIndex = '9999'
  crestWrap.style.pointerEvents = 'none'
  crestWrap.style.overflow = 'hidden'
  const crestW = Math.min(340, Math.max(200, Math.round(vw * 0.2)))
  const crest = createCrestOverlay(crestW, next)
  crestWrap.appendChild(crest.node)

  document.body.appendChild(overlay)
  document.body.appendChild(crestWrap)
  copyScrollPositions(target, clone)

  // Подавляем конкурирующие transition на время волны, чтобы срез был бритвенно чётким
  document.documentElement.dataset.themeWave = 'active'
  applyTheme(next)

  let rafId = 0
  let disposed = false
  const start = performance.now()

  const cleanup = () => {
    if (disposed) return
    disposed = true
    if (rafId) {
      cancelAnimationFrame(rafId)
      rafId = 0
    }
    overlay.remove()
    crestWrap.remove()
    delete document.documentElement.dataset.themeWave
    if (activeCleanup === cleanup) activeCleanup = null
  }
  activeCleanup = cleanup

  const tick = (now: number) => {
    if (disposed) return
    const raw = Math.min(1, (now - start) / THEME_WAVE_DURATION_MS)
    const e = easeInOutCubic(raw)
    const ampPct = 6.8 * (1 - Math.abs(raw - 0.5) * 1.1)
    const phase = raw * Math.PI * 2.1
    const xPct = -12 + e * 124

    overlay.style.clipPath = buildWaveRightPolygon(xPct, ampPct, phase)

    const ampViewPx = (ampPct / 100) * vw * (CREST_VIEW_W / crestW)
    updateCrestPaths(crest.band, crest.edge, ampViewPx, phase)
    const fadeEnv = raw < 0.08 ? raw / 0.08 : raw > 0.9 ? (1 - raw) / 0.1 : 1
    crest.node.style.transform = `translateX(${((xPct / 100) * vw - crestW / 2).toFixed(1)}px)`
    crest.node.style.opacity = (fadeEnv * 0.95).toFixed(3)

    if (raw < 1) {
      rafId = requestAnimationFrame(tick)
    } else {
      cleanup()
    }
  }

  rafId = requestAnimationFrame(tick)
}
