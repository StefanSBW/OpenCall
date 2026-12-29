import {FILE_RATE_IN_CALL, GIF_TYPES, KEEP_DAYS, PICTURE_MAX, PICTURE_TYPES} from './config.js'
import {isGroup, MAX_MEMBERS} from './groups.js'
import {CHUNK, Receiving, Sending} from './transfer.js'

const DAY = 86_400_000
const ASK_MS = 15_000
const RETRY_MS = [3000, 10_000, 30_000, 60_000]
const NOBODY_MS = 10 * 60_000 // nobody online has the film of a group, so ask only now and then
const MAX_SENDING = 6
const MOTION_TYPE = 'image/webp'

const cleanId = raw => (typeof raw === 'string' && /^[0-9a-f-]{36}$/.test(raw) ? raw : null)
const cleanFileName = raw => String(raw ?? '').replace(/[\u0000-\u001f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 200) || 'fil'
const cleanSize = (raw, max) => (Number.isSafeInteger(raw) && raw > 0 && raw <= max ? raw : null)
const cleanSide = raw => (Number.isInteger(raw) && raw > 0 && raw < 30_000 ? raw : 0)

/** Puts a picture in our own encrypted folder. */
const store = async (id, blob) => {
  for (let i = 0; i * CHUNK < blob.size; i++) {
    await window.desktop.files.append(id, i, new Uint8Array(await blob.slice(i * CHUNK, (i + 1) * CHUNK).arrayBuffer()))
  }
}
/** Keeps our own moving picture where contacts can fetch it. Returns what it is called. */
export const storeMotion = async blob => {
  const id = crypto.randomUUID()
  await store(id, blob)
  return {id, size: blob.size}
}
export const readMotion = async ({id, size}) => {
  const parts = []
  for (let i = 0; i * CHUNK < size; i++) parts.push(await window.desktop.files.read(id, i))
  return new Blob(parts, {type: MOTION_TYPE})
}
export const motionAddress = id => `/chat-file/${id}?type=${encodeURIComponent(MOTION_TYPE)}`

/**
 * Pictures in the chat, and files that people offer each other.
 *
 * A picture is copied into OpenCall's own encrypted folder on both computers and deleted after some days.
 * An offered file stays where it is on the sender's computer. Whoever it is offered to can download it straight
 * from there while both are online, and gets an ordinary file in their downloads folder.
 *
 * The moving profile pictures of contacts are fetched the same way as pictures, and kept for as long as they are used.
 * That of a group is fetched from any member who has it.
 *
 * The user's own collection of GIFs is kept in the same folder until the user deletes them. Sending one makes a copy that is
 * a picture like any other.
 *
 * Records: {id, type: 'picture' | 'motion' | 'share' | 'gif', mine, name, size, at, …}. Ours have `to` (who may fetch it) and `got` (who has),
 * a picture has `talk` (the chat it is in),
 * and a share gets the state 'done' when everyone has it and it is no longer offered.
 * A 'gif' has `label` (the user's own name for it, never sent), `hash` and `used`, and `to` is empty as nobody may fetch it.
 * A 'motion' that belongs to a group has `group` instead of `contact`.
 * Theirs have `contact`, `remote` (its id on their side) and `state`: 'offered', 'wanted', 'have' or 'gone'.
 *
 * Events: 'change' ({id}, or no detail when the lists changed), 'offered' ({file}), 'failed' ({file, full}), 'motion' (one is ready).
 */
export class Files extends EventTarget {
  all = new Map()
  progress = new Map() // id → {bytes, speed}
  #people
  #db
  #store = window.desktop.files
  #shares = window.desktop.shares
  #inCall
  #days
  #sending = new Map() // transfer id → {to, transfer}
  #asking = new Map() // transfer id → {file, onReply}
  #tries = new Map() // file id → {count, next}
  #holding = null // the moving picture we are about to give to a group

  constructor({people, db, inCall, days}) {
    super()
    this.#people = people
    this.#db = db
    this.#inCall = inCall
    this.#days = days
    people.files = this
    people.addEventListener('signal', ({detail}) => {
      if (detail.type === 'file') this.#onSignal(detail.from, detail.data).catch(err => console.warn('File', err))
    })
    people.addEventListener('change', () => this.#followMotions())
    people.addEventListener('arrived', ({detail: {key}}) => {
      for (const f of this.all.values()) if (f.group && this.#people.others(f.group).includes(key)) this.#tries.delete(f.id)
    })
  }

  async load() {
    // One that couldn't be fetched last time gets another chance.
    for (const file of await this.#db.all('files')) this.all.set(file.id, file.type === 'motion' && file.state === 'gone' ? {...file, state: 'wanted'} : file)
    this.#followMotions()
    // Files that everyone had already fetched before OpenCall began to stop by itself.
    for (const file of this.list('share', true)) await this.#finishShare(file.id)
    this.sweep()
  }

  list(type, mine) {
    return [...this.all.values()].filter(f => f.type === type && f.mine === mine && f.state !== 'hidden').sort((a, b) => b.at - a.at)
  }

  /** New offers the user hasn't seen. */
  get unseen() {
    return this.list('share', false).filter(f => !f.seen && f.state === 'offered').length
  }

  // ---------- Pictures ----------

  static isPicture(file) {
    return PICTURE_TYPES.includes(file.type) && file.size > 0 && file.size <= PICTURE_MAX
  }

  async sendPicture(key, blob, name) {
    const bitmap = await createImageBitmap(blob)
    const picture = {id: crypto.randomUUID(), name: cleanFileName(name), size: blob.size, mime: blob.type, w: bitmap.width, h: bitmap.height}
    bitmap.close()
    await store(picture.id, blob)
    await this.#save({...picture, type: 'picture', mine: true, talk: key, to: this.#people.others(key), got: [], state: 'have', at: Date.now()})
    await this.#people.sayPicture(key, picture)
  }

  /** Called when a message about a picture arrives. Returns what the message should remember, or null if it makes no sense. */
  async expectPicture(from, raw, talk = from) {
    const remote = cleanId(raw.id)
    const size = cleanSize(raw.size, PICTURE_MAX)
    if (!remote || !size || !PICTURE_TYPES.includes(raw.mime)) return null
    const picture = {id: crypto.randomUUID(), name: cleanFileName(raw.name), size, mime: raw.mime, w: cleanSide(raw.w), h: cleanSide(raw.h)}
    await this.#save({...picture, type: 'picture', mine: false, talk, contact: from, remote, state: 'wanted', at: Date.now()})
    setTimeout(() => this.pump())
    return picture
  }

  savePicture(id) {
    return this.#store.save(id, this.all.get(id).name)
  }

  address({id, mime}) {
    return `/chat-file/${id}?type=${encodeURIComponent(mime)}`
  }
  async #blob(id) {
    const file = this.all.get(id)
    const parts = []
    for (let i = 0; i * CHUNK < file.size; i++) parts.push(await this.#store.read(id, i))
    return new Blob(parts, {type: file.mime})
  }

  // ---------- The user's own GIFs ----------

  /** Those used last come first. */
  gifs() {
    return this.list('gif', true).sort((a, b) => b.used - a.used)
  }

  static isGif(mime) {
    return GIF_TYPES.includes(mime)
  }

  /** Adds one to the collection. Returns false if it is there already, and throws if it can't be used. */
  async addGif(blob, name) {
    if (!Files.isGif(blob.type) || !blob.size || blob.size > PICTURE_MAX) throw new Error('not a usable GIF')
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())).toHex()
    if (this.gifs().some(g => g.hash === hash)) return false
    const bitmap = await createImageBitmap(blob)
    const {width: w, height: h} = bitmap
    bitmap.close()
    const id = crypto.randomUUID()
    try {
      await store(id, blob)
      const at = Date.now()
      await this.#save({id, type: 'gif', mine: true, to: [], got: [], state: 'have', name: cleanFileName(name), label: '', hash, size: blob.size, mime: blob.type, w, h, at, used: at})
    } catch (err) {
      this.all.delete(id)
      await this.#store.remove(id)
      throw err
    }
    return true
  }

  /** Adds a picture from the chat. */
  async keepGif(id) {
    return this.addGif(await this.#blob(id), this.all.get(id).name)
  }

  async nameGif(id, label) {
    await this.#save({...this.all.get(id), label: label.trim().slice(0, 60)})
  }

  async sendGif(key, id) {
    await this.sendPicture(key, await this.#blob(id), this.all.get(id).name)
    if (this.all.has(id)) await this.#save({...this.all.get(id), used: Date.now()})
  }

  // ---------- Moving profile pictures ----------

  /** Where to find someone's picture in motion, or null if there is none or it isn't here yet. */
  motion({key, picture, group}) {
    if (group) {
      const look = this.#people.groups.has(group) && this.#people.groupLook(group)
      const file = look?.motion && look.picture === picture && this.#motionOf(group)
      return file?.state === 'have' && file.remote === look.motion.id ? motionAddress(file.id) : null
    }
    const person = key && this.#people.person(key)
    if (!person?.motion || person.picture !== picture) return null
    if (key === this.#people.me) return motionAddress(person.motion.id)
    const file = this.#motionOf(key)
    return file?.state === 'have' && file.remote === person.motion.id ? motionAddress(file.id) : null
  }

  #motionOf(key) {
    return [...this.all.values()].find(f => f.type === 'motion' && (f.group ?? f.contact) === key)
  }

  /** Keeps the film that a group is about to get. give(motion) makes the change. */
  async giveMotion(group, blob, give) {
    const motion = await storeMotion(blob)
    this.#holding = motion.id
    try {
      await this.#save({id: motion.id, type: 'motion', mine: false, group, remote: motion.id, name: 'gruppe.webp', size: motion.size, mime: MOTION_TYPE, state: 'have', at: Date.now()})
      await give(motion)
    } finally {
      this.#holding = null
      this.#followMotions()
    }
  }

  /** Fetches the ones that contacts and groups have now, and drops the ones they no longer use. */
  #followMotions() {
    const wanted = key =>
      isGroup(key) ? (this.#people.inGroup(key) ? this.#people.groupLook(key).motion : null)
      : this.#people.accepted(key) ? this.#people.contacts.get(key).motion
      : null
    for (const file of [...this.all.values()]) {
      if (file.type === 'motion' && file.remote !== this.#holding && wanted(file.group ?? file.contact)?.id !== file.remote) this.dropPicture(file.id).catch(err => console.warn('Motion', err.message))
    }
    let more = false
    for (const key of [...this.#people.contacts.keys(), ...this.#people.groups.keys()]) {
      const motion = wanted(key)
      if (!motion || [...this.all.values()].some(f => f.type === 'motion' && (f.group ?? f.contact) === key && f.remote === motion.id)) continue
      this.#save({id: crypto.randomUUID(), type: 'motion', mine: false, ...(isGroup(key) ? {group: key} : {contact: key}), remote: motion.id, name: 'profil.webp', size: motion.size, mime: MOTION_TYPE, state: 'wanted', at: Date.now()})
        .catch(err => console.warn('Motion', err.message))
      more = true
    }
    if (more) setTimeout(() => this.pump())
  }

  // ---------- Offered files ----------

  /** Offers a file the user has picked to some contacts. Returns false if it can't be read. */
  async share(file, keys) {
    const id = crypto.randomUUID()
    const info = await this.#shares.add(id, file)
    if (!info) return false
    const share = {id, type: 'share', mine: true, name: cleanFileName(info.name), size: info.size, to: keys, got: [], at: Date.now()}
    await this.#save(share)
    for (const key of keys) this.#people.offer(key, share)
    return true
  }

  async stopSharing(id) {
    const share = this.all.get(id)
    for (const s of this.#sending.values()) if (s.file === id) s.transfer.close(new Error('withdrawn'))
    for (const key of share.to) if (this.#people.accepted(key)) this.#people.withdraw(key, id)
    await this.#shares.stop(id)
    await this.#delete(id)
  }

  async offered(from, raw) {
    const remote = cleanId(raw.id)
    const size = cleanSize(raw.size, Number.MAX_SAFE_INTEGER)
    if (!remote || !size) return
    const file = {id: crypto.randomUUID(), type: 'share', mine: false, contact: from, remote, name: cleanFileName(raw.name), size, state: 'offered', at: Date.now()}
    await this.#save(file)
    this.#emit('offered', {file})
  }

  async withdrawn(from, remote) {
    const file = this.#theirs(from, remote)
    if (!file || file.state === 'have') return
    this.#stop(file.id)
    await this.#save({...file, state: 'gone'})
  }

  async download(id) {
    this.#tries.delete(id)
    await this.#save({...this.all.get(id), state: 'wanted', seen: true})
    this.pump()
  }
  async pause(id) {
    this.#stop(id)
    await this.#save({...this.all.get(id), state: 'offered'})
  }
  /** Takes someone else's file, or one we have finished sharing, off our list. The file itself stays where it is. */
  async dismiss(id) {
    this.#stop(id)
    await this.#delete(id)
    await this.#shares.forget(id)
  }
  show(id) {
    return this.#shares.show(id)
  }
  async markSeen() {
    for (const f of this.list('share', false)) if (!f.seen) await this.#save({...f, seen: true})
  }

  async delivered(from, id) {
    const file = this.all.get(id)
    if (file?.mine && file.to.includes(from) && !file.got.includes(from)) await this.#save({...file, got: [...file.got, from]})
    await this.#finishShare(id)
  }

  /** Stops offering a file when everyone has it. The file itself is left alone. */
  async #finishShare(id) {
    const file = this.all.get(id)
    if (file?.type !== 'share' || !file.mine || file.state === 'done' || file.to.some(k => !file.got.includes(k))) return
    await this.#shares.stop(id)
    await this.#save({...file, state: 'done'})
  }

  // ---------- Cleaning up ----------

  /** Deletes pictures that are too old. */
  async sweep() {
    const days = this.#days()
    for (const file of this.all.values()) {
      if (file.type !== 'picture' || !days || file.state === 'gone') continue
      // Our own copy must outlive the time in which the receiver can still come and get it.
      const keep = file.mine && file.to.some(k => !file.got.includes(k)) ? Math.max(days, KEEP_DAYS) : days
      if (Date.now() - file.at < keep * DAY) continue
      this.#stop(file.id)
      await this.#save({...file, state: 'gone'})
      await this.#store.remove(file.id)
    }
  }

  /** How many bytes the pictures and the user's own GIFs take up. */
  async used() {
    const used = {pictures: 0, gifs: 0}
    for (const {id, bytes} of await this.#store.list()) used[this.all.get(id)?.type === 'gif' ? 'gifs' : 'pictures'] += bytes
    return used
  }

  async dropPicture(id) {
    if (!this.all.has(id)) return
    this.#stop(id)
    for (const s of this.#sending.values()) if (s.file === id) s.transfer.close(new Error('deleted'))
    await this.#delete(id)
    await this.#store.remove(id)
  }

  /** Forgets what came with a chat that is being deleted. */
  async dropContact(key) {
    for (const file of [...this.all.values()]) {
      if (file.type === 'motion') continue // goes when the contact does
      // Pictures from before there were groups don't say which chat they are in.
      if (file.type === 'picture') {
        if ((file.talk ?? file.contact ?? file.to[0]) === key) await this.dropPicture(file.id)
      } else if (file.contact === key) {
        this.#stop(file.id)
        await this.#delete(file.id)
        await this.#shares.forget(file.id)
      } else if (file.mine && file.to.includes(key)) {
        for (const s of this.#sending.values()) if (s.file === file.id && s.to === key) s.transfer.close(new Error('removed'))
        const to = file.to.filter(k => k !== key)
        if (to.length) {
          await this.#save({...file, to})
          await this.#finishShare(file.id)
        } else {
          await this.#shares.stop(file.id)
          await this.#delete(file.id)
        }
      }
    }
  }

  // ---------- Fetching ----------

  /** Who to fetch a file from now, or undefined. What belongs to a group is asked for among its members in turn. */
  #holder(file) {
    if (!file.group) return this.#people.online(file.contact) ? file.contact : undefined
    const online = this.#people.others(file.group).filter(k => this.#people.online(k))
    return online[(this.#tries.get(file.id)?.count ?? 0) % online.length]
  }

  /** Starts what can be fetched now: one file at a time from each contact, pictures first. */
  pump() {
    const busy = new Set([...this.#asking.values()].map(a => a.contact))
    const wanted = [...this.all.values()]
      .filter(f => !f.mine && f.state === 'wanted' && (this.#tries.get(f.id)?.next ?? 0) <= Date.now())
      .sort((a, b) => (a.type === 'share') - (b.type === 'share') || a.at - b.at)
    for (const file of wanted) {
      const contact = this.#holder(file)
      if (!contact || busy.has(contact) || [...this.#asking.values()].some(a => a.file.id === file.id)) continue
      busy.add(contact)
      this.#fetch(file, contact)
    }
  }

  async #fetch(file, contact) {
    const sid = crypto.randomUUID()
    const {id, size} = file
    const picture = file.type !== 'share' // kept in our own folder
    const transfer = new Receiving()
    let reply
    const replied = new Promise(r => (reply = r))
    this.#asking.set(sid, {file, contact, transfer, reply})
    let stored = false
    try {
      const from = picture ? await this.#store.count(id) : await this.#shares.begin(id, file.name)
      // Everything may already be here, if the program closed just before the end.
      const start = Math.min(from, Math.ceil(size / CHUNK) - 1)
      this.#people.signal(contact, 'file', {step: 'get', sid, id: file.remote, from: start})
      const timer = setTimeout(() => transfer.close(new Error('no answer')), ASK_MS)
      const answer = await Promise.race([replied, transfer.done])
      clearTimeout(timer)
      if (answer.step === 'none') {
        if (file.group) throw new Error('not here') // another member may have it
        transfer.close()
        return await this.#save({...this.all.get(id), state: 'gone'})
      }
      let mark = {at: Date.now(), bytes: start * CHUNK}
      let speed = 0
      const sdp = await transfer.answer(answer.sdp, {
        from: start,
        size,
        write: async (i, bytes) => {
          stored = true
          await (picture ? this.#store.append(id, i, bytes) : this.#shares.write(id, i, bytes))
        },
        progress: bytes => {
          const now = Date.now()
          if (now - mark.at >= 500) {
            const latest = ((bytes - mark.bytes) / (now - mark.at)) * 1000
            speed = speed ? speed * 0.7 + latest * 0.3 : latest
            mark = {at: now, bytes}
            this.progress.set(id, {bytes, speed})
            this.#emit('change', {id})
          }
        }
      })
      this.#people.signal(contact, 'file', {step: 'answer', sid, sdp})
      await transfer.done
      if (!picture) await this.#shares.finish(id, size)
      this.#tries.delete(id)
      // The user may have removed it while the last piece was being written.
      if (!this.all.has(id)) return
      await this.#save({...this.all.get(id), state: 'have'})
      if (file.type === 'motion') this.#emit('motion')
      else this.#people.got(contact, file.remote)
    } catch (err) {
      transfer.close()
      if (this.all.get(id)?.state !== 'wanted') return // stopped on purpose
      console.warn('File', err.message)
      const full = /ENOSPC/.test(err.message)
      if (full || /EACCES|EPERM|EROFS|wrong size/.test(err.message)) {
        await this.#save({...this.all.get(id), state: picture ? 'gone' : 'offered'})
        return file.type === 'motion' ? undefined : this.#emit('failed', {file, full})
      }
      const count = stored ? 0 : (this.#tries.get(id)?.count ?? 0)
      this.#tries.set(id, {count: count + 1, next: Date.now() + (file.group && count > 2 * MAX_MEMBERS ? NOBODY_MS : RETRY_MS[Math.min(count, RETRY_MS.length - 1)])})
    } finally {
      this.#asking.delete(sid)
      this.progress.delete(id)
      this.#emit('change', {id})
      setTimeout(() => this.pump())
    }
  }

  /** Has tried several times without getting through, although the other person is online. */
  struggling(id) {
    return (this.#tries.get(id)?.count ?? 0) >= 3
  }

  #stop(id) {
    for (const a of this.#asking.values()) if (a.file.id === id) queueMicrotask(() => a.transfer.close(new Error('stopped')))
  }

  // ---------- Serving ----------

  async #onSignal(from, {step, sid, id, from: start, sdp}) {
    if (!cleanId(sid)) return
    if (step === 'get') return this.#serve(from, sid, id, start)
    if (step === 'answer') {
      const sending = this.#sending.get(sid)
      if (sending?.to === from && typeof sdp === 'string') await sending.transfer.answered(sdp)
      return
    }
    const asking = this.#asking.get(sid)
    if (asking?.contact === from && (step === 'none' || (step === 'offer' && typeof sdp === 'string'))) asking.reply({step, sdp})
  }

  async #serve(to, sid, id, from) {
    const {motion} = this.#people.person(this.#people.me)
    const own = Boolean(motion) && motion.id === id
    const shared = [...this.all.values()].find(f => f.group && f.remote === id && f.state === 'have' && this.#people.inGroup(f.group) && this.#people.others(f.group).includes(to))
    const file = own ? motion : (shared ?? this.all.get(id))
    const picture = own || Boolean(shared) || file?.type === 'picture'
    const allowed = shared ? true : own ? this.#people.accepted(to) : file?.mine && file.to.includes(to) && file.state !== 'gone' && (picture || (await this.#shares.ready(id)))
    if (!allowed || !Number.isInteger(from) || from < 0 || from * CHUNK >= file.size) return this.#people.signal(to, 'file', {step: 'none', sid})
    // They only fetch one at a time, so an older transfer to them is one they have given up.
    for (const s of this.#sending.values()) if (s.to === to) s.transfer.close()
    if (this.#sending.size >= MAX_SENDING) return // they ask again later
    const transfer = new Sending()
    this.#sending.set(sid, {to, file: file.id, transfer})
    transfer.done.catch(err => console.warn('Sending', err.message)).finally(() => this.#sending.delete(sid))
    const offer = await transfer.offer({
      from,
      size: file.size,
      read: index => (picture ? this.#store.read(file.id, index) : this.#shares.read(id, index)),
      pace: () => (this.#inCall() ? FILE_RATE_IN_CALL : 0)
    })
    this.#people.signal(to, 'file', {step: 'offer', sid, sdp: offer})
  }

  // ---------- Saving ----------

  #theirs(contact, remote) {
    return [...this.all.values()].find(f => !f.mine && f.contact === contact && f.remote === remote)
  }

  async #save(file) {
    this.all.set(file.id, file)
    await this.#db.put('files', file)
    this.#emit('change', {id: file.id})
  }

  async #delete(id) {
    this.all.delete(id)
    await this.#db.delete('files', id)
    this.#emit('change', {id})
  }

  #emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, {detail}))
  }
}
