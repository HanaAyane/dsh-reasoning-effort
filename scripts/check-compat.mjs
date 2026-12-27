import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFile, mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'
import vm from 'node:vm'
import * as jsxRuntime from 'react/jsx-runtime'
import React from 'react'
import TestRenderer, { act } from 'react-test-renderer'

globalThis.IS_REACT_ACT_ENVIRONMENT = true

const root = resolve(import.meta.dirname, '..')
const temporary = resolve(root, '.client-build/tests')
await mkdir(temporary, { recursive: true })
async function compile(name, entry, extra = '') {
  const outfile = resolve(temporary, `${name}.mjs`)
  await build({
    stdin: { contents: await readFile(resolve(root, entry), 'utf8') + extra, resolveDir: resolve(root, entry, '..'), loader: entry.endsWith('tsx') ? 'tsx' : 'ts' },
    outfile, bundle: true, platform: 'node', format: 'esm', jsx: 'automatic',
    external: ['react', 'react/jsx-runtime'], loader: { '.md': 'text', '.png': 'dataurl' },
  })
  return import(pathToFileURL(outfile))
}
const storage = new Map()
globalThis.window = {
  localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
  addEventListener() {}, removeEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
}
const host = await compile('host', 'src/index.ts')
const nativeAdapter = await compile('native-selector', 'src/client/native-selector.tsx')
const effortSelection = await compile('effort-selection', 'src/client/effort-selection.ts')
const client = await compile('client', 'src/client/index.tsx', `
export { AdvancedModelSelect, NativeEffortPanel, CSS, drawRadiation, makeAdaptationService, wrapNativeSelector, enabledStore }
export { detectModelFamily, detectModelRunner, parseDeepSeekDefaultRunner, parseRunnerPreference, parseRunnerSize, runnerStore, sliderAppearance } from './runners.js'
export { drawRunningSpeedLinesOverlay, drawWinterSnowOverlay, drawWinterSnowflakeTrail, effectColor } from './runner-trail.js'
export { zh, en } from './locales.js'
`)

async function mountHost({ connection = {}, settings, llm } = {}) {
  let route
  const services = {
    settings: settings ?? { describe: () => [], prepareDocument: async () => undefined },
    llm: llm ?? { resolveModelInfo: async () => ({}) },
    connection,
    webServer: { register: value => { route = value; return () => {} } },
  }
  const ctx = { get: name => services[name], inject: (_, callback) => callback(ctx), effect: callback => callback() }
  host.apply(ctx)
  return route
}

function clientRequest(events, body) {
  const request = {
    method: 'POST',
    url: '/dsh-reasoning-effort/diagnose',
    headers: { 'content-type': 'application/json' },
    on: (name, callback) => { events[name] = callback },
  }
  if (body !== undefined) {
    queueMicrotask(() => {
      events.data?.(Buffer.from(body))
      events.end?.()
    })
  }
  return request
}

async function diagnose(declaration, levels, model = 'custom-model') {
  const entry = { id: model, ...(declaration === undefined ? {} : { reasoningEfforts: declaration }) }
  const route = await mountHost({
    connection: { requestRejection: () => undefined },
    settings: { describe: () => [{ ns: 'llm-pi-ai', user: { providers: { custom: { models: [entry] } } } }], prepareDocument: async () => '/example/cordis.yml' },
    llm: { resolveModelInfo: async () => ({ reasoning: { efforts: levels.map(id => ({ id, name: id })) } }) },
  })
  let response
  const pending = route.handler(clientRequest({}, JSON.stringify({
    type: 'client-request', rpcId: 'test', method: 'diagnose', payload: { provider: 'custom', model },
  })), {
    writeHead: code => assert.equal(code, 200), end: body => { response = JSON.parse(body).result.value },
  })
  await pending
  return response
}

test('explicitly disabled reasoning is not a missing declaration', async () => {
  assert.equal((await diagnose(false, [])).needsGuide, false)
})
test('custom level declarations are authoritative', async () => {
  assert.equal((await diagnose({ high: 'deep' }, ['high'], 'glm-5.2')).needsGuide, false)
})
test('undeclared reasoning still offers optional guidance', async () => {
  assert.equal((await diagnose(undefined, [])).needsGuide, true)
})

function recordingResponse() {
  const response = {}
  return {
    response,
    writer: {
      writeHead: code => { response.code = code },
      end: body => { response.body = body },
    },
  }
}

test('0.2.3 host shape relies on carrier admission instead of the removed fence', async () => {
  // 0.2.3 removed connection.requestRejection; the WebServer admits the route
  // through webServer.register({ auth: 'required' }) before the handler runs.
  const route = await mountHost()
  assert.equal(route.auth, 'required')
  const handlers = {}
  const { response, writer } = recordingResponse()
  const pending = route.handler(clientRequest(handlers, JSON.stringify({
    type: 'client-request', rpcId: 'test', method: 'diagnose',
    payload: { provider: 'custom', model: 'custom-model' },
  })), writer)
  await pending
  assert.equal(response.code, 200)
  assert.equal(JSON.parse(response.body).result.ok, true)
})

test('0.2.2 host shape still enforces the handler-side fence', async () => {
  const route = await mountHost({ connection: { requestRejection: () => 401 } })
  const { response, writer } = recordingResponse()
  await route.handler(clientRequest({}, ''), writer)
  assert.equal(response.code, 401)
  assert.equal(response.body, 'unauthorized')
})

test('a UTF-8 character split across request chunks still parses', async () => {
  const model = 'custom-模'
  const bytes = Buffer.from(JSON.stringify({
    type: 'client-request', rpcId: 'test', method: 'diagnose',
    payload: { provider: 'custom', model },
  }))
  const splitAt = bytes.findIndex(byte => byte >= 0x80) + 1
  assert.ok(splitAt > 0 && splitAt < bytes.length)
  const route = await mountHost()
  const events = {}
  const { response, writer } = recordingResponse()
  const pending = route.handler({
    method: 'POST',
    url: '/dsh-reasoning-effort/diagnose',
    headers: { 'content-type': 'application/json' },
    on: (name, callback) => { events[name] = callback },
  }, writer)
  queueMicrotask(() => {
    events.data(bytes.subarray(0, splitAt))
    events.data(bytes.subarray(splitAt))
    events.end()
  })
  await pending
  assert.equal(response.code, 200)
  assert.equal(JSON.parse(response.body).result.value.model, model)
})

function store(initial) {
  let value = initial
  const listeners = new Set()
  return { getSnapshot: () => value, subscribe: callback => { listeners.add(callback); return () => listeners.delete(callback) }, set: next => { value = next; listeners.forEach(callback => callback()) } }
}
const t = key => key
const answer = current => ({ provider: 'custom', model: 'custom-model', userDeclared: true, needsGuide: false, current, reason: 'none', note: null, noteKey: null, warning: null, fieldBlock: null, entryHead: null, modelIndent: 10 })

test('same-model config invalidation refreshes diagnosis and ignores late old responses', async () => {
  const requests = []
  const adapt = client.makeAdaptationService({ call: () => new Promise(resolve => requests.push(resolve)) })
  const directory = store({ current: { provider: 'custom', model: 'custom-model' }, groups: [], failures: [], pending: null, status: 'ready', error: null })
  const props = { available: true, locked: false, directory, controller: {}, load: () => {}, select: async () => true, adapt, agentTutorial: () => '', t }
  let tree
  await act(async () => { tree = TestRenderer.create(React.createElement(client.AdvancedModelSelect, props)) })
  assert.equal(requests.length, 1)
  await act(async () => { adapt.invalidate() })
  assert.equal(requests.length, 2)
  await act(async () => { requests[1]({ ok: true, value: answer(['high']) }) })
  // Return the stale failed request last; it must not replace the new result.
  await act(async () => { requests[0]({ ok: false, error: { message: 'stale' } }) })
  // Open the menu; no DOM nodes are needed for this logic-only renderer.
  globalThis.document = { addEventListener() {}, removeEventListener() {} }
  await act(async () => { tree.root.findByProps({ className: 're-model-trigger' }).props.onClick() })
  assert.equal(tree.root.findAllByProps({ className: 're-settings-guide' }).length, 0)
  assert.equal(JSON.stringify(tree.toJSON()).includes('guidance.unavailable'), false)
  // Another invalidation must hide old copy actions while the replacement is pending.
  await act(async () => { adapt.invalidate() })
  assert.equal(tree.root.findAllByProps({ className: 're-adapt-agent' }).length, 0)
  await act(async () => { tree.unmount() })
})

test('unavailable sessions neither load nor diagnose and render no selector', async () => {
  let calls = 0
  const directory = store({ current: { provider: 'custom', model: 'custom-model' }, groups: [], failures: [], pending: null, status: 'ready', error: null })
  const adapt = client.makeAdaptationService({ call: async () => { calls++; return { ok: true, value: answer([]) } } })
  let tree
  await act(async () => { tree = TestRenderer.create(React.createElement(client.AdvancedModelSelect, { available: false, directory, controller: {}, load: () => { calls++ }, select: async () => true, adapt, agentTutorial: () => '', t })) })
  assert.equal(tree.toJSON(), null)
  assert.equal(calls, 0)
  await act(async () => { tree.unmount() })
})

test('registered model seat guards subagent loading and selection at call time', async () => {
  let address = { mode: 'one-shot' }
  let calls = 0
  let injection
  const events = new Map()
  const services = {
    modelDirectories: { directoryFor: () => ({ store: store({}), load: async () => { calls++ }, select: async () => { calls++; return { ok: true } } }) },
    sessions: { subagentAddress: () => address },
    connection: { rpc: { call: async () => ({ ok: true, value: null }) } },
    locale: { getLocale: () => ({ active: 'en' }) },
  }
  const ctx = {
    get: name => services[name],
    remote: { $on: (event, callback) => { events.set(event, callback); return () => events.delete(event) } },
    on: (event, callback) => { events.set(event, callback); return () => events.delete(event) },
    // DOM style/storage registration is outside this controller regression.
    effect: (callback, label) => { if (label.includes('updates')) return callback() },
    slots: { spec: () => undefined, inject: (_, callback) => callback(), register: (options) => { if (options.name === 'conversation.input.model') injection = options.inject; return () => {} } },
  }
  client.apply(ctx)
  const hidden = injection('subagent')
  assert.equal(hidden.available, false)
  await hidden.load()
  assert.equal(await hidden.select({ provider: 'custom', model: 'custom-model' }), false)
  assert.equal(calls, 0)
  address = undefined
  const main = injection('main')
  assert.equal(main.available, true)
  await main.load()
  assert.equal(await main.select({ provider: 'custom', model: 'custom-model' }), true)
  assert.equal(calls, 2)
  // A changed address after injection still cannot submit a stale control.
  address = { mode: 'unknown' }
  assert.equal(await main.select({ provider: 'custom', model: 'custom-model' }), false)
  assert.equal(calls, 2)
  address = { mode: 'continuable' }
  const child = injection('subagent')
  assert.equal(child.available, true)
  await child.load()
  assert.equal(await child.select({ provider: 'custom', model: 'custom-model' }), true)
  assert.equal(calls, 4)
  const revision = main.adapt.getSnapshot()
  events.get('settings/document-updated')()
  assert.equal(main.adapt.getSnapshot(), revision + 1)
})


test('custom-model settings instructions are immediate and copy actions stay under advanced', async () => {
  for (const needsGuide of [true, false]) {
    const value = { ...answer([]), needsGuide, reason: 'missing', matched: false, expected: [], entryPath: 'models', entryLine: '- id: custom-model', settingsPath: null }
    const adapt = client.makeAdaptationService({ call: async () => ({ ok: true, value }) })
    const directory = store({ current: { provider: 'custom', model: 'custom-model' }, groups: [], failures: [], pending: null, status: 'ready', error: null })
    let tree
    await act(async () => { tree = TestRenderer.create(React.createElement(client.AdvancedModelSelect, { available: true, locked: false, directory, controller: {}, load: () => {}, select: async () => true, adapt, agentTutorial: () => '', t })) })
    globalThis.document = { addEventListener() {}, removeEventListener() {} }
    await act(async () => { tree.root.findByProps({ className: 're-model-trigger' }).props.onClick() })
    if (!needsGuide) {
      assert.equal(tree.root.findAllByProps({ className: 're-settings-guide' }).length, 0)
      assert.equal(tree.root.findAllByType('details').length, 0)
      await act(async () => { tree.unmount() })
      continue
    }
    const guide = tree.root.findByProps({ className: 're-settings-guide' })
    assert.equal(guide.findByProps({ className: 're-settings-path' }).children[0], 'guidance.settings.path')
    const markup = JSON.stringify(tree.toJSON())
    assert.ok(markup.indexOf('re-effort-unavailable') < markup.indexOf('re-settings-guide'))
    assert.equal(tree.root.findAllByProps({ className: 're-advanced' }).length, 0)
    assert.equal(tree.root.findAllByProps({ className: 're-adapt-open' }).length, 0)
    const advanced = tree.root.findByType('details')
    assert.equal(advanced.props.open, undefined)
    assert.equal(advanced.findAllByProps({ className: 're-adapt-agent' }).length, 1)
    assert.equal(advanced.findAllByProps({ className: 're-adapt-apply' }).length, needsGuide ? 1 : 0)
    await act(async () => { tree.unmount() })
  }
})


test('delayed model diagnosis preserves teaching and hides stale configuration', async () => {
  const requests = []
  const adapt = client.makeAdaptationService({ call: (_channel, _method, payload) => new Promise(resolve => requests.push({ payload, resolve })) })
  const initial = { current: { provider: 'custom', model: 'model-a' }, groups: [], failures: [], pending: null, status: 'ready', error: null }
  const directory = store(initial)
  let tree
  await act(async () => { tree = TestRenderer.create(React.createElement(client.AdvancedModelSelect, { available: true, locked: false, directory, controller: {}, load: () => {}, select: async () => true, adapt, agentTutorial: () => '', t })) })
  globalThis.document = { addEventListener() {}, removeEventListener() {} }
  await act(async () => { tree.root.findByProps({ className: 're-model-trigger' }).props.onClick() })
  const guide = tree.root.findByProps({ className: 're-settings-guide' })
  const disclosure = tree.root.findByType('details')
  const resolveRequest = async (req, userDeclared = true) => {
    await act(async () => { req.resolve({ ok: true, value: { ...answer([]), ...req.payload, userDeclared, needsGuide: userDeclared, reason: 'missing', matched: false, expected: [], entryPath: 'models', entryLine: '- id: test', settingsPath: null, fieldBlock: req.payload.model } }) })
  }
  const pending = () => {
    assert.equal(tree.root.findByProps({ className: 're-settings-guide' }), guide)
    assert.equal(tree.root.findByType('details'), disclosure)
    assert.equal(tree.root.findAllByProps({ className: 're-adapt-agent' }).length, 0)
    assert.equal(tree.root.findAllByProps({ className: 're-adapt-yaml' }).length, 0)
    assert.ok(JSON.stringify(tree.toJSON()).includes('guidance.checking'))
  }
  pending()
  await resolveRequest(requests[0])
  await act(async () => { directory.set({ ...initial, current: { provider: 'custom', model: 'model-b' } }) })
  pending()
  await act(async () => { directory.set({ ...initial, current: { provider: 'custom', model: 'model-c' } }) })
  await resolveRequest(requests[1], false) // A late response must not hide the teaching.
  pending()
  await resolveRequest(requests[2])
  assert.equal(tree.root.findByProps({ className: 're-adapt-yaml' }).children[0], 'model-c')
  await act(async () => { adapt.invalidate() })
  pending()
  await act(async () => { requests[3].resolve({ ok: false, error: { message: 'offline' } }) })
  assert.equal(tree.root.findByProps({ className: 're-settings-guide' }), guide)
  assert.equal(tree.root.findByType('details'), disclosure)
  assert.equal(tree.root.findAllByProps({ className: 're-adapt-agent' }).length, 0)
  assert.ok(JSON.stringify(tree.toJSON()).includes('guidance.unavailable'))
  await act(async () => { adapt.invalidate() })
  await resolveRequest(requests[4], false)
  assert.equal(tree.root.findAllByProps({ className: 're-settings-guide' }).length, 0)
  await act(async () => { tree.unmount() })
})


test('runtime adapter restores the original registration on disable and disposal', () => {
  const original = () => null
  const entry = { component: original, locale: 'model', children: { 'conversation.input.model.label': {} } }
  let dispose
  let notifications = 0
  const ctx = {
    get: name => ({ modelDirectories: { directoryFor: () => ({}) }, sessions: { subagentAddress: () => undefined } })[name],
    on: () => () => {}, effect: () => {},
    slots: {
      entries: () => [entry],
      inject: (name, fn) => { const off = fn(); if (name === 'conversation.input.model') dispose = off },
      register: () => { notifications++; return () => {} },
    },
  }
  client.apply(ctx)
  assert.notEqual(entry.component, original)
  client.enabledStore.set(false, false)
  assert.equal(entry.component, original)
  client.enabledStore.set(true, false)
  assert.notEqual(entry.component, original)
  dispose()
  assert.equal(entry.component, original)
  assert.ok(notifications >= 4)
})

for (const reasoning of [undefined, { efforts: [{ id: 'high', name: 'High' }] }, { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] }]) {
test(`native selector offers the appropriate control for effort count ${reasoning?.efforts.length ?? 0}`, async () => {
  storage.clear()
  const original = await readFile(resolve(root, 'node_modules/@deepseek-ai/dsh-client-ui-model-selection/lib/client.js'))
  const source = original.toString('utf8')
  const nativeDocument = { querySelector: () => ({}), addEventListener() {}, removeEventListener() {}, body: {}, activeElement: null }
  const primitives = new Proxy({
    rankByName: (models, query) => models.filter(model => model.name.toLowerCase().includes(query.toLowerCase())),
    observeStickyMenuGroups: () => () => {},
    MenuSurface: React.forwardRef(({ children, ...props }, ref) => React.createElement('div', { ...props, ref }, children)),
    MenuGroup: ({ children }) => React.createElement('section', null, children),
  }, { get: (target, key) => target[key] ?? key })
  let NativeSelect, registration
  vm.runInNewContext(source, {
    window: { __ModuleLoader__: { load: ({ factory }) => {
      const plugin = factory(name => ({
        react: React, 'react/jsx-runtime': jsxRuntime, '@deepseek-ai/cordis': { Service: class {} },
        '@deepseek-ai/dsh-client-store': {}, '@deepseek-ai/dsh-client-ui-primitives/client': primitives,
      })[name])
      // Capture the component registered by the published bundle, including minified builds.
      const scope = {
        locale: { bind: () => t }, effect() {}, plugin() {},
        inject: (keys, callback) => { if (keys.includes('slots')) callback(scope) },
        slots: {
          inject: (_, callback) => callback(),
          register: (options, component) => {
            if (options.name === 'conversation.input.model') {
              registration = options
              NativeSelect = component
            }
          },
        },
      }
      plugin.apply(scope)
      assert.equal(typeof NativeSelect, 'function')
    } }, addEventListener() {}, removeEventListener() {} },
    document: nativeDocument, queueMicrotask, console,
    HTMLInputElement: class {}, HTMLButtonElement: class {}, Node: class {},
  })
  const models = Array.from({ length: 5 }, (_, i) => ({ id: `model-${i}`, name: `Model ${i}`, reasoning }))
  const initial = { current: { provider: 'custom', model: 'model-0' }, groups: [{ id: 'custom', name: 'Custom', models }], failures: [], pending: null, status: 'ready', error: null }
  const directory = store(initial)
  const adapt = client.makeAdaptationService({ call: async () => ({ ok: true, value: { ...answer([]), model: 'model-0' } }) })
  const selections = []
  const modelSwitches = []
  const props = {
    locked: false, available: true, directory, load: () => {}, t,
    useProjection: (key, project) => {
      assert.equal(key, 'agentTeam')
      return project({ enabled: true })
    },
    useMobile: () => false, useDocumentPortal: () => React.Fragment, resolveText: text => text,
    select: async target => {
      modelSwitches.push({ ...target })
      directory.set({ ...directory.getSnapshot(), current: target })
      return { ok: true }
    },
    renderSlot: (name, _owner, opts) => {
      if (name === 'conversation.input.model.teamIcon') return React.createElement('i', { 'data-team-icon': true })
      if (name === 'conversation.input.model.options') return React.createElement('button', { role: 'switch' }, 'Teams')
      return opts?.fallback
    },
  }
  // Exercise production registration/injection, not just the tree adapter.
  // A real directory load publishes snapshots observed by the native parent.
  let loads = 0
  const controller = { store: directory, select: async target => {
    selections.push(target)
    directory.set({ ...directory.getSnapshot(), current: target })
    return { ok: true }
  }, load: async () => {
    loads++
    if (loads < 20) directory.set({ ...directory.getSnapshot() })
    return directory.getSnapshot()
  } }
  const entry = { ...registration, component: NativeSelect }
  let dispose
  client.apply({
    get: name => ({ modelDirectories: { directoryFor: () => controller }, sessions: { subagentAddress: () => undefined } })[name],
    locale: { bind: () => t }, on: () => () => {}, effect: () => {},
    slots: { entries: () => [entry], register: () => () => {},
      inject: (name, fn) => { const off = fn(); if (name === 'conversation.input.model') dispose = off },
    },
  })
  NativeSelect = entry.component
  let tree
  await act(async () => { tree = TestRenderer.create(React.createElement(NativeSelect, props)) })
  await act(async () => { tree.root.findByProps({ 'aria-haspopup': 'menu' }).props.onClick() })
  const trigger = tree.root.findByProps({ 'aria-haspopup': 'menu' })
  assert.ok(trigger.findAllByProps({ 'data-team-icon': true }).length > 0)
  const anchor = trigger.props.style['--dsh-model-anchor']
  assert.ok(anchor)
  assert.equal(tree.root.findByProps({ role: 'switch' }).children[0], 'Teams')
  const row = name => tree.root.findAllByType('button').find(button => button.findAll(node => node.children.includes(name)).length > 0)
  await act(async () => { row('menu.effort').props.onClick() })
  assert.ok(loads <= 2, `opening effort triggered ${loads} loads`)
  const menu = tree.root.findByProps({ 'data-model-menu': '' })
  assert.equal(menu.props.style['--dsh-model-anchor'], anchor)
  const openingLoads = loads
  await act(async () => { directory.set({ ...directory.getSnapshot() }) })
  assert.equal(loads, openingLoads, 'parent snapshot updates must not reload the panel')
  assert.equal(tree.root.findAllByProps({ className: 're-native-effort' }).length, 1)
  assert.equal(tree.root.findAllByProps({ className: 're-model-trigger' }).length, 0)
  assert.equal(tree.root.findAllByProps({ className: 're-model-row' }).length, 0)
  assert.equal(tree.root.findAllByProps({ className: 're-native-back' }).length, 0)
  if (reasoning) {
    const single = reasoning.efforts.length === 1
    if (single) {
      assert.equal(tree.root.findByProps({ type: 'range' }).props['aria-valuetext'], 'model.defaultEffort')
      assert.equal(tree.root.findByProps({ className: 're-effort-tick is-selected' }).props.title, 'model.defaultEffort')
      assert.equal(tree.root.findAllByProps({ className: 're-effort-unavailable' }).length, 0)
      assert.equal(tree.root.findAllByProps({ className: 're-settings-guide' }).length, 0)
    }
    const pane = tree.root.findByProps({ className: 're-native-pane' })
    let blurStopped = false
    pane.props.onBlur({ relatedTarget: null, stopPropagation: () => { blurStopped = true } })
    assert.equal(blurStopped, true, 'disabling the range must not dismiss the native menu')
    blurStopped = false
    pane.props.onBlur({ relatedTarget: {}, stopPropagation: () => { blurStopped = true } })
    assert.equal(blurStopped, false, 'focus moving outside must reach the native handler')
    await act(async () => { tree.root.findByProps({ type: 'range' }).props.onChange({ currentTarget: { value: '1' } }) })
    assert.equal(tree.root.findAllByProps({ className: 're-native-effort' }).length, 1)
    assert.deepEqual(tree.root.findByProps({ className: 're-effort-name' }).children, ['High'])
    assert.equal(tree.root.findByProps({ className: 're-effort-ticks' }).findAllByType('span').length, 2)
    assert.equal(tree.root.findByProps({ className: 're-effort-tick is-selected' }).props.title, 'High')
    if (single) {
      await act(async () => { tree.root.findByProps({ type: 'range' }).props.onChange({ currentTarget: { value: '0' } }) })
      assert.equal(tree.root.findByProps({ className: 're-effort-tick is-selected' }).props.title, 'model.defaultEffort')
      assert.deepEqual(selections, [
        { provider: 'custom', model: 'model-0', reasoningEffort: 'high' },
        { provider: 'custom', model: 'model-0' },
      ])
      await act(async () => { tree.root.findByProps({ type: 'range' }).props.onChange({ currentTarget: { value: '1' } }) })
    }
  }
  const panel = tree.root.findByProps({ className: 're-native-effort' })
  let stopped = false
  panel.props.onKeyDown({ key: 'ArrowRight', stopPropagation: () => { stopped = true } })
  assert.equal(stopped, true)
  stopped = false
  panel.props.onKeyDown({ key: 'Escape', stopPropagation: () => { stopped = true } })
  assert.equal(stopped, false)
  await act(async () => { tree.root.findByProps({ className: 're-native-pane' }).props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} }) })
  assert.equal(tree.root.findAllByProps({ className: 're-native-effort' }).length, 0)
  assert.equal(tree.root.findByProps({ role: 'switch' }).children[0], 'Teams')
  await act(async () => { row('menu.model').props.onClick() })
  const search = tree.root.findByProps({ role: 'searchbox' })
  await act(async () => { search.props.onChange({ currentTarget: { value: 'Model 3' }, target: { value: 'Model 3' } }) })
  assert.equal(tree.root.findAllByProps({ role: 'menuitemradio' }).length, 1)
  if (reasoning) {
    await act(async () => { tree.root.findByProps({ role: 'menuitemradio' }).props.onClick() })
    await act(async () => { search.props.onChange({ currentTarget: { value: 'Model 0' }, target: { value: 'Model 0' } }) })
    await act(async () => { tree.root.findByProps({ role: 'menuitemradio' }).props.onClick() })
    assert.deepEqual(modelSwitches, [
      { provider: 'custom', model: 'model-3' },
      { provider: 'custom', model: 'model-0', reasoningEffort: 'high' },
    ])
  }
  await act(async () => { tree.unmount() })
  dispose()
})
}

test('effort memory validates provider, catalog and explicit defaults', async () => {
  storage.clear()
  const route = { provider: 'custom', model: 'same-id' }
  const otherProvider = { ...route, provider: 'other' }
  const high = { id: 'high', name: 'High' }
  const low = { id: 'low', name: 'Low' }
  const initial = { current: route, status: 'ready', error: null, failures: [], pending: null,
    groups: [route, otherProvider].map(({ provider, model }) => ({ id: provider,
      models: [{ id: model, reasoning: { efforts: [high] } }] })) }
  const directory = store(initial)
  const controller = { store: directory, load: async () => directory.getSnapshot(),
    select: async target => { directory.set({ ...initial, current: target }); return { ok: true } } }
  const signal = new AbortController().signal
  const highSelection = { ...route, reasoningEffort: 'high' }
  await effortSelection.selectEffort(controller, highSelection, signal, t)
  const restore = effortSelection.restoreRememberedEffort
  const away = { ...initial, current: otherProvider }
  assert.deepEqual(restore(away, route), highSelection)
  assert.deepEqual(restore(directory.getSnapshot(), otherProvider), otherProvider)
  assert.deepEqual(restore(directory.getSnapshot(), route), route, 'do not override a same-model change')
  const changedCatalog = { ...away, groups: [{ id: route.provider,
    models: [{ id: route.model, reasoning: { defaultEffort: 'low', efforts: [low] } }] }] }
  const newDefault = { ...route, reasoningEffort: 'low' }
  assert.deepEqual(restore(changedCatalog, newDefault), newDefault)

  await effortSelection.selectEffort(controller, route, signal, t)
  assert.deepEqual(restore(away, route), route, 'explicit Default replaces a remembered effort')
  await assert.rejects(effortSelection.selectEffort({ ...controller,
    select: async () => ({ ok: false, error: { code: 'rejected', message: 'test rejection' } }) }, highSelection, signal, t))
  assert.deepEqual(restore(away, route), route, 'failed selection does not overwrite Default')
})

test('RC1 hides non-default Off only for DeepSeek routes, including remembered selections', async () => {
  storage.clear()
  const efforts = ['off', 'low', 'high'].map(id => ({ id, name: id }))
  for (const provider of ['deepseek-account', 'deepseek-official', 'custom']) {
    const route = { provider, model: 'reasoner' }
    const state = defaultEffort => ({
      current: route, status: 'ready', pending: null,
      groups: [{ id: provider, models: [{ id: route.model, reasoning: { efforts, defaultEffort } }] }],
    })
    const off = { ...route, reasoningEffort: 'off' }
    const away = { provider: 'other', model: 'another' }
    const restore = effortSelection.restoreRememberedEffort
    assert.deepEqual(effortSelection.sliderLevels(state('off'), t), efforts)
    restore({ ...state('off'), current: off }, away)
    const current = state('low')
    const custom = provider === 'custom'
    assert.deepEqual(effortSelection.sliderLevels(current, t), custom ? efforts : efforts.slice(1))
    assert.deepEqual(restore({ ...current, current: away }, route), custom ? off : route)
    if (custom) continue
    const controller = { store: store(current), load: async () => current, select: () => assert.fail('Off submitted') }
    await assert.rejects(effortSelection.selectEffort(controller, off, new AbortController().signal, t), /effort.unsupported/)
  }
})

test('a catalog reload cannot retarget the drawn effort', async () => {
  storage.clear()
  const low = { id: 'low', name: 'Low' }
  const high = { id: 'high', name: 'High' }
  const route = { provider: 'custom', model: 'reasoner', reasoningEffort: 'low' }
  const efforts = [low, high]
  const initial = {
    current: route, status: 'ready', error: null, pending: null, failures: [],
    groups: [{ id: 'custom', name: 'Custom', models: [{ id: 'reasoner', name: 'Reasoner', reasoning: { efforts } }] }],
  }
  const directory = store(initial)
  let reorder = false
  const selected = []
  const controller = {
    store: directory,
    load: async () => {
      const snapshot = directory.getSnapshot()
      if (!reorder) return snapshot
      const reordered = {
        ...snapshot,
        groups: [{ id: 'custom', name: 'Custom', models: [{ id: 'reasoner', name: 'Reasoner', reasoning: { efforts: [high, low] } }] }],
      }
      directory.set(reordered)
      return reordered
    },
    select: async target => {
      selected.push(target)
      directory.set({ ...directory.getSnapshot(), current: target, status: 'ready', pending: null })
      return { ok: true }
    },
  }
  const adapt = client.makeAdaptationService({ call: async () => ({ ok: true, value: { ...answer(['low', 'high']), model: 'reasoner' } }) })
  let tree
  await act(async () => {
    tree = TestRenderer.create(React.createElement(client.NativeEffortPanel, {
      available: true, locked: false, directory, controller, load: () => {}, select: async () => true, adapt, agentTutorial: () => '', t,
    }))
  })
  reorder = true
  await act(async () => {
    tree.root.findByProps({ type: 'range', 'aria-label': 'effort.label' }).props.onKeyDown({
      key: 'ArrowRight', currentTarget: { value: '0' }, preventDefault() {},
    })
  })
  assert.deepEqual(selected, [{ provider: 'custom', model: 'reasoner', reasoningEffort: 'high' }],
    'submit the effort id the slider drew; do not clamp the old index into the reloaded catalog in src/client/index.tsx commit()')
  await act(async () => { tree.unmount() })
})

test('a pointer gesture does not submit a changed catalog', async () => {
  storage.clear()
  const low = { id: 'low', name: 'Low' }
  const high = { id: 'high', name: 'High' }
  const route = { provider: 'custom', model: 'reasoner', reasoningEffort: 'low' }
  const initial = {
    current: route, status: 'ready', error: null, pending: null, failures: [],
    groups: [{ id: 'custom', name: 'Custom', models: [{ id: 'reasoner', name: 'Reasoner', reasoning: { efforts: [low, high] } }] }],
  }
  const directory = store(initial)
  const selected = []
  const controller = {
    store: directory,
    load: async () => directory.getSnapshot(),
    select: async target => {
      selected.push(target)
      directory.set({ ...directory.getSnapshot(), current: target, status: 'ready', pending: null })
      return { ok: true }
    },
  }
  const adapt = client.makeAdaptationService({ call: async () => ({ ok: true, value: { ...answer(['low', 'high']), model: 'reasoner' } }) })
  let tree
  await act(async () => {
    tree = TestRenderer.create(React.createElement(client.NativeEffortPanel, {
      available: true, locked: false, directory, controller, load: () => {}, select: async () => true, adapt, agentTutorial: () => '', t,
    }))
  })
  const track = {
    getBoundingClientRect: () => ({ left: 0, width: 100 }),
    focus() {},
    hasPointerCapture: () => false,
    setPointerCapture() {},
    releasePointerCapture() {},
  }
  const range = () => tree.root.findByProps({ type: 'range', 'aria-label': 'effort.label' })
  await act(async () => {
    range().props.onPointerDown({ currentTarget: track, pointerId: 4, button: 0, clientX: 0, preventDefault() {} })
  })
  await act(async () => {
    directory.set({
      ...directory.getSnapshot(),
      groups: [{ id: 'custom', name: 'Custom', models: [{ id: 'reasoner', name: 'Reasoner', reasoning: { efforts: [high, low] } }] }],
    })
  })
  await act(async () => {
    range().props.onPointerUp({ currentTarget: track, pointerId: 4, clientX: 0 })
  })
  assert.deepEqual(selected, [])
  const statuses = tree.root.findAllByProps({ role: 'status' }).map(node => node.children.join(''))
  assert.ok(statuses.includes('effort.catalogChanged'), `expected effort.catalogChanged, got ${statuses.join(' | ')}`)
  await act(async () => { tree.unmount() })
})

test('a selection that changes during load is not submitted', async () => {
  storage.clear()
  const route = { provider: 'custom', model: 'reasoner' }
  const low = { ...route, reasoningEffort: 'low' }
  const efforts = [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }]
  const initial = {
    current: low, status: 'ready', error: null, pending: null, failures: [],
    groups: [{ id: 'custom', models: [{ id: 'reasoner', reasoning: { efforts } }] }],
  }
  const directory = store(initial)
  let selects = 0
  const controller = {
    store: directory,
    load: async () => {
      const snapshot = directory.getSnapshot()
      directory.set({ ...snapshot, current: { ...route, reasoningEffort: 'high' } })
      return snapshot
    },
    select: async () => { selects += 1; return { ok: true } },
  }
  await assert.rejects(
    effortSelection.selectEffort(controller, low, new AbortController().signal, t, 30),
    error => error instanceof Error && error.message === 'effort.selectionChanged',
  )
  assert.equal(selects, 0, 'selectEffort in src/client/effort-selection.ts must read the live snapshot after load(), not only the snapshot load() returned')
})

test('an acknowledgement is not a remembered effort', async () => {
  storage.clear()
  const route = { provider: 'custom', model: 'reasoner', reasoningEffort: 'low' }
  const efforts = [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }]
  const initial = {
    current: route, status: 'ready', error: null, pending: null, failures: [],
    groups: [{ id: 'custom', models: [{ id: 'reasoner', reasoning: { efforts } }] }],
  }
  const directory = store(initial)
  const controller = {
    store: directory,
    load: async () => directory.getSnapshot(),
    select: async () => ({ ok: true }),
  }
  await assert.rejects(
    effortSelection.selectEffort(controller, { provider: 'custom', model: 'reasoner', reasoningEffort: 'high' }, new AbortController().signal, t, 30),
    error => error instanceof Error && error.message === 'effort.unconfirmed',
  )
  const away = { ...initial, current: { provider: 'other', model: 'reasoner' } }
  assert.equal(
    effortSelection.restoreRememberedEffort(away, { provider: 'custom', model: 'reasoner' }).reasoningEffort,
    undefined,
    'remember the effort only after waitForSelection confirms it in src/client/effort-selection.ts',
  )
})

test('embedded slider selects the current route and respects the native lock', async () => {
  const efforts = [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }]
  const initial = { current: { provider: 'custom', model: 'reasoner', reasoningEffort: 'low' }, groups: [{ id: 'custom', name: 'Custom', models: [{ id: 'reasoner', name: 'Reasoner', reasoning: { efforts } }] }], failures: [], pending: null, status: 'ready', error: null }
  const directory = store(initial)
  const selected = []
  const controller = {
    store: directory, load: async () => directory.getSnapshot(),
    select: async target => { selected.push(target); directory.set({ ...initial, current: target }); return { ok: true } },
  }
  const adapt = client.makeAdaptationService({ call: async () => ({ ok: true, value: { ...answer(['low', 'high']), model: 'reasoner' } }) })
  const props = { available: true, locked: false, directory, controller, load: () => {}, select: async () => true, adapt, agentTutorial: () => '', t }
  let tree
  await act(async () => { tree = TestRenderer.create(React.createElement(client.NativeEffortPanel, props)) })
  const range = tree.root.findByProps({ type: 'range' })
  await act(async () => { range.props.onKeyDown({ key: 'ArrowRight', currentTarget: { value: '0' }, preventDefault() {} }) })
  assert.deepEqual(selected, [{ provider: 'custom', model: 'reasoner', reasoningEffort: 'high' }])
  await act(async () => { tree.update(React.createElement(client.NativeEffortPanel, { ...props, locked: true })) })
  assert.equal(tree.root.findByProps({ type: 'range' }).props.disabled, true)
  await act(async () => { tree.root.findByProps({ type: 'range' }).props.onKeyDown({ key: 'ArrowLeft', currentTarget: { value: '1' }, preventDefault() {} }) })
  assert.equal(selected.length, 1)
  await act(async () => { tree.unmount() })
})

test('each detected family has its own track colors and sprite frame count', async () => {
  const gradients = new Map(['dark', 'light', 'fill', 'peak'].map(mode => [mode, new Set()]))
  const frames = 16
  for (const [family, model] of [
    ['deepseek', 'deepseek-v4'], ['openai', 'gpt-5-codex'], ['claude', 'anthropic.claude-sonnet'],
    ['gemini', 'google/gemini-3'], ['kimi', 'moonshot/kimi-k2.5'], ['glm', 'glm-5'],
    ['qwen', 'Qwen3.5-Max'], ['minimax', 'MiniMax-M2'], ['grok', 'x-ai/grok-4-fast'],
  ]) {
    assert.equal(client.detectModelFamily(model, 'Other model', 'openrouter'), family)
    const sprite = await readFile(resolve(root, 'assets', 'runners', `${family}.png`))
    assert.equal(sprite.readUInt32BE(16), 80 * frames, `${family} sprite width`)
    assert.equal(sprite.readUInt32BE(20), 110, `${family} sprite height`)
    const runnerStyle = client.CSS.split(`[data-re-runner="${family}"] {`)[1]?.split('}')[0]
    assert.match(runnerStyle, new RegExp(`--re-runner-frames: ${frames};`))
    const declarations = client.CSS.split(`.re-effort[data-re-theme="${family}"] {`)[1]?.split('}')[0]
    for (const [mode, seen] of gradients) {
      const color = declarations?.match(new RegExp(`--re-track-${mode}: ([^;]+);`))?.[1]
      assert.ok(color && !seen.has(color), `${family} needs a distinct ${mode} track color`)
      seen.add(color)
    }
  }
  const winterSprite = await readFile(resolve(root, 'assets', 'runners', 'deepseek-winter.png'))
  assert.equal(winterSprite.readUInt32BE(16), 1280)
  assert.equal(winterSprite.readUInt32BE(20), 110)
  assert.match(client.CSS.split('[data-re-runner="deepseek-winter"] {')[1]?.split('}')[0], /--re-runner-frames: 16;/u)
  assert.equal(client.detectModelFamily('openai/claude-sonnet', 'GPT alias', 'openai'), 'claude')
  assert.equal(client.detectModelFamily('custom-model', '通义千问旗舰版', 'openai'), 'qwen')
  assert.equal(client.detectModelFamily('custom-model', undefined, 'moonshotai'), 'kimi')
  assert.equal(client.detectModelFamily('custom-model', undefined, 'xai'), 'grok')
  assert.equal(client.detectModelFamily('gptish-custom', undefined, 'openrouter'), 'deepseek')
  assert.equal(client.detectModelRunner('deepseek-v4', undefined, 'openrouter'), 'deepseek')
  assert.equal(client.detectModelRunner('deepseek-v4', undefined, 'openrouter', 'deepseek-winter'), 'deepseek-winter')
  for (const unadapted of ['hy4', 'mimo', 'seed', 'llama-3.3', 'gptish-custom']) {
    assert.equal(client.detectModelRunner(unadapted, undefined, 'openrouter'), 'deepseek-winter', `${unadapted} falls back to winter`)
    assert.equal(client.detectModelRunner(unadapted, undefined, 'deepseek-harness'), 'deepseek-winter', `${unadapted} on gateway falls back to winter`)
    assert.equal(client.detectModelRunner(unadapted, undefined, 'openrouter', 'deepseek'), 'deepseek-winter', `${unadapted} ignores standard DeepSeek default`)
  }
  assert.deepEqual(client.sliderAppearance('auto', client.detectModelRunner('gptish-custom', undefined, 'openrouter')), {
    family: 'deepseek', runner: 'deepseek-winter',
  })
  assert.deepEqual(client.sliderAppearance('auto', client.detectModelRunner('deepseek-v4', undefined, 'openrouter')), {
    family: 'deepseek', runner: 'deepseek',
  })
  assert.deepEqual(client.sliderAppearance('auto', client.detectModelRunner('deepseek-v4', undefined, 'openrouter', 'deepseek-winter')), {
    family: 'deepseek', runner: 'deepseek-winter',
  })
  assert.equal(client.parseDeepSeekDefaultRunner(null), 'deepseek')
  assert.equal(client.parseDeepSeekDefaultRunner('deepseek'), 'deepseek')
  assert.equal(client.parseDeepSeekDefaultRunner('deepseek-winter'), 'deepseek-winter')
  assert.equal(client.parseDeepSeekDefaultRunner('winter'), 'deepseek-winter')
  assert.equal(client.parseDeepSeekDefaultRunner('invalid'), 'deepseek')
  assert.equal(client.parseRunnerPreference(null), 'auto')
  assert.equal(client.parseRunnerPreference('true'), 'auto')
  assert.equal(client.parseRunnerPreference('false'), 'off')
  assert.equal(client.parseRunnerPreference('claude'), 'claude')
  assert.equal(client.parseRunnerPreference('deepseek-winter'), 'deepseek-winter')
  assert.equal(client.parseRunnerSize(null), 100)
  assert.equal(client.parseRunnerSize('invalid'), 100)
  assert.equal(client.parseRunnerSize('25'), 50)
  assert.equal(client.parseRunnerSize('130'), 125)
  assert.equal(client.parseRunnerSize('73'), 75)

  // Verify pure ocean-blue DeepSeek dark track (zero violet drift), softened light Gemini peak,
  // and translucent light fill/peak tracks for GLM & MiniMax plus redesigned Kimi & Qwen palettes.
  const blockOf = family => client.CSS.split(`.re-effort[data-re-theme="${family}"] {`)[1]?.split('}')[0] ?? ''
  const deepseekBlock = blockOf('deepseek')
  assert.match(deepseekBlock, /--re-track-dark: linear-gradient\(100deg, #0a223b 0%, #113761 25%, #1a5794 52%, #287ecc 78%, #4fa8f7 100%\);/u)
  assert.match(deepseekBlock, /--re-track-accent: #7ec0ff;/u)
  assert.doesNotMatch(deepseekBlock, /#7449c7|#8879ff/u)
  assert.match(blockOf('gemini'), /--re-track-peak: linear-gradient\(90deg, #fff 0%, #fde09b 15%, #86e3b6 35%, #84c2fa 55%, #b59df7 78%, #f594b5 100%\);/u)
  assert.match(blockOf('kimi'), /--re-track-dark: linear-gradient\(100deg, #332408 0%, #523b0d 25%, #7d5913 52%, #b5821b 78%, #ebc034 100%\);/u)
  assert.match(blockOf('glm'), /--re-track-fill: linear-gradient\(90deg, #fff 0%, #dcfce8 22%, #86efad 56%, #20c462 84%, #12803e 100%\);/u)
  assert.match(blockOf('glm'), /--re-track-peak: linear-gradient\(90deg, #fff 0%, #c2fad8 20%, #5ce390 52%, #14ab52 82%, #0c6932 100%\);/u)
  assert.match(blockOf('qwen'), /--re-track-dark: linear-gradient\(100deg, #06272e 0%, #0a424d 25%, #0e6675 52%, #1496ab 78%, #28d1eb 100%\);/u)
  assert.match(blockOf('minimax'), /--re-track-fill: linear-gradient\(90deg, #fff 0%, #ffe2f2 22%, #ffa8d8 56%, #ee469f 84%, #b8166c 100%\);/u)
  assert.match(blockOf('minimax'), /--re-track-peak: linear-gradient\(90deg, #fff 0%, #ffcce9 20%, #fa80c3 52%, #db2a89 82%, #990e58 100%\);/u)

  // Verify locale Qwen label (no space in UI card) and README copy (spaced Qwen + 100% default size).
  assert.equal(client.zh['settings.runner.qwen'], 'Qwen娘')
  const readmeZh = await readFile(resolve(root, 'README.md'), 'utf8')
  const readmeEn = await readFile(resolve(root, 'README.en.md'), 'utf8')
  assert.match(readmeZh, /Qwen 娘/u)
  assert.match(readmeZh, /100% 对应默认尺寸/u)
  assert.doesNotMatch(readmeZh, /50% 对应默认尺寸/u)
  assert.match(readmeEn, /with 100% as the default/u)
  assert.doesNotMatch(readmeEn, /with 50% as the default/u)
})

test('dragging paints a longer trail in the active theme behind the thumb', () => {
  const previousDocument = globalThis.document
  const frame = { progress: 0.75, time: 100, waveTime: 200, particleDistance: 30, dragAmount: 1, family: 'claude', chibi: true }
  const paint = (isDark, dragAmount, family = frame.family, overrides = {}) => {
    const strokes = []
    const fills = []
    globalThis.document = { body: { hasAttribute: () => isDark } }
    const gradient = () => ({ stops: [], addColorStop(at, color) { this.stops.push([at, color]) } })
    const context = {
      clearRect() {}, save() {}, beginPath() {}, rect() {}, clip() {}, restore() {},
      createLinearGradient: gradient, createRadialGradient: gradient,
      fillRect(x, y, width, height) {
        if (typeof this.fillStyle === 'string') fills.push(this.fillStyle)
        if (width > 50 && height <= 3 && this.fillStyle?.stops) {
          strokes.push({ end: x + width, width, colors: this.fillStyle.stops })
        }
      },
    }
    client.drawRadiation(context, 240, 30, { ...frame, dragAmount, family, ...overrides })
    return { strokes, fills }
  }
  try {
    // Plain orb mode paints zero drag-trail strokes at rest; sprinting runner keeps ambient slipstream.
    assert.deepEqual(paint(true, 0, 'claude', { chibi: false }).strokes, [])
    const idleRunner = paint(true, 0, 'claude', { chibi: true }).strokes
    assert.ok(idleRunner.length >= 1)
    const dark = paint(true, 1).strokes
    const light = paint(false, 1).strokes
    assert.equal(dark[0].width, 102)
    assert.equal(dark[0].end, 174)
    assert.ok(dark.every(stroke => stroke.end <= 174))
    assert.ok(idleRunner[0].width < dark[0].width)
    assert.match(dark[0].colors[0][1], /255 143 73/u)
    assert.match(light[0].colors[0][1], /192 72 21/u)
    // Pure ocean-blue DeepSeek dark radiation & streaks (never purple: green > red, blue > green)
    const deepseekDark = paint(true, 1, 'deepseek', { runner: 'deepseek' })
    assert.match(deepseekDark.strokes[0].colors[0][1], /92 168 255/u)
    assert.ok(deepseekDark.fills.some(fill => {
      const m = fill.match(/^rgb\((\d+) (\d+) (\d+) \//u)
      return m !== null && Number(m[2]) > Number(m[1]) && Number(m[3]) > Number(m[2])
    }))
    assert.match(paint(true, 1, 'grok').strokes[0].colors[0][1], /255 197 74/u)
    assert.match(paint(false, 1, 'grok').strokes[0].colors[0][1], /198 130 21/u)
    assert.match(paint(true, 1, 'gemini').strokes[0].colors[0][1], /168 214 255/u)
    assert.match(paint(true, 1, 'gemini').strokes[1].colors[0][1], /222 174 255/u)
    // Four redesigned Chinese AI heroine palettes (Kimi lunar gold, GLM emerald jade, Qwen electric aqua, MiniMax sakura pearl)
    assert.match(paint(true, 1, 'kimi').strokes[0].colors[0][1], /255 218 96/u)
    assert.match(paint(true, 1, 'kimi').strokes[1].colors[0][1], /255 246 196/u)
    assert.match(paint(true, 1, 'glm').strokes[0].colors[0][1], /74 238 140/u)
    assert.match(paint(false, 1, 'glm').strokes[0].colors[0][1], /16 128 62/u)
    assert.match(paint(true, 1, 'qwen').strokes[0].colors[0][1], /46 232 246/u)
    assert.match(paint(true, 1, 'qwen').strokes[1].colors[0][1], /196 252 255/u)
    assert.match(paint(true, 1, 'minimax').strokes[0].colors[0][1], /255 118 196/u)
    assert.match(paint(false, 1, 'minimax').strokes[0].colors[0][1], /186 24 108/u)
    assert.ok(paint(true, 0.7).strokes[0].width < dark[0].width)

    // Dedicated supersampled overlays: non-winter white-core sonic speed beams + winter 6-fold hexagonal snowflakes
    const speedRects = []
    const speedGrad = () => ({ stops: [], addColorStop(at, color) { this.stops.push([at, color]) } })
    const speedCtx = {
      clearRect() {}, save() {}, beginPath() {}, rect() {}, clip() {}, restore() {},
      createLinearGradient: speedGrad,
      fillRect(x, y, w, h) { speedRects.push({ x, y, w, h, stops: this.fillStyle?.stops ?? [] }) },
    }
    const speedCount = client.drawRunningSpeedLinesOverlay(speedCtx, 240, 30, 180, 180, 'deepseek', 1200, 110, 0, true, 2)
    assert.ok(speedCount >= 6, 'non-winter speed lines overlay draws slipstream beams and dashes')
    assert.ok(speedRects.some(r => r.stops.some(([, c]) => c.includes('255 255 255'))), 'speed overlay includes pure-white sonic core')

    for (const darkMode of [true, false]) {
      let strokesCount = 0
      let lineCount = 0
      const snowCtx = {
        clearRect() {}, save() {}, restore() {}, translate() {}, rotate() {},
        beginPath() {}, closePath() {}, moveTo() {}, lineTo() { lineCount += 1 },
        stroke() { strokesCount += 1 }, fill() {}, fillRect() {},
      }
      const crystalCount = client.drawWinterSnowOverlay(snowCtx, 252, 58, 186, 186, 1200, 110, 0.5, darkMode)
      assert.ok(crystalCount >= 8, `winter snow overlay paints 6-fold hexagonal crystals (dark=${darkMode})`)
      assert.ok(strokesCount >= crystalCount * 2, 'each crystal strokes silhouette and crisp veins')
      assert.ok(lineCount >= crystalCount * 12, 'each crystal traces 6 arms with 60-degree V-branches')
    }
  } finally {
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  }
})

test('the settings preview shares the live theme and keeps its effort local', async () => {
  const settingsSlot = 'settings.section'
  let registration
  const services = { modelDirectories: {}, sessions: {}, locale: { bind: () => t } }
  client.apply({
    get: key => services[key],
    effect: () => {},
    locale: services.locale,
    slots: {
      inject: (key, callback) => { if (key === settingsSlot) callback() },
      register: (options, component) => { registration = { options, component } },
    },
  })
  assert.equal(registration.options.name, settingsSlot)
  assert.equal(registration.options.label(), 'settings.effort.title')

  const efforts = [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }]
  const first = { provider: 'openrouter', model: 'anthropic/claude-sonnet', reasoningEffort: 'low' }
  const next = { ...first, model: 'openai/gpt-5-codex' }
  const grok = { ...first, model: 'x-ai/grok-4-fast' }
  const snapshot = {
    current: first, status: 'ready', error: null, pending: null, failures: [],
    groups: [{ id: first.provider, models: [first, next, grok].map(({ model }) => ({ id: model, name: model, reasoning: { efforts } })) }],
  }
  const directory = store(snapshot)
  let selections = 0
  const controller = {
    store: directory,
    load: async () => directory.getSnapshot(),
    select: async () => { selections++; throw new Error('Unexpected model selection') },
  }
  function useSessions(selector) {
    const { current } = React.useSyncExternalStore(directory.subscribe, directory.getSnapshot)
    return selector({
      byId: { session: { id: 'session', retainedBy: { mainView: 1 } } },
      projectionsBySession: { session: { values: { modelSelection: { next: current } } } },
    })
  }
  const fishPlaybackRates = []
  const createNodeMock = element => element.props.className === 're-effort-knob' ? {
    getAnimations: () => [{
      animationName: 're-runner-cycle',
      updatePlaybackRate: rate => fishPlaybackRates.push(rate),
    }],
  } : null
  let tree
  await act(async () => {
    tree = TestRenderer.create(React.createElement(React.Fragment, null,
      React.createElement(registration.component, { t, useSessions }),
      React.createElement(client.NativeEffortPanel, {
        available: true, controller, directory, load: () => {}, adapt: null, t,
      }),
    ), { createNodeMock })
  })
  const choose = value => act(async () => tree.root.findByProps({ type: 'radio', value }).props.onChange())
  const liveInput = () => tree.root.findByProps({ type: 'range', 'aria-label': 'effort.label' })
  const previewInput = () => tree.root.findByProps({ type: 'range', 'aria-label': 'settings.preview.title' })
  const sizeInput = () => tree.root.findByProps({ type: 'range', max: 125 })
  const slider = () => liveInput().parent.parent.props
  const preview = () => previewInput().parent.parent.props
  try {
    assert.equal(tree.root.findAllByProps({ type: 'radio' }).length, 12)
    assert.equal(slider()['data-re-runner'], 'claude')
    assert.equal(slider()['data-re-theme'], 'claude')
    assert.equal(preview()['data-re-theme'], 'claude')
    assert.equal(sizeInput().props.value, 100)
    assert.equal(sizeInput().props.min, 50)
    assert.equal(sizeInput().props.step, 5)
    assert.equal(preview().style['--re-runner-scale'], 2)
    await choose('deepseek')
    assert.equal(preview()['data-re-runner'], 'deepseek')
    await choose('deepseek-winter')
    assert.equal(slider()['data-re-runner'], 'deepseek-winter')
    assert.equal(slider()['data-re-theme'], 'deepseek')
    assert.equal(preview()['data-re-runner'], 'deepseek-winter')
    assert.equal(preview()['data-re-theme'], 'deepseek')
    assert.equal(storage.get('dsh-reasoning-effort.chibi-thumb'), 'deepseek-winter')
    const beforeDrag = [...storage]
    const previewTrack = {
      getBoundingClientRect: () => ({ left: 0, width: 100 }),
      focus() {},
      setPointerCapture() {},
    }
    const pointer = { currentTarget: previewTrack, pointerId: 1, button: 0, preventDefault() {} }
    await act(async () => { previewInput().props.onPointerDown({ ...pointer, clientX: 45 }) })
    assert.equal(fishPlaybackRates.at(-1), 720 / 420)
    await act(async () => { previewInput().props.onPointerMove({ ...pointer, clientX: 85 }) })
    assert.equal(previewInput().props.value, 1.7)
    assert.match(preview().className, /is-dragging/u)
    await act(async () => { previewInput().props.onPointerUp({ ...pointer, clientX: 85 }) })
    assert.equal(fishPlaybackRates.at(-1), 1)
    assert.equal(previewInput().props.value, 2)
    assert.equal(previewInput().props['aria-valuetext'], 'level.high')
    assert.doesNotMatch(preview().className, /is-dragging/u)
    await act(async () => { previewInput().props.onKeyDown({ key: 'Home', preventDefault() {} }) })
    assert.equal(previewInput().props.value, 0)
    assert.equal(liveInput().props.value, 0)
    assert.equal(directory.getSnapshot().current.reasoningEffort, 'low')
    assert.equal(selections, 0)
    assert.deepEqual([...storage], beforeDrag)
    await act(async () => { sizeInput().props.onChange({ currentTarget: { value: '125' } }) })
    assert.equal(sizeInput().props.value, 125)
    assert.equal(preview().style['--re-runner-scale'], 2.5)
    assert.equal(slider().style['--re-runner-scale'], 2.5)
    assert.equal(storage.get('dsh-reasoning-effort.runner-size'), '125')
    assert.equal(directory.getSnapshot().current.reasoningEffort, 'low')
    await choose('kimi')
    assert.equal(slider()['data-re-runner'], 'kimi')
    assert.equal(slider()['data-re-theme'], 'kimi')
    assert.equal(preview()['data-re-runner'], 'kimi')
    assert.equal(preview()['data-re-theme'], 'kimi')
    assert.equal(storage.get('dsh-reasoning-effort.chibi-thumb'), 'kimi')
    await act(async () => directory.set({ ...snapshot, current: next }))
    assert.equal(slider()['data-re-runner'], 'kimi')
    assert.equal(slider()['data-re-theme'], 'kimi')
    await choose('auto')
    assert.equal(slider()['data-re-runner'], 'openai')
    assert.equal(slider()['data-re-theme'], 'openai')
    assert.equal(preview()['data-re-theme'], 'openai')
    await choose('kimi')
    await choose('off')
    assert.equal(slider()['data-re-runner'], undefined)
    assert.equal(slider()['data-re-theme'], 'openai')
    assert.equal(preview()['data-re-runner'], undefined)
    assert.equal(preview()['data-re-theme'], 'openai')
    assert.equal(sizeInput().props.disabled, true)
    assert.equal(preview().style, undefined)
    assert.equal(storage.get('dsh-reasoning-effort.chibi-thumb'), 'false')
    await choose('auto')
    await act(async () => directory.set({ ...snapshot, current: grok }))
    assert.equal(slider()['data-re-runner'], 'grok')
    assert.equal(slider()['data-re-theme'], 'grok')
    assert.equal(preview()['data-re-runner'], 'grok')
    assert.equal(preview().style['--re-runner-scale'], 2.5)
    assert.equal(tree.root.findAllByProps({ className: 're-effort-speed-canvas' }).length, 2)
    assert.equal(tree.root.findAllByProps({ className: 're-effort-snow-canvas' }).length, 0)

    // DeepSeek models default to standard Big Fat Fish and toggle cleanly to snowy winter via Settings.
    const dsModel = { ...first, model: 'deepseek/deepseek-v4' }
    const unadaptedModel = { ...first, model: 'custom/hy4' }
    await act(async () => directory.set({
      ...snapshot,
      current: dsModel,
      groups: [{ id: first.provider, models: [first, next, grok, dsModel, unadaptedModel].map(({ model }) => ({ id: model, name: model, reasoning: { efforts } })) }],
    }))
    assert.equal(slider()['data-re-runner'], 'deepseek')
    assert.equal(preview()['data-re-runner'], 'deepseek')
    assert.equal(tree.root.findAllByProps({ className: 're-effort-speed-canvas' }).length, 2)
    assert.equal(tree.root.findAllByProps({ className: 're-effort-snow-canvas' }).length, 0)
    assert.equal(tree.root.findAllByProps({ 'data-re-deepseek-default-badge': 'deepseek' }).length, 1)

    await act(async () => {
      tree.root.findByProps({ 'data-re-deepseek-default': 'deepseek-winter' }).props.onClick()
    })
    assert.equal(storage.get('dsh-reasoning-effort.deepseek-default'), 'deepseek-winter')
    assert.equal(slider()['data-re-runner'], 'deepseek-winter')
    assert.equal(preview()['data-re-runner'], 'deepseek-winter')
    assert.equal(tree.root.findAllByProps({ className: 're-effort-snow-canvas' }).length, 2)
    assert.equal(tree.root.findAllByProps({ className: 're-effort-speed-canvas' }).length, 0)
    assert.equal(tree.root.findAllByProps({ 'data-re-deepseek-default-badge': 'deepseek-winter' }).length, 1)

    await act(async () => {
      tree.root.findByProps({ 'data-re-deepseek-default': 'deepseek' }).props.onClick()
    })
    assert.equal(slider()['data-re-runner'], 'deepseek')
    assert.equal(storage.get('dsh-reasoning-effort.deepseek-default'), 'deepseek')

    // Unadapted models (e.g. hy4) always fall back to deepseek-winter with snow overlay regardless of standard DeepSeek default.
    await act(async () => directory.set({
      ...snapshot,
      current: unadaptedModel,
      groups: [{ id: first.provider, models: [first, next, grok, dsModel, unadaptedModel].map(({ model }) => ({ id: model, name: model, reasoning: { efforts } })) }],
    }))
    assert.equal(slider()['data-re-runner'], 'deepseek-winter')
    assert.equal(slider()['data-re-theme'], 'deepseek')
    assert.equal(tree.root.findAllByProps({ className: 're-effort-snow-canvas' }).length, 2)
    assert.equal(tree.root.findAllByProps({ className: 're-effort-speed-canvas' }).length, 0)
  } finally {
    await choose('auto')
    await act(async () => {
      tree.root.findByProps({ 'data-re-deepseek-default': 'deepseek' }).props.onClick()
    })
    await act(async () => { sizeInput().props.onChange({ currentTarget: { value: '100' } }) })
    await act(async () => { tree.unmount() })
    storage.delete('dsh-reasoning-effort.chibi-thumb')
    storage.delete('dsh-reasoning-effort.runner-size')
    storage.delete('dsh-reasoning-effort.deepseek-default')
  }
})


test('native model options remain usable with or without a native effort row', async () => {
  for (const hasEffort of [true, false]) {
    let toggles = 0
    const options = React.createElement('button', { type: 'button', role: 'switch', onClick: () => { toggles++ } }, 'Enable agent teamwork')
    const extraPane = React.createElement('aside', { 'data-native-pane': '' })
    const Native = () => React.createElement('div', { 'aria-label': 'menu.aria', 'data-model-menu': '' },
      React.createElement(React.Fragment, null,
        React.createElement('button', { role: 'menuitem' }, 'menu.model'),
        hasEffort && React.createElement('button', { role: 'menuitem' }, 'menu.effort'),
        options),
      false,
      false,
      ...(!hasEffort ? [extraPane] : []))
    const Wrapped = nativeAdapter.wrapNativeSelector(Native, () => 'Effort panel')
    const props = { t, locked: false, directory: store({}), select: async () => undefined }
    let tree
    await act(async () => { tree = TestRenderer.create(React.createElement(Wrapped, props)) })
    const toggle = () => tree.root.findByProps({ role: 'switch' })
    assert.equal(toggle().children[0], 'Enable agent teamwork')
    assert.equal(tree.root.findAllByProps({ 'data-native-pane': '' }).length, hasEffort ? 0 : 1)
    await act(async () => { toggle().props.onClick() })
    assert.equal(toggles, 1)
    await act(async () => { tree.root.findByProps({ 'data-re-effort-entry': '' }).props.onClick() })
    const pane = tree.root.findByProps({ className: 're-native-pane' })
    assert.deepEqual(pane.children, ['Effort panel'])
    let host = pane.parent
    while (host !== null && host.props['data-model-menu'] === undefined) host = host.parent
    assert.ok(host, 'pane must stay inside the [data-model-menu] subtree')
    await act(async () => { pane.props.onKeyDown({ key: 'Escape', preventDefault() {}, stopPropagation() {} }) })
    assert.equal(toggle().children[0], 'Enable agent teamwork')
    await act(async () => { tree.unmount() })
  }
})


test('portal traversal retains the original target and key while replacing menu children', () => {
  const target = { nodeType: 1 }
  const portal = { $$typeof: Symbol.for('react.portal'), key: 'native-menu', containerInfo: target, implementation: null,
    children: React.createElement('div', { 'aria-label': 'native' }, 'original') }
  const result = nativeAdapter.mapNativeTree(portal, element => element.props['aria-label'] === 'native'
    ? React.cloneElement(element, {}, 'plugin') : element)
  assert.equal(result.containerInfo, target)
  assert.equal(result.key, portal.key)
  assert.equal(result.$$typeof, portal.$$typeof)
  assert.equal(result.children.props.children, 'plugin')
  assert.equal(portal.children.props.children, 'original')
})


test('embedded pane with levels never flashes tutorial while diagnosis is pending', async () => {
  let finish
  const adapt = client.makeAdaptationService({ call: () => new Promise(resolve => { finish = resolve }) })
  const directory = store({ current: { provider: 'custom', model: 'custom-model', reasoningEffort: 'low' },
    groups: [{ id: 'custom', models: [{ id: 'custom-model', reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] } }] }],
    failures: [], pending: null, status: 'ready', error: null })
  const props = { available: true, locked: false, directory, controller: { store: directory, load: async () => {} }, load: () => {}, select: async () => true, adapt, agentTutorial: () => '', t }
  let tree
  await act(async () => { tree = TestRenderer.create(React.createElement(client.NativeEffortPanel, props)) })
  assert.equal(tree.root.findAllByProps({ className: 're-settings-guide' }).length, 0)
  assert.equal(tree.root.findAllByProps({ type: 'range' }).length, 1)
  await act(async () => { finish({ ok: true, value: { ...answer(['low', 'high']), userDeclared: true, needsGuide: false } }) })
  assert.equal(tree.root.findAllByType('details').length, 0)
  assert.equal(tree.root.findAllByProps({ className: 're-settings-guide' }).length, 0)
  await act(async () => { tree.unmount() })
})


test('embedded pane waits for diagnosis before showing the tutorial', async () => {
  const requests = []
  const adapt = client.makeAdaptationService({ call: () => new Promise(resolve => requests.push(resolve)) })
  const directory = store({ current: { provider: 'custom', model: 'custom-model' },
    groups: [], failures: [], pending: null, status: 'ready', error: null })
  const props = { available: true, locked: false, directory, controller: { store: directory, load: async () => {} }, load: () => {}, select: async () => true, adapt, agentTutorial: () => '', t }
  let tree
  await act(async () => { tree = TestRenderer.create(React.createElement(client.NativeEffortPanel, props)) })
  const guides = () => tree.root.findAllByProps({ className: 're-settings-guide' }).length
  assert.equal(guides(), 0)
  await act(async () => { requests[0]({ ok: true, value: answer([]) }) })
  assert.equal(guides(), 0)
  await act(async () => { adapt.invalidate() })
  assert.equal(guides(), 0)
  await act(async () => { requests[1]({ ok: true, value: { ...answer([]), needsGuide: true, reason: 'missing' } }) })
  assert.equal(guides(), 1)
  await act(async () => { tree.unmount() })
})


test('single named provider default stays the only choice', async () => {
  const current = { provider: 'custom', model: 'group' }
  const initial = { current, groups: [{ id: current.provider, models: [{ id: current.model, reasoning: { defaultEffort: 'high', efforts: [{ id: 'high', name: 'High' }] } }] }],
    failures: [], pending: null, status: 'ready', error: null }
  const directory = store(initial)
  const selections = []
  const props = { available: true, locked: false, directory, controller: {}, load: () => {}, adapt: null, agentTutorial: () => '', t,
    select: async target => { selections.push(target); directory.set({ ...initial, current: target }); return true } }
  let tree
  await act(async () => { tree = TestRenderer.create(React.createElement(client.NativeEffortPanel, props)) })
  const option = name => tree.root.findAllByType('button').find(button => button.findAll(node => node.children.includes(name)).length > 0)
  assert.equal(tree.root.findAllByProps({ className: 're-effort-unavailable' }).length, 0)
  assert.equal(tree.root.findAllByProps({ className: 're-settings-guide' }).length, 0)
  assert.equal(tree.root.findAllByProps({ type: 'range' }).length, 0)
  assert.equal(option('model.defaultEffort'), undefined)
  assert.equal(option('High').props['aria-pressed'], true)
  await act(async () => { option('High').props.onClick() })
  assert.deepEqual(selections, [])
  await act(async () => { tree.unmount() })
})

test('embedded pane takes the host menu width instead of a fixed one', () => {
  const baseCss = client.CSS.split(/@media/u)[0]
  const rule = selector => {
    const start = baseCss.indexOf(`${selector} {`)
    assert.notEqual(start, -1, `missing ${selector}`)
    const end = baseCss.indexOf('}', start)
    return baseCss.slice(start, end)
  }
  const pane = rule('.re-native-pane')
  // The pane keeps the plugin design width but must be allowed to shrink to
  // the host's content box (DSH 0.2.3 pins its model menu to 240px).
  assert.match(pane, /width: 312px;/u)
  assert.match(pane, /max-width: 100%;/u)
  assert.match(pane, /box-sizing: border-box;/u)
  const effort = rule('.re-native-effort')
  assert.match(effort, /width: 100%;/u)
  assert.doesNotMatch(effort, /max-width:|min-width:|box-sizing:/u)
  // DSH pins root/detail menus to 240px; the pane must lift that pin while it
  // is mounted so the menu can follow the 312px design width like the native
  // effort pane does. The host .menu keeps its own 420px/viewport max-width.
  const menu = rule('[data-model-menu]:has(.re-native-pane)')
  assert.match(menu, /width: fit-content;/u)
  assert.doesNotMatch(menu, /max-width:/u)
})
