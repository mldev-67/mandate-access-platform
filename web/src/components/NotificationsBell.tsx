import { useEffect, useRef, useState } from 'react'
import { FontAwesomeIcon as Icon } from '@fortawesome/react-fontawesome'
import { faBell, faCheckDouble } from '@fortawesome/free-solid-svg-icons'
import type { AlertsState, PortalAlert } from '../api/model'

function relativeRu(iso: string): string {
  const diffMs = Date.now() - Date.parse(iso)
  if (!Number.isFinite(diffMs) || diffMs < 60_000) return 'только что'
  const mins = Math.floor(diffMs / 60_000)
  if (mins < 60) return `${mins} мин назад`
  const hours = Math.floor(mins / 60)
  if (hours < 24) return `${hours} ч назад`
  const days = Math.floor(hours / 24)
  return `${days} дн. назад`
}

export function NotificationsBell({
  alerts,
  showOrg = false,
  onRead,
  onNavigate,
}: {
  alerts?: AlertsState
  showOrg?: boolean
  onRead: (body: { ids?: number[]; all?: boolean }) => Promise<boolean>
  onNavigate: (tab: string, id?: string | null) => void
}) {
  const [open, setOpen] = useState(false)
  const [marking, setMarking] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)

  const items = alerts?.items ?? []
  const unread = alerts?.unread ?? 0
  const badgeText = unread > 9 ? '9+' : String(unread)

  const closeAndFocus = () => {
    setOpen(false)
    requestAnimationFrame(() => triggerRef.current?.focus())
  }

  useEffect(() => {
    if (!open) return
    const onMouseDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAndFocus()
    }
    document.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const markAll = async () => {
    if (marking || unread === 0) return
    setMarking(true)
    try {
      await onRead({ all: true })
    } finally {
      setMarking(false)
    }
  }

  const handleClickItem = (it: PortalAlert) => {
    if (!it.read) {
      void onRead({ ids: [it.id] })
    }
    setOpen(false)
    if (it.linkTab) {
      onNavigate(it.linkTab, it.linkId)
    }
  }

  return (
    <div className="bell-wrap" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        className="bell-btn"
        aria-label={unread > 0 ? `Уведомления (${unread})` : 'Уведомления'}
        title="Уведомления за последние 2 суток"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
      >
        <Icon icon={faBell} aria-hidden="true" />
        {unread > 0 && (
          <span className="bell-dot" aria-hidden="true">
            {badgeText}
          </span>
        )}
      </button>

      {open && (
        <div className="bell-dropdown" role="dialog" aria-label="Уведомления за последние 2 суток">
          <div className="bell-head">
            <div className="bell-head-title">
              <strong>Уведомления</strong>
              <small>За последние 2 суток</small>
            </div>
            {unread > 0 && (
              <button
                type="button"
                className="bell-mark-all"
                disabled={marking}
                onClick={() => void markAll()}
              >
                <Icon icon={faCheckDouble} aria-hidden="true" />
                Прочитать все
              </button>
            )}
          </div>

          <div className="bell-list">
            {items.length > 0 ? (
              items.map((it) => (
                <button
                  key={it.id}
                  type="button"
                  className={'bell-item' + (it.read ? '' : ' unread')}
                  onClick={() => handleClickItem(it)}
                >
                  <span className="bell-item-dot" aria-hidden="true" />
                  <span className="bell-item-body">
                    <span className="bell-item-top">
                      <strong>
                        {showOrg && it.orgCode ? `[${it.orgCode}] ` : ''}
                        {it.title}
                      </strong>
                      <span className="bell-item-time">{relativeRu(it.createdAt)}</span>
                    </span>
                    <span className="bell-item-text">{it.body}</span>
                  </span>
                </button>
              ))
            ) : (
              <div className="bell-empty">Новых уведомлений за 2 суток нет</div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
