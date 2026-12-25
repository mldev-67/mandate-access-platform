import { Component, type ErrorInfo, type ReactNode } from 'react'

type State = { hasError: boolean; message: string }

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { hasError: false, message: '' }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Непредвиденная ошибка интерфейса',
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('UI ErrorBoundary:', error, info.componentStack)
  }

  render() {
    if (!this.state.hasError) return this.props.children
    return (
      <main
        role="alert"
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          padding: 24,
          background: 'var(--canvas)',
          color: 'var(--text)',
        }}
      >
        <section
          className="panel"
          style={{
            maxWidth: 460,
            width: '100%',
            padding: 24,
            display: 'grid',
            gap: 12,
          }}
        >
          <h1 style={{ fontSize: 20 }}>Произошла ошибка интерфейса</h1>
          <p className="muted" style={{ fontSize: 14 }}>
            {this.state.message}
          </p>
          <div style={{ display: 'flex', gap: 10 }}>
            <button
              type="button"
              className="primary"
              onClick={() => window.location.reload()}
            >
              Перезагрузить страницу
            </button>
          </div>
        </section>
      </main>
    )
  }
}
