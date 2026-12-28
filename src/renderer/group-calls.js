import {parseRoomCode} from './room-code.js'

const EVERY_MS = 20_000
const GONE_MS = 50_000

/**
 * The call that every group always has. Nobody rings: whoever is in it keeps telling the other members, together with the
 * secret code of the room, and they can walk in when they like. The first one in makes up a new code each time, so
 * someone who has left the group can't use an old one.
 *
 * Events: 'change', 'opened' ({group, key}, somebody has just started one), 'switch' ({code}, two of us started one at the same
 * moment, and we are the one who should move).
 */
export class GroupCalls extends EventTarget {
  #people
  #now
  #rooms = new Map() // group → Map(member → {code, n, at})
  #mine = null // {group, code, n}
  #told = 0

  constructor({people, now = Date.now}) {
    super()
    this.#people = people
    this.#now = now
    people.addEventListener('signal', ({detail}) => detail.type === 'voice' && this.#onVoice(detail.from, detail.data))
    people.addEventListener('arrived', ({detail: {key}}) => this.#mine && people.others(this.#mine.group).includes(key) && this.#tell([key]))
    people.addEventListener('left', ({detail: {key}}) => {
      for (const group of this.#rooms.keys()) this.#remove(group, key)
    })
  }

  /** The members who are in the group's call, apart from us. */
  inside(group) {
    return [...(this.#rooms.get(group)?.keys() ?? [])].filter(k => this.#people.others(group).includes(k))
  }

  /** Are we in this group's call? */
  isMine(group) {
    return this.#mine?.group === group
  }

  /** The code of the call that is going on, or null. */
  code(group) {
    return [...(this.#rooms.get(group)?.values() ?? [])].sort((a, b) => b.n - a.n || (a.code < b.code ? -1 : 1))[0]?.code ?? null
  }

  enter(group, code) {
    this.#mine = {group, code, n: 0}
    this.#tell()
    this.#emit('change')
  }

  /** How many others we are together with. */
  count(n) {
    if (!this.#mine || this.#mine.n === n) return
    this.#mine.n = n
    this.#tell()
  }

  leave() {
    if (!this.#mine) return
    const {group} = this.#mine
    this.#mine = null
    this.#people.signalTalk(group, 'voice', {on: false})
    this.#emit('change')
  }

  /** Run about once a second. */
  tick() {
    if (this.#mine && this.#now() - this.#told >= EVERY_MS) this.#tell()
    for (const [group, room] of this.#rooms) for (const [key, {at}] of room) if (this.#now() - at > GONE_MS) this.#remove(group, key)
  }

  #tell(keys) {
    const {group, code, n} = this.#mine
    if (keys) for (const key of keys) this.#people.signal(key, 'voice', {g: group, on: true, code, n})
    else {
      this.#told = this.#now()
      this.#people.signalTalk(group, 'voice', {on: true, code, n})
    }
  }

  #onVoice(from, {g: group, on, code: raw, n}) {
    if (!group) return
    const code = typeof raw === 'string' && parseRoomCode(raw)
    if (on !== true || !code) return this.#remove(group, from)
    const room = this.#rooms.get(group) ?? new Map()
    const known = room.has(from)
    const quiet = !room.size && this.#mine?.group !== group
    room.set(from, {code, n: Number.isInteger(n) ? Math.min(Math.max(n, 0), 9) : 0, at: this.#now()})
    this.#rooms.set(group, room)
    if (!known) {
      this.#emit('change')
      if (quiet) this.#emit('opened', {group, key: from})
    }
    const mine = this.#mine
    if (mine?.group !== group || mine.code === code) return
    // The one with fewer people moves. If that doesn't settle it, the lowest code stays.
    if (n > mine.n || (n === mine.n && code < mine.code)) this.#emit('switch', {code})
    else this.#tell([from])
  }

  #remove(group, key) {
    if (this.#rooms.get(group)?.delete(key)) this.#emit('change')
  }

  #emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, {detail}))
  }
}
