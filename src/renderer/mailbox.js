import {finalizeEvent} from 'nostr-tools/pure'
import {KEPT, LIVE, seal, unseal} from './envelope.js'

const PING_MS = 45_000
const PONG_MS = 15_000
const CONNECT_MS = 30_000 // Tor may have to find a new route first
const OK_MS = 10_000
const COPIES = 2 // a single relay may forget what it has promised to hold
const AGAIN_MS = 15_000
const RETRY_MS = [1000, 3000, 10_000, 30_000, 60_000]

/** One relay. Reconnects by itself, and notices when a connection has silently died, for example after sleep. */
class Relay {
  open = false
  #url
  #box
  #ws = null
  #tries = 0
  #timer = null
  #ping = null
  #pong = null
  #closed = false
  #authEvent = ''
  #again = null

  constructor(url, box) {
    this.#url = url
    this.#box = box
    this.#connect()
  }

  send(message) {
    if (this.#ws?.readyState === WebSocket.OPEN) this.#ws.send(JSON.stringify(message))
  }

  /** Drops the connection and makes a new one right away. */
  reconnect() {
    this.#tries = 0
    this.#lost()
  }

  close() {
    this.#closed = true
    this.#lost()
  }

  #connect() {
    if (this.#closed) return
    let ws
    try {
      ws = new WebSocket(this.#url)
    } catch (err) {
      return console.warn('Relay', this.#url, err)
    }
    this.#ws = ws
    // Also covers a server that never answers the connection attempt.
    this.#pong = setTimeout(() => this.#lost(), CONNECT_MS)
    ws.onopen = () => {
      clearTimeout(this.#pong)
      this.#pong = null
      this.open = true
      this.#subscribe()
      this.#ping = setInterval(() => {
        this.send(['REQ', 'ping', {...this.#box.filter(KEPT), limit: 1}])
        this.#pong ??= setTimeout(() => this.#lost(), PONG_MS)
      }, PING_MS)
      this.#box.opened(this)
    }
    ws.onmessage = e => this.#ws === ws && this.#onMessage(e.data)
    ws.onclose = ws.onerror = () => this.#ws === ws && this.#lost()
  }

  #lost() {
    const ws = this.#ws
    this.#ws = null
    ws?.close()
    clearTimeout(this.#timer)
    clearTimeout(this.#pong)
    clearTimeout(this.#again)
    clearInterval(this.#ping)
    this.#pong = null
    const wasOpen = this.open
    this.open = false
    if (!this.#closed) {
      const wait = RETRY_MS[Math.min(this.#tries++, RETRY_MS.length - 1)]
      this.#timer = setTimeout(() => this.#connect(), wait * (0.7 + Math.random() * 0.6))
    }
    if (wasOpen) this.#box.changed()
  }

  #subscribe() {
    this.send(['REQ', 'mail', this.#box.filter(KEPT), this.#box.filter(LIVE)])
  }

  #onMessage(raw) {
    clearTimeout(this.#pong)
    this.#pong = null
    let type, a, b, c
    try {
      ;[type, a, b, c] = JSON.parse(raw)
    } catch {
      return
    }
    if (type === 'EVENT' && a === 'mail') this.#box.received(b)
    else if (type === 'EOSE' && a === 'mail') this.#tries = 0
    else if (type === 'EOSE' && a === 'ping') this.send(['CLOSE', 'ping'])
    else if (type === 'CLOSED' && a === 'mail') {
      // Without this we would seem to be online there, but never get any mail. After auth-required, the login asks again.
      console.warn('Relay', this.#url, 'stopped delivering:', b)
      clearTimeout(this.#again)
      if (!String(b).startsWith('auth-required')) this.#again = setTimeout(() => this.#subscribe(), AGAIN_MS)
    } else if (type === 'OK') {
      // Some relays only hand out mail once we have proved that the address is ours.
      if (a === this.#authEvent) {
        if (b) {
          this.#subscribe()
          this.#box.opened(this)
        }
      } else {
        if (b !== true) console.warn('Relay', this.#url, 'refused a message:', c)
        this.#box.answered(this, a, b === true)
      }
    } else if (type === 'AUTH' && typeof a === 'string') {
      const event = this.#box.sign({kind: 22242, tags: [['relay', this.#url], ['challenge', a]], content: ''})
      this.#authEvent = event.id
      this.send(['AUTH', event])
    }
  }
}

/**
 * Encrypted messages to and from other people, through several public relays at once.
 *
 * onMessage(from, message, kept) is called once for every message, however many relays deliver it.
 * onStatus(open, total) is called when a relay comes or goes.
 */
export class Mailbox {
  #secret
  #key
  #relays = []
  #seen = new Set()
  #waiting = new Map() // event id → {event, answered}
  #events
  #since
  total = 0

  constructor({secret, key, since = 0, onMessage, onStatus}) {
    this.#secret = secret
    this.#key = key
    this.#since = since
    this.#events = {onMessage, onStatus}
  }

  connect(urls) {
    this.total = urls.length
    this.#relays = urls.map(url => new Relay(url, this))
  }

  reconnect() {
    for (const relay of this.#relays) relay.reconnect()
  }

  close() {
    for (const relay of this.#relays) relay.close()
    this.#relays = []
  }

  get open() {
    return this.#relays.filter(r => r.open).length
  }

  /**
   * Sends {id, type, data, at}. With `days`, the relays hold it for someone who is offline.
   * Resolves to true once a relay has taken it, or two of them if it is to be held.
   */
  send(to, message, {days = 0} = {}) {
    const event = seal(this.#secret, to, message, {kind: days ? KEPT : LIVE, days})
    return new Promise(resolve => {
      const answers = new Map() // relay → did it take the message?
      const copies = () => [...answers.values()].filter(Boolean).length
      const finish = () => {
        clearTimeout(timer)
        this.#waiting.delete(event.id)
        resolve(copies() > 0)
      }
      const timer = setTimeout(finish, OK_MS)
      const answered = (relay, ok) => {
        answers.set(relay, ok)
        const all = this.#relays.every(r => !r.open || answers.has(r))
        if (copies() >= (days ? COPIES : 1) || (all && copies())) finish()
      }
      this.#waiting.set(event.id, {event, answered})
      for (const relay of this.#relays) relay.send(['EVENT', event])
    })
  }

  // ---------- Called by the relays ----------

  filter(kind) {
    return {kinds: [kind], '#p': [this.#key], ...(kind === KEPT && this.#since ? {since: Math.floor(this.#since / 1000)} : {})}
  }

  sign(event) {
    return finalizeEvent({...event, created_at: Math.floor(Date.now() / 1000)}, this.#secret)
  }

  opened(relay) {
    for (const {event} of this.#waiting.values()) relay.send(['EVENT', event])
    this.changed()
  }

  changed() {
    this.#events.onStatus(this.open, this.total)
  }

  answered(relay, id, ok) {
    this.#waiting.get(id)?.answered(relay, ok)
  }

  received(event) {
    if (typeof event?.id !== 'string' || this.#seen.has(event.id)) return
    this.#seen.add(event.id)
    if (this.#seen.size > 5000) this.#seen.delete(this.#seen.values().next().value)
    const mail = unseal(this.#secret, event)
    if (mail) this.#events.onMessage(mail.from, mail.message, event.kind === KEPT)
  }
}
