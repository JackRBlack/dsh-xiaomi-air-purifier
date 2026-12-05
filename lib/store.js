/**
 * Plugin-owned local state: a JSONL sample log and small JSON documents.
 * Everything lives under $DSH_HOME/air-purifier (falls back to ~/.dsh).
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export const SAMPLE_FILE = 'samples.jsonl'
export const AUTO_FILE = 'auto.json'
export const SETUP_FILE = 'setup.json'

export function dataDir() {
  const home = process.env.DSH_HOME || path.join(os.homedir(), '.dsh')
  return path.join(home, 'air-purifier')
}

function file(name) {
  return path.join(dataDir(), name)
}

async function ensureDir() {
  await fsp.mkdir(dataDir(), { recursive: true, mode: 0o700 })
}

export async function readJson(name, fallback) {
  try {
    const raw = await fsp.readFile(file(name), 'utf8')
    return { ...fallback, ...JSON.parse(raw) }
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return { ...fallback }
    throw error
  }
}

export async function writeJson(name, value) {
  await ensureDir()
  const target = file(name)
  const tmp = `${target}.${process.pid}.tmp`
  await fsp.writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  await fsp.rename(tmp, target)
}

export async function appendSample(sample) {
  await ensureDir()
  await fsp.appendFile(file(SAMPLE_FILE), `${JSON.stringify(sample)}\n`, { mode: 0o600 })
}

/** Read every stored sample. The caller bounds the range after parsing. */
export async function readAllSamples() {
  let raw
  try {
    raw = await fsp.readFile(file(SAMPLE_FILE), 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  const rows = []
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line)
      if (row && typeof row.ts === 'string') rows.push(row)
    } catch {
      // A truncated tail line from a crash is ignored; newer samples still read.
    }
  }
  rows.sort((a, b) => a.ts.localeCompare(b.ts))
  return rows
}

export function withinHours(rows, hours, now = Date.now()) {
  const cutoff = now - hours * 3600 * 1000
  return rows.filter((row) => {
    const ts = Date.parse(row.ts)
    return Number.isFinite(ts) && ts >= cutoff
  })
}

function round(value, digits = 0) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null
  const p = 10 ** digits
  return Math.round(value * p) / p
}

export function summarize(rows) {
  const values = (key) => rows.map((r) => r[key]).filter((v) => typeof v === 'number' && Number.isFinite(v))
  const pm = values('pm25')
  const temps = values('temperature')
  const hums = values('humidity')
  const levels = values('level')
  const avg = (list) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null)

  // On-time is estimated from adjacent samples; gaps longer than three
  // medians (offline, app closed) never count as running time.
  const gaps = []
  for (let i = 1; i < rows.length; i += 1) {
    const gap = (Date.parse(rows[i].ts) - Date.parse(rows[i - 1].ts)) / 60000
    if (Number.isFinite(gap) && gap > 0) gaps.push(gap)
  }
  gaps.sort((a, b) => a - b)
  const median = gaps.length ? gaps[Math.floor(gaps.length / 2)] : 0
  const limit = median > 0 ? median * 3 : Number.POSITIVE_INFINITY
  let onMinutes = 0
  for (let i = 1; i < rows.length; i += 1) {
    const gap = (Date.parse(rows[i].ts) - Date.parse(rows[i - 1].ts)) / 60000
    if (gap > 0 && gap <= limit && rows[i - 1].power === 1 && rows[i].power === 1) onMinutes += gap
  }

  return {
    count: rows.length,
    first: rows[0]?.ts ?? null,
    last: rows.at(-1)?.ts ?? null,
    onMinutes: round(onMinutes),
    poweredRatio: rows.length ? round(rows.filter((r) => r.power === 1).length / rows.length, 3) : null,
    pm25: { min: pm.length ? Math.min(...pm) : null, max: pm.length ? Math.max(...pm) : null, avg: round(avg(pm), 1) },
    temperature: {
      min: temps.length ? Math.min(...temps) : null,
      max: temps.length ? Math.max(...temps) : null,
      avg: round(avg(temps), 1),
    },
    humidity: { min: hums.length ? Math.min(...hums) : null, max: hums.length ? Math.max(...hums) : null, avg: round(avg(hums), 1) },
    level: { min: levels.length ? Math.min(...levels) : null, max: levels.length ? Math.max(...levels) : null, avg: round(avg(levels), 1) },
  }
}

/** Bucket by wall-clock minutes; averages numeric fields and keeps power share. */
export function aggregate(rows, bucketMinutes) {
  if (!bucketMinutes || bucketMinutes <= 0) return rows.map((row) => ({ ...row }))
  const size = bucketMinutes * 60000
  const buckets = new Map()
  for (const row of rows) {
    const ts = Date.parse(row.ts)
    const start = new Date(Math.floor(ts / size) * size).toISOString()
    let bucket = buckets.get(start)
    if (!bucket) {
      bucket = { ts: start, n: 0, power: 0, pm25: 0, temperature: 0, humidity: 0, level: 0, rpm: 0, filter: 0 }
      buckets.set(start, bucket)
    }
    bucket.n += 1
    bucket.power += row.power === 1 ? 1 : 0
    for (const key of ['pm25', 'temperature', 'humidity', 'level', 'rpm', 'filter']) {
      if (typeof row[key] === 'number' && Number.isFinite(row[key])) bucket[key] += row[key]
    }
  }
  return [...buckets.values()].map((b) => ({
    ts: b.ts,
    n: b.n,
    power: b.power / b.n >= 0.5 ? 1 : 0,
    pm25: round(b.pm25 / b.n, 1),
    temperature: round(b.temperature / b.n, 1),
    humidity: round(b.humidity / b.n, 1),
    level: round(b.level / b.n, 1),
    rpm: round(b.rpm / b.n),
    filter: round(b.filter / b.n, 1),
  }))
}

/** Last recorded sample before `ts`, used for the slope term. */
export function previousSample(rows, ts) {
  let previous = null
  for (const row of rows) {
    if (row.ts >= ts) break
    previous = row
  }
  return previous
}

export { fs }
