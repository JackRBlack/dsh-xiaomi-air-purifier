/**
 * Minimal miIO (Xiaomi local protocol) client.
 *
 * Wire format (see the OpenMiHome protocol notes):
 *   header: magic 0x2131, total length (u16be), unknown (u32be), device id (4 raw bytes),
 *           device stamp (u32be), checksum (16 bytes)
 *   payload: AES-128-CBC with key = md5(token), iv = md5(key + token),
 *            PKCS#7 padded, JSON + trailing NUL.
 *   checksum: md5(header[0..16] + token + ciphertext)
 *
 * The device stamp is a device-owned counter, not wall-clock time. A request
 * must carry the stamp from the last response plus one, otherwise the device
 * silently drops it.
 */
import crypto from 'node:crypto'
import dgram from 'node:dgram'

export const DEFAULT_PORT = 54321
const MAGIC = 0x2131
const HELLO_TIMEOUT = 3000
const REQUEST_TIMEOUT = 3000

export class MiioError extends Error {
  constructor(message, code) {
    super(message)
    this.name = 'MiioError'
    this.code = code
  }
}

export class InvalidTokenError extends MiioError {
  constructor(message = 'invalid token or checksum mismatch') {
    super(message, 'INVALID_TOKEN')
    this.name = 'InvalidTokenError'
  }
}

export function parseToken(token) {
  if (typeof token !== 'string' || !/^[0-9a-fA-F]{32}$/.test(token)) {
    throw new MiioError('token must be 32 hexadecimal characters', 'BAD_TOKEN')
  }
  return Buffer.from(token, 'hex')
}

const md5 = (...parts) => {
  const hash = crypto.createHash('md5')
  for (const part of parts) hash.update(part)
  return hash.digest()
}

function header16(total, did, stamp) {
  const b = Buffer.alloc(16)
  b.writeUInt16BE(MAGIC, 0)
  b.writeUInt16BE(total, 2)
  b.writeUInt32BE(0, 4)
  b.writeUInt32BE(did >>> 0, 8)
  b.writeUInt32BE(stamp >>> 0, 12)
  return b
}

/** Translate a MIoT property error code into a readable failure. */
export function propertyError(item) {
  const code = item && item.code
  const reasons = {
    '-4001': 'device is not ready',
    '-4002': 'property is not writable',
    '-4003': 'property does not exist',
    '-4004': 'property is not readable',
    '-4005': 'device busy (rate limited), retry in 20-30 seconds',
    '-5001': 'device rejected the request',
  }
  return new MiioError(reasons[String(code)] || `device returned code ${code}`, code)
}

export class MiioDevice {
  constructor({ host, token, port = DEFAULT_PORT, did = 0, timeout = REQUEST_TIMEOUT }) {
    if (!host || typeof host !== 'string') throw new MiioError('host is required', 'BAD_HOST')
    this.host = host
    this.port = port
    this.tokenBytes = parseToken(token)
    this.tokenHex = token.toLowerCase()
    this.did = did >>> 0
    this.timeout = timeout
    this.stamp = 0
    this.handshakenAt = 0
    this.nextId = 0
    this.socket = null
    this.pending = null
    this.queue = Promise.resolve()
    this.closed = false
  }

  async _ensureSocket() {
    if (this.socket) return this.socket
    const socket = dgram.createSocket('udp4')
    await new Promise((resolve, reject) => {
      socket.once('error', reject)
      socket.bind(0, () => resolve())
    })
    socket.on('message', (msg) => {
      if (!this.pending) return
      const { resolve, reject, id, raw } = this.pending
      this.pending = null
      try {
        resolve(raw ? msg : this._decode(msg, id))
      } catch (error) {
        reject(error)
      }
    })
    socket.on('error', (error) => {
      if (this.pending) {
        const { reject } = this.pending
        this.pending = null
        reject(error)
      }
    })
    this.socket = socket
    return socket
  }

  _decode(message, expectedId) {
    if (message.length < 32) throw new MiioError('short response', 'SHORT_RESPONSE')
    if (message.readUInt16BE(0) !== MAGIC) throw new MiioError('bad response magic', 'BAD_MAGIC')
    const total = message.readUInt16BE(2)
    if (total < 32 || total > message.length) throw new MiioError('bad response length', 'BAD_LENGTH')
    const body = message.subarray(32, total)
    const want = md5(message.subarray(0, 16), this.tokenBytes, body)
    if (!want.equals(message.subarray(16, 32))) throw new InvalidTokenError()
    this.stamp = message.readUInt32BE(12)
    if (body.length === 0) return null
    const key = md5(this.tokenBytes)
    const iv = md5(key, this.tokenBytes)
    const decipher = crypto.createDecipheriv('aes-128-cbc', key, iv)
    const plain = Buffer.concat([decipher.update(body), decipher.final()])
      .toString('utf8')
      .replace(/\u0000+$/, '')
    let parsed
    try {
      parsed = JSON.parse(plain)
    } catch {
      throw new MiioError('response is not valid JSON', 'BAD_JSON')
    }
    if (expectedId !== undefined && parsed.id !== expectedId) {
      throw new MiioError(`response id mismatch (${parsed.id} != ${expectedId})`, 'BAD_ID')
    }
    return parsed
  }

  async _transmit(packet, id, timeout, raw = false) {
    const socket = await this._ensureSocket()
    if (this.pending) throw new MiioError('concurrent request is not allowed', 'BUSY')
    const waiting = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending = null
        reject(new MiioError('device did not respond (timeout)', 'TIMEOUT'))
      }, timeout)
      this.pending = {
        id,
        raw,
        resolve: (value) => { clearTimeout(timer); resolve(value) },
        reject: (error) => { clearTimeout(timer); reject(error) },
      }
    })
    const sendError = await new Promise((resolve) => {
      socket.send(packet, 0, packet.length, this.port, this.host, (error) => resolve(error))
    })
    if (sendError) {
      const pending = this.pending
      this.pending = null
      if (pending) pending.reject(sendError)
    }
    return waiting
  }

  async handshake() {
    const hello = Buffer.alloc(32)
    hello.writeUInt16BE(MAGIC, 0)
    hello.writeUInt16BE(32, 2)
    hello.writeUInt32BE(0xffffffff, 4)
    hello.writeUInt32BE(0xffffffff, 8)
    hello.writeUInt32BE(0xffffffff, 12)
    Buffer.alloc(16, 0xff).copy(hello, 16)

    let lastError
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await this._transmit(hello, undefined, HELLO_TIMEOUT, true)
        if (!response || response.length < 32) throw new MiioError('empty handshake response', 'BAD_HANDSHAKE')
        if (response.readUInt16BE(0) !== MAGIC) throw new MiioError('bad handshake magic', 'BAD_HANDSHAKE')
        this.did = response.readUInt32BE(8)
        this.stamp = response.readUInt32BE(12)
        this.handshakenAt = Date.now()
        return { did: this.did, stamp: this.stamp }
      } catch (error) {
        lastError = error
      }
    }
    throw lastError
  }

  _buildRequest(method, params) {
    const id = (this.nextId += 1)
    const payload = Buffer.from(JSON.stringify({ id, method, params }) + '\u0000', 'utf8')
    const key = md5(this.tokenBytes)
    const iv = md5(key, this.tokenBytes)
    const cipher = crypto.createCipheriv('aes-128-cbc', key, iv)
    const body = Buffer.concat([cipher.update(payload), cipher.final()])
    const total = 32 + body.length
    const stamp = (this.stamp + 1) >>> 0
    const head = header16(total, this.did, stamp)
    const checksum = md5(head, this.tokenBytes, body)
    return { id, packet: Buffer.concat([head, checksum, body]) }
  }

  /** Send one command and return its `result` array (or the whole payload). */
  async request(method, params = [], { retry = true } = {}) {
    if (this.closed) throw new MiioError('device client is closed', 'CLOSED')
    const run = async () => {
      if (!this.did || Date.now() - this.handshakenAt > 5 * 60 * 1000) {
        await this.handshake()
      }
      const { id, packet } = this._buildRequest(method, params)
      try {
        const response = await this._transmit(packet, id, this.timeout)
        if (!response) throw new MiioError('empty response', 'EMPTY_RESPONSE')
        if (response.error) {
          throw new MiioError(response.error.message || 'device error', response.error.code)
        }
        return response.result
      } catch (error) {
        if (retry && (error.code === 'TIMEOUT' || error.code === 'EMPTY_RESPONSE')) {
          // A lost packet or a stale stamp: re-handshake once and retry with a new id.
          this.did = 0
          await this.handshake()
          return this.request(method, params, { retry: false })
        }
        throw error
      }
    }
    const next = this.queue.then(run, run)
    this.queue = next.catch(() => {})
    return next
  }

  async info() {
    return this.request('miIO.info')
  }

  async getProperties(items) {
    return this.request('get_properties', items.map(({ siid, piid }) => ({ did: this.did, siid, piid })))
  }

  async setProperty(siid, piid, value) {
    const result = await this.request('set_properties', [{ did: this.did, siid, piid, value }])
    if (!Array.isArray(result) || result.length === 0) {
      throw new MiioError('unexpected set_properties response', 'BAD_RESPONSE')
    }
    const item = result[0]
    if (!item || item.code !== 0) throw propertyError(item)
    return item
  }

  close() {
    this.closed = true
    if (this.pending) {
      const { reject } = this.pending
      this.pending = null
      reject(new MiioError('client closed', 'CLOSED'))
    }
    if (this.socket) {
      try { this.socket.close() } catch {}
      this.socket = null
    }
  }
}
