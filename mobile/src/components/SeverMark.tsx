import React from 'react'
import { StyleSheet, View, Text } from 'react-native'
import Svg, { Path } from 'react-native-svg'
import { useApp } from '../context/AppContext'

export function SeverMark({ size = 32, color }: { size?: number; color?: string }) {
  const { palette } = useApp()
  const strokeColor = color ?? (palette.mode === 'dark' ? '#6fb3ff' : '#095ec8')
  return (
    <Svg width={size} height={size} viewBox="0 0 100 100" fill="none">
      <Path
        d="M52 24.5 A32 32 0 1 0 75.5 60.5"
        stroke={strokeColor}
        strokeWidth={11.5}
        strokeLinecap="butt"
      />
      <Path d="M37 64 L57.5 30.5 L92 9 L66.5 45 Z" fill={strokeColor} />
    </Svg>
  )
}

export function BrandHeader({ compact = false }: { compact?: boolean }) {
  const { palette } = useApp()
  return (
    <View style={styles.row}>
      <SeverMark size={compact ? 26 : 36} />
      <View>
        <Text
          style={[
            styles.title,
            { color: palette.text, fontSize: compact ? 18 : 26 },
          ]}
        >
          Север
        </Text>
        {!compact && (
          <Text style={[styles.sub, { color: palette.quiet }]}>
            Допуск · корпоративный портал
          </Text>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  title: {
    fontWeight: '700',
    letterSpacing: -0.5,
  },
  sub: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 1,
  },
})
