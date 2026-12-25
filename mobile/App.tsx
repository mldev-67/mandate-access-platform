import React, { useEffect, useRef } from 'react'
import { AppState, StyleSheet, View } from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { StatusBar } from 'expo-status-bar'
import { AppProvider, useApp } from './src/context/AppContext'
import { BottomTabBar, NavigationDrawer, ToastBanner, TopBar } from './src/components/AppChrome'
import { NotificationsModal } from './src/components/NotificationsModal'
import { LockScreen } from './src/components/LockScreen'
import { ErrorBoundary } from './src/components/ErrorBoundary'
import { LoginScreen } from './src/screens/LoginScreen'
import { DashboardScreen } from './src/screens/DashboardScreen'
import { MandatesScreen } from './src/screens/MandatesScreen'
import { ArchiveAndSealsScreen } from './src/screens/ArchiveAndSealsScreen'
import { PeopleAndDismissalScreen } from './src/screens/PeopleAndDismissalScreen'
import { AuditScreen } from './src/screens/AuditScreen'
import { AssistantScreen } from './src/screens/AssistantScreen'
import { ProfileScreen } from './src/screens/ProfileScreen'

function PortalShell() {
  const { palette, themeMode, session, isLocked, lockApp, activeTab } = useApp()
  const appStateRef = useRef(AppState.currentState)

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (
        appStateRef.current.match(/inactive|background/) &&
        nextState === 'active'
      ) {
        lockApp()
      }
      appStateRef.current = nextState
    })
    return () => sub.remove()
  }, [lockApp])

  if (!session) {
    return (
      <>
        <StatusBar style={themeMode === 'dark' ? 'light' : 'dark'} />
        <LoginScreen />
      </>
    )
  }

  if (isLocked) {
    return (
      <>
        <StatusBar style={themeMode === 'dark' ? 'light' : 'dark'} />
        <LockScreen />
      </>
    )
  }

  const renderScreen = () => {
    switch (activeTab) {
      case 'dashboard':
        return <DashboardScreen />
      case 'mandates':
        return <MandatesScreen />
      case 'archive':
        return <ArchiveAndSealsScreen />
      case 'people':
        return <PeopleAndDismissalScreen />
      case 'audit':
        return <AuditScreen />
      case 'assistant':
        return <AssistantScreen />
      case 'profile':
        return <ProfileScreen />
      default:
        return <DashboardScreen />
    }
  }

  return (
    <SafeAreaView
      style={[styles.safe, { backgroundColor: palette.canvas }]}
      edges={['top', 'bottom']}
    >
      <StatusBar style={themeMode === 'dark' ? 'light' : 'dark'} />
      <TopBar />
      <View style={styles.content}>{renderScreen()}</View>
      <BottomTabBar />
      <NavigationDrawer />
      <NotificationsModal />
      <ToastBanner />
    </SafeAreaView>
  )
}

export default function App() {
  return (
    <ErrorBoundary>
      <SafeAreaProvider>
        <AppProvider>
          <PortalShell />
        </AppProvider>
      </SafeAreaProvider>
    </ErrorBoundary>
  )
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
  },
  content: {
    flex: 1,
  },
})
