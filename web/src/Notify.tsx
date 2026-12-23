import { useQuery } from '@tanstack/react-query'
import { read, time, type Form } from './model'
import { Panel, Item, Badge } from './ui'

type Notice = {
  id: string
  name: string
  number: string
  order: string
  state: string | null
  tries: number
  handed: string | null
  by: string | null
  reference: string | null
  hasSms?: boolean
}

export function Notify({ org, confirm }: { org: string; confirm: (f: Form) => void }) {
  const q = useQuery({
    queryKey: ['notifications', org],
    queryFn: () => read<Notice[]>('orgs/' + org + '/notifications'),
    refetchInterval: 3500,
  })
  if (q.isError) return <p role="alert">Не удалось проверить вручение уведомлений</p>
  if (!q.data?.length) return null
  return (
    <Panel title="Уведомления о личной ЭП">
      {q.data.map((n) => (
        <Item
          key={n.id}
          title={n.name + ' · ' + n.number}
          text={
            'Приказ ' +
            n.order +
            ' · ' +
            (n.handed
              ? 'Вручил ' + n.by + ' · ' + time(n.handed) + ' · ' + n.reference
              : n.state === 'Доставлено в Mailpit'
                ? 'Тестовый личный адрес (Mailpit). Получение сотрудником не подтверждено.'
                : n.state === 'Отправлено учебное SMS'
                  ? 'Резервный учебный SMS-канал (имитация). Получение не подтверждено.'
                  : n.state === 'Нужно вручить лично'
                    ? 'Нет подтверждённого адреса или доставка не удалась. Передайте памятку под подпись.'
                    : 'Попыток отправки — ' + n.tries)
          }
        >
          <Badge>{n.state || 'Ожидает отправки'}</Badge>
          {!n.handed &&
            ['Доставлено в Mailpit', 'Отправлено учебное SMS', 'Нужно вручить лично'].includes(
              n.state || '',
            ) && (
            <button
              onClick={() =>
                confirm({
                  title: 'Подтвердить личное вручение',
                  path: 'notifications/' + n.id + '/handed',
                  help:
                    n.name +
                    ' · ' +
                    n.number +
                    '. Передайте сотруднику памятку. Доступ от имени компании закрыт. Личный сертификат остаётся у владельца. По вопросам отзыва следует обратиться в выдавший его удостоверяющий центр.',
                  fields: [['reference', 'Номер расписки о получении']],
                  submit: 'Подтвердить вручение',
                })
              }
            >
              Вручено лично
            </button>
          )}
        </Item>
      ))}
    </Panel>
  )
}
