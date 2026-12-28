const EVERY_MS = 4000 // a call request can get lost, so repeat it while it rings
const GIVE_UP_MS = 45_000
const SILENT_MS = 14_000

/**
 * Rings contacts and reports who rings us. The call itself is an ordinary room; a ring only carries its secret code.
 *
 * Events: 'incoming' (`this.incoming` was set or cleared), 'answered', 'declined' and 'unanswered' ({key}),
 * 'crossed' ({ring}, we rang each other at the same moment and should join theirs).
 */
export class Ringer extends EventTarget {
  incoming = null
  #outgoing = new Map()
  #answers = new Map() // ring id → what we answered
  #people
  #me
  #now

  constructor({people, me, now = Date.now}) {
    super()
    this.#people = people
    this.#me = me
    this.#now = now
    people.addEventListener('signal', ({detail}) => this.#onSignal(detail))
  }

  /** People we are ringing right now. */
  get ringing() {
    return [...this.#outgoing.keys()]
  }

  ring(keys, {code, video, group = null}) {
    for (const key of keys) {
      // Every ring has its own id, so someone can say no, or leave, and be asked into the same call again.
      const ring = {call: crypto.randomUUID(), code, video, group, started: this.#now(), sentAt: this.#now()}
      this.#outgoing.set(key, ring)
      this.#send(key, ring)
    }
  }

  /** Stops ringing. The people we rang see a missed call. */
  cancel(keys = this.ringing) {
    for (const key of keys) {
      const ring = this.#outgoing.get(key)
      if (!ring) continue
      this.#outgoing.delete(key)
      this.#people.signal(key, 'cancel', {call: ring.call})
      // A group's call goes on without them, and they can see that it is there.
      if (!ring.group) this.#people.missed(key, ring.call)
    }
  }

  answer(ok) {
    const ring = this.incoming
    if (!ring) return null
    this.#answers.set(ring.call, ok)
    this.#people.signal(ring.from, 'answer', {call: ring.call, ok})
    this.#setIncoming(null)
    return ring
  }

  /** Run about once a second. */
  tick() {
    const now = this.#now()
    for (const [key, ring] of this.#outgoing) {
      if (now - ring.started >= GIVE_UP_MS) {
        this.cancel([key])
        this.#emit('unanswered', {key})
      } else if (now - ring.sentAt >= EVERY_MS) {
        ring.sentAt = now
        this.#send(key, ring)
      }
    }
    if (this.incoming && now - this.incoming.heardAt >= SILENT_MS) this.#setIncoming(null)
  }

  #send(key, {call, code, video, group}) {
    this.#people.signal(key, 'ring', {call, code, video, ...(group && {g: group})})
  }

  #onSignal({from, type, data}) {
    const call = data?.call
    if (typeof call !== 'string' || call.length > 64) return
    if (type === 'ring') this.#onRing(from, {call, code: String(data.code), video: data.video === true, group: data.g ?? null})
    else if (type === 'cancel') {
      if (this.incoming?.call === call && this.incoming.from === from) this.#setIncoming(null)
    } else if (type === 'answer' && this.#outgoing.get(from)?.call === call) {
      this.#outgoing.delete(from)
      this.#emit(data.ok === true ? 'answered' : 'declined', {key: from})
    }
  }

  #onRing(from, ring) {
    // They keep ringing until they hear our answer, so it may have been lost.
    if (this.#answers.has(ring.call)) return this.#people.signal(from, 'answer', {call: ring.call, ok: this.#answers.get(ring.call)})
    if (this.incoming?.call === ring.call) return void (this.incoming.heardAt = this.#now())
    if (this.incoming) return // one at a time; the other one is still ringing when this one is settled
    if (this.#outgoing.has(from)) {
      // Both programs must pick the same call, so the lowest key wins.
      if (this.#me < from) return
      this.#outgoing.delete(from)
      this.#answers.set(ring.call, true)
      this.#people.signal(from, 'answer', {call: ring.call, ok: true})
      return this.#emit('crossed', {ring: {...ring, from}})
    }
    this.#setIncoming({...ring, from, heardAt: this.#now()})
  }

  #setIncoming(ring) {
    this.incoming = ring
    this.#emit('incoming')
  }

  #emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, {detail}))
  }
}
