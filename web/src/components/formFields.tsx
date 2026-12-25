import { UnitField } from '../features/security/Administration'
import { type Data, type Field, type Form, after } from '../api/model'

export type RenderFieldProps = {
  field: Field
  data: Data
  form: Form | undefined
  director: boolean
  person: string
  accessOptions: Record<string, string>
  invalid?: boolean
  errorId?: string
}

function fieldId(form: Form | undefined, key: string): string {
  const scope =
    (form?.path || 'form')
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'form'
  const safeKey =
    key
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'field'
  return `field-${scope}-${safeKey}`
}

export function renderField({
  field: [key, label, type = 'text', value],
  data: d,
  form,
  director,
  person,
  accessOptions,
  invalid,
  errorId,
}: RenderFieldProps) {
  const id = fieldId(form, key)
  const required =
    type !== 'datetime-local' &&
    key !== 'exclusions' &&
    !(key === 'note' && form?.path.endsWith('/disband')) &&
    !(key === 'until' && form?.path.endsWith('/suspend'))
  const common = {
    id,
    name: key,
    defaultValue: value,
    required,
    'aria-required': required || undefined,
    'aria-invalid': invalid || undefined,
    'aria-describedby': errorId,
    autoComplete: key === 'confirmNumber' ? 'off' : undefined,
  }
  if (['dept', 'unit', 'manager', 'parent'].includes(type)) {
    return (
      <label key={key}>
        {label}
        <UnitField data={d} form={form} name={key} value={value} />
      </label>
    )
  }
  return (
    <div key={key} className="field-group">
      <label htmlFor={id}>{label}</label>
      {type === 'template' ? (
        <select
          id={id}
          name={key}
          defaultValue={d.mandateTemplates?.[0]?.id ?? ''}
          aria-invalid={invalid || undefined}
          aria-describedby={errorId}
          onChange={(e) => {
            const el = e.currentTarget.form
            if (!el) return
            const scopeInput = el.elements.namedItem('scope') as HTMLTextAreaElement | null
            const exclInput = el.elements.namedItem('exclusions') as HTMLTextAreaElement | null
            const untilInput = el.elements.namedItem('until') as HTMLInputElement | null
            if (!e.target.value) {
              if (scopeInput) scopeInput.value = ''
              if (exclInput) exclInput.value = ''
              return
            }
            const tpl = d.mandateTemplates?.find((t) => t.id === e.target.value)
            if (!tpl) return
            if (scopeInput) scopeInput.value = tpl.scope
            if (exclInput) exclInput.value = tpl.exclusions
            if (untilInput) untilInput.value = after(tpl.days)
          }}
        >
          <option value="">Без шаблона (вручную)</option>
          {(d.mandateTemplates ?? []).map((t) => (
            <option key={t.id} value={t.id}>
              {t.title}
            </option>
          ))}
        </select>
      ) : type === 'person' ? (
        <select {...common} defaultValue={value ?? ''}>
          <option disabled value="">
            Выберите сотрудника
          </option>
          {(form?.path === 'mandates' && director
            ? d.people.filter((e) => e.id !== person)
            : d.people
          ).map((e) => (
            <option key={e.id} value={e.id}>
              {e.name} · {e.dept}
            </option>
          ))}
        </select>
      ) : type === 'resource' ? (
        <select {...common}>
          {Object.entries(accessOptions).map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
      ) : type === 'textarea' ? (
        <textarea {...common} maxLength={240} />
      ) : (
        <input
          {...common}
          type={type}
          maxLength={100}
          min={
            type === 'date'
              ? '2000-01-01'
              : type === 'datetime-local'
                ? '2000-01-01T00:00'
                : type === 'number'
                  ? 0
                  : undefined
          }
          max={
            type === 'number'
              ? 32
              : type === 'date'
                ? form?.path === 'requests'
                  ? after(90)
                  : '2099-12-31'
                : type === 'datetime-local'
                  ? '2099-12-31T23:59'
                  : undefined
          }
          pattern={key === 'inn' ? '[0-9]{12}' : key === 'snils' ? '[0-9]{11}' : undefined}
        />
      )}
    </div>
  )
}

export function decodeSafe(s: string) {
  try {
    return decodeURIComponent(s)
  } catch {
    return ''
  }
}
