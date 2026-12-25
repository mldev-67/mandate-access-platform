export type ThemeMode = 'light' | 'dark'

export interface Palette {
  mode: ThemeMode
  canvas: string
  sky: string
  wash: string
  glass: string
  sheet: string
  surface: string
  rail: string
  text: string
  subtle: string
  quiet: string
  line: string
  stroke: string
  blue: string
  link: string
  tint: string
  hover: string
  blueLine: string
  amber: string
  amberBg: string
  amberLine: string
  green: string
  greenBg: string
  greenLine: string
  red: string
  redSolid: string
  redBg: string
  redLine: string
  neutral: string
  neutralBg: string
  focus: string
  shadow: string
  white: string
  tabBar: string
}

export const lightPalette: Palette = {
  mode: 'light',
  canvas: '#edf3fa',
  sky: '#dceaff',
  wash: '#f9fbfd',
  glass: 'rgba(255, 255, 255, 0.90)',
  sheet: '#f8fafd',
  surface: '#ffffff',
  rail: 'rgba(247, 251, 255, 0.94)',
  text: '#152034',
  subtle: '#506077',
  quiet: '#5e6d83',
  line: 'rgba(27, 69, 118, 0.11)',
  stroke: 'rgba(27, 69, 118, 0.56)',
  blue: '#095ec8',
  link: '#0959ba',
  tint: 'rgba(14, 107, 239, 0.09)',
  hover: 'rgba(14, 107, 239, 0.05)',
  blueLine: 'rgba(14, 107, 239, 0.24)',
  amber: '#975000',
  amberBg: 'rgba(188, 101, 0, 0.09)',
  amberLine: 'rgba(151, 80, 0, 0.28)',
  green: '#0b6e4f',
  greenBg: '#ecfdf3',
  greenLine: 'rgba(11, 110, 79, 0.34)',
  red: '#b52531',
  redSolid: '#b52531',
  redBg: 'rgba(220, 32, 50, 0.07)',
  redLine: 'rgba(181, 37, 49, 0.28)',
  neutral: '#4b5c73',
  neutralBg: 'rgba(83, 102, 137, 0.08)',
  focus: '#0075ef',
  shadow: '#0e3970',
  white: '#ffffff',
  tabBar: 'rgba(255, 255, 255, 0.96)',
}

export const darkPalette: Palette = {
  mode: 'dark',
  canvas: '#101721',
  sky: '#152b48',
  wash: '#0d131e',
  glass: 'rgba(27, 37, 52, 0.94)',
  sheet: '#172131',
  surface: '#202c3f',
  rail: 'rgba(17, 28, 43, 0.96)',
  text: '#f1f6ff',
  subtle: '#b6c4da',
  quiet: '#9cacc6',
  line: 'rgba(185, 209, 255, 0.14)',
  stroke: 'rgba(185, 209, 255, 0.48)',
  blue: '#1768ce',
  link: '#82baff',
  tint: 'rgba(48, 136, 255, 0.16)',
  hover: 'rgba(117, 177, 255, 0.09)',
  blueLine: 'rgba(122, 183, 255, 0.32)',
  amber: '#ffbf78',
  amberBg: 'rgba(238, 145, 53, 0.13)',
  amberLine: 'rgba(255, 191, 120, 0.35)',
  green: '#5ee6a8',
  greenBg: '#11382a',
  greenLine: 'rgba(94, 230, 168, 0.38)',
  red: '#ff898d',
  redSolid: '#b91c1c',
  redBg: 'rgba(248, 73, 84, 0.13)',
  redLine: 'rgba(255, 137, 141, 0.36)',
  neutral: '#bdcbe3',
  neutralBg: 'rgba(149, 167, 197, 0.12)',
  focus: '#8bc7ff',
  shadow: '#000000',
  white: '#ffffff',
  tabBar: 'rgba(19, 28, 41, 0.97)',
}

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const

export const radii = {
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 999,
} as const

export const typography = {
  h1: { fontSize: 26, fontWeight: '700' as const, letterSpacing: -0.6 },
  h2: { fontSize: 19, fontWeight: '700' as const, letterSpacing: -0.3 },
  h3: { fontSize: 16, fontWeight: '700' as const },
  body: { fontSize: 14.5, fontWeight: '500' as const, lineHeight: 20 },
  small: { fontSize: 12.5, fontWeight: '500' as const, lineHeight: 17 },
  micro: { fontSize: 11, fontWeight: '700' as const, letterSpacing: 0.2 },
} as const

export function getPalette(mode: ThemeMode): Palette {
  return mode === 'dark' ? darkPalette : lightPalette
}
