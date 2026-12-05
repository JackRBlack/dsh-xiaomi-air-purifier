/**
 * Browser half: a right-sidebar tab with live values, a PM2.5 chart, and the
 * three control actions (power, mode, fan level).
 *
 * The Host half exposes POST /xiaomi-air-purifier/{state,history,control} behind
 * the same browser-session fence as /api; this file only talks to that route.
 */
window.__ModuleLoader__.load({
  id: 'dsh-xiaomi-air-purifier',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const NS = 'dsh-xiaomi-air-purifier'
    const KIND = 'xiaomi-air-purifier'
    const RANGES = [6, 24, 72]

    const COPY = {
      zh: {
        tabTitle: '空气净化器',
        guideDesc: '实时状态、PM2.5 曲线与开关/模式/档位',
        title: '空气净化器',
        refresh: '刷新',
        updatedAt: '更新于',
        staleAt: '缓存于',
        loading: '读取中…',
        staleNotice: '设备响应超时，显示最近一次采样',
        offline: '设备离线',
        retry: '重试',
        powerOn: '开机',
        powerOff: '关机',
        power: '电源',
        mode: '模式',
        modeAuto: '自动',
        modeSleep: '睡眠',
        modeFavorite: '最爱',
        level: '档位',
        rpm: '转速',
        temp: '温度',
        humidity: '湿度',
        filter: '滤芯',
        pm25: 'PM2.5',
        aqiGood: '优 ≤9',
        aqiModerate: '良 ≤35.4',
        aqiSensitive: '敏感 ≤55.4',
        aqiUnhealthy: '不健康 ≤125.4',
        aqiVeryUnhealthy: '非常不健康 ≤225.4',
        aqiHazardous: '危险 >225.4',
        auto: '自动控制',
        autoOn: '已启用',
        autoOff: '未启用',
        autoTarget: '目标',
        deadband: '死区',
        autoHint: '开启后只在「最爱」模式动作；切到其他模式会自动退出',
        autoEnableHint: '开启时自动切到「最爱」模式',
        autoSaved: '自动控制设置已保存',
        record: '自动记录',
        recordOn: '记录中',
        recordOff: '已关闭',
        every: '每',
        minutes: '分钟',
        actualLevel: '实际档位',
        cruise: '巡航',
        setLevel: '设定档',
        lastRecord: '上次记录',
        samples: '本机样本',
        noHistory: '历史采样还很少。到「插件配置」把 sampleMinutes 设为 10，或让助手记录几次采样。',
        onTime: '开机时长',
        min: '最低',
        avg: '平均',
        max: '最高',
        range: '范围',
        hours: '小时',
        levelHint: '切到「最爱」模式后才能调档',
        busy: '执行中…',
        applied: '已下发',
        error: '操作失败',
      },
      en: {
        tabTitle: 'Air purifier',
        guideDesc: 'Live values, PM2.5 chart, power/mode/fan controls',
        title: 'Air purifier',
        refresh: 'Refresh',
        updatedAt: 'Updated',
        staleAt: 'Cached',
        loading: 'Reading…',
        staleNotice: 'Device timed out; showing the last sample',
        offline: 'Device offline',
        retry: 'Retry',
        powerOn: 'Turn on',
        powerOff: 'Turn off',
        power: 'Power',
        mode: 'Mode',
        modeAuto: 'Auto',
        modeSleep: 'Sleep',
        modeFavorite: 'Favorite',
        level: 'Fan level',
        rpm: 'RPM',
        temp: 'Temperature',
        humidity: 'Humidity',
        filter: 'Filter',
        pm25: 'PM2.5',
        aqiGood: 'Good ≤9',
        aqiModerate: 'Moderate ≤35.4',
        aqiSensitive: 'Sensitive ≤55.4',
        aqiUnhealthy: 'Unhealthy ≤125.4',
        aqiVeryUnhealthy: 'Very unhealthy ≤225.4',
        aqiHazardous: 'Hazardous >225.4',
        auto: 'Auto control',
        autoOn: 'enabled',
        autoOff: 'disabled',
        autoTarget: 'target',
        deadband: 'deadband',
        autoHint: 'It only acts in Favorite mode; switching away disables it',
        autoEnableHint: 'Turning it on switches the purifier to Favorite',
        autoSaved: 'Automatic-control settings saved',
        record: 'Auto record',
        recordOn: 'recording',
        recordOff: 'off',
        every: 'every',
        minutes: 'min',
        actualLevel: 'Actual level',
        cruise: 'cruise',
        setLevel: 'Set level',
        lastRecord: 'Last record',
        samples: 'local samples',
        noHistory: 'Few samples so far. Set sampleMinutes to 10 in the plugin config, or ask the agent to record a few.',
        onTime: 'On time',
        min: 'Min',
        avg: 'Avg',
        max: 'Max',
        range: 'Range',
        hours: 'h',
        levelHint: 'Switch to Favorite before changing the fan level',
        busy: 'Working…',
        applied: 'Applied',
        error: 'Action failed',
      },
    }

    const color = {
      text: 'var(--dsw-alias-label-primary, #1f2328)',
      secondary: 'var(--dsw-alias-label-secondary, #59636e)',
      tertiary: 'var(--dsw-alias-label-tertiary, #818b98)',
      line: 'var(--dsw-alias-border-l1, rgba(127,127,127,.18))',
      lineStrong: 'var(--dsw-alias-border-l2, rgba(127,127,127,.3))',
      card: 'var(--dsw-alias-bg-layer-1, rgba(127,127,127,.06))',
      card2: 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,.1))',
      hover: 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.14))',
      brand: 'var(--dsw-alias-brand-primary, #4d6bfe)',
      onBrand: 'var(--dsw-alias-label-primary-foreground, #fff)',
      success: 'var(--dsw-alias-state-success-primary, #1a7f37)',
      successSoft: 'var(--dsw-alias-state-success-tertiary, rgba(26,127,55,.12))',
      warn: 'var(--dsw-alias-state-warn-primary, #9a6700)',
      error: 'var(--dsw-alias-state-error-primary, #cf222e)',
    }

    // US EPA 24h PM2.5 breakpoints, used for per-segment line coloring.
    const AQI_LEVELS = [
      { limit: 9, color: '#2ecc71', key: 'aqiGood' },
      { limit: 35.4, color: '#f1c40f', key: 'aqiModerate' },
      { limit: 55.4, color: '#e67e22', key: 'aqiSensitive' },
      { limit: 125.4, color: '#e74c3c', key: 'aqiUnhealthy' },
      { limit: 225.4, color: '#8e44ad', key: 'aqiVeryUnhealthy' },
      { limit: Infinity, color: '#7e0023', key: 'aqiHazardous' },
    ]
    function aqiColor(value) {
      for (const level of AQI_LEVELS) if (value <= level.limit) return level.color
      return AQI_LEVELS[AQI_LEVELS.length - 1].color
    }
    const AQI_LEGEND = AQI_LEVELS

    const S = {
      root: {
        display: 'flex', flexDirection: 'column', gap: '10px', height: '100%',
        boxSizing: 'border-box', overflowY: 'auto', padding: '12px',
        color: color.text, fontSize: '12px', lineHeight: 1.45,
      },
      row: { display: 'flex', alignItems: 'center', gap: '8px' },
      between: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' },
      card: {
        background: color.card, border: `1px solid ${color.line}`,
        borderRadius: '10px', padding: '10px 12px',
      },
      label: { color: color.secondary, fontSize: '11px' },
      value: { fontSize: '14px', fontWeight: 600 },
      big: { fontSize: '34px', fontWeight: 700, lineHeight: 1.05, letterSpacing: '-0.5px' },
      unit: { fontSize: '11px', color: color.tertiary, marginLeft: '3px' },
      button: {
        appearance: 'none', font: 'inherit', color: 'inherit', cursor: 'pointer',
        background: color.card2, border: `1px solid ${color.lineStrong}`,
        borderRadius: '8px', padding: '4px 9px', minHeight: '26px',
      },
      active: { background: color.brand, borderColor: color.brand, color: color.onBrand },
      disabled: { opacity: 0.45, cursor: 'not-allowed' },
      pill: {
        display: 'inline-flex', alignItems: 'center', gap: '4px',
        color: color.secondary, fontSize: '11px',
      },
      dot: { width: '6px', height: '6px', borderRadius: '50%', background: color.success },
      error: { color: color.error, fontSize: '11px', whiteSpace: 'pre-wrap' },
      hint: { color: color.tertiary, fontSize: '11px' },
      chart: { width: '100%', height: 'auto', display: 'block', overflow: 'visible' },
      switch: {
        position: 'relative', width: '36px', height: '20px', flex: '0 0 auto',
        borderRadius: '10px', border: 0, padding: 0, cursor: 'pointer',
        transition: 'background .15s ease',
      },
      knob: {
        position: 'absolute', top: '2px', width: '16px', height: '16px',
        borderRadius: '50%', background: '#fff', transition: 'left .15s ease',
        boxShadow: '0 1px 2px rgba(0,0,0,.25)',
      },
      seg: { display: 'inline-flex', borderRadius: '8px', overflow: 'hidden', border: `1px solid ${color.lineStrong}` },
      segButton: {
        appearance: 'none', font: 'inherit', color: 'inherit', cursor: 'pointer',
        border: 0, background: 'transparent', padding: '4px 9px', minHeight: '26px',
      },
      segActive: { background: color.brand, color: color.onBrand },
    }

    async function call(endpoint, body) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 10000)
      try {
        const response = await fetch(`xiaomi-air-purifier/${endpoint}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body ?? {}),
          cache: 'no-store',
          credentials: 'same-origin',
          signal: controller.signal,
        })
        let payload
        try {
          payload = await response.json()
        } catch {
          throw new Error(`HTTP ${response.status}`)
        }
        if (!payload || payload.ok !== true) {
          throw new Error(payload?.error?.message || `HTTP ${response.status}`)
        }
        return payload.value
      } catch (error) {
        if (error?.name === 'AbortError') throw new Error(`${endpoint} timed out`)
        throw error
      } finally {
        clearTimeout(timer)
      }
    }

    function pmColor(value) {
      if (typeof value !== 'number') return color.tertiary
      if (value <= 35) return color.success
      if (value <= 75) return color.warn
      return color.error
    }

    function fmt(value, suffix = '') {
      return value === null || value === undefined || value === '' ? '—' : `${value}${suffix}`
    }

    function modeLabel(t, mode) {
      return mode === 0 ? t('modeAuto') : mode === 1 ? t('modeSleep') : mode === 2 ? t('modeFavorite') : fmt(mode)
    }

    // In Favorite the level property is the actual setpoint. In Auto/Sleep the
    // firmware chooses its own level, so estimate it from rpm; the auto cruise
    // zone (~420 rpm) sits below level 1.
    function actualLevelText(t, state) {
      if (!state) return '—'
      if (state.mode === 2 && typeof state.level === 'number') return String(state.level)
      if (state.mode === 1) return t('modeSleep')
      if (typeof state.rpm === 'number' && Number.isFinite(state.rpm)) {
        const estimate = Math.min(14, Math.max(0, Math.round((state.rpm - 420) / 100)))
        return estimate > 0 ? `~${estimate}` : t('cruise')
      }
      return '—'
    }

    function Stat({ t, label, value, suffix }) {
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 } },
        h('span', { style: S.label }, label),
        h('span', { style: S.value }, fmt(value, suffix)),
      )
    }

    function PmChart({ t, samples, range, onRange }) {
      const boxRef = useRef(null)
      const [width, setWidth] = useState(320)
      // The plot grows with the pane, while the axis type stays at a fixed
      // pixel size (viewBox width equals the measured CSS width).
      const height = Math.max(140, Math.min(220, Math.round(width * 0.42)))
      const pad = { left: 30, right: 8, top: 8, bottom: 18 }

      useEffect(() => {
        const element = boxRef.current
        if (!element) return undefined
        const measure = () => {
          const next = element.clientWidth || element.getBoundingClientRect().width
          if (next > 0) setWidth(Math.max(240, Math.round(next)))
        }
        measure()
        if (typeof ResizeObserver !== 'undefined') {
          const observer = new ResizeObserver(measure)
          observer.observe(element)
          return () => observer.disconnect()
        }
        window.addEventListener('resize', measure)
        return () => window.removeEventListener('resize', measure)
      }, [])

      const now = Date.now()
      const start = now - range * 3600 * 1000
      const points = (samples || [])
        .filter((sample) => typeof sample.pm25 === 'number' && Number.isFinite(Date.parse(sample.ts)))
        .map((sample) => ({ ...sample, at: Date.parse(sample.ts) }))
        .filter((sample) => sample.at >= start)
        .sort((a, b) => a.at - b.at)

      const values = points.map((point) => point.pm25)
      const maxValue = Math.max(35, ...values)
      const yMax = Math.max(40, Math.ceil(maxValue / 10) * 10)
      const plotW = width - pad.left - pad.right
      const plotH = height - pad.top - pad.bottom
      const x = (at) => pad.left + ((at - start) / Math.max(1, now - start)) * plotW
      const y = (value) => pad.top + (1 - value / yMax) * plotH

      const spans = []
      for (let index = 0; index < points.length; index += 1) {
        if (points[index].power !== 1) continue
        const left = x(points[index].at)
        const next = points[index + 1]
        const right = next ? x(next.at) : Math.min(width - pad.right, left + 4)
        spans.push({ left, right: Math.max(left + 1, right), key: `${points[index].ts}-${index}` })
      }

      const grids = [0, Math.round(yMax / 3), Math.round((yMax * 2) / 3), yMax]
      return h('div', { ref: boxRef, style: { display: 'flex', flexDirection: 'column', gap: '6px' } },
        h('div', { style: S.between },
          h('div', { style: S.row },
            h('span', { style: { fontWeight: 600 } }, t('pm25')),
            h('span', { style: S.hint }, `${range}${t('hours')}`),
          ),
          h('div', { style: S.seg }, RANGES.map((hours) => h('button', {
            key: hours,
            type: 'button',
            style: { ...S.segButton, ...(hours === range ? S.segActive : {}) },
            onClick: () => onRange(hours),
          }, `${hours}${t('hours')}`))),
        ),
        h('svg', { viewBox: `0 0 ${width} ${height}`, width: '100%', height, style: { ...S.chart, height: `${height}px` }, role: 'img', 'aria-label': t('pm25') },
          spans.map((span) => h('rect', {
            key: span.key, x: span.left, y: pad.top, width: Math.max(0, span.right - span.left),
            height: plotH, fill: color.successSoft,
          })),
          grids.map((value, gridIndex) => h('g', { key: `g${gridIndex}` },
            h('line', {
              x1: pad.left, x2: width - pad.right, y1: y(value), y2: y(value),
              stroke: color.line, strokeWidth: 1, strokeDasharray: value === 0 ? '0' : '2 3',
            }),
            h('text', {
              x: pad.left - 4, y: y(value) + 3, textAnchor: 'end',
              fontSize: 9, fill: color.tertiary,
            }, String(value)),
          )),
          [9, 35.4].map((limit) => h('g', { key: `aqi-${limit}` },
            h('line', {
              x1: pad.left, x2: width - pad.right, y1: y(limit), y2: y(limit),
              stroke: aqiColor(limit), strokeWidth: 1, strokeDasharray: '3 3', opacity: 0.55,
            }),
            h('text', {
              x: width - pad.right - 2, y: y(limit) - 2, textAnchor: 'end',
              fontSize: 9, fill: aqiColor(limit),
            }, String(limit)),
          )),
          points.slice(1).map((point, index) => {
            const previous = points[index]
            return h('line', {
              key: `seg-${index}`,
              x1: x(previous.at), y1: y(previous.pm25),
              x2: x(point.at), y2: y(point.pm25),
              stroke: aqiColor((previous.pm25 + point.pm25) / 2),
              strokeWidth: 2, strokeLinecap: 'round',
            })
          }),
          points.length === 1 ? h('circle', {
            cx: x(points[0].at), cy: y(points[0].pm25), r: 3, fill: aqiColor(points[0].pm25),
          }) : null,
          h('text', { x: pad.left, y: height - 4, fontSize: 9, fill: color.tertiary }, new Date(start).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })),
          h('text', { x: width - pad.right, y: height - 4, fontSize: 9, fill: color.tertiary, textAnchor: 'end' }, new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })),
        ),
        h('div', {
          style: {
            display: 'flex', flexWrap: 'wrap', justifyContent: 'center',
            alignItems: 'center', columnGap: '10px', rowGap: '4px',
            marginTop: '4px', textAlign: 'center',
          },
        },
          AQI_LEGEND.map((level) => h('span', {
            key: level.key,
            style: { display: 'inline-flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' },
          },
            h('span', { style: { width: '7px', height: '7px', borderRadius: '50%', background: level.color } }),
            h('span', { style: { ...S.hint, fontSize: '9px' } }, t(level.key)),
          )),
        ),
        points.length === 0 ? h('div', { style: S.hint }, t('noHistory')) : null,
      )
    }

    // Recorder controls sit at the bottom of the chart card so the chart keeps
    // a single title row.
    function RecorderRow({ t, record, busy, onToggle, onMinutes }) {
      const minutes = Math.max(5, Math.round((record?.minutes ?? 10) / 5) * 5)
      return h('div', {
        style: {
          ...S.between, marginTop: '8px', paddingTop: '6px',
          borderTop: `1px solid ${color.line}`,
        },
      },
        h('div', { style: S.row },
          h('span', { style: { fontWeight: 600 } }, t('record')),
          h('span', { style: S.hint },
            record?.enabled ? `${t('every')} ${minutes} ${t('minutes')}` : t('recordOff')),
        ),
        h('div', { style: S.row },
          h('button', {
            type: 'button',
            'data-testid': 'record-minutes-down',
            style: { ...S.button, ...((busy || minutes <= 5) ? S.disabled : {}) },
            disabled: Boolean(busy) || minutes <= 5,
            onClick: () => onMinutes(Math.max(5, minutes - 5)),
          }, '−'),
          h('span', { style: { minWidth: '30px', textAlign: 'center', fontWeight: 600 } },
            `${minutes}${t('minutes')}`),
          h('button', {
            type: 'button',
            'data-testid': 'record-minutes-up',
            style: { ...S.button, ...((busy || minutes >= 1440) ? S.disabled : {}) },
            disabled: Boolean(busy) || minutes >= 1440,
            onClick: () => onMinutes(Math.min(1440, minutes + 5)),
          }, '+'),
          h('button', {
            type: 'button',
            role: 'switch',
            'aria-checked': record?.enabled === true,
            'aria-label': t('record'),
            'data-testid': 'record-switch',
            disabled: Boolean(busy),
            onClick: onToggle,
            style: {
              ...S.switch,
              marginLeft: '4px',
              background: record?.enabled ? color.brand : color.card2,
              opacity: busy ? 0.5 : 1,
            },
          }, h('span', { style: { ...S.knob, left: record?.enabled ? '18px' : '2px' } })),
        ),
      )
    }

    function Panel({ t }) {
      const [snapshot, setSnapshot] = useState(null)
      const [history, setHistory] = useState(null)
      const [range, setRange] = useState(24)
      const [error, setError] = useState(null)
      const [loading, setLoading] = useState(true)
      const [busy, setBusy] = useState(null)
      const [notice, setNotice] = useState(null)
      const mounted = useRef(true)
      const lastCount = useRef(null)
      const rootRef = useRef(null)
      const visibleRef = useRef(true)

      useEffect(() => {
        mounted.current = true
        return () => { mounted.current = false }
      }, [])

      const readState = useCallback(async () => {
        try {
          const value = await call('state')
          if (!mounted.current) return
          setSnapshot(value)
          setError(value.stale ? t('staleNotice') : null)
        } catch (caught) {
          if (mounted.current) setError(String(caught.message || caught))
        } finally {
          if (mounted.current) setLoading(false)
        }
      }, [])

      const readHistory = useCallback(async (hours) => {
        try {
          const value = await call('history', { hours })
          if (mounted.current) setHistory(value)
        } catch (caught) {
          if (mounted.current) setError(String(caught.message || caught))
        }
      }, [])

      useEffect(() => { readState(); readHistory(range) }, [readState, readHistory, range])

      // Collapsing the sidebar, switching to another right-sidebar tab, or
      // hiding the pane leaves the component mounted in some layouts. Use the
      // pane's intersection to stop polling when it is not actually visible.
      useEffect(() => {
        const element = rootRef.current
        if (!element || typeof IntersectionObserver === 'undefined') return undefined
        let last = true
        const observer = new IntersectionObserver((entries) => {
          const next = entries.some((entry) => entry.isIntersecting)
          if (next && !last) {
            readState()
            readHistory(range)
          }
          last = next
          visibleRef.current = next
        }, { threshold: 0.01 })
        observer.observe(element)
        return () => observer.disconnect()
      }, [readState, readHistory, range])

      useEffect(() => {
        const stateTimer = setInterval(() => {
          if (document.visibilityState === 'visible' && visibleRef.current) readState()
        }, 10000)
        const historyTimer = setInterval(() => {
          if (document.visibilityState === 'visible' && visibleRef.current) readHistory(range)
        }, 60000)
        return () => { clearInterval(stateTimer); clearInterval(historyTimer) }
      }, [readState, readHistory, range])

      // The Host records samples on its own timer; when the state poll reports a
      // new sample count, refresh the curve immediately instead of waiting for
      // the one-minute history poll (or a manual click).
      const sampleCount = snapshot?.sampleCount
      useEffect(() => {
        if (typeof sampleCount !== 'number') return
        if (lastCount.current === null) {
          lastCount.current = sampleCount
          return
        }
        if (lastCount.current !== sampleCount) {
          lastCount.current = sampleCount
          readHistory(range)
        }
      }, [sampleCount, range, readHistory])

      const act = async (body, label) => {
        setBusy(label)
        setNotice(null)
        setError(null)
        try {
          const value = await call('control', body)
          if (!mounted.current) return
          setSnapshot((current) => (current ? { ...current, state: value.state } : current))
          setNotice(`${t('applied')}: ${value.applied}`)
          readHistory(range)
        } catch (caught) {
          if (mounted.current) setError(`${t('error')}: ${caught.message || caught}`)
        } finally {
          if (mounted.current) setBusy(null)
        }
      }

      const actAuto = async (body, label) => {
        setBusy(label)
        setNotice(null)
        setError(null)
        try {
          const value = await call('auto', body)
          if (!mounted.current) return
          setSnapshot((current) => (current ? { ...current, auto: value.config } : current))
          setNotice(`${t('applied')}: ${t('autoSaved')}`)
        } catch (caught) {
          if (mounted.current) setError(`${t('error')}: ${caught.message || caught}`)
        } finally {
          if (mounted.current) setBusy(null)
        }
      }

      // Turning automatic control on also switches to Favorite, the only mode
      // in which the controller is allowed to move the fan level. Then one
      // immediate tick gives the user feedback instead of waiting ten minutes.
      const toggleAuto = async () => {
        const turningOn = !auto.enabled
        setBusy('auto')
        setNotice(null)
        setError(null)
        try {
          if (turningOn && state?.mode !== 2) {
            const control = await call('control', { mode: 'favorite' })
            setSnapshot((current) => (current ? { ...current, state: control.state } : current))
          }
          const value = await call('auto', turningOn ? { enabled: true, tick: true } : { enabled: false })
          if (!mounted.current) return
          setSnapshot((current) => (current ? { ...current, auto: value.config } : current))
          setNotice(`${t('applied')}: ${turningOn ? t('autoOn') : t('autoOff')}`)
          readState()
          readHistory(range)
        } catch (caught) {
          if (mounted.current) setError(`${t('error')}: ${caught.message || caught}`)
        } finally {
          if (mounted.current) setBusy(null)
        }
      }

      const actRecord = async (body) => {
        setBusy('record')
        setNotice(null)
        setError(null)
        try {
          const value = await call('record', body)
          if (!mounted.current) return
          setSnapshot((current) => (current ? { ...current, recorder: value } : current))
          setNotice(`${t('applied')}: ${value.enabled ? t('recordOn') : t('recordOff')}`)
          if (body.enabled === true) {
            const fresh = await call('history', { hours: range, record: true })
            if (mounted.current) setHistory(fresh)
            readState()
          } else {
            readHistory(range)
          }
        } catch (caught) {
          if (mounted.current) setError(`${t('error')}: ${caught.message || caught}`)
        } finally {
          if (mounted.current) setBusy(null)
        }
      }

      const state = snapshot?.state
      const auto = snapshot?.auto
      const record = snapshot?.recorder
      const pm25 = state?.pm25
      const power = state?.power
      const level = state?.level
      const isFavorite = state?.mode === 2
      const updatedAt = state?.ts ?? snapshot?.lastSample?.ts ?? null
      const updatedLabel = updatedAt
        ? new Date(updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
        : '—'
      const updatedTitle = updatedAt ? new Date(updatedAt).toLocaleString() : ''
      const updatedPrefix = snapshot?.stale ? t('staleAt') : t('updatedAt')

      return h('div', { ref: rootRef, style: S.root, 'data-testid': 'purifier-panel' },
        h('div', { style: S.between },
          h('div', { style: { display: 'flex', flexDirection: 'column', gap: '1px', minWidth: 0 } },
            h('div', { style: S.row },
              h('span', { style: { ...S.dot, background: power === 1 ? color.success : color.tertiary } }),
              h('span', { style: { fontWeight: 600, fontSize: '13px' } }, t('title')),
              state ? h('span', { style: S.hint }, state.modeName ? modeLabel(t, state.mode) : '') : null,
            ),
            h('span', { style: S.hint, title: updatedTitle }, `${updatedPrefix} ${updatedLabel}`),
          ),
          h('div', { style: S.row },
            notice ? h('span', { style: { ...S.hint, color: color.success } }, notice) : null,
            h('button', { type: 'button', style: S.button, onClick: () => { readState(); readHistory(range) } }, t('refresh')),
          ),
        ),

        error ? h('div', { style: { ...S.error, ...S.card } }, error) : null,

        loading && !state ? h('div', { style: { ...S.card, ...S.hint } }, t('loading')) : null,

        state
          ? h('div', { style: { ...S.card, display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between' } },
            h('div', null,
              h('div', { style: S.label }, t('pm25')),
              h('div', { style: { color: pmColor(pm25) } },
                h('span', { style: S.big }, fmt(pm25)),
                h('span', { style: S.unit }, 'µg/m³'),
              ),
            ),
            h('div', { style: { display: 'flex', gap: '14px', paddingBottom: '4px' } },
              h(Stat, { t, label: t('temp'), value: state.temperature, suffix: '°C' }),
              h(Stat, { t, label: t('humidity'), value: state.humidity, suffix: '%' }),
            ),
          )
          : null,

        state
          ? h('div', { style: { ...S.card, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 12px' } },
            h(Stat, { t, label: t('mode'), value: modeLabel(t, state.mode) }),
            h(Stat, { t, label: t('actualLevel'), value: actualLevelText(t, state) }),
            h(Stat, { t, label: t('rpm'), value: state.rpm }),
            h(Stat, { t, label: t('filter'), value: state.filter, suffix: '%' }),
          )
          : null,

        state
          ? h('div', { style: S.card },
            h('div', { style: S.between },
              h('span', { style: S.label }, t('power')),
              h('button', {
                type: 'button',
                'data-testid': 'power',
                style: { ...S.button, ...(busy ? S.disabled : {}) },
                disabled: Boolean(busy),
                onClick: () => act({ power: power === 1 ? 'off' : 'on' }, 'power'),
              }, power === 1 ? t('powerOff') : t('powerOn')),
            ),
            h('div', { style: { ...S.between, marginTop: '8px' } },
              h('span', { style: S.label }, t('mode')),
              h('div', { style: S.seg },
                [0, 1, 2].map((mode) => h('button', {
                  key: mode,
                  type: 'button',
                  'data-testid': `mode-${mode}`,
                  disabled: Boolean(busy),
                  style: { ...S.segButton, ...(state.mode === mode ? S.segActive : {}), ...(busy ? S.disabled : {}) },
                  onClick: () => act({ mode: ['auto', 'sleep', 'favorite'][mode] }, 'mode'),
                }, modeLabel(t, mode))),
              ),
            ),
            h('div', { style: { ...S.between, marginTop: '8px' } },
              h('span', { style: S.label }, t('setLevel')),
              h('div', { style: S.row },
                h('button', {
                  type: 'button',
                  'data-testid': 'level-down',
                  style: { ...S.button, ...((!isFavorite || busy || level <= 1) ? S.disabled : {}) },
                  disabled: !isFavorite || Boolean(busy) || !(level > 1),
                  onClick: () => act({ level: level - 1 }, 'level'),
                }, '−'),
                h('span', { style: { minWidth: '20px', textAlign: 'center', fontWeight: 600 } }, fmt(level)),
                h('button', {
                  type: 'button',
                  'data-testid': 'level-up',
                  style: { ...S.button, ...((!isFavorite || busy || level >= 14) ? S.disabled : {}) },
                  disabled: !isFavorite || Boolean(busy) || !(level < 14),
                  onClick: () => act({ level: level + 1 }, 'level'),
                }, '+'),
              ),
            ),
            !isFavorite ? h('div', { style: { ...S.hint, marginTop: '6px' } }, t('levelHint')) : null,
            busy ? h('div', { style: { ...S.hint, marginTop: '6px' } }, t('busy')) : null,
          )
          : null,

        auto
          ? h('div', { style: S.card },
            h('div', { style: S.between },
              h('div', null,
                h('div', { style: S.label }, t('auto')),
                h('div', { style: { fontWeight: 600 } }, auto.enabled ? t('autoOn') : t('autoOff')),
              ),
              h('button', {
                type: 'button',
                role: 'switch',
                'aria-checked': auto.enabled,
                'aria-label': t('auto'),
                'data-testid': 'auto-switch',
                disabled: Boolean(busy),
                onClick: () => toggleAuto(),
                style: {
                  ...S.switch,
                  background: auto.enabled ? color.brand : color.card2,
                  opacity: busy ? 0.5 : 1,
                },
              }, h('span', { style: { ...S.knob, left: auto.enabled ? '18px' : '2px' } })),
            ),
            auto.enabled ? h(React.Fragment, null,
              h('div', { style: { ...S.between, marginTop: '8px' } },
                h('span', { style: S.label }, t('autoTarget')),
              h('div', { style: S.row },
                h('button', {
                  type: 'button',
                  'data-testid': 'auto-target-down',
                  style: { ...S.button, ...((busy || auto.target <= 1) ? S.disabled : {}) },
                  disabled: Boolean(busy) || auto.target <= 1,
                  onClick: () => actAuto({ target: auto.target - 1 }, 'auto'),
                }, '−'),
                h('span', { style: { minWidth: '22px', textAlign: 'center', fontWeight: 600 } }, auto.target),
                h('button', {
                  type: 'button',
                  'data-testid': 'auto-target-up',
                  style: { ...S.button, ...((busy || auto.target >= 300) ? S.disabled : {}) },
                  disabled: Boolean(busy) || auto.target >= 300,
                  onClick: () => actAuto({ target: auto.target + 1 }, 'auto'),
                }, '+'),
              ),
            ),
            h('div', { style: { ...S.between, marginTop: '6px' } },
              h('span', { style: S.label }, t('deadband')),
              h('div', { style: S.row },
                h('button', {
                  type: 'button',
                  'data-testid': 'auto-deadband-down',
                  style: { ...S.button, ...((busy || auto.deadband <= 1) ? S.disabled : {}) },
                  disabled: Boolean(busy) || auto.deadband <= 1,
                  onClick: () => actAuto({ deadband: auto.deadband - 1 }, 'auto'),
                }, '−'),
                h('span', { style: { minWidth: '22px', textAlign: 'center', fontWeight: 600 } }, auto.deadband),
                h('button', {
                  type: 'button',
                  'data-testid': 'auto-deadband-up',
                  style: { ...S.button, ...((busy || auto.deadband >= 30) ? S.disabled : {}) },
                  disabled: Boolean(busy) || auto.deadband >= 30,
                  onClick: () => actAuto({ deadband: auto.deadband + 1 }, 'auto'),
                }, '+'),
              ),
            ),
            ) : null,
            auto.enabled && state && state.mode !== 2
              ? h('div', { style: { ...S.hint, marginTop: '6px' } }, t('autoHint'))
              : null,
            !auto.enabled
              ? h('div', { style: { ...S.hint, marginTop: '6px' } }, t('autoEnableHint'))
              : null,
          )
          : null,

        h('div', { style: S.card },
          h(PmChart, { t, samples: history?.samples || [], range, onRange: setRange }),
          h('div', { style: { ...S.row, flexWrap: 'wrap', marginTop: '6px' } },
            h(Stat, { t, label: t('min'), value: history?.stats?.pm25?.min }),
            h(Stat, { t, label: t('avg'), value: history?.stats?.pm25?.avg }),
            h(Stat, { t, label: t('max'), value: history?.stats?.pm25?.max }),
            h(Stat, { t, label: t('onTime'), value: history?.stats?.onMinutes, suffix: 'min' }),
          ),
          h('div', { style: { ...S.hint, marginTop: '4px' } },
            `${t('samples')}: ${fmt(snapshot?.sampleCount)}`
            + ` · ${t('lastRecord')}: ${snapshot?.lastSample?.ts ? new Date(snapshot.lastSample.ts).toLocaleTimeString() : '—'}`,
          ),
          h(RecorderRow, {
            t,
            record,
            busy,
            onToggle: () => actRecord({ enabled: !(record?.enabled === true) }),
            onMinutes: (minutes) => actRecord({ minutes }),
          }),
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        let translate = (key) => COPY.zh[key] ?? COPY.en[key] ?? key
        try {
          ctx.locale.register(NS, COPY)
          translate = ctx.locale.bind(NS)
        } catch {
          // No locale service: Chinese strings stay in place.
        }
        const t = (key) => translate(key)

        ctx.inject(['sidebarRightTabs', 'sidebarRight'], (tabCtx) => {
          if (!tabCtx.slots) return
          tabCtx.effect(() => tabCtx.sidebarRightTabs.register({
            id: NS,
            kind: KIND,
            title: () => t('tabTitle'),
            guide: [{
              id: 'panel',
              order: 30,
              title: () => t('tabTitle'),
              description: () => t('guideDesc'),
            }],
          }), 'xiaomi-air-purifier: tab type')

          tabCtx.effect(() => tabCtx.slots.inject('sidebar.right.pane.tab', () =>
            tabCtx.slots.register({ name: 'sidebar.right.pane.tab', key: NS, locale: NS }, () => h(Panel, { t })),
          ), 'xiaomi-air-purifier: tab body')

          // Open the panel once per browser tab, so the first install shows it
          // without hijacking every reload.
          try {
            if (!sessionStorage.getItem('dsh.xiaomi-air-purifier.opened')) {
              let tries = 0
              const timer = setInterval(() => {
                tries += 1
                try {
                  tabCtx.sidebarRight.openTab(KIND)
                  sessionStorage.setItem('dsh.xiaomi-air-purifier.opened', '1')
                  clearInterval(timer)
                } catch {
                  if (tries >= 12) clearInterval(timer)
                }
              }, 500)
              tabCtx.effect(() => () => clearInterval(timer))
            }
          } catch {
            // Storage or navigation unavailable: the guide card still works.
          }
        })
      },
    }
  },
})
