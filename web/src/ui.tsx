import { useEffect, useRef, type ReactNode } from 'react'
import { FontAwesomeIcon as Icon } from '@fortawesome/react-fontawesome'
import { faXmark, faInbox } from '@fortawesome/free-solid-svg-icons'
import { initials } from './model'
export function Badge({ children: t }: { children: string }) {
  const tone = /Отозван|Заблок|Вне штата|Утра|Отклон|Срок ист|Недоступ/.test(t)
    ? 'bad'
    : /Истекает|^У |Идёт|не подтвержд|^На |Ожида|К форм|Приостанов/.test(t)
      ? 'warn'
      : /Нет|Закры|Отмен|Свобод|Отключ/.test(t)
        ? 'neutral'
        : ''
  return <span className={'badge ' + tone}>{t}</span>
}
export function Avatar({ name }: { name: string }) {
  return <span className="avatar">{initials(name)}</span>
}
export function Empty({ children = 'Здесь пока нет записей' }: { children?: ReactNode }) {
  return (
    <div className="empty">
      <Icon icon={faInbox} />
      {children}
    </div>
  )
}
export function Panel({ title, children }: { title?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel">
      {title && <h2>{title}</h2>}
      {children}
    </section>
  )
}
export function Item({
  title,
  text,
  children,
}: {
  title: ReactNode
  text?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="item">
      <div className="detail">
        <strong>{title}</strong>
        {text && <small>{text}</small>}
      </div>
      <div className="actions">{children}</div>
    </div>
  )
}
export function Modal({
  title,
  close,
  children,
  anchor,
}: {
  title: string
  close: () => void
  children: ReactNode
  anchor?: DOMRect
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    const rect = el.getBoundingClientRect()
    if (anchor && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const x = anchor.x + anchor.width / 2 - rect.x - rect.width / 2,
        y = anchor.y + anchor.height / 2 - rect.y - rect.height / 2
      el.animate(
        [
          { transform: 'translate(' + x + 'px,' + y + 'px) scale(.1)', opacity: 0.2, borderRadius: '120px' },
          { transform: 'translate(0,0) scale(1)', opacity: 1, borderRadius: '24px' },
        ],
        { duration: 420, easing: 'cubic-bezier(.18,.84,.18,1)' },
      )
    }
    return () => el.close()
  }, [anchor])
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="inside">
        <div className="bar">
          <h2>{title}</h2>
          <button aria-label="Закрыть" onClick={close}>
            <Icon icon={faXmark} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
