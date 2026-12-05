/**
 * Feedback controller for the purifier's 14 discrete fan levels.
 *
 * Design notes:
 * - No PID: a 14-step actuator and a 10-minute sample interval make D-term
 *   output quantisation noise; the I term saturates when the source is strong.
 * - Deadband + asymmetric steps: raise fast, lower slowly, and never stack a
 *   second "confirm N times" layer on top of the deadband.
 * - Slope prediction: aim at the concentration ten minutes from now, not the
 *   current reading, so the controller approaches the target from below.
 * - Steady-state lock: if two raises do not reduce PM2.5 by 5%, stop spending
 *   noise and filter life.
 * - The controller only drives `level` (siid 11 / piid 1) in favorite mode
 *   (mode 2); any other mode means the user took over and disables it.
 */

export const AUTO_DEFAULTS = {
  enabled: false,
  target: 10,
  deadband: 5,
  nightStart: '00:00',
  nightEnd: '08:00',
  nightMaxLevel: 8,
  maxLevel: 14,
  sampleMinutes: 10,
  // Runtime state
  consecutiveHi: 0,
  consecutiveLo: 0,
  stableTicks: 0,
  lastLevelCmd: null,
  lastAction: '',
  lastReason: '',
  lastTs: null,
  exitReason: null,
  lastLevelWriteAt: 0,
}

export const MODE_NAMES = { 0: 'auto', 1: 'sleep', 2: 'favorite', 3: 'manual' }
export const MODE_VALUES = { auto: 0, sleep: 1, favorite: 2, manual: 3 }

export function inWindow(hhmm, start, end) {
  const parse = (value) => {
    const match = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? ''))
    if (!match) return null
    const h = Number(match[1])
    const m = Number(match[2])
    if (h > 23 || m > 59) return null
    return h * 60 + m
  }
  const current = parse(hhmm)
  const from = parse(start)
  const to = parse(end)
  if (current === null || from === null || to === null) return false
  if (from <= to) return current >= from && current < to
  return current >= from || current < to
}

function stepFor(error) {
  if (error > 0) return Math.max(1, Math.min(5, Math.round(0.6 * error)))
  return -Math.max(1, Math.min(2, Math.round(0.3 * Math.abs(error))))
}

/**
 * Pure-ish decision: mutates only counter fields on `state`, never touches the device.
 * @returns {{action: string, level: number|null, reason: string}}
 */
export function decide(sample, state, previous, dtMinutes, now = new Date()) {
  if (!state.enabled) return { action: 'off', level: null, reason: 'automatic control is disabled' }
  if (sample.power !== 1) return { action: 'off', level: null, reason: 'purifier is off' }
  if (sample.mode !== 2) {
    return { action: 'exit', level: null, reason: `mode is ${MODE_NAMES[sample.mode] ?? sample.mode}, not favorite; the user took over` }
  }
  if (sample.pm25 === null || sample.pm25 === undefined || sample.level === null || sample.level === undefined) {
    return { action: 'hold', level: null, reason: 'reading is incomplete' }
  }

  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
  const night = inWindow(hhmm, state.nightStart, state.nightEnd)
  const cap = night ? state.nightMaxLevel : state.maxLevel

  if (sample.level > cap) {
    state.consecutiveHi = 0
    state.consecutiveLo = 0
    return {
      action: 'clamp',
      level: cap,
      reason: `${night ? 'night ' : ''}level cap ${cap} is below current ${sample.level}`,
    }
  }

  const error = sample.pm25 - state.target
  const deadband = Math.max(1, state.deadband)

  if (Math.abs(error) <= deadband) {
    state.consecutiveHi = 0
    state.consecutiveLo = 0
    state.stableTicks = 0
    return { action: 'hold', level: null, reason: `error ${error >= 0 ? '+' : ''}${error} is inside ±${deadband}` }
  }

  let predicted = null
  if (previous && previous.pm25 !== null && previous.pm25 !== undefined && dtMinutes) {
    const slope = (sample.pm25 - previous.pm25) / Math.max(1, dtMinutes)
    predicted = sample.pm25 + slope * Math.max(1, state.sampleMinutes)
  }

  if (error > deadband) {
    state.consecutiveLo = 0
    state.consecutiveHi += 1
    if (predicted !== null && predicted <= state.target) {
      return { action: 'hold', level: null, reason: `above by ${error} but predicted ${predicted.toFixed(0)} reaches target` }
    }
    if (state.stableTicks >= 2) {
      return { action: 'hold', level: null, reason: `two raises did not lower PM2.5; holding level ${sample.level}` }
    }
    const next = Math.min(sample.level + stepFor(error), cap)
    if (next <= sample.level) return { action: 'hold', level: null, reason: `already at cap ${cap}` }
    return { action: 'raise', level: next, reason: `above target by ${error}, ${sample.level} → ${next}` }
  }

  state.consecutiveHi = 0
  state.consecutiveLo += 1
  if (predicted !== null && predicted > state.target) {
    return { action: 'hold', level: null, reason: `below target but predicted ${predicted.toFixed(0)} rises back` }
  }
  const next = Math.max(sample.level + stepFor(error), 1)
  if (next >= sample.level) return { action: 'hold', level: null, reason: 'already at level 1' }
  return { action: 'lower', level: next, reason: `below target by ${-error}, ${sample.level} → ${next}` }
}

/** Track whether recent raises actually helped. */
export function noteOutcome(action, sample, previous, state) {
  if (action === 'raise' && previous && typeof previous.pm25 === 'number' && typeof sample.pm25 === 'number') {
    if (sample.pm25 >= previous.pm25 * 0.95 && state.lastAction === 'raise') state.stableTicks += 1
    else state.stableTicks = 0
  } else if (action !== 'raise') {
    state.stableTicks = 0
  }
}
