import React, { Component, type ErrorInfo, type ReactNode } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'

interface State {
  hasError: boolean
  message: string
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { hasError: false, message: '' }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Непредвиденная ошибка приложения',
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Mobile ErrorBoundary:', error, info.componentStack)
  }

  render() {
    if (!this.state.hasError) return this.props.children
    return (
      <View style={styles.wrap} accessibilityRole="alert">
        <Text style={styles.title}>Произошла ошибка интерфейса</Text>
        <Text style={styles.msg}>{this.state.message}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Попробовать снова"
          onPress={() => this.setState({ hasError: false, message: '' })}
          style={styles.btn}
        >
          <Text style={styles.btnText}>Повторить</Text>
        </Pressable>
      </View>
    )
  }
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    backgroundColor: '#101721',
    gap: 12,
  },
  title: {
    fontSize: 18,
    fontWeight: '700',
    color: '#f1f6ff',
    textAlign: 'center',
  },
  msg: {
    fontSize: 13.5,
    color: '#b6c4da',
    textAlign: 'center',
  },
  btn: {
    marginTop: 6,
    backgroundColor: '#1768ce',
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: 12,
  },
  btnText: {
    color: '#ffffff',
    fontWeight: '700',
    fontSize: 14,
  },
})
