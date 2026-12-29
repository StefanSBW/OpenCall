import {reactionsOf} from './changes.js'
import {openEmojis, openMenu, placeBeside, quickEmojis, usedEmoji} from './emoji.js'
import {contactCode} from './envelope.js'
import {isOnlyEmoji, parseText, plainText} from './format.js'
import {GifPanel} from './gifs.js'
import {isGroup} from './groups.js'
import {icons} from './icons.js'
import {youtubeId} from './sites.js'
import {$, drawChat, drawName, make, notify, setAvatar} from './ui.js'

const PAGE = 100
const TYPING_MS = 3000 // how often we tell that we are writing
const TYPED_MS = 6000 // how long it is shown
const RUN_MS = 5 * 60_000 // messages closer together than this belong together
const STATUS = {sending: 'Sendes…', sent: 'Sendt', delivered: 'Leveret', failed: 'Ikke leveret'}
const clock = new Intl.DateTimeFormat('da', {hour: '2-digit', minute: '2-digit'})
const weekday = new Intl.DateTimeFormat('da', {weekday: 'long', day: 'numeric', month: 'long'})
const shortDay = new Intl.DateTimeFormat('da', {day: 'numeric', month: 'short'})
const names = new Intl.ListFormat('da')

const daysAgo = at => Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000)
const capital = text => text[0].toUpperCase() + text.slice(1)
const dayName = at => ['I dag', 'I går'][daysAgo(at)] ?? capital(weekday.format(at))
export const listTime = at => (daysAgo(at) === 0 ? clock.format(at) : daysAgo(at) === 1 ? 'I går' : shortDay.format(at))
const callLength = s => (s < 60 ? 'under et minut' : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} t ${Math.round((s % 3600) / 60)} min`)
const isEvent = m => !['text', 'picture', 'deleted'].includes(m.kind)

export const nameOf = person => (isGroup(person?.key) ? person.name.v || 'Gruppe' : person?.name || `${contactCode(person.key).slice(0, 12)}…`)
/** What setAvatar and drawName need to show a contact or a group. */
export const lookOf = (people, talk) =>
  isGroup(talk.key)
    ? {...people.groupLook(talk.key), key: talk.key.slice(2), group: talk.key, name: nameOf(talk)}
    : {key: talk.key, picture: talk.picture ?? '', style: talk.style, name: nameOf(talk)}

/** Text with its formatting. Nothing in a message is ever treated as HTML. */
export const drawText = (text, people = [], me = '') => {
  const draw = part => {
    if (typeof part === 'string') return part
    const {kind, text, parts} = part
    if (kind === 'link') return Object.assign(make('a', '', text), {href: text, target: '_blank', rel: 'noreferrer'})
    if (kind === 'code') return make('code', '', text)
    if (kind === 'block') return make('pre', '', text)
    if (kind === 'mention') return make('span', `mention ${text.toLowerCase() === me.toLowerCase() ? 'you' : ''}`, `@${text}`)
    const el = make({bold: 'strong', italic: 'em', strike: 's', quote: 'blockquote'}[kind] ?? 'span', kind === 'spoiler' ? 'spoiler' : '')
    el.append(...parts.map(draw))
    if (kind === 'spoiler') {
      el.tabIndex = 0
      el.role = 'button'
      el.title = 'Vis skjult tekst'
      el.onclick = el.onkeydown = e => {
        if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return
        if (el.classList.contains('open')) return
        e.preventDefault()
        el.classList.add('open')
      }
    }
    return el
  }
  const out = document.createDocumentFragment()
  out.append(...parseText(text, people).map(draw))
  return out
}

/** The list of contacts and groups, and the chat with the selected one. */
export class TalkView {
  open = null
  #people
  #calls
  #actions
  #drafts = new Map()
  #shown = [] // messages on screen, oldest first
  #limit = PAGE
  #more = false
  #files
  #attached = [] // pictures waiting to be sent: {file, url}
  #photos = new Map() // picture id → its element, kept so pictures don't blink when the chat is redrawn
  #about = null // {what: 'reply' | 'edit', message}
  #typing = new Map() // chat → Map(person → when)
  #toldTyping = 0
  #faces = new Map() // who → their picture in the list, kept so one that moves doesn't start over
  #newFrom = null // the first unread message when the chat was opened

  /** actions: {open(key), share(files, keys), joinGroup(key), menu(key) → items, watch(address) or null} */
  constructor({people, files, calls, actions}) {
    this.#people = people
    this.#files = files
    this.#calls = calls
    this.#actions = actions
    for (const [id, icon] of [['attach', 'attach'], ['open-gifs', 'gif'], ['emoji', 'smile'], ['back', 'back'], ['ring', 'phone'], ['ring-video', 'cam'], ['talk-more', 'more'], ['send', 'send'], ['about-close', 'close'], ['to-end', 'down']]) $(id).innerHTML = icons[icon]
    $('attach').onclick = () => $('chat-file').click()
    $('chat-file').onchange = () => {
      this.attach([...$('chat-file').files])
      $('chat-file').value = ''
    }
    $('text').onpaste = e => {
      if (!e.clipboardData.files.length) return
      e.preventDefault()
      this.attach([...e.clipboardData.files])
    }
    files.addEventListener('change', ({detail}) => this.#photos.has(detail.id) && this.#drawPhoto(detail.id))
    $('back').onclick = () => this.show(null)
    $('talk-more').onclick = e => openMenu(e.currentTarget, actions.menu(this.open))
    $('emoji').onclick = e => openEmojis(e.currentTarget, emoji => this.#insert(emoji))
    const gifs = new GifPanel({files, send: gif => this.#sendGif(gif)})
    $('open-gifs').onclick = e => gifs.open(e.currentTarget)
    $('about-close').onclick = () => this.#setAbout(null)
    $('to-end').onclick = () => this.#toEnd()
    let atEnd = true
    $('messages').onscroll = () => {
      atEnd = this.#fromEnd() < 80
      $('to-end').hidden = this.#fromEnd() < 400
    }
    // A call above the chat, or a longer text under it, mustn't cover the newest messages.
    new ResizeObserver(() => atEnd && this.#toEnd()).observe($('messages'))
    $('composer').onsubmit = e => {
      e.preventDefault()
      this.#say()
    }
    $('text').onkeydown = e => this.#onKey(e)
    $('text').oninput = () => {
      this.#fitText()
      this.#suggest()
      this.#tellTyping()
    }
    // Another window in front takes the focus too, but then the field is still the active one here.
    $('text').onblur = () => setTimeout(() => document.activeElement !== $('text') && ($('mentions').hidden = true), 150)
    people.addEventListener('change', () => this.render())
    calls.addEventListener('change', () => this.render())
    people.addEventListener('message', ({detail}) => this.#onMessage(detail))
    people.addEventListener('signal', ({detail: {from, type, data, at}}) => type === 'typing' && this.#onTyping(from, data?.g ?? from, data?.stop === true, at))
    addEventListener('focus', () => this.#markRead())
    setInterval(() => this.#drawTyping(), 1000)
    this.render()
  }

  /** What has been written but not sent, to be kept when the page is loaded again. */
  get drafts() {
    this.#keepDraft()
    return [...this.#drafts]
  }
  set drafts(list) {
    this.#drafts = new Map(list)
  }
  #keepDraft() {
    // While a message is being edited, the draft has already been put aside.
    if (this.open && this.#about?.what !== 'edit') this.#drafts.set(this.open, $('text').value)
  }

  async show(key, {at, focus = true} = {}) {
    this.#keepDraft()
    if (key !== this.open) this.#dropAttached()
    this.open = key && this.#people.canOpen(key) ? key : null
    const {unread, muted} = this.#people.talk(this.open) ?? {}
    $('app').classList.remove('filing')
    this.#photos.clear()
    this.#about = null
    $('about').hidden = true
    $('text').value = this.#drafts.get(this.open) ?? ''
    this.#limit = at ? Math.max(PAGE, (await this.#people.countSince(key, at)) + 20) : Math.max(PAGE, (unread ?? 0) + 20)
    if (key !== this.open && key !== null) return // another one has been opened meanwhile
    this.#newFrom = unread ? {count: unread, muted} : null
    this.#shown = []
    this.render()
    this.#fitText()
    await this.#load()
    if (focus && this.open && this.visible) $('text').focus()
  }

  /** Opens a chat at one message. */
  async jumpTo(message) {
    if (message.contact !== this.open || !this.#shown.some(m => m.id === message.id)) await this.show(message.contact, {at: message.at})
    const el = $('messages').querySelector(`[data-id="${CSS.escape(message.id)}"]`)
    if (!el) return
    el.scrollIntoView({block: 'center'})
    el.classList.remove('found')
    requestAnimationFrame(() => el.classList.add('found'))
  }

  get visible() {
    return $('talk').offsetParent !== null
  }

  render() {
    if (this.open && !this.#people.canOpen(this.open)) {
      this.open = null
      $('messages').replaceChildren()
    }
    this.#renderList()
    this.#renderHead()
    this.#markRead()
  }

  /** Draws everything again, when names and pictures are to be shown in another way. */
  redraw() {
    this.render()
    if (this.open) this.#renderMessages()
  }

  // ---------- The list ----------

  #renderList() {
    const people = this.#people
    const newest = c => c.last?.at ?? c.at
    const sorted = list => list.sort((a, b) => newest(b) - newest(a))
    const by = state => sorted([...people.contacts.values()].filter(c => c.state === state))
    const groups = sorted([...people.groups.values()].filter(g => !g.hidden))
    const active = document.activeElement?.closest?.('#people [data-key]')?.dataset.key
    const requests = by('incoming')
    $('requests').replaceChildren(...requests.map(c => this.#request(c)))
    $('groups').replaceChildren(...groups.map(g => this.#group(g)))
    $('contacts').replaceChildren(...by('accepted').map(c => this.#row(c)), ...by('sent').map(c => this.#waiting(c)))
    $('groups-head').hidden = !groups.length && !by('accepted').length
    if (active) $('people').querySelector(`button[data-key="${active}"]`)?.focus()
  }

  #lines(talk, bottom) {
    const lines = make('span', 'lines')
    const name = make('b')
    drawName(name, lookOf(this.#people, talk))
    lines.append(name, make('small', '', bottom))
    return lines
  }

  /** Is this a group where one of the others is online? */
  #anyone(key) {
    return isGroup(key) && this.#people.others(key).some(k => this.#people.online(k))
  }

  #avatar(talk, online) {
    const {key} = talk
    const avatar = this.#faces.get(key) ?? make('span', `avatar ${isGroup(key) ? 'crowd' : ''}`)
    this.#faces.set(key, avatar)
    setAvatar(avatar, lookOf(this.#people, talk), {moves: Boolean(online) || this.#anyone(key), away: this.#people.accepted(key) && !online})
    if (!online) return avatar
    const wrap = make('span', `online ${this.#people.busy(talk.key) ? 'busy' : ''}`)
    wrap.append(avatar)
    return wrap
  }

  /** One line about a message, for the list. */
  #describe(message, group) {
    const {kind, mine, text, seconds, from} = message
    if (kind === 'note') return this.#noteText(message)
    const who = kind === 'missed' || kind === 'call' ? '' : mine ? 'Dig: ' : group && from ? `${nameOf(this.#people.person(from))}: ` : ''
    if (kind === 'text') return who + plainText(text).replace(/\s+/g, ' ')
    if (kind === 'picture') return `${who}Billede`
    if (kind === 'deleted') return `${who}Slettet besked`
    if (kind === 'missed') return mine ? 'Intet svar' : 'Ubesvaret opkald'
    if (kind === 'call') return seconds === undefined ? 'Opkald' : `Opkald, ${callLength(seconds)}`
    return ''
  }

  #noteText({what, by, who, whoName, text}) {
    const {me} = this.#people
    const name = key => (key === me ? 'Du' : nameOf(this.#people.person(key)))
    const other = who === me ? 'dig' : who && nameOf({key: who, name: this.#people.person(who).name || whoName})
    if (what === 'made') return `${name(by)} oprettede gruppen`
    if (what === 'named') return `${name(by)} omdøbte gruppen til ${text}`
    if (what === 'pictured') return `${name(by)} skiftede gruppens billede`
    if (what === 'unpictured') return `${name(by)} fjernede gruppens billede`
    if (what === 'described') return text ? `${name(by)} skrev om gruppen: ${text}` : `${name(by)} fjernede gruppens beskrivelse`
    if (what === 'styled') return `${name(by)} gav gruppen et nyt udseende`
    if (what === 'joined') return `${name(by)} tilføjede ${other}`
    if (what === 'left') return by === who ? `${name(who)} forlod gruppen` : `${name(by)} fjernede ${other}`
    return ''
  }

  #row(talk) {
    const {key, last, unread, muted} = talk
    const group = isGroup(key)
    const online = !group && this.#people.online(key)
    const row = Object.assign(make('button', `contact ${muted ? 'muted' : ''}`), {type: 'button', onclick: () => this.#actions.open(key)})
    row.dataset.key = key
    row.setAttribute('aria-current', String(key === this.open))
    const state = group ? '' : this.#people.busy(key) ? ', vil ikke forstyrres' : online ? ', online' : ', offline'
    row.setAttribute('aria-label', `${nameOf(talk)}${state}${unread ? `, ${unread} ulæste` : ''}`)
    const typing = this.#typers(key).length > 0
    const preview = typing ? 'Skriver…' : last ? this.#describe(last, group) : group ? 'Ingen beskeder endnu' : online ? 'Online' : 'Offline'
    const side = make('span', 'side')
    if (last) side.append(make('small', '', listTime(last.at)))
    if (unread) side.append(make('span', 'badge', unread > 99 ? '99+' : String(unread)))
    else if (muted) side.insertAdjacentHTML('beforeend', icons.bellOff)
    row.append(this.#avatar(talk, online), this.#lines(talk, preview), side)
    return row
  }

  #group(group) {
    const row = this.#row(group)
    const inside = this.#calls.inside(group.key)
    const mine = this.#calls.isMine(group.key)
    if (!inside.length && !mine) return row
    const box = make('div', 'group-row')
    const call = make('div', 'inside')
    const faces = make('span', 'faces')
    for (const key of [...(mine ? [this.#people.me] : []), ...inside]) {
      const face = make('span', 'avatar')
      const person = this.#people.person(key)
      setAvatar(face, {...person, key, name: nameOf({...person, key})})
      face.title = key === this.#people.me ? 'Dig' : nameOf({...person, key})
      faces.append(face)
    }
    call.append(faces, make('small', '', mine ? 'Du er med' : 'I opkald nu'))
    if (!mine) call.append(Object.assign(make('button', 'join', 'Hop ind'), {type: 'button', onclick: () => this.#actions.joinGroup(group.key)}))
    box.append(row, call)
    return box
  }

  #request(contact) {
    const row = make('div', 'contact request')
    const yes = Object.assign(make('button', 'primary', 'Accepter'), {type: 'button'})
    const no = Object.assign(make('button', '', 'Afvis'), {type: 'button'})
    yes.onclick = () => this.#people.accept(contact.key).then(() => this.#actions.open(contact.key))
    no.onclick = () => this.#people.decline(contact.key)
    const answers = make('span', 'answers')
    answers.append(yes, no)
    row.append(this.#avatar(contact), this.#lines(contact, 'Vil være din kontakt'), answers)
    return row
  }

  #waiting(contact) {
    const row = make('div', 'contact pending')
    const undo = Object.assign(make('button', 'link', 'Fortryd'), {type: 'button', onclick: () => this.#people.remove(contact.key)})
    row.append(this.#avatar(contact), this.#lines(contact, 'Afventer svar'), undo)
    return row
  }

  // ---------- Chat ----------

  #renderHead() {
    const people = this.#people
    const talk = people.talk(this.open)
    $('talk').classList.toggle('empty', !talk)
    $('app').classList.toggle('talking', Boolean(talk))
    if (!talk) {
      drawChat($('messages'))
      const none = ![...people.contacts.values()].some(c => c.state !== 'ignored') && !people.groups.size
      $('no-talk').querySelector('h2').textContent = none ? 'Tilføj din første kontakt' : 'Vælg en samtale'
      $('no-talk').querySelector('p').textContent = none
        ? 'Send din kontaktkode til en ven, eller indsæt den, du har fået.'
        : 'Skriv sammen, ring op, eller hop ind i en gruppes opkald.'
      $('first-steps').hidden = !none
      return
    }
    const group = isGroup(this.open)
    const name = nameOf(talk)
    const avatar = $('talk-head').querySelector('.avatar')
    avatar.classList.toggle('crowd', group)
    const away = !group && !people.online(this.open)
    const look = lookOf(people, talk)
    setAvatar(avatar, look, {moves: group ? this.#anyone(this.open) : !away, away})
    drawName($('talk-name'), look)
    drawChat($('messages'), group ? look : {})
    const online = group ? people.others(this.open).filter(k => people.online(k)).length : people.online(this.open)
    const member = people.canWrite(this.open)
    const count = group ? people.others(this.open).length + (member ? 1 : 0) : 0
    $('talk-status').textContent = !group
      ? people.busy(this.open) ? 'Vil ikke forstyrres' : online ? 'Online' : 'Offline'
      : member ? `${count} ${count === 1 ? 'medlem' : 'medlemmer'}${online ? ` · ${online === 1 ? '1 anden' : `${online} andre`} online` : ''}${look.about ? ` · ${look.about}` : ''}` : 'Du er ikke med længere'
    $('talk-status').title = look.about ?? ''
    $('talk-status').classList.toggle('on', Boolean(online) && !group && !people.busy(this.open))
    $('talk-status').classList.toggle('busy', !group && people.busy(this.open))
    const inCall = group && this.#calls.isMine(this.open)
    $('ring').title = group ? (inCall ? 'I er i gang' : 'Gå ind i gruppens opkald') : 'Ring op'
    $('ring').setAttribute('aria-label', $('ring').title)
    $('ring').classList.toggle('live', group && (inCall || this.#calls.inside(this.open).length > 0))
    $('toggle-crew').hidden = !group
    $('ring').hidden = $('ring-video').hidden = !member
    $('composer').hidden = !member
    $('no-write').hidden = member
    $('text').placeholder = `Skriv ${group ? 'i' : 'til'} ${name}`
    $('text').setAttribute('aria-label', $('text').placeholder)
    this.#drawTyping()
  }

  async #load() {
    const key = this.open
    if (!key) return $('messages').replaceChildren()
    const messages = await this.#people.messages(key, this.#limit + 1)
    if (key !== this.open) return
    this.#more = messages.length > this.#limit
    this.#shown = messages.slice(-this.#limit)
    if (this.#newFrom?.count) {
      const theirs = this.#shown.filter(m => !m.mine && m.kind !== 'note' && m.kind !== 'deleted')
      this.#newFrom = {id: theirs.at(-this.#newFrom.count)?.id}
    }
    this.#renderMessages()
    const divider = $('messages').querySelector('.new')
    this.#toEnd()
    if (divider && divider.offsetTop < $('messages').scrollTop) divider.scrollIntoView({block: 'start'})
  }

  async #older() {
    const list = $('messages')
    const fromEnd = list.scrollHeight - list.scrollTop
    this.#limit += PAGE
    await this.#load()
    list.scrollTop = list.scrollHeight - fromEnd
  }

  #fromEnd() {
    const list = $('messages')
    return list.scrollHeight - list.scrollTop - list.clientHeight
  }
  #toEnd() {
    $('messages').scrollTop = $('messages').scrollHeight
    $('to-end').hidden = true
  }

  /** The names that can be mentioned in this chat. */
  #names() {
    return [this.#people.me, ...this.#people.others(this.open)].map(k => this.#people.person(k).name)
  }

  #renderMessages() {
    const out = []
    const group = isGroup(this.open)
    if (this.#more) out.push(Object.assign(make('button', 'link older', 'Vis ældre beskeder'), {type: 'button', onclick: () => this.#older()}))
    if (!this.#shown.length) out.push(make('p', 'hint none', group ? 'Skriv den første besked til gruppen.' : 'Skriv den første besked. Er din ven offline, prøver OpenCall igen, når I begge er på.'))
    const lastMine = this.#shown.findLast(m => m.mine && m.status)
    const sameRun = (a, b) => a && b && !isEvent(a) && !isEvent(b) && a.mine === b.mine && a.from === b.from && b.at - a.at < RUN_MS && daysAgo(a.at) === daysAgo(b.at) && b.id !== this.#newFrom?.id
    this.#shown.forEach((m, i) => {
      const before = this.#shown[i - 1]
      if (!before || daysAgo(before.at) !== daysAgo(m.at)) out.push(make('p', 'day', dayName(m.at)))
      if (m.id === this.#newFrom?.id) out.push(make('p', 'new', 'Nye beskeder'))
      if (isEvent(m)) {
        const line = make('p', `event ${m.kind}`)
        if (m.kind !== 'note') line.innerHTML = m.kind === 'missed' ? icons.phoneMissed : icons.phone
        line.append(`${this.#describe(m, group)}, ${clock.format(m.at)}`)
        return out.push(line)
      }
      out.push(this.#entry(m, {
        starts: !sameRun(before, m),
        showStatus: Boolean(m.status) && m.kind !== 'deleted' && m.mine && (m === lastMine || m.status === 'failed' || m.status === 'sending')
      }))
    })
    $('messages').replaceChildren(...out)
  }

  /** One message. Those that follow each other closely share one picture and name. */
  #entry(m, {starts, showStatus}) {
    const entry = make('div', `message ${m.mine ? 'mine' : 'theirs'} ${starts ? '' : 'follows'}`)
    entry.dataset.id = m.id
    const time = make('time', '', clock.format(m.at))
    if (starts) {
      const key = m.mine ? this.#people.me : (m.from ?? m.contact)
      const person = {...this.#people.person(key), key}
      const face = make('span', 'avatar')
      setAvatar(face, {...person, name: nameOf(person)})
      const name = make('b', 'who-wrote')
      drawName(name, person, nameOf(person))
      const line = make('span', 'wrote')
      line.append(name, time)
      entry.append(face, line)
    } else entry.append(time)
    if (m.reply && m.kind !== 'deleted') entry.append(this.#quote(m.reply))
    if (m.kind === 'picture') entry.append(this.#photo(m.picture))
    else {
      const text = make('p', m.kind === 'deleted' ? 'gone' : isOnlyEmoji(m.text) ? 'large' : '')
      if (m.kind === 'deleted') text.textContent = m.mine ? 'Du slettede beskeden' : 'Beskeden er slettet'
      else text.append(drawText(m.text, this.#names(), this.#people.person(this.#people.me).name))
      entry.append(text)
    }
    const reactions = reactionsOf(m)
    if (reactions.length) entry.append(this.#reactions(m, reactions))
    if (showStatus || (m.edited && m.kind === 'text')) {
      const status = m.to && m.status === 'sent' && m.got.length ? `Leveret til ${m.got.length} af ${m.to.length}` : STATUS[m.status]
      const line = [m.edited && m.kind === 'text' && 'Redigeret', showStatus && status].filter(Boolean).join(' · ')
      const small = make('small', showStatus && m.status === 'failed' ? 'error' : '', line)
      if (m.to?.length && m.got.length < m.to.length) small.title = `Mangler hos ${names.format(m.to.filter(k => !m.got.includes(k)).map(k => nameOf({...this.#people.person(k), key: k})))}`
      entry.append(small)
    }
    if (m.kind !== 'deleted' || !m.mine) entry.append(this.#tools(m))
    return entry
  }

  #quote(reply) {
    const id = this.#people.localId(reply)
    const original = this.#shown.find(m => m.id === id)
    const who = reply.by === this.#people.me ? 'Dig' : nameOf({...this.#people.person(reply.by), key: reply.by})
    const text = original?.kind === 'deleted' ? 'Slettet besked' : reply.kind === 'picture' ? 'Billede' : plainText(original?.text ?? reply.text)
    const quote = Object.assign(make('button', 'quoted'), {type: 'button', title: 'Gå til beskeden'})
    quote.append(make('b', '', who), make('span', '', text))
    quote.onclick = async () => {
      if (original) return this.jumpTo(original)
      const all = await this.#people.messages(this.open, Infinity)
      const found = all.find(m => m.id === id)
      if (found) this.jumpTo(found)
      else notify('Beskeden findes ikke længere på denne computer.')
    }
    return quote
  }

  #reactions(m, reactions) {
    const row = make('span', 'reactions')
    for (const [emoji, keys] of reactions) {
      const mine = keys.includes(this.#people.me)
      const chip = Object.assign(make('button', mine ? 'mine' : ''), {type: 'button', onclick: () => this.#react(m, emoji)})
      chip.title = names.format(keys.map(k => (k === this.#people.me ? 'Dig' : nameOf({...this.#people.person(k), key: k}))))
      chip.setAttribute('aria-pressed', String(mine))
      chip.append(make('span', '', emoji), make('b', '', String(keys.length)))
      row.append(chip)
    }
    return row
  }

  /** Can everyone in this chat see replies, reactions and so on? Older versions just leave them out. */
  #modern() {
    const old = this.#people.others(this.open).filter(k => !this.#people.modern(k))
    if (!old.length) return true
    notify(`${names.format(old.map(k => nameOf({...this.#people.person(k), key: k})))} skal opdatere OpenCall først.`)
    return false
  }

  #react(m, emoji) {
    if (!this.#modern()) return
    usedEmoji(emoji)
    this.#people.react(m, emoji)
  }

  #tools(m) {
    const bar = make('span', 'tools')
    const add = (icon, title, act) => {
      const b = Object.assign(make('button', 'icon'), {type: 'button', title, innerHTML: icons[icon]})
      b.setAttribute('aria-label', title)
      b.onclick = () => act(b)
      bar.append(b)
    }
    if (m.kind !== 'deleted' && this.#people.canWrite(this.open)) {
      add('smile', 'Reagér', b => this.#quickReact(b, m))
      add('reply', 'Svar', () => this.#setAbout({what: 'reply', message: m}))
    }
    add('more', 'Mere', b => openMenu(b, this.#menu(m)))
    return bar
  }

  #menu(m) {
    const writable = this.#people.canWrite(this.open)
    const picture = m.kind === 'picture' && this.#files.all.get(m.picture.id)
    const gif = picture?.state === 'have' && this.#files.constructor.isGif(picture.mime) ? picture : null
    const video = m.kind === 'text' && this.#actions.watch() ? (m.text.match(/https?:\/\/\S+/g) ?? []).find(youtubeId) : null
    return [
      video && [icons.watch, 'Se sammen i opkaldet', () => this.#actions.watch()(video)],
      m.kind === 'text' && [icons.copy, 'Kopiér tekst', () => navigator.clipboard.writeText(m.text)],
      gif && [icons.gif, 'Gem i mine GIF’er', () => this.#keepGif(gif.id)],
      m.mine && writable && m.kind === 'text' && [icons.edit, 'Redigér', () => this.#modern() && this.#setAbout({what: 'edit', message: m})],
      m.mine && writable && m.kind !== 'deleted' && [icons.remove, 'Slet for alle', () => this.#modern() && this.#people.retract(m), true],
      [icons.close, 'Fjern kun hos mig', () => this.#people.forget(m), true]
    ]
  }

  #quickReact(anchor, m) {
    const bar = $('quick-react')
    const buttons = quickEmojis(isGroup(this.open) ? this.#people.groupLook(this.open).emoji : '').map(emoji => Object.assign(make('button', '', emoji), {type: 'button', onclick: () => {
      bar.hidePopover()
      this.#react(m, emoji)
    }}))
    const more = Object.assign(make('button', 'icon'), {type: 'button', title: 'Flere', innerHTML: icons.plus, onclick: () => {
      bar.hidePopover()
      openEmojis(anchor, emoji => this.#react(m, emoji))
    }})
    more.setAttribute('aria-label', 'Flere emojis')
    bar.replaceChildren(...buttons, more)
    bar.showPopover()
    placeBeside(bar, anchor)
    buttons[0].focus()
  }

  #onMessage({contact, message, isNew, gone}) {
    if (isNew && !message.mine && this.#typing.get(contact)?.delete(message.from ?? contact)) this.#renderList()
    if (contact !== this.open) return
    const atEnd = this.#fromEnd() < 80
    const i = this.#shown.findIndex(m => m.id === message.id)
    if (gone) this.#shown = this.#shown.filter(m => m.id !== message.id)
    else if (i >= 0) this.#shown[i] = message
    else if (isNew) {
      this.#shown.push(message)
      this.#shown.sort((a, b) => a.at - b.at)
      if (message.mine) this.#newFrom = null
    }
    const {scrollTop} = $('messages')
    this.#renderMessages()
    $('messages').scrollTop = scrollTop
    if (atEnd || (isNew && message.mine)) this.#toEnd()
    this.#drawTyping()
  }

  #markRead() {
    if (this.open && document.hasFocus() && this.visible) this.#people.read(this.open)
  }

  // ---------- Who is writing ----------

  #typers(key) {
    const all = this.#typing.get(key)
    if (!all) return []
    for (const [who, at] of all) if (Date.now() - at > TYPED_MS) all.delete(who)
    return [...all.keys()]
  }

  #onTyping(from, key, stop, at) {
    // Relays can deliver this after the message that was being written.
    const {last} = this.#people.talk(key) ?? {}
    if (last && !last.mine && (last.from ?? key) === from && at <= last.at) return
    const all = this.#typing.get(key) ?? new Map()
    const before = all.has(from)
    if (stop) all.delete(from)
    else all.set(from, Date.now())
    this.#typing.set(key, all)
    if (before === stop) this.#renderList()
    this.#drawTyping()
  }

  #wasTyping = false
  #drawTyping() {
    const who = this.open ? this.#typers(this.open).map(k => nameOf({...this.#people.person(k), key: k})) : []
    $('typing').textContent = who.length ? `${names.format(who)} skriver…` : ''
    const any = [...this.#typing.keys()].some(key => this.#typers(key).length)
    if (this.#wasTyping && !any) this.#renderList()
    this.#wasTyping = any
  }

  #tellTyping() {
    if (!$('text').value && this.#toldTyping) {
      this.#toldTyping = 0
      return this.#people.signalTalk(this.open, 'typing', {stop: true})
    }
    if (!$('text').value.trim() || this.#about?.what === 'edit' || Date.now() - this.#toldTyping < TYPING_MS) return
    this.#toldTyping = Date.now()
    this.#people.signalTalk(this.open, 'typing')
  }

  // ---------- Pictures ----------

  /** Pictures wait above the text field until the message is sent. Other files are offered as shared files. */
  attach(files) {
    if (!this.open || !files.length || !this.#people.canWrite(this.open)) return
    const pictures = files.filter(f => this.#files.constructor.isPicture(f))
    const others = files.filter(f => !pictures.includes(f))
    for (const file of pictures.slice(0, 10 - this.#attached.length)) this.#attached.push({file, url: URL.createObjectURL(file)})
    this.#drawAttached()
    if (others.length) this.#actions.share(others, this.#people.others(this.open))
    else $('text').focus()
  }

  #dropAttached() {
    for (const {url} of this.#attached.splice(0)) URL.revokeObjectURL(url)
    this.#drawAttached()
  }

  #drawAttached() {
    $('attached').hidden = !this.#attached.length
    $('attached').replaceChildren(...this.#attached.map(item => {
      const box = make('span', 'attachment')
      const drop = Object.assign(make('button'), {type: 'button', title: 'Fjern', innerHTML: icons.close})
      drop.setAttribute('aria-label', `Fjern ${item.file.name}`)
      drop.onclick = () => {
        this.#attached.splice(this.#attached.indexOf(item), 1)
        URL.revokeObjectURL(item.url)
        this.#drawAttached()
      }
      box.append(Object.assign(new Image(), {src: item.url, alt: item.file.name}), drop)
      return box
    }))
  }

  #photo({id, w, h, name}) {
    let button = this.#photos.get(id)
    if (!button) {
      button = Object.assign(make('button', 'photo'), {type: 'button', title: name})
      button.onclick = () => this.#view(id)
      // The size is known before the picture arrives, so the chat doesn't jump.
      if (w && h) {
        const scale = Math.min(1, 360 / w, 320 / h)
        button.style.width = `${Math.max(60, Math.round(w * scale))}px`
        button.style.aspectRatio = `${w} / ${h}`
      }
      this.#photos.set(id, button)
      this.#drawPhoto(id)
    }
    return button
  }

  #drawPhoto(id) {
    const button = this.#photos.get(id)
    const file = this.#files.all.get(id)
    const have = file?.state === 'have'
    button.disabled = !have
    if (have) {
      if (!button.querySelector('img')) button.replaceChildren(Object.assign(new Image(), {src: this.#files.address(file), alt: file.name}))
      return
    }
    const gone = !file || file.state === 'gone'
    if (gone) button.style.aspectRatio = button.style.width = ''
    const part = this.#files.progress.get(id)
    const text = gone ? 'Billedet findes ikke længere' : part ? `Henter ${Math.floor((part.bytes / file.size) * 100)} %` : 'Hentes, når I begge er online'
    button.replaceChildren(make('span', '', text))
  }

  #view(id) {
    const file = this.#files.all.get(id)
    Object.assign($('viewer').querySelector('img'), {src: this.#files.address(file), alt: file.name})
    $('save-picture').onclick = () =>
      this.#files.savePicture(id).catch(err => {
        console.warn('save', err)
        notify('Billedet kunne ikke gemmes. Prøv en anden mappe.')
      })
    $('viewer').showModal()
  }

  async #sendGif(gif) {
    if (!this.open || !this.#people.canWrite(this.open)) return
    $('text').focus()
    await this.#files.sendGif(this.open, gif.id).catch(err => {
      console.warn('gif', err)
      notify('GIF’en kunne ikke sendes.')
    })
  }

  async #keepGif(id) {
    try {
      notify((await this.#files.keepGif(id)) ? 'Gemt i din GIF-samling.' : 'Den er allerede i din samling.', 3000)
    } catch (err) {
      console.warn('gif', err)
      notify('GIF’en kunne ikke gemmes.')
    }
  }

  async #sendAttached(key) {
    const items = this.#attached.splice(0)
    this.#drawAttached()
    for (const {file, url} of items) {
      URL.revokeObjectURL(url)
      await this.#files.sendPicture(key, file, file.name).catch(err => {
        console.warn('picture', err)
        notify(`${file.name} kunne ikke sendes.`)
      })
    }
  }

  // ---------- Writing ----------

  #setAbout(about) {
    const was = this.#about
    this.#about = about
    $('about').hidden = !about
    if (was?.what === 'edit') $('text').value = this.#drafts.get(this.open) ?? ''
    if (!about) return this.#fitText()
    const {what, message} = about
    if (what === 'edit') {
      if (was?.what !== 'edit') this.#drafts.set(this.open, $('text').value)
      $('text').value = message.text
    }
    $('about').querySelector('b').textContent = what === 'edit' ? 'Redigér besked' : `Svar til ${message.mine ? 'dig selv' : nameOf({...this.#people.person(message.from ?? message.contact), key: message.from ?? message.contact})}`
    $('about').querySelector('span').textContent = message.kind === 'picture' ? 'Billede' : plainText(message.text)
    this.#fitText()
    $('text').focus()
  }

  #insert(text) {
    const field = $('text')
    field.focus()
    field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end')
    field.dispatchEvent(new Event('input'))
  }

  #onKey(e) {
    if (e.isComposing) return
    if (!$('mentions').hidden && ['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) {
      e.preventDefault()
      const all = [...$('mentions').children]
      const at = all.findIndex(b => b.ariaSelected === 'true')
      if (e.key === 'Escape') $('mentions').hidden = true
      else if (e.key === 'Enter' || e.key === 'Tab') all[at].click()
      else all.forEach((b, i) => (b.ariaSelected = String(i === (at + (e.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length)))
      return
    }
    if (e.key === 'Escape' && this.#about) {
      e.preventDefault()
      return this.#setAbout(null)
    }
    if (e.key === 'ArrowUp' && !$('text').value && !this.#about) {
      const last = this.#shown.findLast(m => m.mine && m.kind === 'text')
      if (!last || !this.#modern()) return
      e.preventDefault()
      return this.#setAbout({what: 'edit', message: last})
    }
    if (e.key !== 'Enter' || e.shiftKey) return
    e.preventDefault()
    this.#say()
  }

  /** Offers the members of a group when an @ has been written. */
  #suggest() {
    const field = $('text')
    const box = $('mentions')
    const found = isGroup(this.open) && /(?:^|\s)@([^\s@]{0,30})$/.exec(field.value.slice(0, field.selectionStart))
    const start = found && found[1].toLocaleLowerCase('da')
    const people = found ? this.#people.others(this.open).map(k => ({...this.#people.person(k), key: k})).filter(p => p.name && p.name.toLocaleLowerCase('da').startsWith(start)) : []
    box.hidden = !people.length
    box.replaceChildren(...people.map((p, i) => {
      const b = Object.assign(make('button', 'contact'), {type: 'button', ariaSelected: String(i === 0)})
      b.role = 'option'
      const face = make('span', 'avatar')
      setAvatar(face, p)
      b.append(face, make('b', '', p.name))
      b.onclick = () => {
        box.hidden = true
        field.focus()
        field.setRangeText(`@${p.name} `, field.selectionStart - start.length - 1, field.selectionStart, 'end')
        this.#fitText()
      }
      return b
    }))
  }

  async #say() {
    const text = $('text').value
    const key = this.open
    const about = this.#about
    if (about?.what === 'edit') {
      this.#setAbout(null)
      if (text.trim()) this.#people.edit(about.message, text)
      return
    }
    if (!key || (!text.trim() && !this.#attached.length)) return
    if (about && !this.#modern()) return
    if (this.#attached.length) await this.#sendAttached(key)
    if (!text.trim() || this.open !== key) return
    $('text').value = ''
    this.#toldTyping = 0
    this.#setAbout(null)
    this.#fitText()
    this.#people.say(key, text, {reply: about?.message}).catch(err => {
      console.error(err)
      $('text').value = text
      notify('Beskeden kunne ikke gemmes på computeren. Prøv igen.')
    })
  }

  #fitText() {
    const text = $('text')
    text.style.height = 'auto'
    text.style.height = `${Math.min(text.scrollHeight + 2, 160)}px`
  }
}
