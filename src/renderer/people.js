import {applyChange, cleanChange} from './changes.js'
import {KEEP_DAYS} from './config.js'
import {cleanGroup, isGroup, lookOfGroup, membersOf, mergeGroups, newGroup, pictureId, setGroupLook, setGroupName, setMember, shareable} from './groups.js'
import {cleanMotion, cleanStyle} from './looks.js'

const DAY = 86_400_000
const HERE_MS = 60_000 // how often we tell contacts that we are online
const GONE_MS = 150_000 // silence for this long means offline
const AGAIN_MS = 12 * 3_600_000
export const MAX_TEXT = 4000
export const PROTOCOL = 2 // 2 (OpenCall 0.6.0): groups, replies, reactions, editing and deleting

export const cleanName = raw => String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)
export const PICTURE_LENGTH = 24_000
export const cleanPicture = raw =>
  typeof raw === 'string' && raw.length < PICTURE_LENGTH && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(raw) ? raw : ''
/** How someone looks. Only a person with a picture can have it in motion. */
export const cleanLook = raw => {
  const picture = cleanPicture(raw?.picture)
  return {picture, style: cleanStyle(raw?.style), motion: picture ? cleanMotion(raw?.motion) : null}
}

const cleanId = raw => (typeof raw === 'string' && /^[0-9a-f-]{36}$/.test(raw) ? raw : null)
const cleanRef = raw => (cleanId(raw?.id) && /^[0-9a-f]{64}$/.test(raw.by) ? {by: raw.by, id: raw.id} : null)
const excerpt = text => (text.length > 140 ? `${text.slice(0, 139)}…` : text)
const cleanReply = raw => {
  const ref = cleanRef(raw)
  return ref && {...ref, text: excerpt(String(raw.text ?? '')), kind: raw.kind === 'picture' ? 'picture' : 'text'}
}

/**
 * Contacts, groups, who is online, and the chat with each of them. A chat is known by the contact's key or the group's.
 *
 * Messages that matter are kept in an outbox and sent again until the receiver's program confirms them, so nothing
 * depends on a relay remembering. Something for a group is simply sent to each of its members. Contact states: 'sent'
 * (waiting for their answer), 'incoming' (they asked us), 'accepted' and 'ignored' (we said no).
 *
 * Events: 'change' (contacts, groups, online status or unread counts), 'message' ({contact, message}, new or changed),
 * 'request' ({contact}), 'grouped' ({group, by}, we were added to one), 'arrived' ({key}, someone came online),
 * 'left' ({key}, someone went offline), 'signal' ({from, type, data, at}, short-lived messages, for example call requests).
 */
export class People extends EventTarget {
  contacts = new Map()
  groups = new Map()
  files = null // takes care of pictures and shared files, see files.js
  #online = new Map() // key → {at, busy}
  #outbox = new Map()
  #seen = new Set()
  #asked = new Set() // whom we have asked for the picture of a group
  #db
  #mailbox = null
  #profile
  #now
  #busy = false
  #lastHere = 0
  #work = Promise.resolve()
  #altering = Promise.resolve()

  constructor({db, profile, now = Date.now}) {
    super()
    this.#db = db
    this.#profile = profile
    this.#now = now
  }

  async load() {
    const [contacts, groups, outbox, seen, early] = await Promise.all(['contacts', 'groups', 'outbox', 'seen', 'early'].map(s => this.#db.all(s)))
    for (const c of contacts) this.contacts.set(c.key, c)
    for (const g of groups) this.groups.set(g.key, g)
    for (const m of outbox) this.#outbox.set(m.id, m)
    const old = this.#now() - 2 * KEEP_DAYS * DAY
    for (const {id, at} of seen) {
      if (at < old) this.#db.delete('seen', id)
      else this.#seen.add(id)
    }
    for (const {id, at} of early) if (at < old) this.#db.delete('early', id)
  }

  /** The mailbox delivers to receive(). Call tick() regularly from here on. */
  start(mailbox) {
    this.#mailbox = mailbox
  }

  // ---------- Reading ----------

  get me() {
    return this.#profile.key
  }

  accepted(key) {
    return this.contacts.get(key)?.state === 'accepted'
  }

  /** Are we a member of this group right now? */
  inGroup(key) {
    return Boolean(this.groups.get(key)?.members[this.me]?.in)
  }

  /** Can this person write in this group, as far as we know? */
  #shares(from, key) {
    return this.inGroup(key) && Boolean(this.groups.get(key).members[from]?.in)
  }

  /** Someone in one of our groups, who may not be a contact. */
  #comember(key) {
    return key !== this.me && [...this.groups.keys()].some(g => this.#shares(key, g))
  }

  /** Can we write here? */
  canWrite(key) {
    return isGroup(key) ? this.inGroup(key) : this.accepted(key)
  }

  /** Is there a chat to look at? A group we have been removed from can still be read. */
  canOpen(key) {
    return isGroup(key) ? this.groups.has(key) && !this.groups.get(key).hidden : this.accepted(key)
  }

  /** The contact or group behind a chat. */
  talk(key) {
    return this.contacts.get(key) ?? this.groups.get(key)
  }

  /** {key, name, picture, style, motion} for a contact, a member of a group or ourselves. */
  person(key) {
    if (key === this.me) return this.#profile
    const contact = this.contacts.get(key)
    if (contact?.name) return contact
    for (const {members} of this.groups.values()) if (members[key]?.name) return {key, name: members[key].name, picture: ''}
    return contact ?? {key, name: '', picture: ''}
  }

  /** The others in a chat. */
  others(key) {
    return isGroup(key) ? membersOf(this.groups.get(key)).filter(k => k !== this.me) : [key]
  }

  online(key) {
    return (this.accepted(key) || this.#comember(key)) && this.#now() - (this.#online.get(key)?.at ?? 0) < GONE_MS
  }

  /** Has asked not to be disturbed. */
  busy(key) {
    return this.online(key) && this.#online.get(key).busy
  }

  /** Has a version of OpenCall that knows about groups, replies, reactions and so on. */
  modern(key) {
    return (this.contacts.get(key)?.v ?? (this.#comember(key) ? PROTOCOL : 1)) >= 2
  }

  messages(key, limit) {
    return this.#db.messages(key, limit)
  }
  countSince(key, at) {
    return this.#db.countSince(key, at)
  }

  /** Messages that contain all the words, newest first. In one chat, or in all of them. */
  async search(words, key) {
    const wanted = words.toLocaleLowerCase('da').split(/\s+/).filter(Boolean)
    if (!wanted.length) return []
    const all = key ? await this.#db.messages(key, Infinity) : await this.#db.all('messages')
    return all
      .filter(m => {
        if (m.kind !== 'text' || !this.canOpen(m.contact)) return false
        const text = m.text.toLocaleLowerCase('da')
        return wanted.every(w => text.includes(w))
      })
      .sort((a, b) => b.at - a.at)
  }

  get unread() {
    const chats = [...[...this.contacts.values()].filter(c => c.state === 'accepted'), ...[...this.groups.values()].filter(g => !g.hidden)]
    return chats.reduce((n, c) => n + (c.muted ? 0 : c.unread), 0)
  }

  // ---------- Contacts ----------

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
    if (!this.#comember(key)) this.#online.delete(key)
    await this.files?.dropContact(key)
    await this.#dropOutbox(key)
    await this.#db.delete('contacts', key)
    await this.#db.deleteMessages(key)
    this.#emit('change')
  }

  /** Muted chats count no unread messages and give no notifications. */
  async mute(key, muted) {
    await this.#saveTalk({...this.talk(key), muted})
  }

  // ---------- Groups ----------

  async createGroup(name, keys) {
    const group = newGroup(name, this.#profile, keys.map(k => this.person(k)))
    await this.#saveGroup({...group, unread: 0, at: this.#now()})
    await this.#recordNote(group.key, {what: 'made', by: this.me})
    this.#tellGroup(group.key)
    return group.key
  }

  /** How a group looks: {picture, motion, style, about, colour, emoji}. Until a new picture arrives, the old one stays. */
  groupLook(key) {
    const group = this.groups.get(key)
    const {face, ...look} = lookOfGroup(group)
    return {...look, picture: (face && group.picture?.data) ?? '', motion: face && face.id === group.picture?.id ? face.motion : null}
  }

  /** Changes what is given of {name, picture, motion, style, about, colour, emoji}, for everyone in the group. */
  async customizeGroup(key, {name, picture, motion = null, ...look}) {
    if (!this.inGroup(key)) return
    let face
    if (picture !== undefined) {
      const data = cleanPicture(picture)
      face = data ? {id: await pictureId(data), data} : null
      look.face = face && {id: face.id, motion}
    }
    const old = this.groups.get(key)
    const change = g => {
      const named = cleanName(name) && cleanName(name) !== g.name.v ? setGroupName(g, name, this.me) : g
      return {...setGroupLook(named, look, this.me), ...(face && {picture: face})}
    }
    if (JSON.stringify(change(old)) === JSON.stringify(old)) return
    const isNew = face && face.id !== lookOfGroup(old).face?.id
    await this.#changeGroup(key, change, isNew ? {act: 'picture', picture: face.data} : {})
  }

  addToGroup(key, keys) {
    return this.#changeGroup(key, g => keys.reduce((group, k) => setMember(group, this.person(k), true, this.me), g))
  }

  removeFromGroup(key, person) {
    return this.#changeGroup(key, g => setMember(g, this.person(person), false, this.me))
  }

  /** Leaves a group and deletes the chat here. What is left makes sure that a late message doesn't bring it back. */
  async leaveGroup(key) {
    if (this.inGroup(key)) {
      const others = this.others(key)
      await this.#saveGroup({...this.groups.get(key), ...setMember(this.groups.get(key), this.#profile, false, this.me)})
      this.#tellGroup(key, {}, undefined, others)
    }
    await this.files?.dropContact(key)
    await this.#db.deleteMessages(key)
    await this.#saveGroup({...this.groups.get(key), hidden: true, unread: 0, last: undefined})
  }

  /** `data` is something to send along with the change. */
  async #changeGroup(key, change, data = {}) {
    if (!this.inGroup(key)) return
    const old = this.groups.get(key)
    const next = change(old)
    await this.#saveGroup({...old, ...next})
    await this.#noteChanges(old, next, this.me)
    // Also to those who were just removed, so they know.
    this.#tellGroup(key, data, undefined, [...new Set([...membersOf(old), ...membersOf(next)])].filter(k => k !== this.me))
  }

  /** Sends something to the members of a group, always together with the group itself. */
  #tellGroup(key, data = {}, message, receivers = this.others(key)) {
    for (const to of receivers) this.#post(to, 'group', {...data, g: shareable(this.groups.get(key))}, crypto.randomUUID(), message)
  }

  async #noteChanges(old, next, by) {
    if (next.name.v !== old.name.v) await this.#recordNote(next.key, {what: 'named', by, text: next.name.v})
    const [was, is] = [old, next].map(lookOfGroup)
    const changed = part => JSON.stringify(was[part]) !== JSON.stringify(is[part])
    // These can also come from someone who only passes them on, so they say themselves who it was.
    if (changed('face')) await this.#recordNote(next.key, {what: is.face ? 'pictured' : 'unpictured', by: next.look.face.by})
    if (changed('about')) await this.#recordNote(next.key, {what: 'described', by: next.look.about.by, text: is.about})
    const styled = ['style', 'colour', 'emoji'].find(changed)
    if (styled) await this.#recordNote(next.key, {what: 'styled', by: next.look[styled].by})
    const before = membersOf(old)
    const after = membersOf(next)
    for (const who of after.filter(k => !before.includes(k))) await this.#recordNote(next.key, {what: 'joined', by, who})
    for (const who of before.filter(k => !after.includes(k))) await this.#recordNote(next.key, {what: 'left', by, who})
  }

  #recordNote(key, note) {
    return this.#record({id: crypto.randomUUID(), contact: key, mine: note.by === this.me, kind: 'note', at: this.#now(), ...note, whoName: note.who && this.person(note.who).name})
  }

  // ---------- Writing ----------

  async say(key, text, {reply} = {}) {
    text = text.trim().slice(0, MAX_TEXT)
    if (!text || !this.canWrite(key)) return
    await this.#sendMessage(key, {kind: 'text', text, ...(reply && {reply: this.#quote(reply)})}, message => ({text, reply: message.reply}))
  }

  /** Sends a picture that is already stored here. The receiver's program fetches it directly from us. */
  async sayPicture(key, picture) {
    if (!this.canWrite(key)) return
    // Version 0.3.0 only knows text.
    await this.#sendMessage(key, {kind: 'picture', picture}, () => ({text: `Billede: ${picture.name}. Opdatér OpenCall for at se det.`, picture}))
  }

  async #sendMessage(key, content, wire) {
    const id = crypto.randomUUID()
    const message = {id, contact: key, mine: true, ...content, at: this.#now(), status: 'sending'}
    if (isGroup(key)) Object.assign(message, {to: this.others(key), got: []})
    await this.#record(message)
    if (isGroup(key)) this.#tellGroup(key, {act: 'say', id, ...wire(message)}, id)
    else this.#post(key, 'text', wire(message), id, id)
  }

  /** What a message is called by everyone, whoever wrote it. */
  refOf(message) {
    if (message.mine) return {by: this.me, id: message.id}
    const by = message.from ?? message.contact
    return {by, id: message.id.slice(by.length + 1)}
  }
  localId({by, id}) {
    return by === this.me ? id : `${by}:${id}`
  }
  #quote(message) {
    return {...this.refOf(message), text: excerpt(message.text ?? ''), kind: message.kind}
  }

  edit(message, text) {
    text = text.trim().slice(0, MAX_TEXT)
    if (!message.mine || !text || text === message.text) return
    return this.#changeOwn(message, {act: 'edit', text}, {id: message.id, text})
  }

  /** Deletes our own message everywhere. */
  async retract(message) {
    if (!message.mine) return
    await this.#changeOwn(message, {act: 'delete'}, {id: message.id})
  }

  /** Puts our reaction on a message, or takes it off again. */
  react(message, emoji) {
    const old = message.reactions?.[this.me]?.list ?? []
    const list = old.includes(emoji) ? old.filter(e => e !== emoji) : [...old, emoji].slice(-10)
    return this.#changeOwn(message, {act: 'react', list}, {of: this.refOf(message), list})
  }

  async #changeOwn(message, change, wire) {
    if (!this.canWrite(message.contact)) return
    const at = Math.max(this.#now(), (message.edited ?? 0) + 1, (message.reactions?.[this.me]?.at ?? 0) + 1)
    await this.#change(message.id, message.contact, {...change, by: this.me, at})
    if (isGroup(message.contact)) this.#tellGroup(message.contact, {act: change.act, changed: at, ...wire})
    else this.#post(message.contact, change.act, {changed: at, ...wire})
  }

  /** Takes a message out of our own copy of the chat. */
  async forget(message) {
    await this.#alter(message.id, () => null)
    if (message.kind === 'picture') await this.files?.dropPicture(message.picture.id)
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
    if (this.canWrite(key)) return this.#record({id: crypto.randomUUID(), contact: key, mine: true, kind, at: this.#now(), ...data})
  }

  /** Tells someone that they missed a call, also if they only come online later. */
  missed(key, call) {
    if (this.accepted(key)) this.#post(key, 'missed', {call})
  }

  async read(key) {
    const talk = this.talk(key)
    if (talk?.unread) await this.#saveTalk({...talk, unread: 0})
  }

  async setProfile(profile) {
    this.#profile = profile
    for (const c of this.contacts.values()) if (c.state === 'accepted') this.#post(c.key, 'profile', this.#card())
    for (const [key, group] of this.groups) {
      if (this.inGroup(key) && group.members[this.me].name !== profile.name) await this.#changeGroup(key, g => setMember(g, profile, true, this.me))
    }
  }

  setBusy(busy) {
    if (busy === this.#busy) return
    this.#busy = busy
    this.#hello('here')
  }

  /** Short-lived messages, such as call requests. They are lost if the other person is offline. */
  signal(key, type, data = {}) {
    return this.#mailbox?.send(key, {id: crypto.randomUUID(), type, data, at: this.#now()})
  }

  /** The same, to everyone in a chat who is online. */
  signalTalk(key, type, data = {}) {
    for (const to of this.others(key)) if (this.online(to)) this.signal(to, type, isGroup(key) ? {...data, g: key} : data)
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
    for (const [key, {at}] of this.#online) if (now - at >= GONE_MS) this.#isGone(key)
  }

  // ---------- Receiving ----------

  /** One message at a time, so two about the same contact can't overwrite each other. */
  receive(from, message, kept) {
    this.#work = this.#work.then(() => this.#receive(from, message, kept)).catch(err => console.error('Message', err))
    return this.#work
  }

  async #receive(from, {id, type, data, at}, kept) {
    if (typeof id !== 'string' || id.length > 64 || typeof at !== 'number') return
    if (!kept) return type === 'ack' ? this.#onAck(from, data) : this.#onLive(from, type, data, at)
    if (!this.#mayWrite(from, type, data)) return
    const mark = `${from}:${id}`
    if (!this.#seen.has(mark)) {
      if (type === 'request') await this.#onRequest(from, data, at)
      else if (type === 'accept') await this.#onAccept(from, data, at)
      else if (type === 'profile') await this.#update(from, data, at)
      else if (type === 'group') await this.#onGroup(from, data, at)
      else if (type === 'text' && data?.offer && this.files) await this.files.offered(from, data.offer)
      else if (type === 'text') await this.#onSay(from, mark, from, data, at)
      else if (type === 'withdraw') await this.files?.withdrawn(from, data?.id)
      else if (type === 'got') await this.files?.delivered(from, data?.id)
      else if (type === 'missed') await this.#arrived(from, {id: mark, contact: from, kind: 'missed'}, at)
      else await this.#onChange(from, from, type, data, at)
      this.#seen.add(mark)
      await this.#db.put('seen', {id: mark, at: this.#now()})
    }
    this.signal(from, 'ack', {id})
  }

  #onLive(from, type, data, at) {
    const accepted = this.accepted(from)
    // A relay could play an old call request back to us, so only new ones count.
    if (!(accepted || this.#comember(from)) || Math.abs(this.#now() - at) > 5 * 60_000) return
    if (type === 'bye') return this.#isGone(from)
    this.#isHere(from, type === 'here' ? data?.busy === true : undefined)
    if (type === 'here') {
      this.#knowVersion(from, data?.v)
      return data?.ask && this.signal(from, 'here', this.#presence())
    }
    // Members of a group who aren't our contacts can only reach us about the group.
    const about = data?.g === undefined ? accepted || ['file', 'answer', 'cancel'].includes(type) : this.#shares(from, data.g)
    if (about) this.#emit('signal', {from, type, data, at})
  }

  /** Strangers can only ask to become a contact, and members of our groups can only write there. */
  #mayWrite(from, type, data) {
    if (type === 'request' || this.accepted(from)) return true
    if (type === 'accept') return this.contacts.get(from)?.state === 'sent'
    if (!this.#comember(from)) return false
    return type === 'group' || type === 'got' || type === 'withdraw' || (type === 'text' && Boolean(data?.offer))
  }

  async #onSay(from, id, contact, data, at) {
    const reply = cleanReply(data?.reply)
    const base = {id, contact, ...(isGroup(contact) && {from}), ...(reply && {reply})}
    if (data?.picture && this.files) {
      const picture = await this.files.expectPicture(from, data.picture, contact)
      if (picture) await this.#arrived(from, {...base, kind: 'picture', picture}, at)
    } else if (typeof data?.text === 'string') await this.#arrived(from, {...base, kind: 'text', text: data.text.slice(0, MAX_TEXT)}, at)
  }

  async #onGroup(from, data, at) {
    const raw = cleanGroup(data?.g)
    if (!raw) return
    const old = this.groups.get(raw.key)
    const known = old?.members[from]
    // Someone who has been removed can't talk their way back in. Only the others can let them in again.
    if (known ? !known.in : !this.accepted(from)) return
    const next = old ? mergeGroups(old, raw) : raw
    const wasIn = this.inGroup(raw.key)
    const isIn = Boolean(next.members[this.me]?.in)
    if (!wasIn && !isIn) return
    if (JSON.stringify(shareable(next)) !== (old && JSON.stringify(shareable(old)))) {
      await this.#saveGroup({unread: 0, at: this.#now(), ...old, ...next, hidden: false})
      if (wasIn) await this.#noteChanges(old, next, from)
      else {
        await this.#recordNote(raw.key, {what: 'joined', by: from, who: this.me})
        this.#hello('here', {ask: true})
        this.#emit('grouped', {group: this.groups.get(raw.key), by: from})
      }
    }
    if (!isIn || !next.members[from]?.in) return
    if (data.act === 'picture') await this.#onGroupPicture(raw.key, data.picture)
    else if (data.act === 'ask') return this.#onAsked(from, raw.key, data.id)
    this.#askForPicture(from, raw.key)
    if (data.act === 'say') {
      const id = cleanId(data.id) && `${from}:${data.id}`
      if (id && !(await this.#db.get('messages', id))) await this.#onSay(from, id, raw.key, data, at)
    } else if (data.act) await this.#onChange(from, raw.key, data.act, data, at)
  }

  async #onGroupPicture(key, raw) {
    const data = cleanPicture(raw)
    const {face} = lookOfGroup(this.groups.get(key))
    if (!data || !face || (await pictureId(data)) !== face.id) return
    await this.#saveGroup({...this.groups.get(key), picture: {id: face.id, data}})
  }

  /** The picture came before we did, or was lost on the way. Everyone in the group may have it. */
  #askForPicture(from, key) {
    const group = this.groups.get(key)
    const {face} = lookOfGroup(group)
    const mark = `${from}/${key}/${face?.id}`
    if (!face || group.picture?.id === face.id || this.#asked.has(mark)) return
    this.#asked.add(mark)
    this.#tellGroup(key, {act: 'ask', id: face.id}, undefined, [from])
  }

  #onAsked(from, key, id) {
    const {picture} = this.groups.get(key)
    if (picture && picture.id === id) this.#tellGroup(key, {act: 'picture', picture: picture.data}, undefined, [from])
  }

  async #onChange(from, contact, act, data, at) {
    const sent = typeof data?.changed === 'number' ? Math.min(data.changed, this.#now()) : at
    const change = cleanChange(act, from, data, sent, MAX_TEXT)
    // Only reactions can be about someone else's message.
    const ref = act === 'react' ? cleanRef(data?.of) : cleanId(data?.id) && {by: from, id: data.id}
    if (change && ref) await this.#change(this.localId(ref), contact, change)
  }

  async #change(id, contact, change) {
    let picture = null
    const found = await this.#alter(id, message => {
      if (message.contact !== contact) return message
      if (change.act === 'delete') picture = message.picture
      return applyChange(message, change)
    })
    if (picture) await this.files?.dropPicture(picture.id)
    if (found) return
    // Relays hand out what they have kept in any order, so this may have come before the message itself.
    const early = (await this.#db.get('early', id)) ?? {id, contact, changes: []}
    if (early.contact !== contact || early.changes.length >= 30) return
    await this.#db.put('early', {...early, at: this.#now(), changes: [...early.changes, change]})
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
    await this.#save({key: from, unread: 0, at: this.#now(), ...contact, state: 'incoming', name: cleanName(card?.name) || 'Ukendt', ...cleanLook(card)})
    this.#emit('request', {contact: this.contacts.get(from)})
  }

  async #onAccept(from, card, at) {
    const isNew = !this.accepted(from)
    if (isNew) await this.#befriend(from)
    await this.#update(from, card, at)
  }

  async #update(key, card, at) {
    this.#knowVersion(key, card?.v)
    const contact = this.contacts.get(key)
    if (at < (contact.cardAt ?? 0)) return
    await this.#save({...contact, name: cleanName(card?.name) || contact.name || 'Ukendt', ...cleanLook(card), cardAt: at})
  }

  #knowVersion(key, v) {
    const contact = this.contacts.get(key)
    if (Number.isInteger(v) && contact && contact.v !== v) this.#save({...contact, v})
  }

  async #arrived(from, message, at) {
    // Someone with a clock that runs ahead shouldn't stay at the bottom of the chat.
    let full = {...message, mine: false, at: Math.min(at, this.#now())}
    const early = await this.#db.get('early', message.id)
    if (early?.contact === message.contact) {
      for (const change of early.changes) full = applyChange(full, change)
      await this.#db.delete('early', message.id)
      if (full.kind === 'deleted' && message.picture) await this.files?.dropPicture(message.picture.id)
    }
    await this.#record(full, full.kind === 'deleted' ? 0 : 1)
  }

  async #onAck(from, data) {
    const mail = this.#outbox.get(data?.id)
    if (mail?.to !== from) return
    await this.#forget(mail)
    await this.#setStatus(mail, 'delivered')
  }

  #isHere(key, busy) {
    const before = this.online(key)
    const wasBusy = this.#online.get(key)?.busy ?? false
    this.#online.set(key, {at: this.#now(), busy: busy ?? wasBusy})
    if (before) return void (wasBusy !== (busy ?? wasBusy) && this.#emit('change'))
    this.#emit('change')
    this.#emit('arrived', {key})
    for (const mail of this.#outbox.values()) {
      if (mail.to === key && this.#now() - mail.sentAt > 5000) this.#dispatch(mail)
    }
  }

  #isGone(key) {
    if (!this.#online.delete(key)) return
    this.#emit('change')
    this.#emit('left', {key})
  }

  // ---------- Sending ----------

  #card() {
    const {name, picture, style, motion} = this.#profile
    return {name, picture, ...(style && {style}), ...(motion && {motion}), v: PROTOCOL}
  }

  #presence() {
    return {v: PROTOCOL, busy: this.#busy}
  }

  #hello(type, data) {
    const all = new Set([...this.contacts.values()].filter(c => c.state === 'accepted').map(c => c.key))
    for (const key of this.groups.keys()) if (this.inGroup(key)) for (const k of this.others(key)) all.add(k)
    for (const key of all) this.signal(key, type, {...data, ...this.#presence()})
  }

  /** `message` is the id of the message in the chat that this carries, if any. */
  #post(to, type, data, id = crypto.randomUUID(), message) {
    const mail = {id, to, type, data, message, at: this.#now(), sentAt: 0, taken: false}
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
    await this.#setStatus(mail, 'sent')
  }

  async #giveUp(mail) {
    await this.#forget(mail)
    await this.#setStatus(mail, 'failed')
  }

  #forget(mail) {
    this.#outbox.delete(mail.id)
    return this.#db.delete('outbox', mail.id)
  }

  async #dropOutbox(key) {
    for (const mail of this.#outbox.values()) if (mail.to === key && mail.type !== 'group') await this.#forget(mail)
  }

  // ---------- Saving ----------

  async #befriend(key) {
    await this.#save({...this.contacts.get(key), state: 'accepted', at: this.#now()})
    this.signal(key, 'here', {ask: true, ...this.#presence()})
  }

  async #save(contact) {
    this.contacts.set(contact.key, contact)
    this.#emit('change')
    await this.#db.put('contacts', contact)
  }

  async #saveGroup(group) {
    this.groups.set(group.key, group)
    this.#emit('change')
    await this.#db.put('groups', group)
  }

  #saveTalk(talk) {
    return isGroup(talk.key) ? this.#saveGroup(talk) : this.#save(talk)
  }

  #summary({id, at, kind, mine, from, text, by, who, whoName, what, seconds}) {
    return {id, at, kind, mine, from, by, who, whoName, what, seconds, text: text?.slice(0, 120)}
  }

  async #record(message, unread = 0) {
    await this.#db.put('messages', message)
    const talk = this.talk(message.contact)
    if (!talk) return
    const last = message.at >= (talk.last?.at ?? 0) ? this.#summary(message) : talk.last
    await this.#saveTalk({...talk, last, unread: talk.unread + unread})
    this.#emit('message', {contact: message.contact, message, isNew: true})
  }

  /**
   * Changes a stored message, one change at a time. change() returns the new version, or null to remove it.
   * Resolves to false if there is no such message.
   */
  #alter(id, change) {
    const work = this.#altering.catch(() => {}).then(async () => {
      const old = await this.#db.get('messages', id)
      if (!old) return false
      const next = change(old)
      if (next === old) return true
      if (next) await this.#db.put('messages', next)
      else await this.#db.delete('messages', id)
      const talk = this.talk(old.contact)
      if (talk?.last && (talk.last.id === id || (!talk.last.id && talk.last.at === old.at))) {
        const [newest] = next ? [next] : await this.#db.messages(old.contact, 1)
        await this.#saveTalk({...this.talk(old.contact), last: newest && this.#summary(newest)})
      }
      this.#emit('message', {contact: old.contact, message: next ?? old, gone: !next, isNew: false})
      return true
    })
    this.#altering = work
    return work
  }

  async #setStatus(mail, status) {
    // Before 0.6.0, a letter and its message always had the same id.
    const id = mail.message ?? (mail.type === 'text' ? mail.id : null)
    if (!id) return
    await this.#alter(id, message => {
      if (message.status === 'delivered') return message
      if (!message.to) return {...message, status}
      if (status === 'delivered' && !message.got.includes(mail.to)) message = {...message, got: [...message.got, mail.to]}
      return {...message, status: message.to.every(k => message.got.includes(k)) ? 'delivered' : status === 'delivered' ? 'sent' : status}
    })
  }

  #emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, {detail}))
  }
}
