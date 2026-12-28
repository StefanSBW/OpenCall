import {isVideoId, matchSite} from './sites.js'

const HOLD_MAX_MS = 12_000 // the others never wait longer than this for one person's connection
const HOLD_AGAIN_MS = 20_000
const REPEAT_MS = 5000

const cleanText = (raw, max) => String(raw ?? '').replace(/[\u0000-\u001f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, max)

/** What is being watched, as it came from another person's program. Nothing but known video services gets through. */
export const cleanItem = raw => {
  const title = cleanText(raw?.title, 200)
  if (raw?.kind === 'youtube') return isVideoId(raw.ref) ? {kind: 'youtube', ref: raw.ref, title} : null
  if (raw?.kind === 'file') return title && Number.isFinite(raw.duration) && raw.duration > 0 ? {kind: 'file', ref: cleanText(raw.ref, 80), title, duration: raw.duration} : null
  const site = raw?.kind === 'site' && matchSite(raw.url)
  return site ? {kind: 'site', ref: site.key, url: site.url, site: site.site, title} : null
}

const cleanState = raw => {
  if (!Number.isSafeInteger(raw?.rev) || raw.rev < 1 || raw.rev > 1e9 || typeof raw.by !== 'string' || raw.by.length > 64) return null
  if (raw.item === null) return {rev: raw.rev, by: raw.by, item: null, playing: false, pos: 0, hold: ''}
  const item = cleanItem(raw.item)
  if (!item || !Number.isFinite(raw.pos) || raw.pos < 0 || raw.pos > 1e6) return null
  return {rev: raw.rev, by: raw.by, item, playing: raw.playing === true, pos: raw.pos, hold: typeof raw.hold === 'string' ? raw.hold.slice(0, 64) : ''}
}

/**
 * Keeps everyone's playback at the same place. Each person plays the thing itself on their own computer; only what is
 * playing, whether it runs, and how far it is are shared. Anyone can pause, play or jump, and the newest change wins.
 *
 * A player is {tolerance, settle, read(), play(), pause(), seek(seconds), rate?(speed)}. read() returns
 * {pos, playing, buffering, ended} or null while there is nothing to control. The user can use the player's own buttons:
 * what we didn't ask for ourselves must be them, and is passed on to the others.
 *
 * Events: 'change' (what is shared), 'status' (how our own player is doing: '', 'loading', 'stuck').
 */
export class Watch extends EventTarget {
  item = null
  status = 'loading'
  #state = {rev: 0, by: '', item: null, playing: false, pos: 0, hold: ''}
  #since = 0 // when #state.pos was right
  #me
  #send
  #delay
  #now
  #player = null
  #asked = null // {playing, at, met} what we last told the player to do
  #quiet = 0 // no conclusions are drawn from the player before this time
  #seen = null
  #seeking = false // the last thing we asked for was a jump
  #settled = false // it has been where it should be. Until then a jump is the service itself, going to where this person last stopped.
  #calm = 0
  #jumped = false // the user has jumped, but the player is still loading the new place
  #seeks = []
  #slow = 0
  #lastHold = 0
  #repeated = 0

  /** send(state) goes to everyone, and delayTo(id) is how many ms something from that person has been on its way. */
  constructor({me, send, delayTo, now = Date.now}) {
    super()
    this.#me = me
    this.#send = send
    this.#delay = delayTo
    this.#now = now
  }

  get playing() {
    return this.#state.playing
  }
  /** The person everyone is waiting for, or ''. */
  get holding() {
    return this.#state.hold
  }
  get by() {
    return this.#state.by
  }

  /** Where everybody should be right now, in seconds. */
  get position() {
    const {pos, playing} = this.#state
    return playing ? pos + (this.#now() - this.#since) / 1000 : pos
  }

  // ---------- Things the user does ----------

  start(item, pos = 0) {
    this.#publish({item, playing: true, pos, hold: ''})
  }
  stop() {
    if (this.item) this.#publish({item: null, playing: false, pos: 0, hold: ''})
  }
  setPlaying(playing) {
    this.#publish({playing, hold: ''})
  }
  jump(pos) {
    this.#publish({pos: Math.max(0, pos), hold: ''})
  }

  // ---------- Sharing ----------

  #publish(change) {
    this.#take({...this.#state, pos: this.position, ...change, rev: this.#state.rev + 1, by: this.#me})
    this.#tell()
  }

  #tell(send = this.#send) {
    this.#repeated = this.#now()
    send({...this.#state, pos: this.position})
  }

  /** Brings someone who has just joined up to date. */
  greet(send) {
    if (this.#state.rev) this.#tell(send)
  }

  receive(from, raw) {
    const next = cleanState(raw)
    if (!next) return
    const {rev, by} = this.#state
    if (next.rev < rev || (next.rev === rev && next.by < by)) return
    const late = next.playing ? Math.min(2000, Math.max(0, this.#delay(from))) / 1000 : 0
    if (next.rev === rev && next.by === by) {
      // Only a repetition, but one that got here faster than the last shows more exactly where everybody is.
      if (next.playing && next.pos + late > this.position + 0.02 && next.pos + late < this.position + 2) this.#place(next.pos + late)
      return
    }
    this.#take({...next, pos: next.pos + late})
  }

  #place(pos) {
    this.#state.pos = pos
    this.#since = this.#now()
  }

  #take(state) {
    const was = this.#state
    this.#state = state
    this.#jumped = false
    this.#since = this.#now()
    this.item = state.item
    if (was.item?.ref !== state.item?.ref || was.item?.kind !== state.item?.kind) this.attach(null)
    this.dispatchEvent(new CustomEvent('change', {detail: {by: state.by, was, state}}))
  }

  /** The people in the call have changed. Nobody waits for someone who has left. */
  present(ids) {
    const {hold} = this.#state
    if (!hold || hold === this.#me || ids.includes(hold)) return
    if ([this.#me, ...ids].sort()[0] === this.#me) this.#publish({playing: true, hold: ''})
  }

  // ---------- Our own player ----------

  attach(player) {
    if (player === this.#player) return
    this.#player = player
    this.#asked = this.#seen = null
    this.#seeks = []
    this.#slow = 0
    this.#quiet = 0
    this.#calm = 0
    this.#jumped = false
    this.#settled = this.#state.by === this.#me // we started it, so it is where we want it
    this.#setStatus('loading')
  }

  #setStatus(status) {
    if (status === this.status) return
    this.status = status
    this.dispatchEvent(new CustomEvent('status'))
  }

  #ask(act, pos) {
    const player = this.#player
    this.#quiet = this.#now() + player.settle
    this.#seeking = act === 'seek'
    if (act === 'seek') {
      this.#jumped = false
      this.#seeks = [...this.#seeks.filter(t => t > this.#now() - 30_000), this.#now()]
      player.seek(pos)
    } else {
      this.#asked = {playing: act === 'play', at: this.#now(), met: false}
      player[act]()
    }
  }

  /** Run about four times a second. */
  tick() {
    const now = this.#now()
    if (this.item && this.#state.by === this.#me && now - this.#repeated > REPEAT_MS) this.#tell()
    const player = this.#player
    const got = this.item && player?.read()
    if (!got) {
      this.#seen = null
      if (player) this.#setStatus('loading')
      return
    }
    const seen = this.#seen
    this.#seen = {...got, at: now}
    // What happens until our own jump has been made is not the user's doing.
    const ours = this.#seeking && now < this.#quiet
    if (ours && Math.abs(got.pos - this.position) <= player.tolerance + (player.lead ?? 0)) this.#seeking = false
    if (seen && this.#settled && !ours) {
      // A player may stand still for a while, but nothing except a jump takes it backwards or further than the time that has passed.
      const moved = got.pos - seen.pos
      const limit = Math.max(1.5, player.tolerance)
      if (moved < -limit || moved > (now - seen.at) / 1000 + limit) this.#jumped = true
    }
    if (!this.#settled) {
      this.#calm = Math.abs(got.pos - this.position) > player.tolerance ? 0 : this.#calm || now
      this.#settled = Boolean(this.#calm) && now - this.#calm >= 1000
    }
    if (got.playing === this.#asked?.playing) this.#asked.met = true
    if (this.#jumped && !got.buffering) return this.#publish({pos: got.pos, hold: ''}) // the user jumped
    if (now < this.#quiet) return

    // Our own player goes on while the others wait for it, or we couldn't tell when it has loaded.
    const playing = this.#state.playing || this.#state.hold === this.#me
    if (!this.#asked || this.#asked.playing !== playing) {
      if (got.ended && playing) return // finished a little before the others
      if (got.playing === playing) this.#asked = {playing, at: now, met: true}
      else return this.#ask(playing ? 'play' : 'pause')
    }
    if (got.ended && playing) return
    if (got.playing !== playing && !this.#asked.met) {
      // The browser may want a click before it plays, or the player isn't ready yet.
      this.#setStatus('stuck')
      if (now - this.#asked.at > 2500) this.#ask(playing ? 'play' : 'pause')
      return
    }
    if (got.playing !== playing && !got.buffering) {
      // The user pressed the player's own button.
      this.#asked = {playing: got.playing, at: now, met: true}
      return this.#publish({playing: got.playing, pos: got.pos, hold: ''})
    }

    if (this.#waitForMe(got, now)) return
    this.#setStatus(got.buffering ? 'loading' : '')
    if (got.buffering) return
    const off = got.pos - this.position
    // A connection that can't keep up would otherwise jump again and again without getting anywhere.
    const tolerance = player.tolerance * (this.#seeks.filter(t => t > now - 30_000).length >= 3 ? 4 : 1)
    if (Math.abs(off) > (playing ? tolerance : Math.min(tolerance, 0.5))) {
      return this.#ask('seek', this.position + (playing ? player.lead ?? 0 : 0))
    }
    player.rate?.(playing && Math.abs(off) > 0.05 ? (off > 0 ? 0.96 : 1.04) : 1)
  }

  /** Pauses for everyone while our own player is loading, for a short while. Returns true if nothing more is to be done now. */
  #waitForMe({buffering, pos}, now) {
    const {hold, playing} = this.#state
    if (hold === this.#me) {
      if (buffering && now - this.#lastHold < HOLD_MAX_MS) return true
      this.#publish({playing: true, hold: ''})
      return true
    }
    if (!buffering || !playing) return void (this.#slow = 0)
    this.#slow ||= now
    if (now - this.#slow < 1200 || now - this.#lastHold < HOLD_AGAIN_MS) return false
    this.#lastHold = now
    this.#slow = 0
    this.#publish({playing: false, pos: Math.max(0, pos), hold: this.#me})
    return true
  }
}
