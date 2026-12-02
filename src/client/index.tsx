/**
 * Session-scoped model and reasoning-effort control for the DSH composer model seat.
 *
 * The control deliberately follows DSH's own session model-selection contract:
 * `sessions.models()` supplies the exact current route and its adapter-owned
 * effort metadata; `sessions.selectModel()` submits the complete selection for
 * the next assembled turn. The slider adapts to whatever effort levels the
 * current model exposes — their count and order are the adapter's, never
 * assumed here.
 *
 * @module dsh-reasoning-effort/client
 */
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { ComponentPropsWithRef, CSSProperties, KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { UseSessions } from '@deepseek-ai/dsh-client-ui-session/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelSelection } from '@deepseek-ai/dsh-api-session-controller/types'
import type {
  ModelDirectory,
  ModelDirectoryResolver,
  ModelDirectoryState,
} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import {
  en,
  NS,
  zh,
  type ReasoningEffortLocaleKey,
  type ReasoningEffortTranslate,
} from './locales.js'
import { CSS } from './styles.js'
import { positionModelMenu } from './menu-position.js'
import { wrapNativeSelector } from './native-selector.js'
import {
  DEEPSEEK_DEFAULT_STORAGE_KEY, RUNNER_DRAG_LOOP_MS, RUNNER_LOOP_MS, RUNNER_SIZE, RUNNER_SIZE_STORAGE_KEY,
  RUNNER_STORAGE_KEY, detectModelRunner, parseDeepSeekDefaultRunner, parseRunnerPreference, parseRunnerSize,
  runnerIds, runnerStore, sliderAppearance,
  type DeepSeekDefaultRunner, type RunnerFamily, type RunnerId, type RunnerPreference,
} from './runners.js'
import {
  drawDragTrail, drawGlmFoxFireSparks, drawKimiLunarStars, drawMinimaxConchPearls, drawQwenCrystalPrisms,
  drawRunnerStreak, drawRunningSpeedLinesOverlay, drawWinterSnowOverlay, drawWinterSnowflakeTrail, effectColor,
} from './runner-trail.js'
import {
  clampIndex,
  currentModel,
  effortIndex,
  restoreRememberedEffort,
  selectEffort,
  sliderLevels,
  type EffortLevel,
} from './effort-selection.js'
// Agent briefs inlined as text at build time; the copied document picks one by
// the active locale.
import agentTutorialEn from './agent-tutorial.en.md'
import agentTutorialZh from './agent-tutorial.zh.md'

/** Host RPC result envelope (matches `@deepseek-ai/dsh-host-apiproxy`). */
type ReRpcResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: { code: string; message: string } }

interface HostRpc {
  call(channel: string, endpoint: string, payload?: unknown): Promise<unknown>
}

/** Channel the Host half registers its guidance endpoints on. */
const ADAPT_CHANNEL = '/dsh-reasoning-effort'

/** One guidance result from the Host half. */
interface AdaptGuidance {
  readonly provider: string
  readonly model: string
  readonly userDeclared: boolean
  readonly needsGuide: boolean
  readonly reason: 'missing' | 'mismatch' | 'none'
  readonly current: string[]
  readonly expected: string[]
  readonly matched: boolean
  readonly mode: 'replace' | 'insert'
  readonly noteKey: 'glm52' | 'kimiK3' | null
  readonly note: string | null
  readonly warning: 'developerRole' | null
  readonly entryHead: string | null
  readonly fieldBlock: string | null
  readonly entryLine: string
  readonly entryPath: string
  readonly modelIndent: number
  readonly settingsPath: string | null
}

/** The client-facing guidance service (Client→Host over the Connection RPC). */
interface AdaptationService {
  diagnose(provider: string, model: string): Promise<AdaptGuidance | null>
  subscribe(listener: () => void): () => void
  getSnapshot(): number
  invalidate(): void
}

const LEVEL_NAME_KEYS: Record<string, ReasoningEffortLocaleKey> = {
  off: 'level.off',
  minimal: 'level.minimal',
  low: 'level.low',
  medium: 'level.medium',
  high: 'level.high',
  xhigh: 'level.xhigh',
  max: 'level.max',
}

function levelName(level: string, t: ReasoningEffortTranslate): string {
  const key = LEVEL_NAME_KEYS[level]
  return key === undefined ? level : t(key)
}

function levelsText(levels: readonly string[], t: ReasoningEffortTranslate): string {
  return levels.length === 0 ? t('level.none') : levels.map((level) => levelName(level, t)).join(' / ')
}

/**
 * Localized field-block template for a model the knowledge base does not know.
 *
 * `compat` stays a commented example rather than a written block: a guessed
 * `thinkingFormat` is worse than none, because the endpoint then receives a
 * switch it does not read, while an absent `compat` lets the adapter apply its
 * own base-URL detection (which is what an unrecognized OpenAI-compatible
 * endpoint wants anyway, and the correct vendor format for a recognized one).
 */
function templateSnippet(t: ReasoningEffortTranslate, modelIndent: number): string {
  const fieldPrefix = ' '.repeat(modelIndent + 2)
  const valuePrefix = ' '.repeat(modelIndent + 4)
  return [
    `${fieldPrefix}reasoningEfforts:`,
    `${valuePrefix}low: "low"        # ${t('yaml.keyComment')}`,
    `${valuePrefix}high: "high"      # ${t('yaml.valueComment')}`,
    `${fieldPrefix}# ${t('yaml.compatComment')}`,
    `${fieldPrefix}# compat:`,
    `${fieldPrefix}#   thinkingFormat: "qwen"`,
    `${fieldPrefix}#   supportsReasoningEffort: false`,
    `${fieldPrefix}#   supportsDeveloperRole: false`,
  ].join('\n')
}

function configDocumentName(path: string | null): string {
  return path?.split(/[\\/]/u).at(-1) || 'settings.yaml'
}

function guidanceNote(guidance: AdaptGuidance, t: ReasoningEffortTranslate): string {
  if (guidance.note !== null) return guidance.note
  if (guidance.noteKey === 'glm52') return t('knowledge.glm52')
  if (guidance.noteKey === 'kimiK3') return t('knowledge.kimiK3')
  return t('knowledge.unknown')
}

function guidanceWarning(guidance: AdaptGuidance, t: ReasoningEffortTranslate): string | null {
  return guidance.warning === 'developerRole' ? t('warning.developerRole') : null
}

function guidanceSnippet(guidance: AdaptGuidance, t: ReasoningEffortTranslate): string {
  const block = guidance.fieldBlock ?? templateSnippet(t, guidance.modelIndent)
  return guidance.entryHead === null ? block : `${guidance.entryHead}\n${block}`
}

/**
 * Copy observed model/configuration facts and vendor-neutral declaration rules.
 * Knowledge-base suggestions are excluded: the recipient verifies the endpoint.
 * The rules themselves live in the markdown briefs so they can be reviewed and
 * revised as documents rather than as dictionary strings.
 */
function agentBrief(
  guidance: AdaptGuidance,
  tutorial: string,
  t: ReasoningEffortTranslate,
): string {
  const facts = t('agent.facts', {
    provider: guidance.provider,
    model: guidance.model,
    path: guidance.settingsPath ?? t('agent.configUnknown'),
    entryPath: guidance.entryPath,
    entryLine: guidance.entryLine,
    current: levelsText(guidance.current, t),
  })
  return [
    t('agent.intro'),
    '',
    t('agent.factsHeading'),
    facts,
    '',
    t('agent.task'),
    '',
    '---',
    '',
    tutorial.replace(/\r\n/gu, '\n')
      .replaceAll('{{CONFIG_FILE}}', guidance.settingsPath ?? t('agent.configUnknown'))
      .replaceAll('{{ENTRY_PATH}}', guidance.entryPath)
      .trim(),
    '',
  ].join('\n')
}

/** Wrap the Host RPC channel in typed helpers; null while the Host half is absent. */
function makeAdaptationService(rpc: HostRpc | undefined): AdaptationService | null {
  if (rpc === undefined) return null
  let revision = 0
  const listeners = new Set<() => void>()
  const call = async <T,>(endpoint: string, payload?: unknown): Promise<T | null> => {
    try {
      const result = (await rpc.call(ADAPT_CHANNEL, endpoint, payload)) as ReRpcResult<T>
      return result.ok ? result.value : null
    } catch {
      return null
    }
  }
  return {
    diagnose: (provider, model) => call<AdaptGuidance>('diagnose', { provider, model }),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    getSnapshot: () => revision,
    invalidate: () => {
      revision += 1
      listeners.forEach((listener) => listener())
    },
  }
}

const noGuidanceSubscription = () => () => {}
const noGuidanceRevision = () => 0

/** Copy text to the clipboard, falling back to a transient textarea selection. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const textarea = document.createElement('textarea')
      textarea.value = text
      textarea.style.position = 'fixed'
      textarea.style.opacity = '0'
      document.body.appendChild(textarea)
      textarea.select()
      const ok = document.execCommand('copy')
      textarea.remove()
      return ok
    } catch {
      return false
    }
  }
}

/** The slice of the locale service this half reads: the active language id. */
interface LocaleRuntimeLike {
  getLocale(): { active: string }
}

interface ModelSeatInjectedProps {
  readonly locked: boolean
  readonly available: boolean
  readonly controller: ModelDirectory
  readonly directory: SnapshotStore<ModelDirectoryState>
  readonly load: () => void
  readonly select: (selection: ModelSelection) => Promise<boolean>
  readonly adapt: AdaptationService | null
  /** Rules document for the active locale, read at copy time. */
  readonly agentTutorial: () => string
}

type ModelSeatProps = ModelSeatInjectedProps & PropsLocale<typeof NS>

const SLOT = 'conversation.input.model'
const SETTINGS_SLOT = 'settings.section'
const ENABLED_STORAGE_KEY = 'dsh-reasoning-effort.enabled'
const LEGACY_ENABLED_STORAGE_KEY = '@dsh-external/dsh-reasoning-effort.enabled'
export const inject = ['slots', 'sessions', 'modelDirectories', 'connection', 'locale', 'remote', 'remote.session']

function readEnabledPreference(): boolean {
  try {
    const current = window.localStorage.getItem(ENABLED_STORAGE_KEY)
    const stored = current ?? window.localStorage.getItem(LEGACY_ENABLED_STORAGE_KEY)
    return stored !== 'false'
  } catch {
    return true
  }
}

let enabledPreference = readEnabledPreference()
const enabledListeners = new Set<() => void>()

const enabledStore = {
  getSnapshot: () => enabledPreference,
  subscribe: (listener: () => void) => {
    enabledListeners.add(listener)
    return () => enabledListeners.delete(listener)
  },
  set: (enabled: boolean, persist = true) => {
    if (enabledPreference === enabled) return
    enabledPreference = enabled
    if (persist) {
      try {
        window.localStorage.setItem(ENABLED_STORAGE_KEY, String(enabled))
      } catch {
        // The current page still follows the choice when storage is unavailable.
      }
    }
    enabledListeners.forEach((listener) => listener())
  },
}

interface RadiationFrame {
  progress: number
  time: number
  waveTime: number
  particleDistance: number
  dragAmount: number
  family: RunnerFamily
  chibi: boolean
  runner?: RunnerId
}

function drawRadiation(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  { progress, time, waveTime, particleDistance, dragAmount, family, chibi, runner }: RadiationFrame,
): void {
  const origin = progress * width
  const isDark = document.body.hasAttribute('data-ds-dark-theme')
  const isWinterSnowRunner = runner === 'deepseek-winter'
  const isGemini = family === 'gemini'
  const tint = family === 'deepseek' ? undefined : effectColor(family, isDark)
  const waveTint = isGemini ? (isDark ? '172 198 255' : '89 108 183')
    : family === 'grok' ? (isDark ? '181 51 75' : '133 33 57') : tint
  const waveOpacity = isGemini ? (isDark ? 0.92 : 0.45) : 1
  const cell = 4

  context.clearRect(0, 0, width, height)
  if (origin <= 0) return

  context.save()
  context.beginPath()
  context.rect(0, 0, origin, height)
  context.clip()

  for (let x = 0; x < origin; x += cell) {
    const delta = x + cell * 0.5 - origin
    const distance = Math.abs(delta)
    const phaseA = distance / 10 - waveTime * 0.0074
    const phaseB = distance / 23 - waveTime * 0.0041 + 1.7
    const phaseC = distance / 40 - waveTime * 0.0022 + 3.4
    const sinA = Math.max(0, Math.sin(phaseA))
    const sinB = Math.max(0, Math.sin(phaseB))
    const sinC = Math.max(0, Math.sin(phaseC))
    const waveA = Math.pow(sinA, 2.6)
    const waveB = Math.pow(sinB, 3.2)
    const waveC = Math.pow(sinC, 4)
    const crest = Math.pow(sinA, 15) + Math.pow(sinB, 18) * 0.78
    const wave = Math.min(1, waveA * 0.76 + waveB * 0.58 + waveC * 0.32)
    const trail = 0.38 + 0.62 * Math.exp(-distance / Math.max(55, width * 0.72))
    const pillar = Math.pow(Math.max(0, Math.sin(x / 20 + time * 0.0016)), 3) * 0.27
    const columnEnergy = trail * (wave * 1.04 + pillar + crest * 0.32)

    if (columnEnergy > 0.012) {
      const nearness = Math.max(0, 1 - distance / Math.max(1, width * 0.78))
      // Pure ocean/ice blue channels for DeepSeek dark mode (zero violet drift)
      const red = isDark
        ? Math.round(24 + 86 * nearness + 42 * wave)
        : Math.round(28 + 58 * nearness + 15 * wave)
      const green = isDark
        ? Math.round(92 + 88 * nearness + 44 * crest)
        : Math.round(88 + 72 * nearness + 30 * crest)
      const blue = isDark
        ? Math.round(196 + 56 * nearness)
        : Math.round(182 + 62 * nearness)
      const alpha = isDark
        ? Math.min(0.88, columnEnergy * 0.72)
        : Math.min(0.62, columnEnergy * 0.54)
      context.fillStyle = `rgb(${waveTint ?? `${red} ${green} ${blue}`} / ${alpha * waveOpacity})`
      context.fillRect(x, 0, cell - 1, height)
    }

    for (let y = 0; y < height; y += cell) {
      const deltaY = y + cell * 0.5 - height * 0.5
      const radial = Math.hypot(delta / 38, deltaY / 11)
      const halo = Math.exp(-radial * 0.96) * 1.08
      const verticalShape = 0.58 + 0.42 * Math.cos((deltaY / height) * Math.PI)
      const grain = 0.72 + 0.28 * Math.sin(x * 0.73 + y * 1.31 + time * 0.006)
      const alpha = Math.min(0.96, (columnEnergy * 0.88 + halo + crest * 0.19) * verticalShape * grain)
      if (alpha < 0.035) continue

      const hot = Math.max(0, 1 - radial / 2.4)
      const red = isDark
        ? Math.round(32 + 104 * hot + 28 * wave + 24 * crest)
        : Math.round(25 + 72 * hot + 12 * wave)
      const green = isDark
        ? Math.round(112 + 94 * hot + 36 * crest)
        : Math.round(98 + 72 * hot + 24 * crest)
      const blue = isDark
        ? Math.round(204 + 51 * hot)
        : Math.round(194 + 56 * hot)
      context.fillStyle = `rgb(${waveTint ?? `${red} ${green} ${blue}`} / ${alpha * waveOpacity * (isDark ? 1 : 0.72)})`
      context.fillRect(x, y, cell - 1, cell - 1)
    }
  }

  const streakCount = isWinterSnowRunner ? 8 : 16
  for (let i = 0; i < streakCount; i += 1) {
    const travel =
      (particleDistance * (isWinterSnowRunner ? 0.62 : 0.9 + (i % 5) * 0.11) + i * 21) %
      Math.max(30, origin + 68)
    const particleX = origin - travel
    if (particleX < -36 || particleX > width + 16) continue
    const particleY = 3 + ((i * 13 + Math.sin(time * 0.003 + i) * 4.5) % Math.max(7, height - 6))
    const length = isWinterSnowRunner
      ? 4 + (i % 3) * 3 + dragAmount * 5
      : 14 + (i % 4) * 7 + dragAmount * 14
    const baseOpacity = isWinterSnowRunner
      ? 0.28 + (i % 4) * 0.07
      : 0.56 + (i % 5) * 0.095
    drawRunnerStreak(context, family, i, isDark, {
      start: particleX,
      end: particleX + length,
      y: particleY,
      height: !isWinterSnowRunner && i % 3 === 0 ? 2 : 1,
      opacity: Math.min(0.98, baseOpacity * (isGemini ? (isDark ? 0.92 : 0.78) : 1)),
    })
  }

  const glow = context.createRadialGradient(origin, height / 2, 0, origin, height / 2, 24)
  glow.addColorStop(0, isDark ? 'rgba(255,255,255,.86)' : 'rgba(255,255,255,.88)')
  glow.addColorStop(0.14, tint === undefined
    ? (isDark ? 'rgba(154,210,255,.58)' : 'rgba(162,210,255,.48)') : `rgb(${tint} / .54)`)
  glow.addColorStop(0.44, tint === undefined
    ? (isDark ? 'rgba(58,136,240,.3)' : 'rgba(37,112,207,.22)') : `rgb(${tint} / .28)`)
  glow.addColorStop(1, 'transparent')
  context.fillStyle = glow
  context.fillRect(origin - 26, 0, 52, height)

  // Anchor the 5-row slipstream behind the clamped thumb; non-winter runners keep sprinting speed lines active.
  const thumbMargin = chibi ? 10 : 14
  const thumbX = Math.max(thumbMargin, Math.min(origin, width - thumbMargin))
  const slipstreamAmount = isWinterSnowRunner
    ? dragAmount * 0.35
    : chibi
      ? Math.max(0.58, dragAmount)
      : dragAmount
  drawDragTrail(context, family, isDark, thumbX - 6, height, particleDistance, slipstreamAmount)

  if (family === 'kimi') {
    drawKimiLunarStars(context, width, height, origin, time, particleDistance, isDark)
  } else if (family === 'glm') {
    drawGlmFoxFireSparks(context, width, height, origin, time, particleDistance, isDark)
  } else if (family === 'qwen') {
    drawQwenCrystalPrisms(context, width, height, origin, time, particleDistance, isDark)
  } else if (family === 'minimax') {
    drawMinimaxConchPearls(context, width, height, origin, time, particleDistance, isDark)
  }

  if (isWinterSnowRunner) {
    drawWinterSnowflakeTrail(context, width, height, origin, thumbX - 4, time, particleDistance, dragAmount, isDark)
  }
  context.restore()
}

function sliderPosition(input: HTMLInputElement, clientX: number, count: number, fallback: number): number {
  const bounds = input.getBoundingClientRect()
  if (bounds.width <= 0 || count < 2) return fallback
  return Math.max(0, Math.min(count - 1, (clientX - bounds.left) / bounds.width * (count - 1)))
}

function effortKeyTarget(key: string, current: number, count: number): number | undefined {
  switch (key) {
    case 'ArrowLeft': case 'ArrowDown': case 'PageDown': return Math.max(0, current - 1)
    case 'ArrowRight': case 'ArrowUp': case 'PageUp': return Math.min(count - 1, current + 1)
    case 'Home': return 0
    case 'End': return count - 1
  }
}

interface EffortSliderViewProps {
  levels: readonly EffortLevel[]
  selectedIndex: number
  value: number
  effortName: string
  family: RunnerFamily
  runner: RunnerId | undefined
  dragging: boolean
  title?: string
  error?: string | null
  input: ComponentPropsWithRef<'input'>
}

function EffortSliderView({
  levels, selectedIndex, value, effortName, family, runner, dragging, title, error = null, input,
}: EffortSliderViewProps) {
  const count = levels.length
  const chibi = runner !== undefined
  const runnerSize = useSyncExternalStore(runnerStore.subscribe, runnerStore.getSize)
  const runnerScale = chibi ? runnerSize / RUNNER_SIZE.baseline : 1
  const isTop = selectedIndex === count - 1
  const showThumb = selectedIndex >= 0
  const progress = showThumb ? value / (count - 1) : 0
  const style = { '--re-progress': `${progress * 100}%` } as CSSProperties
  const knobRef = useRef<HTMLSpanElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const speedCanvasRef = useRef<HTMLCanvasElement>(null)
  const snowCanvasRef = useRef<HTMLCanvasElement>(null)
  const radiationRef = useRef({ progress, dragging, family, chibi, runner, runnerScale })
  const redrawRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    radiationRef.current = { progress, dragging, family, chibi, runner, runnerScale }
    redrawRef.current?.()
  }, [progress, dragging, family, chibi, runner, runnerScale])

  useLayoutEffect(() => {
    const knob = knobRef.current
    if (knob === null || runner === undefined) return
    const updateSpeed = () => {
      const animation = knob.getAnimations().find(candidate =>
        'animationName' in candidate && candidate.animationName === 're-runner-cycle')
      // Updating the rate preserves the current frame when a drag starts or ends.
      animation?.updatePlaybackRate(dragging ? RUNNER_LOOP_MS / RUNNER_DRAG_LOOP_MS : 1)
    }
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    updateSpeed()
    reducedMotion.addEventListener('change', updateSpeed)
    return () => reducedMotion.removeEventListener('change', updateSpeed)
  }, [dragging, runner, showThumb])

  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null) return
    const context = canvas.getContext('2d')
    if (context === null) return

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let width = 1
    let height = 1
    let speedWidth = 0
    let speedHeight = 0
    let speedPixelW = 0
    let speedPixelH = 0
    let lastSpeedCanvas: HTMLCanvasElement | null = null
    let snowWidth = 0
    let snowHeight = 0
    let snowPixelW = 0
    let snowPixelH = 0
    let lastSnowCanvas: HTMLCanvasElement | null = null
    let frame = 0
    let lastDraw = performance.now()
    let time = 0
    let waveTime = 0
    let particleDistance = 0
    let dragAmount = 0

    const resize = () => {
      const bounds = canvas.getBoundingClientRect()
      const ratio = Math.min(window.devicePixelRatio || 1, 2)
      width = Math.max(1, bounds.width)
      height = Math.max(1, bounds.height)
      canvas.width = Math.max(1, Math.round(width * ratio))
      canvas.height = Math.max(1, Math.round(height * ratio))
      context.setTransform(ratio, 0, 0, ratio, 0, 0)
      speedPixelW = 0
      speedPixelH = 0
      snowPixelW = 0
      snowPixelH = 0
    }

    const draw = () => {
      const now = performance.now()
      // Bound the step after suspension and preserve the phase when speed changes.
      const elapsed = reducedMotion.matches ? 0 : Math.min(now - lastDraw, 50)
      lastDraw = now
      const { progress, dragging, family, chibi, runner: activeRunner, runnerScale: scale } = radiationRef.current
      const change = dragging ? elapsed / 75 : -elapsed / 220
      const nextDragAmount = reducedMotion.matches ? 0 : Math.max(0, Math.min(1, dragAmount + change))
      const averageDragAmount = (dragAmount + nextDragAmount) / 2
      time += elapsed
      waveTime += elapsed * (1.16 + 2.0 * averageDragAmount)
      particleDistance += elapsed * (0.092 + 0.12 * averageDragAmount)
      dragAmount = nextDragAmount
      const isDark = document.body.hasAttribute('data-ds-dark-theme')
      drawRadiation(context, width, height, {
        progress, time, waveTime, particleDistance, dragAmount, family, chibi, runner: activeRunner,
      })

      const origin = progress * width
      const thumbMargin = chibi ? 10 : 14
      const anchorX = Math.max(thumbMargin, Math.min(origin, width - thumbMargin))
      const baseDpr = window.devicePixelRatio || 1
      const superDpr = Math.max(2, Math.min(baseDpr, 3))

      const speedCanvas = speedCanvasRef.current
      if (activeRunner !== undefined && activeRunner !== 'deepseek-winter' && speedCanvas !== null) {
        const speedCtx = speedCanvas.getContext('2d')
        if (speedCtx !== null) {
          const spBounds = speedCanvas.getBoundingClientRect()
          const nextSw = Math.max(1, spBounds.width || width)
          const nextSh = Math.max(1, spBounds.height || height)
          const nextPw = Math.max(1, Math.round(nextSw * superDpr))
          const nextPh = Math.max(1, Math.round(nextSh * superDpr))
          if (speedCanvas !== lastSpeedCanvas || nextPw !== speedPixelW || nextPh !== speedPixelH) {
            lastSpeedCanvas = speedCanvas
            speedWidth = nextSw
            speedHeight = nextSh
            speedPixelW = nextPw
            speedPixelH = nextPh
            speedCanvas.width = nextPw
            speedCanvas.height = nextPh
            speedCtx.setTransform(superDpr, 0, 0, superDpr, 0, 0)
          }
          drawRunningSpeedLinesOverlay(
            speedCtx,
            speedWidth,
            speedHeight,
            origin,
            anchorX,
            family,
            time,
            particleDistance,
            dragAmount,
            isDark,
            scale,
          )
        }
      }

      const snowCanvas = snowCanvasRef.current
      if (activeRunner === 'deepseek-winter' && snowCanvas !== null) {
        const snowCtx = snowCanvas.getContext('2d')
        if (snowCtx !== null) {
          const sBounds = snowCanvas.getBoundingClientRect()
          const nextSw = Math.max(1, sBounds.width || width + 12)
          const nextSh = Math.max(1, sBounds.height || height + 28)
          const nextPw = Math.max(1, Math.round(nextSw * superDpr))
          const nextPh = Math.max(1, Math.round(nextSh * superDpr))
          if (snowCanvas !== lastSnowCanvas || nextPw !== snowPixelW || nextPh !== snowPixelH) {
            lastSnowCanvas = snowCanvas
            snowWidth = nextSw
            snowHeight = nextSh
            snowPixelW = nextPw
            snowPixelH = nextPh
            snowCanvas.width = nextPw
            snowCanvas.height = nextPh
            snowCtx.setTransform(superDpr, 0, 0, superDpr, 0, 0)
          }
          const padX = Math.max(0, (snowWidth - width) / 2)
          drawWinterSnowOverlay(
            snowCtx,
            snowWidth,
            snowHeight,
            origin + padX,
            anchorX + padX,
            time,
            particleDistance,
            dragAmount,
            isDark,
          )
        }
      }
    }

    const loop = () => {
      draw()
      frame = window.requestAnimationFrame(loop)
    }

    const redraw = () => {
      if (reducedMotion.matches) draw()
    }
    const updateMotion = () => {
      window.cancelAnimationFrame(frame)
      draw()
      if (!reducedMotion.matches) frame = window.requestAnimationFrame(loop)
    }

    const resizeObserver = new ResizeObserver(() => {
      resize()
      draw()
    })
    const themeObserver = new MutationObserver(() => draw())
    resizeObserver.observe(canvas)
    themeObserver.observe(document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] })
    reducedMotion.addEventListener('change', updateMotion)
    redrawRef.current = redraw
    resize()
    updateMotion()

    return () => {
      window.cancelAnimationFrame(frame)
      reducedMotion.removeEventListener('change', updateMotion)
      resizeObserver.disconnect()
      themeObserver.disconnect()
      redrawRef.current = null
    }
  }, [])

  return (
    <div
      className={`re-effort${chibi ? ' is-chibi' : ''}${dragging ? ' is-dragging' : ''}${error === null ? '' : ' is-error'}`}
      data-re-theme={family}
      data-re-runner={runner}
      style={chibi ? { '--re-runner-scale': runnerScale } as CSSProperties : undefined}
      title={title}
    >
      <div
        className="re-effort-slider"
        data-top={isTop ? 'true' : undefined}
        style={style}
      >
        <div className="re-effort-track" aria-hidden="true" />
        <div className="re-effort-fx" aria-hidden="true" hidden={!showThumb}>
          <canvas ref={canvasRef} className="re-effort-canvas" />
          {runner !== undefined && runner !== 'deepseek-winter' ? (
            <canvas ref={speedCanvasRef} className="re-effort-speed-canvas" aria-hidden="true" />
          ) : null}
          <span className="re-effort-flare" />
        </div>
        {showThumb && runner === 'deepseek-winter' ? (
          <canvas ref={snowCanvasRef} className="re-effort-snow-canvas" aria-hidden="true" />
        ) : null}
        <input {...input}
          className="re-effort-input" type="range" min={0} max={count - 1} step={0.01}
          value={value} aria-valuetext={effortName} />
        {showThumb ? <span ref={knobRef} className="re-effort-knob" aria-hidden="true" /> : null}
      </div>
      <div className="re-effort-ticks" aria-hidden="true">
        {levels.map((level, index) => (
          <span key={level.id === undefined ? 'default' : `effort:${level.id}`} className={`re-effort-tick${index === selectedIndex ? ' is-selected' : ''}`}
            style={{ left: `${index / (count - 1) * 100}%` }} title={level.name}>·</span>
        ))}
      </div>
      <div className="re-effort-name" role="status" aria-live="polite">{effortName}</div>
      {error === null ? null : <span className="re-effort-sr" role="status">{error}</span>}
    </div>
  )
}

function EffortSlider({ directory, t, locked = false }: { directory: ModelDirectory; t: ReasoningEffortTranslate; locked?: boolean }) {
  const directoryState = useSyncExternalStore(
    (notify) => directory.store.subscribe(notify),
    () => directory.store.getSnapshot(),
  )
  const levels = useMemo(() => sliderLevels(directoryState, t), [directoryState, t])
  const [effort, setEffort] = useState(directoryState.current?.reasoningEffort)
  const [preview, setPreview] = useState(Math.max(0, effortIndex(levels, directoryState.current?.reasoningEffort)))
  const [committing, setCommitting] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const runnerPreference = useSyncExternalStore(runnerStore.subscribe, runnerStore.getSnapshot)
  const deepseekDefault = useSyncExternalStore(runnerStore.subscribe, runnerStore.getDeepSeekDefault)
  const { family, runner } = sliderAppearance(runnerPreference, detectModelRunner(
    directoryState.current?.model, currentModel(directoryState)?.name, directoryState.current?.provider, deepseekDefault,
  ))
  const inputRef = useRef<HTMLInputElement>(null)
  const committedRef = useRef(directoryState.current?.reasoningEffort)
  const committingRef = useRef(false)
  const selectionAbortRef = useRef<AbortController | null>(null)
  const previewRef = useRef(preview)
  const draggingRef = useRef(false)
  const pointerActiveRef = useRef(false)
  const activePointerIdRef = useRef<number | null>(null)
  const gestureCatalogRef = useRef('')
  const catalogKey = JSON.stringify([
    directoryState.current?.provider,
    directoryState.current?.model,
    directoryState.current?.reasoningEffort,
    levels.map((level) => level.id),
  ])
  const globalPointerMoveRef = useRef<((event: PointerEvent) => void) | null>(null)
  const globalPointerEndRef = useRef<((event: PointerEvent) => void) | null>(null)
  const globalPointerCancelRef = useRef<((event: PointerEvent) => void) | null>(null)
  const available = directoryState.current !== null && levels.length >= 2
  const busy = locked || committing || directoryState.status === 'selecting' || directoryState.status === 'loading' || directoryState.pending !== null
  const error = localError ?? directoryState.error

  useEffect(() => {
    if (!available || committingRef.current || draggingRef.current) return
    const next = directoryState.current?.reasoningEffort
    const index = Math.max(0, effortIndex(levels, next))
    committedRef.current = next
    previewRef.current = index
    setEffort(next)
    setPreview(index)
  }, [available, levels, directoryState, committing, dragging])

  useEffect(() => () => {
    selectionAbortRef.current?.abort()
    const input = inputRef.current
    const pointerId = activePointerIdRef.current
    if (input !== null && pointerId !== null && input.hasPointerCapture(pointerId)) {
      input.releasePointerCapture(pointerId)
    }
    pointerActiveRef.current = false
    activePointerIdRef.current = null
    draggingRef.current = false
  }, [directory, directoryState.current?.provider, directoryState.current?.model])

  useEffect(() => {
    directory.load().catch(() => undefined)
  }, [directory])

  useEffect(() => {
    previewRef.current = preview
  }, [preview])

  const rollback = useCallback(() => {
    const input = inputRef.current
    const pointerId = activePointerIdRef.current
    if (input !== null && pointerId !== null && input.hasPointerCapture(pointerId)) {
      input.releasePointerCapture(pointerId)
    }
    const previous = committedRef.current
    previewRef.current = Math.max(0, effortIndex(levels, previous))
    pointerActiveRef.current = false
    activePointerIdRef.current = null
    draggingRef.current = false
    setEffort(previous)
    setPreview(Math.max(0, effortIndex(levels, previous)))
    setDragging(false)
  }, [levels])

  const cancelChangedGesture = useCallback(() => {
    if (gestureCatalogRef.current === catalogKey) return false
    rollback()
    setLocalError(t('effort.catalogChanged'))
    return true
  }, [catalogKey, rollback, t])

  useEffect(() => {
    if (pointerActiveRef.current) cancelChangedGesture()
  }, [cancelChangedGesture])

  const commit = useCallback(async (raw: number) => {
    if (committingRef.current || busy || directoryState.current === null) return
    const index = clampIndex(raw, levels.length)
    const level = levels[index]
    if (level === undefined) return
    const next = level.id
    const target = {
      provider: directoryState.current.provider,
      model: directoryState.current.model,
      ...(next === undefined ? {} : { reasoningEffort: next }),
    }
    const operation = new AbortController()
    selectionAbortRef.current = operation
    committingRef.current = true
    setDragging(false)
    setCommitting(true)
    setLocalError(null)
    previewRef.current = index
    setPreview(index)
    setEffort(next)

    try {
      const confirmed = await selectEffort(directory, target, operation.signal, t)
      if (selectionAbortRef.current !== operation) return
      const confirmedIndex = effortIndex(sliderLevels(confirmed, t), next)
      committedRef.current = next
      previewRef.current = confirmedIndex
      setEffort(next)
      setPreview(confirmedIndex)
    } catch (cause) {
      if (!operation.signal.aborted) {
        setLocalError(cause instanceof Error ? cause.message : String(cause))
      }
    } finally {
      if (selectionAbortRef.current === operation) {
        selectionAbortRef.current = null
        committingRef.current = false
        // Synchronization below resumes with the current directory, including
        // after a failed selection or a route change during the round-trip.
        if (!operation.signal.aborted) setCommitting(false)
      }
    }
  }, [directory, directoryState.current, levels, busy, t])

  useEffect(() => {
    if (selectionAbortRef.current?.signal.aborted) {
      selectionAbortRef.current = null
      committingRef.current = false
      setCommitting(false)
    }
    setDragging(false)
    setLocalError(null)
  }, [directory, directoryState.current?.provider, directoryState.current?.model])

  const rawFromPointer = (input: HTMLInputElement, clientX: number) =>
    sliderPosition(input, clientX, levels.length, previewRef.current)

  const showPointerPreview = (raw: number) => {
    previewRef.current = raw
    setPreview(raw)
    setEffort(levels[clampIndex(raw, levels.length)]?.id)
  }

  const beginDragging = (input: HTMLInputElement, pointerId: number, clientX: number) => {
    if (committingRef.current || busy) return
    gestureCatalogRef.current = catalogKey
    setLocalError(null)
    pointerActiveRef.current = true
    activePointerIdRef.current = pointerId
    draggingRef.current = true
    setDragging(true)
    showPointerPreview(rawFromPointer(input, clientX))
    try {
      if (!input.hasPointerCapture(pointerId)) input.setPointerCapture(pointerId)
    } catch {
      // The window-level pointer listeners below remain the reliable fallback.
    }
  }

  const moveDragging = (input: HTMLInputElement, pointerId: number, clientX: number) => {
    if (!pointerActiveRef.current || activePointerIdRef.current !== pointerId) return
    if (busy) { rollback(); return }
    if (cancelChangedGesture()) return
    showPointerPreview(rawFromPointer(input, clientX))
  }

  const stopDragging = (input: HTMLInputElement, pointerId?: number, clientX?: number) => {
    if (!pointerActiveRef.current) return
    if (pointerId !== undefined && activePointerIdRef.current !== pointerId) return
    if (busy) { rollback(); return }
    if (cancelChangedGesture()) return
    const raw = clientX === undefined ? previewRef.current : rawFromPointer(input, clientX)
    pointerActiveRef.current = false
    activePointerIdRef.current = null
    draggingRef.current = false
    if (pointerId !== undefined && input.hasPointerCapture(pointerId)) {
      input.releasePointerCapture(pointerId)
    }
    showPointerPreview(raw)
    void commit(raw)
  }

  globalPointerMoveRef.current = (event) => {
    const input = inputRef.current
    if (input !== null) moveDragging(input, event.pointerId, event.clientX)
  }
  globalPointerEndRef.current = (event) => {
    const input = inputRef.current
    if (input !== null) stopDragging(input, event.pointerId, event.clientX)
  }
  globalPointerCancelRef.current = (event) => {
    if (activePointerIdRef.current !== event.pointerId) return
    rollback()
  }

  useEffect(() => {
    const move = (event: PointerEvent) => globalPointerMoveRef.current?.(event)
    const end = (event: PointerEvent) => globalPointerEndRef.current?.(event)
    const cancel = (event: PointerEvent) => globalPointerCancelRef.current?.(event)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', end, true)
    window.addEventListener('pointercancel', cancel, true)
    return () => {
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', end, true)
      window.removeEventListener('pointercancel', cancel, true)
    }
  }, [])

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (busy || committingRef.current) return
    const current = clampIndex(Number(event.currentTarget.value), levels.length)
    const target = effortKeyTarget(event.key, current, levels.length)
    if (target === undefined) return
    event.preventDefault()
    void commit(target)
  }

  if (!available) return null

  const selectedIndex = effortIndex(levels, effort)
  const effortName = levels[selectedIndex]?.name ?? (effort || t('model.defaultEffort'))
  const savedEffort = directoryState.current?.reasoningEffort
  const notice = !dragging && !committing && effortIndex(levels, savedEffort) < 0
    ? savedEffort === undefined ? t('effort.unset') : t('effort.unsupported', { effort: savedEffort })
    : null
  const title = error === null
    ? t('effort.title', { effort: effortName })
    : t('effort.failed', { error })

  return (
    <>
      {notice === null ? null : <div className="re-model-status" role="status">{notice}</div>}
      <EffortSliderView levels={levels} selectedIndex={selectedIndex} value={preview} effortName={effortName}
        family={family} runner={runner} dragging={dragging} title={title} error={error}
        input={{
          ref: inputRef,
          disabled: busy,
          'aria-label': t('effort.label'),
          onChange: (event) => {
            if (pointerActiveRef.current || committingRef.current || busy) return
            const raw = Number(event.currentTarget.value)
            showPointerPreview(raw)
            void commit(raw)
          },
          onPointerDown: (event) => {
            event.preventDefault()
            event.currentTarget.focus()
            beginDragging(event.currentTarget, event.pointerId, event.clientX)
          },
          onPointerMove: (event) => moveDragging(event.currentTarget, event.pointerId, event.clientX),
          onPointerUp: (event) => stopDragging(event.currentTarget, event.pointerId, event.clientX),
          onPointerCancel: (event) => {
            if (!pointerActiveRef.current || activePointerIdRef.current !== event.pointerId) return
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
              event.currentTarget.releasePointerCapture(event.pointerId)
            }
            rollback()
          },
          onBlur: (event) => stopDragging(event.currentTarget),
          onKeyDown,
        }} />
    </>
  )
}

function AdvancedModelSelect({
  locked,
  available,
  controller,
  directory,
  load,
  select,
  adapt,
  agentTutorial,
  t,
  embedded = false,
}: ModelSeatProps & { embedded?: boolean }) {
  const state = useSyncExternalStore(
    (notify) => directory.subscribe(notify),
    () => directory.getSnapshot(),
  )
  const [open, setOpen] = useState(embedded)
  const [modelsOpen, setModelsOpen] = useState(false)
  const revision = useSyncExternalStore(adapt?.subscribe ?? noGuidanceSubscription, adapt?.getSnapshot ?? noGuidanceRevision)
  const [guidanceResult, setGuidanceResult] = useState<{ value: AdaptGuidance; revision: number } | null>(null)
  const [guidanceBusy, setGuidanceBusy] = useState(false)
  const [showCustomGuidance, setShowCustomGuidance] = useState(true)
  const [guidanceFailed, setGuidanceFailed] = useState(false)
  const [copied, setCopied] = useState(false)
  const [agentCopied, setAgentCopied] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!open || rootRef.current === null || menuRef.current === null) return
    return positionModelMenu(rootRef.current, menuRef.current)
  }, [open])
  const choice = currentModel(state)
  const reasoning = choice?.reasoning
  const efforts = reasoning?.efforts ?? []
  const hasSlider = sliderLevels(state, t).length >= 2
  const onlyEffort = !hasSlider && efforts.length === 1 ? efforts[0] : undefined
  const savedEffort = state.current?.reasoningEffort
  const effortName = savedEffort === undefined
    ? t('model.defaultEffort')
    : choice?.reasoning?.efforts.find((level) => level.id === savedEffort)?.name ?? savedEffort
  const modelLabel = choice?.name ?? state.current?.model ?? t('model.select')
  const busy = state.status === 'loading' || state.status === 'selecting' || state.pending !== null
  const provider = state.current?.provider
  const modelId = state.current?.model
  // Hide a previous model's result during the render before the effect clears it.
  const guidance = guidanceResult?.revision === revision && guidanceResult.value.provider === provider && guidanceResult.value.model === modelId
    ? guidanceResult.value
    : null
  // A newly opened native pane waits for diagnosis before showing the tutorial.
  // The fallback menu keeps its generic guidance visible during a refresh.
  const showGuidance = efforts.length === 0 && (guidance?.needsGuide ?? (!embedded && showCustomGuidance))
  const advancedBodyRef = useRef<HTMLDivElement>(null)
  const [advancedHeight, setAdvancedHeight] = useState(0)
  useLayoutEffect(() => {
    const body = advancedBodyRef.current
    if (guidance === null || body === null) return
    const observer = new ResizeObserver(() => setAdvancedHeight(body.offsetHeight))
    setAdvancedHeight(body.offsetHeight)
    observer.observe(body)
    return () => observer.disconnect()
  }, [guidance, open, modelsOpen])
  const localizedNote = guidance === null ? '' : guidanceNote(guidance, t)
  const localizedWarning = guidance === null ? null : guidanceWarning(guidance, t)
  const localizedSnippet = guidance === null ? '' : guidanceSnippet(guidance, t)

  useEffect(() => {
    if (!available) return
    load()
  }, [available, load])

  useEffect(() => {
    if (!open || embedded) return
    const closeOutside = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false)
        setModelsOpen(false)
      }
    }
    document.addEventListener('mousedown', closeOutside)
    return () => document.removeEventListener('mousedown', closeOutside)
  }, [open, embedded])

  useEffect(() => {
    // A brief belongs to the model it describes; never let a stale one be copied.
    setGuidanceResult(null)
    setCopied(false)
    setAgentCopied(false)
    if (!available || provider === undefined || modelId === undefined) {
      setGuidanceBusy(false)
      setGuidanceFailed(false)
      return
    }
    // Without a channel the diagnosis cannot run at all; saying so beats
    // rendering nothing, which reads as "this model needs no guidance".
    if (adapt === null) {
      setGuidanceBusy(false)
      setGuidanceFailed(true)
      return
    }
    let cancelled = false
    setGuidanceBusy(true)
    setGuidanceFailed(false)
    adapt.diagnose(provider, modelId).then((result) => {
      if (cancelled) return
      setGuidanceResult(result === null ? null : { value: result, revision })
      if (result !== null) setShowCustomGuidance(result.needsGuide)
      setGuidanceFailed(result === null)
      setGuidanceBusy(false)
    }, () => {
      if (cancelled) return
      setGuidanceResult(null)
      setGuidanceFailed(true)
      setGuidanceBusy(false)
    })
    return () => {
      cancelled = true
    }
  }, [adapt, available, provider, modelId, revision])

  if (!available) return null

  const close = (restoreFocus = false) => {
    setOpen(false)
    setModelsOpen(false)
    if (restoreFocus) queueMicrotask(() => triggerRef.current?.focus())
  }

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape' || !open) return
    event.preventDefault()
    if (modelsOpen) setModelsOpen(false)
    else close(true)
  }

  const chooseModel = async (provider: string, model: string, defaultEffort?: string) => {
    const live = directory.getSnapshot()
    if (live.status === 'loading' || live.status === 'selecting' || live.pending !== null) return
    if (live.current?.provider === provider && live.current.model === model) {
      setModelsOpen(false)
      return
    }
    const accepted = await select(restoreRememberedEffort(live, {
      provider,
      model,
      ...(defaultEffort === undefined ? {} : { reasoningEffort: defaultEffort }),
    }))
    if (accepted) setModelsOpen(false)
  }

  const chooseSingleEffort = (effort: string) => {
    const live = directory.getSnapshot()
    const current = live.current
    if (locked || live.status === 'loading' || live.status === 'selecting' || live.pending !== null) return
    if (current === null || current.provider !== provider || current.model !== modelId) return
    const reasoning = currentModel(live)?.reasoning
    if (reasoning?.efforts.length !== 1 || reasoning.efforts[0]?.id !== effort) return
    if ((current.reasoningEffort ?? reasoning.defaultEffort) === effort) return
    void select({ provider: current.provider, model: current.model, reasoningEffort: effort })
  }

  const onlyEffortSelected = onlyEffort !== undefined && (savedEffort ?? reasoning?.defaultEffort) === onlyEffort.id
  const effortPanel = (
    <>
      {efforts.length === 0 ? (
        <div className="re-effort-unavailable">{t(embedded && state.status === 'loading' ? 'guidance.checking' : 'effort.unavailable')}</div>
      ) : null}
      {showGuidance ? (
        <div className="re-settings-guide">
          <strong>{t('guidance.settings.title')}</strong>
          <div className="re-settings-path">{t('guidance.settings.path')}</div>
          <div>{t('guidance.settings.note')}</div>
        </div>
      ) : null}
      {hasSlider ? (
        <div className="re-advanced">
          <EffortSlider directory={controller} t={t} locked={locked} />
        </div>
      ) : null}
      {onlyEffort !== undefined ? (
        <div role="group" aria-label={t('effort.label')}>
          <button type="button" className="re-model-option" aria-pressed={onlyEffortSelected}
            disabled={busy || locked} onClick={() => chooseSingleEffort(onlyEffort.id)}>
            <span className="re-model-option-name">{onlyEffort.name}</span>
            <span className="re-model-check" aria-hidden="true">{onlyEffortSelected ? '✓' : ''}</span>
          </button>
          {state.error === null ? null : <div className="re-model-error" role="status">{state.error}</div>}
        </div>
      ) : null}
      {showGuidance ? (
        <div className="re-adapt">
          <details className="re-adapt-advanced">
            <summary>{t('guidance.advanced')}</summary>
            <div className="re-adapt-warning" role="note">{t('guidance.manualRisk')}</div>
            <div ref={advancedBodyRef} style={guidance === null ? { minHeight: advancedHeight } : undefined} aria-busy={guidance === null && !guidanceFailed}>
              {guidance === null ? (
                <div className="re-adapt-desc" role="status">
                  {t(guidanceFailed ? 'guidance.unavailable' : 'guidance.checking')}
                </div>
              ) : guidance.needsGuide ? (
                <>
                  <div className="re-adapt-copy">
                    <div className="re-adapt-title">
                      {guidance.reason === 'missing' ? t('effort.unavailable') : t('guidance.mismatch')}
                    </div>
                    <div className="re-adapt-desc">
                      {guidance.matched
                        ? t('guidance.matched', {
                            expected: levelsText(guidance.expected, t),
                            current: levelsText(guidance.current, t),
                            note: localizedNote,
                          })
                        : t('guidance.unmatched', {
                            current: levelsText(guidance.current, t),
                            note: localizedNote,
                          })}
                    </div>
                  </div>
                  <div className="re-adapt-howto">{t('guidance.howto')}</div>
                  <div className="re-adapt-switch-intro">{t('guidance.switch.intro')}</div>
                  <ul className="re-adapt-switches">
                    <li>{t('guidance.switch.thinkingFormat')}</li>
                    <li>{t('guidance.switch.reasoningEffort')}</li>
                    <li>{t('guidance.switch.developerRole')}</li>
                    <li>{t('guidance.switch.replay')}</li>
                  </ul>
                  {localizedWarning === null ? null : (
                    <div className="re-adapt-warning">{localizedWarning}</div>
                  )}
                  <div className="re-adapt-label">{t('guidance.paste')}</div>
                  <pre className="re-adapt-yaml">{localizedSnippet}</pre>
                  <div className="re-adapt-steps">
                    <span>
                      {t('guidance.step1.open')}<code>{configDocumentName(guidance.settingsPath)}</code>
                      {guidance.settingsPath === null ? '' : t('guidance.step1.path', { path: guidance.settingsPath })}
                      {t('guidance.step1.find')}<code>{guidance.entryPath}</code>
                      {t('guidance.step1.list')}<code>{guidance.entryLine}</code>{t('guidance.step1.end')}
                    </span>
                    {guidance.mode === 'replace' ? (
                      <span>
                        {t('guidance.step2.replacePrefix')}<code>{guidance.entryLine}</code>
                        {t('guidance.step2.replaceSuffix')}
                      </span>
                    ) : (
                      <span>
                        {t('guidance.step2.insertPrefix')}<code>id</code>
                        {t('guidance.step2.insertSuffix')}
                      </span>
                    )}
                    <span>{t('guidance.step3')}</span>
                  </div>
                  <div className="re-adapt-actions">
                    <button
                      type="button"
                      className="re-adapt-apply"
                      disabled={busy || guidanceBusy}
                      onClick={() => {
                        void copyText(localizedSnippet).then((ok) => setCopied(ok))
                      }}
                    >
                      {copied ? t('guidance.copied') : t('guidance.copy')}
                    </button>
                    <button
                      type="button"
                      className="re-adapt-agent"
                      disabled={busy || guidanceBusy}
                      onClick={() => {
                        void copyText(agentBrief(guidance, agentTutorial(), t))
                          .then((ok) => setAgentCopied(ok))
                      }}
                    >
                      {agentCopied ? t('guidance.copied') : t('agent.copy')}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="re-adapt-desc">{t('agent.customize')}</div>
                  <div className="re-adapt-actions">
                    <button
                      type="button"
                      className="re-adapt-agent"
                      disabled={busy || guidanceBusy}
                      onClick={() => {
                        void copyText(agentBrief(guidance, agentTutorial(), t))
                          .then((ok) => setAgentCopied(ok))
                      }}
                    >
                      {agentCopied ? t('guidance.copied') : t('agent.copy')}
                    </button>
                  </div>
                </>
              )}
            </div>
          </details>
        </div>
      ) : null}
      {guidanceFailed && !showGuidance ? <div className="re-model-status" role="status">{t('guidance.unavailable')}</div> : null}
      {!embedded ? (<>
        <div className="re-menu-separator" />
        <button
          type="button"
          role="menuitem"
          className="re-model-row"
          disabled={busy}
          onClick={() => setModelsOpen(true)}
        >
          <span className="re-model-row-name">{modelLabel}</span>
          <span className="re-model-row-effort">{effortName}</span>
          <span className="re-row-chevron" aria-hidden="true">›</span>
        </button>
      </>) : null}
      {state.error === null ? null : <div className="re-model-error">{state.error}</div>}
    </>
  )

  if (embedded) return (
    <div className="re-native-effort" onKeyDown={(event) => {
      // Let the native shell handle Escape; range keys and Tab belong to this panel.
      if (event.key !== 'Escape') event.stopPropagation()
    }}>
      {effortPanel}
    </div>
  )

  return (
    <div ref={rootRef} className="re-model-root" onKeyDown={onKeyDown}>
      <button
        ref={triggerRef}
        type="button"
        className="re-model-trigger"
        aria-label={t('model.aria', { model: modelLabel, effort: effortName })}
        aria-haspopup="menu"
        aria-expanded={open}
        title={`${modelLabel} · ${effortName}`}
        disabled={locked}
        onClick={() => {
          if (open) close()
          else {
            setOpen(true)
            setModelsOpen(false)
            load()
          }
        }}
      >
        <svg className="re-model-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M8 1.5 14 5 8 8.5 2 5 8 1.5ZM2 8l6 3.5L14 8M2 11l6 3.5 6-3.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
        </svg>
        <span className="re-model-name">{modelLabel}</span>
        <span className="re-model-effort">{effortName}</span>
        <span className="re-model-chevron" aria-hidden="true" />
      </button>

      {open ? (
        <div ref={menuRef} className="re-model-menu" role="menu" aria-label={t('model.menuAria')} aria-busy={busy}>
          {modelsOpen ? (
            <div className="re-model-pane">
              <button type="button" className="re-model-back" onClick={() => setModelsOpen(false)}>
                <span aria-hidden="true">‹</span>
                <span>{t('model.select')}</span>
              </button>
              {state.status === 'loading' && state.groups.length === 0 ? (
                <div className="re-model-status">{t('model.loading')}</div>
              ) : null}
              {state.groups.map((group) => (
                <section key={group.id}>
                  <div className="re-model-group-title">{group.name}</div>
                  {group.models.map((model) => {
                    const selected = state.current?.provider === group.id && state.current.model === model.id
                    return (
                      <button
                        key={model.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        className="re-model-option"
                        disabled={busy}
                        onClick={() => void chooseModel(group.id, model.id, model.reasoning?.defaultEffort)}
                      >
                        <span className="re-model-option-copy">
                          <span className="re-model-option-name">{model.name}</span>
                          {model.description === undefined ? null : (
                            <span className="re-model-option-desc">{model.description}</span>
                          )}
                        </span>
                        <span className="re-model-check" aria-hidden="true">{selected ? '✓' : ''}</span>
                      </button>
                    )
                  })}
                </section>
              ))}
              {state.status === 'ready' && state.groups.every((group) => group.models.length === 0) ? (
                <div className="re-model-status">{t('model.none')}</div>
              ) : null}
              {state.error === null ? null : <div className="re-model-error">{state.error}</div>}
            </div>
          ) : (
            effortPanel
          )}
        </div>
      ) : null}
    </div>
  )
}

/** Render inside the host's native reasoning pane without a second trigger or menu. */
function NativeEffortPanel(props: ModelSeatProps) {
  return <AdvancedModelSelect {...props} embedded />
}

function ReasoningEffortSetting({ t }: PropsLocale<typeof NS>) {
  const enabled = useSyncExternalStore(enabledStore.subscribe, enabledStore.getSnapshot)
  const [showCompatibilityHint, setShowCompatibilityHint] = useState(false)

  useEffect(() => {
    if (!enabled) {
      setShowCompatibilityHint(false)
      return
    }
    if (!showCompatibilityHint) return
    const timer = window.setTimeout(() => setShowCompatibilityHint(false), 5000)
    return () => window.clearTimeout(timer)
  }, [enabled, showCompatibilityHint])

  return (
    <div className="re-setting-row">
      <div className="re-setting-copy">
        <div className="re-setting-title">{t('settings.effort.title')}</div>
        <div className="re-setting-description">{t('settings.effort.description')}</div>
        {enabled && showCompatibilityHint && <div className="re-setting-description" role="status">{t('settings.effort.compatibility')}</div>}
      </div>
      <div className="re-setting-control">
        <button
          type="button"
          role="switch"
          aria-label={t('settings.effort.aria')}
          aria-checked={enabled}
          className="re-setting-switch"
          onClick={() => {
            setShowCompatibilityHint(!enabled)
            enabledStore.set(!enabled)
          }}
        >
          <span className="re-setting-switch-knob" aria-hidden="true" />
        </button>
      </div>
    </div>
  )
}

function RunnerSizeSetting({ t, disabled }: { t: ReasoningEffortTranslate; disabled: boolean }) {
  const size = useSyncExternalStore(runnerStore.subscribe, runnerStore.getSize)
  const control = useId()
  const value = t('settings.runner.sizeValue', { size: String(size) })
  return (
    <div className="re-runner-size">
      <div className="re-runner-size-label">
        <label className="re-setting-title" htmlFor={control}>{t('settings.runner.size')}</label>
        <output htmlFor={control}>{value}</output>
      </div>
      <input id={control} type="range" min={RUNNER_SIZE.min} max={RUNNER_SIZE.max} step={RUNNER_SIZE.step}
        value={size} aria-valuetext={value} disabled={disabled}
        onChange={event => runnerStore.setSize(Number(event.currentTarget.value))} />
    </div>
  )
}

function EffortSliderPreview({ t, preference, modelRunner }: {
  t: ReasoningEffortTranslate
  preference: RunnerPreference
  modelRunner: RunnerId
}) {
  const levels = [
    { id: 'low', name: t('level.low') },
    { id: 'medium', name: t('level.medium') },
    { id: 'high', name: t('level.high') },
  ]
  const count = levels.length
  const [value, setValue] = useState(1)
  const [dragging, setDragging] = useState(false)
  const pointer = useRef<number | null>(null)
  const hint = useId()
  const selectedIndex = clampIndex(value, count)
  const { family, runner } = sliderAppearance(preference, modelRunner)

  const finishDrag = (pointerId?: number) => {
    if (pointer.current === null || (pointerId !== undefined && pointer.current !== pointerId)) return
    pointer.current = null
    setDragging(false)
    setValue(position => clampIndex(position, count))
  }

  return (
    <div className="re-settings-preview">
      <div className="re-setting-title">{t('settings.preview.title')}</div>
      <p className="re-setting-description" id={hint}>{t('settings.preview.hint')}</p>
      <RunnerSizeSetting t={t} disabled={preference === 'off'} />
      <EffortSliderView levels={levels} selectedIndex={selectedIndex} value={value} effortName={levels[selectedIndex].name}
        family={family} runner={runner} dragging={dragging}
        input={{
          'aria-label': t('settings.preview.title'),
          'aria-describedby': hint,
          onChange: (event) => {
            if (pointer.current === null) setValue(clampIndex(Number(event.currentTarget.value), count))
          },
          onPointerDown: (event) => {
            if (event.button !== 0 || pointer.current !== null) return
            event.preventDefault()
            const input = event.currentTarget
            input.focus()
            pointer.current = event.pointerId
            setDragging(true)
            setValue(sliderPosition(input, event.clientX, count, value))
            try {
              input.setPointerCapture(event.pointerId)
            } catch {
              // End on pointer leave if the browser cannot retain this pointer.
            }
          },
          onPointerMove: (event) => {
            if (pointer.current === event.pointerId) {
              setValue(sliderPosition(event.currentTarget, event.clientX, count, value))
            }
          },
          onPointerUp: (event) => {
            if (pointer.current !== event.pointerId) return
            setValue(sliderPosition(event.currentTarget, event.clientX, count, value))
            finishDrag(event.pointerId)
          },
          onPointerCancel: (event) => finishDrag(event.pointerId),
          onLostPointerCapture: (event) => finishDrag(event.pointerId),
          onPointerLeave: (event) => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) finishDrag(event.pointerId)
          },
          onBlur: () => finishDrag(),
          onKeyDown: (event) => {
            const target = effortKeyTarget(event.key, selectedIndex, count)
            if (target === undefined) return
            event.preventDefault()
            if (pointer.current === null) setValue(target)
          },
        }} />
    </div>
  )
}

function DeepSeekDefaultSetting({
  t,
  active,
  value,
}: {
  t: ReasoningEffortTranslate
  active: boolean
  value: DeepSeekDefaultRunner
}) {
  const titleId = useId()
  const descId = useId()
  const options: readonly { id: DeepSeekDefaultRunner; label: string }[] = [
    { id: 'deepseek', label: t('settings.deepseekDefault.standard') },
    { id: 'deepseek-winter', label: t('settings.deepseekDefault.winter') },
  ]
  return (
    <div className={`re-deepseek-default ${active ? 'is-active' : 'is-standby'}`}>
      <div className="re-deepseek-default-copy">
        <div className="re-deepseek-default-head">
          <span className="re-deepseek-default-title" id={titleId}>{t('settings.deepseekDefault.title')}</span>
          <span className="re-deepseek-default-tag">
            {t(active ? 'settings.deepseekDefault.active' : 'settings.deepseekDefault.standby')}
          </span>
        </div>
        <div className="re-setting-description" id={descId}>{t('settings.deepseekDefault.description')}</div>
      </div>
      <div
        className="re-deepseek-default-pills"
        role="radiogroup"
        aria-labelledby={titleId}
        aria-describedby={descId}
      >
        {options.map(option => {
          const checked = value === option.id
          return (
            <button
              key={option.id}
              type="button"
              role="radio"
              aria-checked={checked}
              data-re-deepseek-default={option.id}
              className="re-deepseek-default-pill"
              onClick={() => runnerStore.setDeepSeekDefault(option.id)}
            >
              {option.label}
            </button>
          )
        })}
      </div>
    </div>
  )
}

function ReasoningEffortSettings({ t, useSessions }: PropsLocale<typeof NS> & { useSessions: UseSessions }) {
  const preference = useSyncExternalStore(runnerStore.subscribe, runnerStore.getSnapshot)
  const deepseekDefault = useSyncExternalStore(runnerStore.subscribe, runnerStore.getDeepSeekDefault)
  const modelSelection = useSessions((state) => {
    const active = Object.values(state.byId).find(session => (session.retainedBy.mainView ?? 0) > 0)
    return active === undefined ? undefined : state.projectionsBySession[active.id]?.values.modelSelection?.next
  })
  const modelRunner = detectModelRunner(modelSelection?.model, undefined, modelSelection?.provider, deepseekDefault)
  const group = useId()
  const description = `${group}-description`
  const isFollowModel = preference === 'auto'
  return (
    <div className="re-settings-page">
      <ReasoningEffortSetting t={t} />
      <EffortSliderPreview t={t} preference={preference} modelRunner={modelRunner} />
      <fieldset className="re-runner-picker" aria-describedby={description}>
        <legend>{t('settings.runner.title')}</legend>
        <p className="re-setting-description" id={description}>{t('settings.runner.description')}</p>
        <DeepSeekDefaultSetting t={t} active={isFollowModel} value={deepseekDefault} />
        <div className="re-runner-grid">
          {(['auto', 'off', ...runnerIds] as const).map(choice => {
            const showDefaultBadge =
              isFollowModel &&
              (choice === 'deepseek' || choice === 'deepseek-winter') &&
              choice === deepseekDefault
            return (
              <label key={choice} className="re-runner-option">
                <input type="radio" name={group} value={choice}
                  checked={preference === choice} onChange={() => runnerStore.set(choice)} />
                <span className="re-runner-option-body">
                  {showDefaultBadge ? (
                    <span className="re-runner-default-badge" data-re-deepseek-default-badge={choice}>
                      {t('settings.deepseekDefault.badge')}
                    </span>
                  ) : null}
                  {choice !== 'auto' && choice !== 'off' && (
                    <span className="re-runner-preview" data-re-runner={choice} aria-hidden="true" />
                  )}
                  <span>{t(`settings.runner.${choice}`)}</span>
                </span>
              </label>
            )
          })}
        </div>
      </fieldset>
    </div>
  )
}

export function apply(ctx: ClientContext) {
  const modelDirectories = ctx.get('modelDirectories') as ModelDirectoryResolver | undefined
  if (modelDirectories === undefined) return

  const connection = ctx.get('connection') as { rpc?: HostRpc } | undefined
  const adapt = makeAdaptationService(connection?.rpc)
  if (adapt !== null) {
    ctx.effect(() => ctx.remote.$on('settings/document-updated', adapt.invalidate), 'reasoning-effort: settings updates')
    ctx.effect(() => ctx.remote.$on('llm/adapters-updated', adapt.invalidate), 'reasoning-effort: adapter updates')
    ctx.effect(() => ctx.remote.$on('credentials/record-updated', adapt.invalidate), 'reasoning-effort: credential updates')
    ctx.effect(() => ctx.remote.$on('credentials/reference-updated', adapt.invalidate), 'reasoning-effort: credential reference updates')
    ctx.on('connection/reset', adapt.invalidate)
  }
  const sessions = ctx.get('sessions') as { subagentAddress(sessionId: SessionId): unknown } | undefined
  if (sessions === undefined) return
  const locale = ctx.get('locale') as LocaleRuntimeLike | undefined

  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'reasoning-effort: dictionaries')

  ctx.effect(() => {
    const style = document.createElement('style')
    style.dataset.plugin = 'dsh-reasoning-effort'
    style.textContent = CSS
    document.head.appendChild(style)
    return () => style.remove()
  }, 'reasoning-effort: styles')

  ctx.effect(() => {
    const syncStorage = (event: StorageEvent) => {
      if (event.key === ENABLED_STORAGE_KEY) {
        enabledStore.set(event.newValue !== 'false', false)
      }
      if (event.key === RUNNER_STORAGE_KEY || event.key === null) {
        runnerStore.set(parseRunnerPreference(event.newValue), false)
      }
      if (event.key === RUNNER_SIZE_STORAGE_KEY || event.key === null) {
        runnerStore.setSize(parseRunnerSize(event.newValue), false)
      }
      if (event.key === DEEPSEEK_DEFAULT_STORAGE_KEY || event.key === null) {
        runnerStore.setDeepSeekDefault(parseDeepSeekDefaultRunner(event.newValue), false)
      }
    }
    window.addEventListener('storage', syncStorage)
    return () => window.removeEventListener('storage', syncStorage)
  }, 'reasoning-effort: preference sync')

  ctx.slots.inject(SETTINGS_SLOT, () =>
    ctx.slots.register(
      { name: SETTINGS_SLOT, id: 'reasoning-effort', order: 20, locale: NS, label: () => ctx.locale.bind(NS)('settings.effort.title') },
      ReasoningEffortSettings,
    ),
  )

  ctx.slots.inject(SLOT, () => {
    const inject = (sessionId: string) => {
      const controller = modelDirectories.directoryFor(sessionId as SessionId)
      const canSelect = () => sessions.subagentAddress(sessionId as SessionId) === undefined
      return {
        available: canSelect(), controller, directory: controller.store,
        load: () => canSelect() ? controller.load().then(() => undefined, () => undefined) : undefined,
        select: (selection: ModelSelection) => canSelect()
          ? controller.select(selection).then(result => result.ok, () => false) : Promise.resolve(false),
        adapt,
        agentTutorial: () => locale?.getLocale().active === 'zh' ? agentTutorialZh : agentTutorialEn,
      }
    }
    let restore: (() => void) | undefined
    let fallback: (() => void) | undefined
    let nativeEntry: ReturnType<typeof ctx.slots.entries>[number] | undefined
    let syncing = false
    let stopped = false
    // Register/dispose a lower-priority seat to publish the changed live entry
    // through the registry's normal version/subscription mechanism.
    const notify = () => ctx.slots.register({ name: SLOT, priority: 1_000_000 }, () => null)()
    const sync = () => {
      if (syncing || stopped) return
      syncing = true
      try {
        if (!enabledStore.getSnapshot()) {
          restore?.(); restore = undefined
          fallback?.(); fallback = undefined
          return
        }
        if (restore && nativeEntry && ctx.slots.entries(SLOT).includes(nativeEntry)) return
        restore?.(); restore = undefined
        nativeEntry = undefined
        const entry = ctx.slots.entries?.(SLOT).find(entry => entry.locale === 'model'
          && entry.children?.['conversation.input.model.label'] !== undefined
          && typeof entry.component === 'function')
        if (entry) {
          fallback?.(); fallback = undefined
          nativeEntry = entry
          const original = entry.component
          function BoundNativeEffortPanel(props: Parameters<Parameters<typeof wrapNativeSelector>[0]>[0]) {
            const sessionId = props.sessionId as string
            // Native directory snapshots rerender the wrapper. Keep callback
            // identities stable or the panel's load effect feeds back into it.
            const injected = useMemo(() => inject(sessionId), [sessionId, props.directory])
            return <NativeEffortPanel {...injected}
              available={sessions!.subagentAddress(sessionId as SessionId) === undefined}
              locked={props.locked} t={ctx.locale.bind(NS)} />
          }
          const wrapped = wrapNativeSelector(original as Parameters<typeof wrapNativeSelector>[0], props => (
            <BoundNativeEffortPanel {...props} />
          ))
          entry.component = wrapped
          restore = () => {
            if (entry.component === wrapped) { entry.component = original; notify() }
          }
          notify()
        } else if (!fallback) {
          fallback = ctx.slots.register({ name: SLOT, priority: -100, locale: NS, inject }, AdvancedModelSelect)
        }
      } finally { syncing = false }
    }
    const stopWatching = ctx.on('slots/changed', key => { if (key === SLOT) sync() })
    const unsubscribe = enabledStore.subscribe(sync)
    sync()
    return () => {
      stopped = true
      unsubscribe(); stopWatching()
      restore?.(); fallback?.()
    }
  })
}
