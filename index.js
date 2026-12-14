/**
 * DSH plugin: local Xiaomi air purifier (miIO / MIoT).
 *
 * Tools:
 *   air_purifier_setup    store the token and host, verify the device
 *   air_purifier_status   live snapshot
 *   air_purifier_control  power / mode / fan level
 *   air_purifier_history  recorded timeline and statistics
 *   air_purifier_auto     feedback controller (get / set / tick / disable)
 *
 * No cloud account is involved: everything goes over the local UDP protocol.
 */
import { MiioDevice, MiioError } from './lib/miio.js'
import { AUTO_DEFAULTS, MODE_NAMES, MODE_VALUES, decide, noteOutcome } from './lib/auto.js'
import {
  aggregate,
  appendSample,
  previousSample,
  readAllSamples,
  readJson,
  summarize,
  withinHours,
  writeJson,
} from './lib/store.js'

export const name = 'xiaomi-air-purifier'
export const inject = ['tools', 'credentials', 'timer']

const DEFAULT_TOKEN_REF = 'XIAOMI_AIRPURIFIER_TOKEN'
const SN = (description) => ({ type: 'string', description })
const NN = (description) => ({ type: 'number', description })
const IN = (description) => ({ type: 'integer', description })
const NULLABLE_NUMBER = { oneOf: [{ type: 'number' }, { type: 'null' }] }
const NULLABLE_INTEGER = { oneOf: [{ type: 'integer' }, { type: 'null' }] }

const READ_FIELDS = [
  { key: 'power', siid: 2, piid: 1 },
  { key: 'fault', siid: 2, piid: 2 },
  { key: 'mode', siid: 2, piid: 4 },
  { key: 'childLock', siid: 2, piid: 6 },
  { key: 'humidity', siid: 3, piid: 1 },
  { key: 'pm25', siid: 3, piid: 4 },
  { key: 'temperature', siid: 3, piid: 7 },
  { key: 'filter', siid: 4, piid: 1 },
  { key: 'rpm', siid: 8, piid: 1 },
  { key: 'level', siid: 11, piid: 1 },
]

const STATE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ts: SN('Sample time (ISO 8601).'),
    power: NULLABLE_INTEGER,
    mode: NULLABLE_INTEGER,
    modeName: { oneOf: [{ type: 'string' }, { type: 'null' }] },
    pm25: NULLABLE_NUMBER,
    temperature: NULLABLE_NUMBER,
    humidity: NULLABLE_NUMBER,
    rpm: NULLABLE_INTEGER,
    level: NULLABLE_INTEGER,
    filter: NULLABLE_NUMBER,
    fault: NULLABLE_INTEGER,
    childLock: NULLABLE_INTEGER,
    errors: { type: 'array', items: { type: 'string' } },
  },
  required: ['ts', 'errors'],
}

const HISTORY_ROW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ts: SN('Bucket or sample time (ISO 8601).'),
    n: IN('Samples folded into this row.'),
    power: NULLABLE_INTEGER,
    pm25: NULLABLE_NUMBER,
    temperature: NULLABLE_NUMBER,
    humidity: NULLABLE_NUMBER,
    level: NULLABLE_NUMBER,
    rpm: NULLABLE_NUMBER,
    filter: NULLABLE_NUMBER,
    mode: NULLABLE_INTEGER,
    error: { oneOf: [{ type: 'string' }, { type: 'null' }] },
  },
  required: ['ts'],
}

const AUTO_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    enabled: { type: 'boolean' },
    target: { type: 'number' },
    deadband: { type: 'number' },
    nightStart: { type: 'string' },
    nightEnd: { type: 'string' },
    nightMaxLevel: { type: 'integer' },
    maxLevel: { type: 'integer' },
    sampleMinutes: { type: 'number' },
    consecutiveHi: { type: 'integer' },
    consecutiveLo: { type: 'integer' },
    stableTicks: { type: 'integer' },
    lastLevelCmd: NULLABLE_INTEGER,
    lastAction: { type: 'string' },
    lastReason: { type: 'string' },
    lastTs: { oneOf: [{ type: 'string' }, { type: 'null' }] },
    exitReason: { oneOf: [{ type: 'string' }, { type: 'null' }] },
    lastLevelWriteAt: { type: 'number' },
  },
}

/** Recorder interval is kept on a 5-minute grid, with a 5-minute floor. */
function normalizeRecorderMinutes(value) {
  const number = Number(value)
  if (!Number.isFinite(number)) return 10
  return Math.min(1440, Math.max(5, Math.round(number / 5) * 5))
}

function normalizeConfig(raw) {
  const config = raw && typeof raw === 'object' ? raw : {}
  return {
    host: typeof config.host === 'string' ? config.host.trim() : '',
    port: Number.isInteger(config.port) && config.port > 0 ? config.port : 54321,
    tokenRef: typeof config.tokenRef === 'string' && config.tokenRef ? config.tokenRef : DEFAULT_TOKEN_REF,
    did: Number.isInteger(config.did) && config.did > 0 ? config.did : 0,
    sampleMinutes: Number.isFinite(config.sampleMinutes) && config.sampleMinutes > 0
      ? Math.max(1, Math.min(1440, config.sampleMinutes))
      : 0,
  }
}

function isoNow() {
  return new Date().toISOString()
}

function numOrNull(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  return null
}

function intOrNull(value) {
  const number = numOrNull(value)
  return number === null ? null : Math.round(number)
}

const AUTO_KEYS = Object.keys(AUTO_DEFAULTS)

/** Keep saved controller state inside the declared output shape. */
function publicAuto(value) {
  const out = {}
  for (const key of AUTO_KEYS) out[key] = value[key] === undefined ? AUTO_DEFAULTS[key] : value[key]
  return out
}

function flag(value) {
  return value === true || value === 1 ? 1 : value === false || value === 0 ? 0 : null
}

function formatState(state) {
  if (!state || state.power === null) return 'Purifier state is unavailable.'
  const lines = [
    `Power: ${state.power ? 'on' : 'off'} · Mode: ${state.modeName ?? '?'} · Fan: level ${state.level ?? '?'} (${state.rpm ?? '?'} rpm)`,
    `PM2.5: ${state.pm25 ?? '?'} µg/m³ · Temperature: ${state.temperature ?? '?'} °C · Humidity: ${state.humidity ?? '?'}%`,
    `Filter: ${state.filter ?? '?'}% · Fault: ${state.fault ?? '?'} · Child lock: ${state.childLock ? 'on' : 'off'}`,
    `Read at ${new Date(state.ts).toLocaleString()}`,
  ]
  if (state.errors && state.errors.length) lines.push(`Partial read: ${state.errors.join('; ')}`)
  return lines.join('\n')
}

async function readState(device) {
  const now = isoNow()
  let rows = null
  let errors = []
  let transportError = null
  try {
    rows = await device.getProperties(READ_FIELDS)
    if (!Array.isArray(rows) || rows.length !== READ_FIELDS.length) rows = null
    else if (rows.some((row) => !row || row.code !== 0)) rows = null
  } catch (error) {
    // A timeout is the transport failing, not one unavailable coordinate.
    // Falling back to ten per-property reads here would turn a 4-second loss
    // into a minute-long "Reading…" panel.
    transportError = error
    rows = null
  }
  if (transportError) throw transportError

  const values = {}
  if (rows) {
    READ_FIELDS.forEach((field, index) => { values[field.key] = rows[index].value })
  } else {
    // Degrade to per-property reads; one bad coordinate should not hide the rest.
    let transportFailures = 0
    for (const field of READ_FIELDS) {
      try {
        const result = await device.getProperties([field])
        const item = Array.isArray(result) ? result[0] : null
        if (item && item.code === 0) values[field.key] = item.value
        else errors.push(`${field.key}: code ${item?.code ?? '?'}`)
      } catch (error) {
        transportFailures += 1
        errors.push(`${field.key}: ${error.code || error.name || 'failed'}`)
        if (transportFailures >= 2) break
      }
    }
  }

  if (READ_FIELDS.every((field) => values[field.key] === undefined)) {
    throw new MiioError(`device did not return any readable property (${errors.join('; ') || 'no response'})`, 'NO_DATA')
  }

  const state = {
    ts: now,
    power: flag(values.power),
    mode: intOrNull(values.mode),
    modeName: values.mode === undefined ? null : MODE_NAMES[values.mode] ?? String(values.mode),
    pm25: intOrNull(values.pm25),
    temperature: numOrNull(values.temperature),
    humidity: intOrNull(values.humidity),
    rpm: intOrNull(values.rpm),
    level: intOrNull(values.level),
    filter: intOrNull(values.filter),
    fault: intOrNull(values.fault),
    childLock: flag(values.childLock),
    errors,
  }
  return state
}

function text(value) {
  return [{ type: 'text', text: value }]
}

export async function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)
  let setup = await readJson('setup.json', { host: '', did: 0 })
  let auto = await readJson('auto.json', AUTO_DEFAULTS)
  let recorder = await readJson('record.json', {
    enabled: config.sampleMinutes > 0,
    minutes: config.sampleMinutes > 0 ? config.sampleMinutes : 10,
  })
  recorder.minutes = normalizeRecorderMinutes(recorder.minutes)
  let client = null
  let clientKey = ''
  let sampling = false

  const logger = ctx.logger ?? console

  function host() {
    return config.host || setup.host || ''
  }

  async function token() {
    const resolved = await ctx.credentials.resolve(config.tokenRef)
    if (!resolved || !resolved.value) {
      throw new Error(
        `No device token is stored under ${config.tokenRef}. Run air_purifier_setup with the 32-character token.`,
      )
    }
    return resolved.value
  }

  async function device() {
    const ip = host()
    if (!ip) throw new Error('No purifier host is configured. Run air_purifier_setup with the device LAN address.')
    const did = config.did || setup.did || 0
    const key = `${ip}:${config.port}:${config.tokenRef}:${did}`
    if (client && clientKey === key) return client
    if (client) client.close()
    const value = await token()
    client = new MiioDevice({ host: ip, port: config.port, token: value, did })
    clientKey = key
    return client
  }

  async function readLive() {
    const dev = await device()
    let timer = null
    try {
      // A hard deadline above the protocol's own retries: if the cached client
      // is wedged, drop it instead of letting every later panel/timer request
      // queue behind one stuck read.
      return await Promise.race([
        readState(dev),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Object.assign(new Error('device read exceeded 5s'), { code: 'TIMEOUT' })), 5000)
        }),
      ])
    } catch (error) {
      if (error && error.code === 'TIMEOUT') {
        try { dev.close() } catch {}
        if (client === dev) {
          client = null
          clientKey = ''
        }
      }
      throw error
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  async function record(sample) {
    const row = {
      ts: sample.ts,
      power: sample.power,
      mode: sample.mode,
      pm25: sample.pm25,
      temperature: sample.temperature,
      humidity: sample.humidity,
      rpm: sample.rpm,
      level: sample.level,
      filter: sample.filter,
      fault: sample.fault,
      childLock: sample.childLock,
    }
    if (sample.errors && sample.errors.length) row.error = sample.errors.join('; ')
    await appendSample(row)
    return row
  }

  async function autoTick(sample, { apply: applyLevel }) {
    const rows = await readAllSamples()
    const previous = previousSample(rows, sample.ts)
    const dt = previous ? (Date.parse(sample.ts) - Date.parse(previous.ts)) / 60000 : null
    const decision = decide(sample, auto, previous, dt)
    noteOutcome(decision.action, sample, previous, auto)

    let applied = false
    if (applyLevel && decision.level !== null && ['raise', 'lower', 'clamp'].includes(decision.action)) {
      if (Date.now() - (auto.lastLevelWriteAt || 0) < 15000) {
        decision.reason += ' (skipped: last level write was under 15 seconds ago)'
      } else {
        try {
          const dev = await device()
          await dev.setProperty(11, 1, decision.level)
          auto.lastLevelWriteAt = Date.now()
          auto.lastLevelCmd = decision.level
          applied = true
        } catch (error) {
          if (error.code === -4005) decision.reason += ' (device busy; retry in 20-30 seconds)'
          else decision.reason += ` (write failed: ${error.message})`
        }
      }
    }

    if (decision.action === 'exit') {
      auto.enabled = false
      auto.exitReason = decision.reason
    }
    auto.lastAction = decision.action
    auto.lastReason = decision.reason
    auto.lastTs = sample.ts
    await writeJson('auto.json', auto)
    return { decision, applied }
  }

  async function sampleOnce() {
    if (sampling) return null
    sampling = true
    try {
      const sample = await readLive()
      await record(sample)
      return sample
    } finally {
      sampling = false
    }
  }

  /** One-minute watchdog; records when the last sample is older than the configured interval. */
  function startRecorderWatchdog() {
    ctx.interval(async () => {
      if (!recorder.enabled || sampling) return
      try {
        const rows = await readAllSamples()
        const last = rows.at(-1)
        const minutes = normalizeRecorderMinutes(recorder.minutes)
        const age = last ? Date.now() - Date.parse(last.ts) : Number.POSITIVE_INFINITY
        if (Number.isFinite(age) && age < minutes * 60 * 1000 - 5000) return
        await sampleOnce()
      } catch (error) {
        logger.warn?.(`[xiaomi-air-purifier] recording failed: ${error.message}`)
      }
    }, 60 * 1000)
  }

  /** Shared by the tool and the right-sidebar panel. */
  async function controlAction(args) {
    const provided = ['power', 'mode', 'level'].filter((key) => args?.[key] !== undefined)
    if (provided.length !== 1) throw new Error('Provide exactly one of power, mode, or level.')

    const dev = await device()
    const before = await readState(dev)
    let applied = ''

    if (args.power !== undefined) {
      if (!['on', 'off'].includes(args.power)) throw new Error('power must be "on" or "off".')
      await dev.setProperty(2, 1, args.power === 'on')
      applied = `Power set to ${args.power}`
    } else if (args.mode !== undefined) {
      if (args.mode === 'manual') {
        throw new Error('Mode value 3 (manual) is not verified on this model; automatic, sleep and favorite are supported.')
      }
      const mode = MODE_VALUES[args.mode]
      if (mode === undefined) throw new Error('mode must be one of auto, sleep, favorite.')
      await dev.setProperty(2, 4, mode)
      applied = `Mode set to ${args.mode}`
    } else {
      if (!Number.isInteger(args.level) || args.level < 1 || args.level > 14) {
        throw new Error('level must be an integer from 1 to 14.')
      }
      if (before.mode !== 2) {
        throw new Error(
          `Fan level only works in favorite mode; the purifier is in ${before.modeName ?? before.mode}. `
          + 'Set mode to favorite first.',
        )
      }
      if (Date.now() - (auto.lastLevelWriteAt || 0) < 15000) {
        throw new Error('Wait at least 15 seconds between fan-level writes; the device rate-limits rapid changes.')
      }
      await dev.setProperty(11, 1, args.level)
      auto.lastLevelWriteAt = Date.now()
      applied = `Fan level set to ${args.level}`
    }

    // Level and power settle quickly; rpm keeps moving for 15-20 seconds.
    await new Promise((resolve) => setTimeout(resolve, 1200))
    const after = await readState(dev)
    const note = args.level !== undefined
      ? `Re-read level ${after.level ?? '?'} and rpm ${after.rpm ?? '?'}; rpm can take 15-20 seconds to settle.`
      : null
    return { ok: true, applied, state: after, note }
  }

  /** Shared by the tool and the right-sidebar panel. */
  async function historyQuery(args) {
    const hours = Number.isFinite(args?.hours) ? Math.max(1, Math.min(720, args.hours)) : 24
    const limit = Number.isInteger(args?.limit) ? Math.max(10, Math.min(500, args.limit)) : 120
    let note = null

    if (args?.record) {
      const sample = await readLive()
      await record(sample)
      note = `Recorded a fresh sample at ${sample.ts}.`
    }

    const all = withinHours(await readAllSamples(), hours)
    let bucketMinutes = Number.isInteger(args?.bucketMinutes) ? Math.max(0, args.bucketMinutes) : null
    if (bucketMinutes === null) bucketMinutes = all.length > limit ? Math.ceil((hours * 60) / limit) : 0
    let rows = aggregate(all, bucketMinutes)
    if (rows.length > limit) {
      rows = rows.slice(-limit)
      note = `${note ? `${note} ` : ''}Showing the latest ${limit} rows.`
    }
    const projected = rows.map((row) => {
      const out = {
        ts: row.ts,
        power: row.power ?? null,
        pm25: row.pm25 ?? null,
        temperature: row.temperature ?? null,
        humidity: row.humidity ?? null,
        level: row.level ?? null,
        rpm: row.rpm ?? null,
        filter: row.filter ?? null,
        mode: row.mode ?? null,
      }
      if (row.n !== undefined) out.n = row.n
      if (row.error !== undefined) out.error = row.error
      return out
    })
    return { samples: projected, stats: summarize(all), bucketMinutes, note }
  }

  async function panelState() {
    const state = await readLive()
    const rows = await readAllSamples()
    return {
      state,
      auto: publicAuto(auto),
      recorder: { enabled: Boolean(recorder.enabled), minutes: normalizeRecorderMinutes(recorder.minutes) },
      sampleCount: rows.length,
      lastSample: rows.at(-1) ?? null,
    }
  }

  /** Validate and persist automatic-control settings (panel and tool share this). */
  async function autoConfigure(args) {
    if (args.enabled !== undefined) auto.enabled = Boolean(args.enabled)
    if (args.target !== undefined) {
      if (!Number.isFinite(args.target) || args.target < 1 || args.target > 300) throw new Error('target must be 1-300.')
      auto.target = Math.round(args.target)
    }
    if (args.deadband !== undefined) {
      if (!Number.isFinite(args.deadband) || args.deadband < 1 || args.deadband > 30) throw new Error('deadband must be 1-30.')
      auto.deadband = Math.round(args.deadband)
    }
    for (const key of ['nightStart', 'nightEnd']) {
      if (args[key] !== undefined) {
        if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(args[key]))) throw new Error(`${key} must be HH:MM.`)
        auto[key] = String(args[key])
      }
    }
    for (const key of ['nightMaxLevel', 'maxLevel']) {
      if (args[key] !== undefined) {
        if (!Number.isInteger(args[key]) || args[key] < 1 || args[key] > 14) throw new Error(`${key} must be 1-14.`)
        auto[key] = args[key]
      }
    }
    await writeJson('auto.json', auto)
    return publicAuto(auto)
  }

  /** Enable/disable the local recorder and persist its interval. */
  async function recorderConfigure(args) {
    if (args.enabled !== undefined) recorder.enabled = Boolean(args.enabled)
    if (args.minutes !== undefined) {
      const minutes = Number(args.minutes)
      if (!Number.isFinite(minutes) || minutes < 1 || minutes > 1440) throw new Error('minutes must be 1-1440.')
      recorder.minutes = normalizeRecorderMinutes(minutes)
    }
    await writeJson('record.json', recorder)
    return { enabled: Boolean(recorder.enabled), minutes: normalizeRecorderMinutes(recorder.minutes) }
  }

  const register = (definition) => ctx.tools.register(definition)

  register({
    name: 'air_purifier_setup',
    description:
      'Store the local token and LAN address for a Xiaomi air purifier, then verify the device. '
      + 'The token is written to the credential store, never to plugin configuration or output; '
      + 'a token passed as an argument also stays in the session log, so prefer the environment '
      + 'variable named by tokenRef.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        host: SN('Device LAN IPv4 address, for example 192.168.1.20. Omit to keep the current address.'),
        token: SN('32-character hexadecimal miIO token. Omit to keep the stored token.'),
        did: IN('Device id. Usually discovered automatically from the handshake; set only when discovery is blocked.'),
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          host: { type: 'string' },
          did: { type: 'integer' },
          model: { type: 'string' },
          firmware: { type: 'string' },
          mac: { type: 'string' },
          rssi: NULLABLE_INTEGER,
        },
        required: ['ok', 'host', 'did', 'model', 'firmware', 'mac'],
      },
      render: (_args, value) => text(
        `Configured ${value.model} (firmware ${value.firmware}) at ${value.host}, device id ${value.did}.`
        + ` Wi-Fi RSSI ${value.rssi ?? 'unknown'}.`,
      ),
    },
    async execute(args) {
      if (typeof args?.token === 'string' && args.token) {
        const clean = args.token.trim()
        if (!/^[0-9a-fA-F]{32}$/.test(clean)) throw new Error('The token must be exactly 32 hexadecimal characters.')
        await ctx.credentials.set(config.tokenRef, clean)
      }
      if (typeof args?.host === 'string' && args.host.trim()) {
        setup = { ...setup, host: args.host.trim() }
        await writeJson('setup.json', setup)
      }
      if (Number.isInteger(args?.did) && args.did > 0) {
        setup = { ...setup, did: args.did }
        await writeJson('setup.json', setup)
      }

      const dev = await device()
      const info = await dev.info()
      const ap = info?.ap ?? {}
      const result = {
        ok: true,
        host: host(),
        did: dev.did,
        model: String(info?.model ?? 'unknown'),
        firmware: String(info?.fw_ver ?? 'unknown'),
        mac: String(info?.mac ?? 'unknown'),
        rssi: intOrNull(ap.rssi),
      }
      return result
    },
  })

  register({
    name: 'air_purifier_status',
    description:
      'Read the current state of the Xiaomi air purifier over the local network: power, mode, PM2.5, '
      + 'temperature, humidity, fan level and rpm, filter life, and fault flags.',
    parameters: { type: 'object', additionalProperties: false, properties: {} },
    output: {
      schema: STATE_SCHEMA,
      render: (_args, value) => text(formatState(value)),
    },
    async execute() {
      return readLive()
    },
  })

  register({
    name: 'air_purifier_control',
    description:
      'Control the Xiaomi air purifier. Set exactly one of power, mode, or level. Fan level is only '
      + 'effective in favorite mode; switch to favorite first. The tool never writes unidentified properties.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        power: { type: 'string', enum: ['on', 'off'], description: 'Power the purifier on or off.' },
        mode: {
          type: 'string',
          enum: ['auto', 'sleep', 'favorite'],
          description: 'Operating mode. Use favorite before setting a fan level.',
        },
        level: { type: 'integer', description: 'Fan level 1-14 (favorite mode only).' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ok: { type: 'boolean' },
          applied: { type: 'string' },
          state: STATE_SCHEMA,
          note: { oneOf: [{ type: 'string' }, { type: 'null' }] },
        },
        required: ['ok', 'applied', 'state'],
      },
      render: (_args, value) => text(`${value.applied}.\n${formatState(value.state)}${value.note ? `\n${value.note}` : ''}`),
    },
    async execute(args) {
      return controlAction(args)
    },
  })

  register({
    name: 'air_purifier_probe',
    description:
      'Read-only scan of MIoT property coordinates, for identifying another purifier model\'s mapping. '
      + 'It never writes: unknown coordinates are only read. Known-dangerous coordinates such as 8/5 '
      + '(irreversible filter reset) are also only read here.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        siidFrom: IN('First siid, 1-20. Default 1.'),
        siidTo: IN('Last siid, 1-20. Default 13.'),
        piidFrom: IN('First piid, 1-20. Default 1.'),
        piidTo: IN('Last piid, 1-20. Default 8.'),
        batch: IN('Properties per request, 1-16. Default 8.'),
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          scanned: { type: 'integer' },
          readable: { type: 'integer' },
          items: { type: 'array', items: { type: 'string' } },
        },
        required: ['scanned', 'readable', 'items'],
      },
      render: (_args, value) => text(
        `Scanned ${value.scanned} coordinates, ${value.readable} readable (read-only).\n${value.items.join('\n')}`,
      ),
    },
    async execute(args) {
      const siidFrom = Math.min(20, Math.max(1, Number.isInteger(args?.siidFrom) ? args.siidFrom : 1))
      const siidTo = Math.min(20, Math.max(siidFrom, Number.isInteger(args?.siidTo) ? args.siidTo : 13))
      const piidFrom = Math.min(20, Math.max(1, Number.isInteger(args?.piidFrom) ? args.piidFrom : 1))
      const piidTo = Math.min(20, Math.max(piidFrom, Number.isInteger(args?.piidTo) ? args.piidTo : 8))
      const batch = Math.min(16, Math.max(1, Number.isInteger(args?.batch) ? args.batch : 8))

      const coordinates = []
      for (let siid = siidFrom; siid <= siidTo; siid += 1) {
        for (let piid = piidFrom; piid <= piidTo; piid += 1) coordinates.push({ siid, piid })
      }
      const dev = await device()
      const items = []
      let readable = 0
      for (let offset = 0; offset < coordinates.length; offset += batch) {
        const chunk = coordinates.slice(offset, offset + batch)
        try {
          const result = await dev.getProperties(chunk)
          if (!Array.isArray(result)) continue
          result.forEach((item, index) => {
            if (!item || item.code !== 0) return
            const coordinate = chunk[index] ?? chunk[0]
            readable += 1
            items.push(`${coordinate.siid}/${coordinate.piid}=${String(item.value)}`)
          })
        } catch {
          // A failed chunk is normal for coordinates the model does not expose.
        }
      }
      return { scanned: coordinates.length, readable, items }
    },
  })

  register({
    name: 'air_purifier_history',
    description:
      'Query the locally recorded purifier timeline, or take and store a sample now with record=true. '
      + 'Returns bounded samples plus PM2.5/on-time statistics; older windows are bucketed automatically.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        hours: NN('Look-back window in hours, 1-720. Default 24.'),
        bucketMinutes: IN('Aggregation bucket in minutes. 0 keeps raw samples. Omit for automatic bucketing.'),
        limit: IN('Maximum rows to return, 10-500. Default 120.'),
        record: { type: 'boolean', description: 'Take a fresh sample and append it before querying.' },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          samples: { type: 'array', items: HISTORY_ROW_SCHEMA },
          stats: {
            type: 'object',
            additionalProperties: false,
            properties: {
              count: { type: 'integer' },
              first: { oneOf: [{ type: 'string' }, { type: 'null' }] },
              last: { oneOf: [{ type: 'string' }, { type: 'null' }] },
              onMinutes: NULLABLE_NUMBER,
              poweredRatio: NULLABLE_NUMBER,
              pm25: { type: 'object', additionalProperties: false, properties: { min: NULLABLE_NUMBER, max: NULLABLE_NUMBER, avg: NULLABLE_NUMBER } },
              temperature: { type: 'object', additionalProperties: false, properties: { min: NULLABLE_NUMBER, max: NULLABLE_NUMBER, avg: NULLABLE_NUMBER } },
              humidity: { type: 'object', additionalProperties: false, properties: { min: NULLABLE_NUMBER, max: NULLABLE_NUMBER, avg: NULLABLE_NUMBER } },
              level: { type: 'object', additionalProperties: false, properties: { min: NULLABLE_NUMBER, max: NULLABLE_NUMBER, avg: NULLABLE_NUMBER } },
            },
            required: ['count'],
          },
          bucketMinutes: { type: 'integer' },
          note: { oneOf: [{ type: 'string' }, { type: 'null' }] },
        },
        required: ['samples', 'stats', 'bucketMinutes'],
      },
      render: (_args, value) => {
        const stats = value.stats
        const pm = stats.pm25 ?? {}
        const lines = [
          `${stats.count} sample(s) from ${stats.first ?? '—'} to ${stats.last ?? '—'}`,
          `PM2.5 min ${pm.min ?? '?'} / avg ${pm.avg ?? '?'} / max ${pm.max ?? '?'} µg/m³ · on-time ${stats.onMinutes ?? '?'} min`,
          `Bucket: ${value.bucketMinutes ? `${value.bucketMinutes} min` : 'raw'}`,
        ]
        if (value.note) lines.push(value.note)
        return text(lines.join('\n'))
      },
    },
    async execute(args) {
      return historyQuery(args)
    },
  })

  register({
    name: 'air_purifier_auto',
    description:
      'Read or change the automatic fan-level controller (deadband, target PM2.5, night cap), or run one '
      + 'decision tick. The controller only acts in favorite mode and disables itself when the user switches modes.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['get', 'set', 'tick', 'disable'], description: 'Operation to perform.' },
        enabled: { type: 'boolean', description: 'Enable or disable automatic control.' },
        target: NN('Target PM2.5 in µg/m³.'),
        deadband: NN('Deadband around the target, 1-30.'),
        nightStart: SN('Night window start, HH:MM. Supports crossing midnight.'),
        nightEnd: SN('Night window end, HH:MM.'),
        nightMaxLevel: IN('Fan-level cap during the night window, 1-14.'),
        maxLevel: IN('Fan-level cap during the day, 1-14.'),
        apply: { type: 'boolean', description: 'For action=tick, actually write the decided level. Default false.' },
      },
      required: ['action'],
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string' },
          config: AUTO_SCHEMA,
          decision: {
            oneOf: [
              {
                type: 'object',
                additionalProperties: false,
                properties: {
                  action: { type: 'string' },
                  level: NULLABLE_INTEGER,
                  reason: { type: 'string' },
                  applied: { type: 'boolean' },
                },
                required: ['action', 'reason'],
              },
              { type: 'null' },
            ],
          },
          sample: { oneOf: [STATE_SCHEMA, { type: 'null' }] },
          note: { oneOf: [{ type: 'string' }, { type: 'null' }] },
        },
        required: ['action', 'config'],
      },
      render: (_args, value) => {
        const cfg = value.config
        const lines = [
          `Auto control: ${cfg.enabled ? 'enabled' : 'disabled'} · target ${cfg.target} µg/m³ ± ${cfg.deadband}`,
          `Nights ${cfg.nightStart}-${cfg.nightEnd} cap ${cfg.nightMaxLevel}; day cap ${cfg.maxLevel}`,
          `Last: ${cfg.lastAction || '—'} — ${cfg.lastReason || 'no tick yet'}`,
        ]
        if (cfg.exitReason) lines.push(`Exit reason: ${cfg.exitReason}`)
        if (value.decision) {
          lines.push(`Decision: ${value.decision.action}${value.decision.level !== null ? ` → level ${value.decision.level}` : ''} — ${value.decision.reason}`)
        }
        if (value.note) lines.push(value.note)
        return text(lines.join('\n'))
      },
    },
    async execute(args) {
      const action = args?.action
      if (!['get', 'set', 'tick', 'disable'].includes(action)) {
        throw new Error('action must be get, set, tick, or disable.')
      }

      if (action === 'get') {
        return { action, config: publicAuto(auto), decision: null, sample: null, note: null }
      }

      if (action === 'disable') {
        auto.enabled = false
        auto.exitReason = 'disabled by user'
        await writeJson('auto.json', auto)
        return { action, config: publicAuto(auto), decision: null, sample: null, note: 'Automatic control disabled.' }
      }

      if (action === 'set') {
        const config = await autoConfigure(args)
        return { action, config, decision: null, sample: null, note: 'Automatic-control settings saved.' }
      }

      // action === 'tick'
      const sample = await readLive()
      const { decision, applied } = await autoTick(sample, { apply: args?.apply === true })
      const note = args?.apply
        ? (applied ? 'Level written to the device.' : 'No level write was needed.')
        : 'Dry run: pass apply=true to write the decided level.'
      return {
        action,
        config: publicAuto(auto),
        decision: { ...decision, applied },
        sample,
        note,
      }
    },
  })

  // Right-sidebar panel data. The browser session fence is the same one /api uses.
  ctx.inject(['webServer', 'connection'], (webCtx) => {
    const server = webCtx.webServer
    const connection = webCtx.connection
    if (!server || typeof server.register !== 'function') return

    const sendJson = (res, status, body) => {
      res.statusCode = status
      res.setHeader('content-type', 'application/json; charset=utf-8')
      res.setHeader('cache-control', 'no-store')
      res.end(JSON.stringify(body))
    }

    const readBody = async (req) => {
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > 64 * 1024) throw new Error('request body is too large')
        chunks.push(chunk)
      }
      if (chunks.length === 0) return {}
      try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        throw new Error('request body is not valid JSON')
      }
    }

    const withDeadline = (promise, ms, message) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(message)), ms)
      promise.then(
        (value) => { clearTimeout(timer); resolve(value) },
        (error) => { clearTimeout(timer); reject(error) },
      )
    })

    const handler = async (req, res, peer) => {
      const pathname = new URL(req.url || '/', 'http://localhost').pathname
      // Public, read-only build marker: lets a diagnostic request tell whether
      // the running Host has loaded the current panel routes.
      if (pathname === '/xiaomi-air-purifier/version' && req.method === 'GET') {
        sendJson(res, 200, { ok: true, value: { version: '0.3.2' } })
        return
      }
      if (req.method !== 'POST') {
        sendJson(res, 405, { ok: false, error: { code: 'METHOD', message: 'POST only' } })
        return
      }
      // Newer DSH (>= 0.2.2-rc.2) admits the route before invoking the handler
      // and passes the admitted Peer as the third argument; re-authenticating
      // inside the handler is no longer allowed. Older releases pass no Peer,
      // so keep the direct admission only as a fallback for those versions.
      if (!peer) {
        if (!connection || typeof connection.admit !== 'function') {
          sendJson(res, 503, { ok: false, error: { code: 'NO_AUTH', message: 'browser authentication is unavailable' } })
          return
        }
        let admission
        try {
          admission = await connection.admit(req)
        } catch {
          sendJson(res, 401, { ok: false, error: { code: 'UNAUTHORIZED', message: 'not signed in' } })
          return
        }
        if (!admission || admission.rejection) {
          const status = Number(admission?.rejection) || 401
          sendJson(res, status, { ok: false, error: { code: 'UNAUTHORIZED', message: 'request was rejected' } })
          return
        }
      }

      try {
        if (pathname === '/xiaomi-air-purifier/state') {
          try {
            const value = await withDeadline(panelState(), 4000, 'device did not respond within 4s')
            sendJson(res, 200, { ok: true, value })
          } catch (error) {
            // Keep the last recorded sample usable instead of leaving the panel
            // on a generic client-side timeout.
            const rows = await readAllSamples().catch(() => [])
            const last = rows.at(-1) ?? null
            const state = last
              ? {
                ...last,
                modeName: MODE_NAMES[last.mode] ?? null,
                errors: last.error ? [last.error] : [],
                stale: true,
              }
              : null
            sendJson(res, 200, {
              ok: true,
              value: {
                state,
                auto: publicAuto(auto),
                recorder: { enabled: Boolean(recorder.enabled), minutes: normalizeRecorderMinutes(recorder.minutes) },
                sampleCount: rows.length,
                lastSample: last,
                stale: true,
                error: String(error.message ?? error),
              },
            })
          }
          return
        }
        if (pathname === '/xiaomi-air-purifier/history') {
          const body = await readBody(req)
          sendJson(res, 200, {
            ok: true,
            value: await historyQuery({ hours: body.hours, bucketMinutes: body.bucketMinutes, limit: 120 }),
          })
          return
        }
        if (pathname === '/xiaomi-air-purifier/control') {
          const body = await readBody(req)
          sendJson(res, 200, { ok: true, value: await controlAction(body) })
          return
        }
        if (pathname === '/xiaomi-air-purifier/auto') {
          const body = await readBody(req)
          const config = await autoConfigure(body)
          let decision = null
          let note = null
          if (body.tick === true) {
            try {
              const sample = await readLive()
              const result = await autoTick(sample, { apply: true })
              decision = { ...result.decision, applied: result.applied }
            } catch (error) {
              // The setting is already saved; report the tick failure beside it
              // instead of pretending the whole save failed.
              note = String(error.message ?? error)
            }
          }
          sendJson(res, 200, { ok: true, value: { config, decision, note } })
          return
        }
        if (pathname === '/xiaomi-air-purifier/record') {
          const body = await readBody(req)
          sendJson(res, 200, { ok: true, value: await recorderConfigure(body) })
          return
        }
        sendJson(res, 404, { ok: false, error: { code: 'NOT_FOUND', message: 'unknown endpoint' } })
      } catch (error) {
        sendJson(res, 400, {
          ok: false,
          error: { code: String(error.code ?? 'FAILED'), message: String(error.message ?? error) },
        })
      }
    }

    // The version marker stays reachable without credentials; every data and
    // control route requires an authenticated Peer (WebServer default).
    const routeAuth = (request) => (
      request && request.url && request.url.pathname === '/xiaomi-air-purifier/version'
        ? 'anonymous'
        : 'required'
    )

    webCtx.effect(
      () => server.register({ kind: 'prefix', path: '/xiaomi-air-purifier', auth: routeAuth, handler }),
      'xiaomi-air-purifier: panel routes',
    )
  })

  // Recording and automatic control are independent clocks: recording keeps
  // the history, while the controller reads the device on its own schedule even
  // when recording is off or set to an hourly interval.
  startRecorderWatchdog()
  ctx.interval(async () => {
    if (!auto.enabled) return
    try {
      const sample = await readLive()
      await autoTick(sample, { apply: true })
    } catch (error) {
      logger.warn?.(`[xiaomi-air-purifier] auto tick failed: ${error.message}`)
    }
  }, Math.max(1, auto.sampleMinutes || 10) * 60 * 1000)

  ctx.effect(() => () => {
    if (client) client.close()
  })
}
