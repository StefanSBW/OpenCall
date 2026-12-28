import {icons} from './icons.js'
import {contactCode} from './envelope.js'
import {$, make, notify, setAvatar} from './ui.js'

const PAGE = 100
const STATUS = {sending: 'Sendes…', sent: 'Sendt', delivered: 'Leveret', failed: 'Ikke leveret'}
const clock = new Intl.DateTimeFormat('da', {hour: '2-digit', minute: '2-digit'})
const weekday = new Intl.DateTimeFormat('da', {weekday: 'long', day: 'numeric', month: 'long'})
const shortDay = new Intl.DateTimeFormat('da', {day: 'numeric', month: 'short'})

const daysAgo = at => Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000)
const capital = text => text[0].toUpperCase() + text.slice(1)
const dayName = at => ['I dag', 'I går'][daysAgo(at)] ?? capital(weekday.format(at))
const listTime = at => (daysAgo(at) === 0 ? clock.format(at) : daysAgo(at) === 1 ? 'I går' : shortDay.format(at))
const callLength = s => (s < 60 ? 'under et minut' : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} t ${Math.round((s % 3600) / 60)} min`)

export const nameOf = contact => contact?.name || `${contactCode(contact.key).slice(0, 12)}…`

const describe = ({kind, mine, text, seconds}) => {
  if (kind === 'text') return text
  if (kind === 'picture') return 'Billede'
  if (kind === 'missed') return mine ? 'Intet svar' : 'Ubesvaret opkald'
  if (kind === 'call') return seconds === undefined ? 'Opkald' : `Opkald, ${callLength(seconds)}`
  return ''
}

/** Text with its web addresses as links. Nothing in a message is ever treated as HTML. */
const withLinks = text => {
  const out = document.createDocumentFragment()
  let from = 0
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
    const url = m[0].replace(/[.,;:!?)\]]+$/, '')
    if (!URL.canParse(url)) continue
    out.append(text.slice(from, m.index), Object.assign(make('a', '', url), {href: url, target: '_blank', rel: 'noreferrer'}))
    from = m.index + url.length
  }
  out.append(text.slice(from))
  return out
}

/** The contact list and the chat with the selected contact. */
export class TalkView {
  open = null
  #people
  #drafts = new Map()
  #shown = [] // messages on screen, oldest first
  #limit = PAGE
  #more = false
  #files
  #share
  #attached = [] // pictures waiting to be sent: {file, url}
  #photos = new Map() // picture id → its element, kept so pictures don't blink when the chat is redrawn

  constructor({people, files, share}) {
    this.#people = people
    this.#files = files
    this.#share = share
    $('attach').innerHTML = icons.attach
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
    $('back').innerHTML = icons.back
    $('ring').innerHTML = icons.phone
    $('ring-video').innerHTML = icons.cam
    $('talk-more').innerHTML = icons.remove
    $('send').innerHTML = icons.send
    $('back').onclick = () => this.show(null)
    $('composer').onsubmit = e => {
      e.preventDefault()
      this.#say()
    }
    $('text').onkeydown = e => {
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return
      e.preventDefault()
      this.#say()
    }
    $('text').oninput = () => this.#fitText()
    people.addEventListener('change', () => this.render())
    people.addEventListener('message', ({detail}) => this.#onMessage(detail))
    addEventListener('focus', () => this.#markRead())
    this.render()
  }

  async show(key) {
    if (this.open) this.#drafts.set(this.open, $('text').value)
    if (key !== this.open) this.#dropAttached()
    this.open = key && this.#people.accepted(key) ? key : null
    $('home-inner').classList.remove('filing')
    this.#photos.clear()
    $('text').value = this.#drafts.get(this.open) ?? ''
    this.#limit = PAGE
    this.#shown = []
    this.render()
    this.#fitText()
    await this.#load()
    if (this.open && this.visible) $('text').focus()
  }

  get visible() {
    return $('talk').offsetParent !== null
  }

  render() {
    if (this.open && !this.#people.accepted(this.open)) {
      this.open = null
      $('messages').replaceChildren()
    }
    this.#renderList()
    this.#renderHead()
    this.#markRead()
  }

  // ---------- Contact list ----------

  #renderList() {
    const all = [...this.#people.contacts.values()]
    const newest = c => c.last?.at ?? c.at
    const by = state => all.filter(c => c.state === state).sort((a, b) => newest(b) - newest(a))
    const incoming = by('incoming')
    const accepted = by('accepted')
    const sent = by('sent')
    const active = document.activeElement?.closest?.('#contacts [data-key]')?.dataset.key
    $('contacts').replaceChildren(
      ...incoming.map(c => this.#request(c)),
      ...accepted.map(c => this.#row(c)),
      ...sent.map(c => this.#waiting(c))
    )
    if (active) $('contacts').querySelector(`button[data-key="${active}"]`)?.focus()
  }

  #lines(top, bottom) {
    const lines = make('span', 'lines')
    lines.append(make('b', '', top), make('small', '', bottom))
    return lines
  }

  #avatar(contact, online) {
    const avatar = make('span', 'avatar')
    setAvatar(avatar, {...contact, name: nameOf(contact)})
    if (!online) return avatar
    const wrap = make('span', 'online')
    wrap.append(avatar)
    return wrap
  }

  #row(contact) {
    const {key, last, unread} = contact
    const online = this.#people.online(key)
    const row = Object.assign(make('button', 'contact'), {type: 'button', onclick: () => this.show(key)})
    row.dataset.key = key
    row.setAttribute('aria-current', String(key === this.open))
    row.setAttribute('aria-label', `${nameOf(contact)}, ${online ? 'online' : 'offline'}${unread ? `, ${unread} ulæste` : ''}`)
    const preview = last ? `${last.mine && last.kind === 'text' ? 'Dig: ' : ''}${describe(last)}` : online ? 'Online' : 'Offline'
    const side = make('span', 'side')
    if (last) side.append(make('small', '', listTime(last.at)))
    if (unread) side.append(make('span', 'badge', unread > 99 ? '99+' : String(unread)))
    row.append(this.#avatar(contact, online), this.#lines(nameOf(contact), preview), side)
    return row
  }

  #request(contact) {
    const row = make('div', 'contact request')
    const yes = Object.assign(make('button', 'primary', 'Accepter'), {type: 'button'})
    const no = Object.assign(make('button', '', 'Afvis'), {type: 'button'})
    yes.onclick = () => this.#people.accept(contact.key).then(() => this.show(contact.key))
    no.onclick = () => this.#people.decline(contact.key)
    const answers = make('span', 'answers')
    answers.append(yes, no)
    row.append(this.#avatar(contact), this.#lines(contact.name, 'Vil være din kontakt'), answers)
    return row
  }

  #waiting(contact) {
    const row = make('div', 'contact pending')
    const undo = Object.assign(make('button', 'link', 'Fortryd'), {type: 'button', onclick: () => this.#people.remove(contact.key)})
    row.append(this.#avatar(contact), this.#lines(nameOf(contact), 'Afventer svar'), undo)
    return row
  }

  // ---------- Chat ----------

  #renderHead() {
    const contact = this.#people.contacts.get(this.open)
    $('talk').classList.toggle('empty', !contact)
    $('home-inner').classList.toggle('talking', Boolean(contact))
    if (!contact) {
      const none = ![...this.#people.contacts.values()].some(c => c.state !== 'ignored')
      $('no-talk').querySelector('h2').textContent = none ? 'Tilføj din første kontakt' : 'Vælg en kontakt'
      $('no-talk').querySelector('p').textContent = none
        ? 'Send din kontaktkode til en ven, eller indsæt deres under "Tilføj kontakt".'
        : 'Så kan I skrive sammen eller ringe til hinanden.'
      $('own-code').hidden = !none
      return
    }
    const name = nameOf(contact)
    setAvatar($('talk-head').querySelector('.avatar'), {...contact, name})
    $('talk-name').textContent = name
    $('talk-status').textContent = this.#people.online(this.open) ? 'Online' : 'Offline'
    $('talk-status').classList.toggle('on', this.#people.online(this.open))
    $('text').placeholder = `Skriv til ${name}`
    $('text').setAttribute('aria-label', `Skriv til ${name}`)
  }

  async #load() {
    const key = this.open
    if (!key) return $('messages').replaceChildren()
    const messages = await this.#people.messages(key, this.#limit + 1)
    if (key !== this.open) return
    this.#more = messages.length > this.#limit
    this.#shown = messages.slice(-this.#limit)
    this.#renderMessages()
    $('messages').scrollTop = $('messages').scrollHeight
  }

  async #older() {
    const list = $('messages')
    const fromEnd = list.scrollHeight - list.scrollTop
    this.#limit += PAGE
    await this.#load()
    list.scrollTop = list.scrollHeight - fromEnd
  }

  #renderMessages() {
    const out = []
    if (this.#more) out.push(Object.assign(make('button', 'link older', 'Vis ældre beskeder'), {type: 'button', onclick: () => this.#older()}))
    if (!this.#shown.length) out.push(make('p', 'hint none', 'Skriv den første besked. Er din ven offline, prøver OpenCall igen, når I begge er på.'))
    const lastMine = this.#shown.findLast(m => m.mine && m.status)
    this.#shown.forEach((m, i) => {
      const before = this.#shown[i - 1]
      const newDay = !before || daysAgo(before.at) !== daysAgo(m.at)
      if (newDay) out.push(make('p', 'day', dayName(m.at)))
      if (m.kind !== 'text' && m.kind !== 'picture') {
        const line = make('p', `event ${m.kind}`)
        line.innerHTML = m.kind === 'missed' ? icons.phoneMissed : icons.phone
        line.append(`${describe(m)}, ${clock.format(m.at)}`)
        return out.push(line)
      }
      const follows = !newDay && before.kind !== 'missed' && before.kind !== 'call' && before.mine === m.mine && m.at - before.at < 5 * 60_000
      const bubble = make('div', `message ${m.mine ? 'mine' : 'theirs'} ${follows ? 'follows' : ''}`)
      if (m.kind === 'picture') bubble.append(this.#photo(m.picture))
      else {
        const text = make('p')
        text.append(withLinks(m.text))
        bubble.append(text)
      }
      const next = this.#shown[i + 1]
      const ends = !next || next.kind === 'missed' || next.kind === 'call' || next.mine !== m.mine || next.at - m.at >= 5 * 60_000
      const showStatus = m.mine && (m === lastMine || m.status === 'failed' || m.status === 'sending')
      if (ends || showStatus) bubble.append(make('small', m.status === 'failed' ? 'error' : '', `${clock.format(m.at)}${showStatus ? ` · ${STATUS[m.status]}` : ''}`))
      out.push(bubble)
    })
    $('messages').replaceChildren(...out)
  }

  #onMessage({contact, message, isNew}) {
    if (contact !== this.open) return
    const list = $('messages')
    const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 80
    const i = this.#shown.findIndex(m => m.id === message.id)
    if (i >= 0) this.#shown[i] = message
    else if (isNew) {
      this.#shown.push(message)
      this.#shown.sort((a, b) => a.at - b.at)
    }
    this.#renderMessages()
    if (atEnd || (isNew && message.mine)) list.scrollTop = list.scrollHeight
  }

  #markRead() {
    if (this.open && document.hasFocus() && this.visible) this.#people.read(this.open)
  }

  // ---------- Pictures ----------

  /** Pictures wait above the text field until the message is sent. Other files are offered as shared files. */
  attach(files) {
    if (!this.open || !files.length) return
    const pictures = files.filter(f => this.#files.constructor.isPicture(f))
    const others = files.filter(f => !pictures.includes(f))
    for (const file of pictures.slice(0, 10 - this.#attached.length)) this.#attached.push({file, url: URL.createObjectURL(file)})
    this.#drawAttached()
    if (others.length) this.#share(others, [this.open])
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

  #source(file) {
    return `/chat-file/${file.id}?type=${encodeURIComponent(file.mime)}`
  }

  #drawPhoto(id) {
    const button = this.#photos.get(id)
    const file = this.#files.all.get(id)
    const have = file?.state === 'have'
    button.disabled = !have
    if (have) {
      if (!button.querySelector('img')) button.replaceChildren(Object.assign(new Image(), {src: this.#source(file), alt: file.name}))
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
    Object.assign($('viewer').querySelector('img'), {src: this.#source(file), alt: file.name})
    $('save-picture').onclick = () =>
      this.#files.savePicture(id).catch(err => {
        console.warn('save', err)
        notify('Billedet kunne ikke gemmes. Prøv en anden mappe.')
      })
    $('viewer').showModal()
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

  async #say() {
    const text = $('text').value
    const key = this.open
    if (!key || (!text.trim() && !this.#attached.length)) return
    if (this.#attached.length) await this.#sendAttached(key)
    if (!text.trim() || this.open !== key) return
    $('text').value = ''
    this.#fitText()
    this.#people.say(this.open, text).catch(err => {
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
