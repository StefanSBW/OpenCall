import {KEEP_DAYS} from './config.js'

const DAY = 86_400_000
const HERE_MS = 60_000 // how often we tell contacts that we are online
const GONE_MS = 150_000 // silence for this long means offline
const AGAIN_MS = 12 * 3_600_000
export const MAX_TEXT = 4000

export const cleanName = raw => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)
export const cleanPicture = raw =>
  typeof raw === 'string' && raw.length < 24_000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(raw) ? raw : ''

/**
 * Contacts, who is online, and the chat with each of them.
 *
 * Messages that matter are kept in an outbox and sent again until the receiver's program confirms them, so nothing
 * depends on a relay remembering. Contact states: 'sent' (waiting for their answer), 'incoming' (they asked us),
 * 'accepted' and 'ignored' (we said no).
 *
 * Events: 'change' (contacts, online status or unread counts), 'message' ({contact, message}, new or changed),
 * 'request' ({contact}), 'signal' ({from, type, data}, call requests from an accepted contact).
 */
export class People extends EventTarget {
  contacts = new Map()
  files = null // takes care of pictures and shared files, see files.js
  #online = new Map()
  #outbox = new Map()
  #seen = new Set()
  #db
  #mailbox = null
  #profile
  #now
  #lastHere = 0
  #work = Promise.resolve()

  constructor({db, profile, now = Date.now}) {
    super()
    this.#db = db
    this.#profile = profile
    this.#now = now
  }

  async load() {
    const [contacts, outbox, seen] = await Promise.all(['contacts', 'outbox', 'seen'].map(s => this.#db.all(s)))
    for (const c of contacts) this.contacts.set(c.key, c)
    for (const m of outbox) this.#outbox.set(m.id, m)
    for (const {id, at} of seen) {
      if (at < this.#now() - 2 * KEEP_DAYS * DAY) this.#db.delete('seen', id)
      else this.#seen.add(id)
    }
  }

  /** The mailbox delivers to receive(). Call tick() regularly from here on. */
  start(mailbox) {
    this.#mailbox = mailbox
  }

  // ---------- Reading ----------

  accepted(key) {
    return this.contacts.get(key)?.state === 'accepted'
  }

  online(key) {
    return this.accepted(key) && this.#now() - (this.#online.get(key) ?? 0) < GONE_MS
  }

  messages(key, limit) {
    return this.#db.messages(key, limit)
  }

  get unread() {
    return [...this.contacts.values()].reduce((n, c) => n + (c.state === 'accepted' ? c.unread : 0), 0)
  }

  // ---------- Things the user does ----------

  async add(key) {
    const old = this.contacts.get(key)
    if (old?.state === 'accepted') return
    if (old?.state === 'incoming') return this.accept(key)
    await this.#save({key, name: '', picture: '', unread: 0, ...old, state: 'sent', at: this.#now()})
    await this.#dropOutbox(key)
    this.#post(key, 'request', this.#card())
  }

  async accept(key) {
    await this.#befriend(key)
    this.#post(key, 'accept', this.#card())
  }

  async decline(key) {
    await this.#save({...this.contacts.get(key), state: 'ignored'})
  }

  async remove(key) {
    this.contacts.delete(key)
    this.#online.delete(key)
    await this.files?.dropContact(key)
    await this.#dropOutbox(key)
    await this.#db.delete('contacts', key)
    await this.#db.deleteMessages(key)
    this.#emit('change')
  }

  async say(key, text) {
    text = text.trim().slice(0, MAX_TEXT)
    if (!text || !this.accepted(key)) return
    const id = crypto.randomUUID()
    await this.#record({id, contact: key, mine: true, kind: 'text', text, at: this.#now(), status: 'sending'})
    this.#post(key, 'text', {text}, id)
  }

  /** Sends a picture that is already stored here. The receiver's program fetches it directly from us. */
  async sayPicture(key, picture) {
    if (!this.accepted(key)) return
    const id = crypto.randomUUID()
    await this.#record({id, contact: key, mine: true, kind: 'picture', picture, at: this.#now(), status: 'sending'})
    // Version 0.3.0 only knows text.
    this.#post(key, 'text', {text: `Billede: ${picture.name}. Opdatér OpenCall for at se det.`, picture}, id)
  }

  /** Tells a contact that they can download a file from us, or no longer can. */
  offer(key, {id, name, size}) {
    this.#post(key, 'text', {text: `Deler filen ${name}. Opdatér OpenCall for at hente den.`, offer: {id, name, size}})
  }
  withdraw(key, id) {
    this.#post(key, 'withdraw', {id})
  }

  /** Tells a contact that we now have their file. */
  got(key, id) {
    this.#post(key, 'got', {id})
  }

  /** Writes a line about a call into our own copy of the chat. */
  note(key, kind, data = {}) {
    if (this.accepted(key)) return this.#record({id: crypto.randomUUID(), contact: key, mine: true, kind, at: this.#now(), ...data})
  }

  /** Tells someone that they missed a call, also if they only come online later. */
  missed(key, call) {
    this.#post(key, 'missed', {call})
  }

  async read(key) {
    const contact = this.contacts.get(key)
    if (contact?.unread) await this.#save({...contact, unread: 0})
  }

  setProfile(profile) {
    this.#profile = profile
    for (const c of this.contacts.values()) if (c.state === 'accepted') this.#post(c.key, 'profile', this.#card())
  }

  /** Short-lived messages, such as call requests. They are lost if the other person is offline. */
  signal(key, type, data = {}) {
    return this.#mailbox?.send(key, {id: crypto.randomUUID(), type, data, at: this.#now()})
  }

  goodbye() {
    this.#hello('bye')
  }

  // ---------- Time ----------

  /** Run when a connection comes back, and every few seconds. */
  tick({fresh = false} = {}) {
    if (!this.#mailbox?.open) return
    const now = this.#now()
    if (fresh || now - this.#lastHere >= HERE_MS) {
      this.#lastHere = now
      this.#hello('here', {ask: fresh})
    }
    for (const mail of this.#outbox.values()) {
      if (now - mail.at > KEEP_DAYS * DAY) this.#giveUp(mail)
      else if (now - mail.sentAt > (mail.taken ? AGAIN_MS : fresh ? 0 : 30_000)) this.#dispatch(mail)
    }
    for (const [key, at] of this.#online) {
      if (now - at < GONE_MS) continue
      this.#online.delete(key)
      this.#emit('change')
    }
  }

  // ---------- Receiving ----------

  /** One message at a time, so two about the same contact can't overwrite each other. */
  receive(from, message, kept) {
    this.#work = this.#work.then(() => this.#receive(from, message, kept)).catch(err => console.error('Message', err))
    return this.#work
  }

  async #receive(from, {id, type, data, at}, kept) {
    if (typeof id !== 'string' || id.length > 64 || typeof at !== 'number') return
    const contact = this.contacts.get(from)
    const accepted = contact?.state === 'accepted'
    if (!kept) {
      if (type === 'ack') return this.#onAck(from, data)
      // A relay could play an old call request back to us, so only new ones count.
      if (!accepted || Math.abs(this.#now() - at) > 5 * 60_000) return
      if (type === 'bye') {
        if (this.#online.delete(from)) this.#emit('change')
        return
      }
      this.#isHere(from)
      if (type === 'here') return data?.ask && this.signal(from, 'here')
      return this.#emit('signal', {from, type, data})
    }

    // Strangers can only ask to become a contact.
    if (type !== 'request' && !accepted && !(type === 'accept' && contact?.state === 'sent')) return
    const mark = `${from}:${id}`
    if (!this.#seen.has(mark)) {
      if (type === 'request') await this.#onRequest(from, data, at)
      else if (type === 'accept') await this.#onAccept(from, data, at)
      else if (type === 'profile') await this.#update(from, data, at)
      else if (type === 'text' && data?.picture && this.files) {
        const picture = await this.files.expectPicture(from, data.picture)
        if (picture) await this.#arrived(from, {id: mark, kind: 'picture', picture}, at)
      } else if (type === 'text' && data?.offer && this.files) await this.files.offered(from, data.offer)
      else if (type === 'withdraw') await this.files?.withdrawn(from, data?.id)
      else if (type === 'got') await this.files?.delivered(from, data?.id)
      else if (type === 'text' && typeof data?.text === 'string') {
        await this.#arrived(from, {id: mark, kind: 'text', text: data.text.slice(0, MAX_TEXT)}, at)
      } else if (type === 'missed') await this.#arrived(from, {id: mark, kind: 'missed'}, at)
      this.#seen.add(mark)
      await this.#db.put('seen', {id: mark, at: this.#now()})
    }
    this.signal(from, 'ack', {id})
  }

  async #onRequest(from, card, at) {
    const contact = this.contacts.get(from)
    if (contact?.state === 'ignored') return
    // Either both asked at the same time, or an old contact has lost us and asks again.
    if (contact?.state === 'sent' || contact?.state === 'accepted') {
      await this.#befriend(from)
      await this.#update(from, card, at)
      return this.#post(from, 'accept', this.#card())
    }
    const waiting = [...this.contacts.values()].filter(c => c.state === 'incoming').length
    if (!contact && waiting >= 50) return
    await this.#save({key: from, unread: 0, at: this.#now(), ...contact, state: 'incoming', name: cleanName(card?.name) || 'Ukendt', picture: cleanPicture(card?.picture)})
    this.#emit('request', {contact: this.contacts.get(from)})
  }

  async #onAccept(from, card, at) {
    const isNew = !this.accepted(from)
    if (isNew) await this.#befriend(from)
    await this.#update(from, card, at)
  }

  async #update(key, card, at) {
    const contact = this.contacts.get(key)
    if (at < (contact.cardAt ?? 0)) return
    await this.#save({...contact, name: cleanName(card?.name) || contact.name || 'Ukendt', picture: cleanPicture(card?.picture), cardAt: at})
  }

  async #arrived(from, message, at) {
    // Someone with a clock that runs ahead shouldn't stay at the bottom of the chat.
    await this.#record({...message, contact: from, mine: false, at: Math.min(at, this.#now())}, 1)
  }

  async #onAck(from, data) {
    const mail = this.#outbox.get(data?.id)
    if (mail?.to !== from) return
    await this.#forget(mail)
    if (mail.type === 'text') await this.#setStatus(mail.id, 'delivered')
  }

  #isHere(key) {
    const before = this.online(key)
    this.#online.set(key, this.#now())
    if (before) return
    this.#emit('change')
    for (const mail of this.#outbox.values()) {
      if (mail.to === key && this.#now() - mail.sentAt > 5000) this.#dispatch(mail)
    }
  }

  // ---------- Sending ----------

  #card() {
    return {name: this.#profile.name, picture: this.#profile.picture}
  }

  #hello(type, data) {
    for (const c of this.contacts.values()) if (c.state === 'accepted') this.signal(c.key, type, data)
  }

  #post(to, type, data, id = crypto.randomUUID()) {
    const mail = {id, to, type, data, at: this.#now(), sentAt: 0, taken: false}
    // Only the newest profile matters.
    if (type === 'profile') for (const old of this.#outbox.values()) if (old.to === to && old.type === type) this.#forget(old)
    this.#outbox.set(id, mail)
    this.#db.put('outbox', mail)
    return this.#dispatch(mail)
  }

  async #dispatch(mail) {
    if (mail.busy || !this.#mailbox?.open) return
    mail.busy = true
    mail.sentAt = this.#now()
    const taken = await this.#mailbox.send(mail.to, {id: mail.id, type: mail.type, data: mail.data, at: mail.at}, {days: KEEP_DAYS})
    mail.busy = false
    if (!taken || !this.#outbox.has(mail.id)) return
    mail.taken = true
    await this.#db.put('outbox', {...mail, busy: false})
    // The confirmation may have arrived while we were saving.
    if (!this.#outbox.has(mail.id)) return this.#db.delete('outbox', mail.id)
    if (mail.type === 'text') await this.#setStatus(mail.id, 'sent')
  }

  async #giveUp(mail) {
    await this.#forget(mail)
    if (mail.type === 'text') await this.#setStatus(mail.id, 'failed')
  }

  #forget(mail) {
    this.#outbox.delete(mail.id)
    return this.#db.delete('outbox', mail.id)
  }

  async #dropOutbox(key) {
    for (const mail of this.#outbox.values()) if (mail.to === key) await this.#forget(mail)
  }

  // ---------- Saving ----------

  async #befriend(key) {
    await this.#save({...this.contacts.get(key), state: 'accepted', at: this.#now()})
    this.signal(key, 'here', {ask: true})
  }

  async #save(contact) {
    this.contacts.set(contact.key, contact)
    this.#emit('change')
    await this.#db.put('contacts', contact)
  }

  async #record(message, unread = 0) {
    await this.#db.put('messages', message)
    const contact = this.contacts.get(message.contact)
    if (!contact) return
    const last = message.at >= (contact.last?.at ?? 0) ? {at: message.at, kind: message.kind, mine: message.mine, text: message.text?.slice(0, 120)} : contact.last
    await this.#save({...contact, last, unread: contact.unread + unread})
    this.#emit('message', {contact: message.contact, message, isNew: true})
  }

  async #setStatus(id, status) {
    const message = await this.#db.get('messages', id)
    if (!message || message.status === 'delivered') return
    message.status = status
    await this.#db.put('messages', message)
    this.#emit('message', {contact: message.contact, message, isNew: false})
  }

  #emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, {detail}))
  }
}
