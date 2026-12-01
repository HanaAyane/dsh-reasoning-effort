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
    dark: 'linear-gradient(100deg, #0e1633 0%, #162859 24%, #213982 50%, #443794 76%, #7449c7 100%)',
    light: 'var(--dsw-static-blue-75, #e5f0ff)',
    fill: 'linear-gradient(90deg, #fff 0%, #e2f0ff 20%, #a8d0fb 57%, #438fdf 100%)',
    peak: 'linear-gradient(90deg, #fff 0%, #d7eaff 18%, #75afea 54%, #0751ad 100%)',
    accent: ['#8879ff', '#377ec9'],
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
    dark: 'linear-gradient(100deg, #4f3510 0%, #165941 20%, #1c53a8 42%, #592bb0 66%, #942eb0 85%, #cf387d 100%)',
    light: '#f4f2fb',
    fill: 'linear-gradient(90deg, #fff 0%, #fff1d6 15%, #c8f5d6 35%, #bce2fe 55%, #d8c6fc 78%, #fdbcd5 100%)',
    peak: 'linear-gradient(90deg, #fff 0%, #fbbd23 15%, #10b981 35%, #3b82f6 55%, #7c3aed 78%, #f43f5e 100%)',
    accent: ['#b8d4ff', '#4b5db8'],
  },
  grok: {
    dark: 'linear-gradient(100deg, #3d1221 0%, #611b32 25%, #8a2443 52%, #b53257 78%, #db486b 100%)',
    light: '#f7e6ea',
    fill: 'linear-gradient(90deg, #f9e3e7 0%, #dda0ab 23%, #ae5066 54%, #84233e 100%)',
    peak: 'linear-gradient(90deg, #f4d0d8 0%, #c77c91 20%, #952c4a 55%, #601329 100%)',
    accent: ['#ffcf68', '#ad7719'],
  },
  kimi: {
    dark: 'linear-gradient(90deg, #232052 0%, #352f78 28%, #4f46a8 56%, #776ad4 80%, #c8a252 100%)',
    light: '#f4f3ef',
    fill: 'linear-gradient(90deg, #fff 0%, #e7ebf2 24%, #b4c0d4 54%, #d9b56a 82%, #c9922c 100%)',
    peak: 'linear-gradient(90deg, #fff 0%, #dce3ee 20%, #99aac4 48%, #d6a442 78%, #b87a14 100%)',
    accent: ['#b3a4ff', '#8f6720'],
  },
  glm: {
    dark: 'linear-gradient(90deg, #122136 0%, #1a3250 28%, #224770 58%, #2b6294 82%, #3984bd 100%)',
    light: '#edf2f7',
    fill: 'linear-gradient(90deg, #050811 0%, #0f1c2e 28%, #162b47 60%, #1e3d64 86%, #0284c7 100%)',
    peak: 'linear-gradient(90deg, #03050a 0%, #0b1524 25%, #12243d 55%, #19365c 80%, #0ea5e9 100%)',
    accent: ['#6ad5f5', '#147da7'],
  },
  qwen: {
    dark: 'linear-gradient(90deg, #11474a 0%, #166b73 25%, #2373b8 54%, #615ce0 80%, #a07cf8 100%)',
    light: '#eef2ff',
    fill: 'linear-gradient(90deg, #fff 0%, #cffaf2 22%, #90dbf4 52%, #8e94f2 80%, #7c5ce6 100%)',
    peak: 'linear-gradient(90deg, #fff 0%, #a7f3e4 20%, #63c5f0 50%, #6d6ef0 78%, #6540d9 100%)',
    accent: ['#8ca8ff', '#4c46c8'],
  },
  minimax: {
    dark: 'linear-gradient(90deg, #4d191d 0%, #7a2625 25%, #b53a2a 52%, #e85635 78%, #ff8259 100%)',
    light: '#fff5f2',
    fill: 'linear-gradient(90deg, #7c1a16 0%, #b82d20 28%, #e84c2a 60%, #ff6f43 86%, #ff8e68 100%)',
    peak: 'linear-gradient(90deg, #661210 0%, #a32418 25%, #d94020 55%, #f75d33 80%, #ff7c52 100%)',
    accent: ['#ff826e', '#d25a43'],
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
