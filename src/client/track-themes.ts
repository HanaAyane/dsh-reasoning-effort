import type { RunnerFamily } from './runners.js'

interface TrackTheme {
  dark: string
  darkFill?: string
  light: string
  fill: string
  peak: string
  accent: readonly [dark: string, light: string]
}

const trackThemes = {
  deepseek: {
    // Pure ocean-blue 5-stop gradient (zero purple drift)
    dark: 'linear-gradient(100deg, #0a223b 0%, #113761 25%, #1a5794 52%, #287ecc 78%, #4fa8f7 100%)',
    light: 'var(--dsw-static-blue-75, #e5f0ff)',
    fill: 'linear-gradient(90deg, #fff 0%, #e2f0ff 20%, #a8d0fb 57%, #438fdf 100%)',
    peak: 'linear-gradient(90deg, #fff 0%, #d7eaff 18%, #75afea 54%, #0751ad 100%)',
    accent: ['#7ec0ff', '#377ec9'],
  },
  openai: {
    dark: 'linear-gradient(100deg, #241247 0%, #391c6e 25%, #54289e 52%, #7638cf 78%, #9b52f5 100%)',
    light: '#f4ecfd',
    fill: 'linear-gradient(90deg, #fff 0%, #f6ebff 20%, #dab8fb 57%, #9d4fe8 100%)',
    peak: 'linear-gradient(90deg, #fff 0%, #edd4ff 18%, #bd6fed 54%, #7b12d4 100%)',
    accent: ['#b56cff', '#9348c8'],
  },
  claude: {
    dark: 'linear-gradient(100deg, #3b1c0b 0%, #5c2b10 25%, #8a4116 52%, #bf5b1d 78%, #f07e34 100%)',
    light: '#fdf5ee',
    fill: 'linear-gradient(90deg, #fff 0%, #fff1e5 20%, #fcd0ab 57%, #ee742d 100%)',
    peak: 'linear-gradient(90deg, #fff 0%, #fedfc4 18%, #f89d58 54%, #cc4e08 100%)',
    accent: ['#ff934f', '#c56334'],
  },
  gemini: {
    // Vivid quad-color rainbow in dark mode; softened pastel rainbow peak in light mode
    dark: 'linear-gradient(100deg, #4f3510 0%, #165941 20%, #1c53a8 42%, #592bb0 66%, #942eb0 85%, #cf387d 100%)',
    light: '#f4f2fb',
    fill: 'linear-gradient(90deg, #fff 0%, #fff1d6 15%, #c8f5d6 35%, #bce2fe 55%, #d8c6fc 78%, #fdbcd5 100%)',
    peak: 'linear-gradient(90deg, #fff 0%, #fde09b 15%, #86e3b6 35%, #84c2fa 55%, #b59df7 78%, #f594b5 100%)',
    accent: ['#b8d4ff', '#4b5db8'],
  },
  grok: {
    dark: 'linear-gradient(100deg, #3d1221 0%, #611b32 25%, #8a2443 52%, #b53257 78%, #db486b 100%)',
    light: '#f7e6ea',
    fill: 'linear-gradient(90deg, #f9e3e7 0%, #dda0ab 23%, #ae5066 54%, #84233e 100%)',
    peak: 'linear-gradient(90deg, #f4d0d8 0%, #c77c91 20%, #952c4a 55%, #601329 100%)',
    accent: ['#ffcf68', '#961e3c'],
  },
  kimi: {
    // Radiant Lunar Champagne Gold
    dark: 'linear-gradient(100deg, #332408 0%, #523b0d 25%, #7d5913 52%, #b5821b 78%, #ebc034 100%)',
    light: '#fdf9ea',
    fill: 'linear-gradient(90deg, #fff 0%, #fff7d6 22%, #fce080 56%, #e0a418 85%, #b57a08 100%)',
    peak: 'linear-gradient(90deg, #fff 0%, #ffefc0 20%, #f8cf4e 52%, #d19110 82%, #946005 100%)',
    accent: ['#ffe074', '#8a5a00'],
  },
  glm: {
    // Spirit-Fox Emerald Jade (dark jewel + crisp translucent mint-emerald light tracks)
    dark: 'linear-gradient(100deg, #082917 0%, #0e4527 25%, #146b3b 52%, #1d9e56 78%, #34d97c 100%)',
    light: '#eafcf1',
    fill: 'linear-gradient(90deg, #fff 0%, #dcfce8 22%, #86efad 56%, #20c462 84%, #12803e 100%)',
    peak: 'linear-gradient(90deg, #fff 0%, #c2fad8 20%, #5ce390 52%, #14ab52 82%, #0c6932 100%)',
    accent: ['#68f5a2', '#0f7338'],
  },
  qwen: {
    // Electric Glacial Turquoise-Aqua
    dark: 'linear-gradient(100deg, #06272e 0%, #0a424d 25%, #0e6675 52%, #1496ab 78%, #28d1eb 100%)',
    light: '#e8fcff',
    fill: 'linear-gradient(90deg, #fff 0%, #d4fbff 22%, #78ecf7 56%, #08b8cc 84%, #087a8c 100%)',
    peak: 'linear-gradient(90deg, #fff 0%, #baf7ff 20%, #4de2f2 52%, #06a3b8 82%, #066678 100%)',
    accent: ['#5ef2ff', '#067080'],
  },
  minimax: {
    // Pearlescent Sakura-Magenta Conch (dark neon magenta + crisp translucent sakura light tracks)
    dark: 'linear-gradient(100deg, #380e28 0%, #5c1642 25%, #8c2164 52%, #c4308c 78%, #f75cb5 100%)',
    light: '#fff0f8',
    fill: 'linear-gradient(90deg, #fff 0%, #ffe2f2 22%, #ffa8d8 56%, #ee469f 84%, #b8166c 100%)',
    peak: 'linear-gradient(90deg, #fff 0%, #ffcce9 20%, #fa80c3 52%, #db2a89 82%, #990e58 100%)',
    accent: ['#ff8fd2', '#ab1664'],
  },
} satisfies Record<RunnerFamily, TrackTheme>

export const trackThemeCSS = Object.entries<TrackTheme>(trackThemes).map(([family, theme]) => `
.re-effort[data-re-theme="${family}"] {
  --re-track-dark: ${theme.dark};
  --re-track-light: ${theme.light};
  --re-track-fill: ${theme.fill};
  --re-track-peak: ${theme.peak};
  --re-track-accent: ${theme.accent[0]};
}
body:not([data-ds-dark-theme]) .re-effort[data-re-theme="${family}"] {
  --re-track-accent: ${theme.accent[1]};
}
${theme.darkFill === undefined ? '' : `body[data-ds-dark-theme] .re-effort[data-re-theme="${family}"] .re-effort-track::before {
  content: "";
  background: ${theme.darkFill};
}`}
`).join('')
