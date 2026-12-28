import {MAILBOX_RELAYS} from './config.js'
import {callEvents, currentCall, endCall, enterCall, hasGuest, inThisCall, openSettings, setGuest} from './call.js'
import {openDb} from './db.js'
import {contactCode, parseContactCode} from './envelope.js'
import {icons} from './icons.js'
import {Mailbox} from './mailbox.js'
import {cleanName, cleanPicture, People} from './people.js'
import {Ringer} from './ringer.js'
import {newRoomCode, parseRoomCode} from './room-code.js'
import {ringTone} from './sound.js'
import {nameOf, TalkView} from './talk.js'
import {$, choosePicture, copyFrom, make, notify, prefs, savePrefs, setAvatar} from './ui.js'
import {generateSecretKey, getPublicKey} from 'nostr-tools/pure'
import {bytesToHex, hexToBytes} from 'nostr-tools/utils'

const WEEK = 7 * 86_400_000
const env = await window.desktop.env()

// ---------- Profile ----------

/** A picture button that remembers what was picked. */
const pictureButton = (id, nameField) => {
  const button = $(id)
  const draw = () => {
    setAvatar(button, {name: $(nameField).value || '+', picture: button.value})
    button.title = button.value ? 'Skift billede' : 'Vælg billede'
  }
  button.onclick = async () => {
    const picture = await choosePicture()
    if (picture) button.value = picture
    draw()
  }
  $(nameField).addEventListener('input', draw)
  return {
    get: () => cleanPicture(button.value),
    set: picture => {
      button.value = picture
      draw()
    }
  }
}

const createProfile = unreadable =>
  new Promise(resolve => {
    if (unreadable) {
      $('welcome-text').textContent = 'Din gamle profil kan ikke læses på denne computer, så du skal oprette en ny. Dine kontakter skal tilføje dig igen.'
    }
    const picture = pictureButton('welcome-picture', 'welcome-name')
    $('welcome-name').value = prefs.name // from before OpenCall had profiles
    picture.set('')
    $('welcome').hidden = false
    $('welcome-name').focus()
    $('welcome-form').onsubmit = async e => {
      e.preventDefault()
      const name = cleanName($('welcome-name').value)
      if (!name) return
      $('create-profile').disabled = true
      const made = {name, picture: picture.get(), secret: bytesToHex(generateSecretKey())}
      try {
        await window.desktop.saveProfile(made)
        $('welcome').hidden = true
        resolve(made)
      } catch (err) {
        console.error(err)
        notify('Profilen kunne ikke gemmes på computeren. Prøv igen.')
        $('create-profile').disabled = false
      }
    }
  })

const saved = await window.desktop.loadProfile()
const {secret, ...shown} = saved?.secret ? saved : await createProfile(saved?.unreadable)
const secretBytes = hexToBytes(secret)
const profile = {...shown, key: getPublicKey(secretBytes)}
const ownCode = contactCode(profile.key)

const drawProfile = () => {
  setAvatar($('me').querySelector('.avatar'), profile)
  $('me').querySelector('b').textContent = profile.name
}
drawProfile()

const profilePicture = pictureButton('profile-picture', 'profile-name')
$('me').onclick = () => {
  $('profile-name').value = profile.name
  profilePicture.set(profile.picture)
  $('profile-code').value = ownCode
  $('profile').showModal()
}
$('drop-picture').onclick = () => profilePicture.set('')
$('profile-copy').onclick = e => copyFrom(e.currentTarget, ownCode)
$('profile-form').onsubmit = async e => {
  e.preventDefault()
  const name = cleanName($('profile-name').value)
  if (!name) return
  const next = {name, picture: profilePicture.get()}
  try {
    await window.desktop.saveProfile({...next, secret})
  } catch (err) {
    console.error(err)
    return notify('Profilen kunne ikke gemmes på computeren. Prøv igen.')
  }
  $('profile').close()
  if (next.name === profile.name && next.picture === profile.picture) return
  Object.assign(profile, next)
  drawProfile()
  people.setProfile(profile)
}

// ---------- Contacts ----------

const people = new People({db: await openDb(profile.key), profile})
await people.load()

const lastOnline = `online-${profile.key.slice(0, 16)}`
const mailbox = new Mailbox({
  secret: secretBytes,
  key: profile.key,
  // A message may have reached a relay that we haven't been able to reach for some days.
  since: Math.max(0, Number(localStorage.getItem(lastOnline) ?? 0) - WEEK),
  onMessage: (from, message, kept) => people.receive(from, message, kept),
  onStatus: open => {
    showConnection()
    if (open > lastOpen) sayHello(open === 1)
    lastOpen = open
  }
})
let lastOpen = 0
let helloAt = 0
let helloTimer
/** Every server that joins may be the one a contact is on, but one that comes and goes mustn't make us shout. */
const sayHello = first => {
  if (first) people.tick({fresh: true})
  clearTimeout(helloTimer)
  helloTimer = setTimeout(() => {
    helloAt = Date.now()
    people.tick({fresh: true})
  }, Math.max(1500, helloAt + 30_000 - Date.now()))
}
const begun = Date.now()
const showConnection = () => {
  const {open} = mailbox
  $('connection').textContent = open ? 'Online' : Date.now() - begun < 10_000 ? 'Forbinder…' : 'Ingen forbindelse'
  $('connection').classList.toggle('on', open > 0)
  $('connection').title = `Forbundet til ${open} af ${mailbox.total} servere`
}
people.start(mailbox)
const ringer = new Ringer({people, me: profile.key})
mailbox.connect(env.devRelays ?? MAILBOX_RELAYS)

setInterval(() => {
  people.tick()
  showConnection()
  if (mailbox.open) localStorage.setItem(lastOnline, String(Date.now()))
}, 5000)
setInterval(() => ringer.tick(), 1000)
window.desktop.onAwake(() => mailbox.reconnect())
addEventListener('online', () => mailbox.reconnect())
addEventListener('pagehide', () => {
  people.goodbye()
  if (!resuming) ringer.cancel()
})

const talk = new TalkView(people)

const drawUnread = () => {
  const {unread} = people
  document.title = unread ? `(${unread}) OpenCall` : 'OpenCall'
  const badge = $('toggle-panel').querySelector('.badge')
  badge.hidden = !unread
  badge.textContent = unread > 99 ? '99+' : String(unread)
}
people.addEventListener('change', drawUnread)
people.addEventListener('message', ({detail: {contact, message, isNew}}) => {
  if (!isNew || message.mine) return
  const body = message.kind === 'text' ? message.text : 'Ubesvaret opkald'
  window.desktop.notify({title: nameOf(people.contacts.get(contact)), body, talk: contact})
})
people.addEventListener('request', ({detail: {contact}}) =>
  window.desktop.notify({title: contact.name, body: 'Vil være din kontakt', talk: contact.key}))
window.desktop.onOpenTalk(key => {
  if (!people.accepted(key)) return
  if (currentCall()) document.body.classList.add('panel')
  talk.show(key)
})

$('add-contact').onclick = () => {
  $('their-code').value = ''
  $('add-error').hidden = true
  $('adder').showModal()
}
$('copy-own').onclick = $('own-code').onclick = e => copyFrom(e.currentTarget, ownCode)
$('add-form').onsubmit = async e => {
  e.preventDefault()
  const key = parseContactCode($('their-code').value)
  const problem =
    !key ? 'Koden er ikke gyldig. Tjek, at hele koden er med.'
    : key === profile.key ? 'Det er din egen kode. Send den til en ven, eller indsæt deres.'
    : people.accepted(key) ? `${nameOf(people.contacts.get(key))} er allerede din kontakt.`
    : ''
  $('add-error').textContent = problem
  $('add-error').hidden = !problem
  if (problem) return
  await people.add(key)
  $('adder').close()
}

let removing = null
$('talk-more').onclick = () => {
  removing = talk.open
  $('remover').querySelector('h2').textContent = `Fjern ${nameOf(people.contacts.get(removing))}?`
  $('remover').showModal()
}
$('remove').onclick = async () => {
  $('remover').close()
  ringer.cancel([removing])
  setGuest({key: removing}, null)
  await people.remove(removing)
}

// ---------- Calls ----------

const usedCodes = new Set()
let resuming = false

/** Joins a call, and tells the user if it can't start. */
const join = async options => {
  // Coming back to a room needs a new identity there, or the others mistake us for the old connection.
  // Only a fresh page has one, so pick up from here after a reload.
  if (usedCodes.has(options.code)) {
    resuming = true
    sessionStorage.setItem('resume', JSON.stringify(options))
    await endCall()
    location.reload()
    return false
  }
  usedCodes.add(options.code)
  try {
    await enterCall({...options, profile})
    return Boolean(currentCall())
  } catch (err) {
    console.error(err)
    notify('Opkaldet kunne ikke startes. Prøv igen.')
    return false
  }
}

/** Rings contacts, into the call we are in or a new one. */
const call = async (keys, video = false) => {
  if (!keys.length || busy) return
  if (!mailbox.open) return notify('Du har ikke forbindelse lige nu. Tjek dit internet, og prøv igen.')
  busy = true
  try {
    if (!currentCall() && !(await join({code: newRoomCode(), contacts: true, video}))) return
  } finally {
    busy = false
  }
  // The guests must be there before the first check for an empty call.
  for (const key of keys) setGuest({...people.contacts.get(key), name: nameOf(people.contacts.get(key))}, 'Ringer…')
  ringer.ring(keys, {code: currentCall().code, video})
  drawRinging()
}
let busy = false

const drawRinging = () => ringTone(ringer.incoming ? 'incoming' : ringer.ringing.length && currentCall() ? 'outgoing' : null)

const settle = (key, status, text) => {
  const contact = people.contacts.get(key)
  if (contact) setGuest({...contact, name: nameOf(contact)}, status)
  if (contact && text) notify(`${nameOf(contact)} ${text}`)
  drawRinging()
}
ringer.addEventListener('answered', ({detail: {key}}) => settle(key, inThisCall(key) ? null : 'Forbinder…'))
ringer.addEventListener('declined', ({detail: {key}}) => settle(key, null, 'tog ikke imod opkaldet.'))
ringer.addEventListener('unanswered', ({detail: {key}}) => {
  settle(key, null, 'svarede ikke.')
  people.note(key, 'missed')
})
ringer.addEventListener('crossed', ({detail: {ring}}) => answer(ring, false))
ringer.addEventListener('incoming', () => {
  drawRinging()
  const ring = ringer.incoming
  if (!ring) return $('incoming').close()
  const contact = people.contacts.get(ring.from)
  setAvatar($('incoming').querySelector('.avatar'), {...contact, name: nameOf(contact)})
  $('incoming-name').textContent = `${nameOf(contact)} ringer`
  $('incoming-text').textContent = currentCall() ? 'Hvis du svarer, forlader du det opkald, du er i.' : ring.video ? 'Videoopkald' : ''
  $('incoming-text').hidden = !$('incoming-text').textContent
  $('incoming').showModal()
  $('answer').focus()
  window.desktop.notify({title: `${nameOf(contact)} ringer`, body: 'Åbn OpenCall for at svare.', talk: ring.from, call: true})
})

const answer = async (ring, video) => {
  const code = parseRoomCode(ring.code)
  if (!code) return
  if (currentCall()?.code === code) return
  ringer.cancel()
  const contact = people.contacts.get(ring.from)
  if (await join({code, contacts: true, video, from: ring.from})) welcome(contact)
}
// The person who rang is already in the room.
const welcome = contact => setGuest({...contact, name: nameOf(contact)}, 'Forbinder…')

const pickUp = video => {
  const ring = ringer.answer(true)
  if (ring) answer(ring, video)
}
$('answer').onclick = () => pickUp(false)
$('answer-video').onclick = () => pickUp(true)
$('decline').onclick = () => ringer.answer(false)
$('incoming').oncancel = e => e.preventDefault() // Escape shouldn't turn a friend away by accident

callEvents.addEventListener('end', ({detail: {met, seconds}}) => {
  for (const key of ringer.ringing) people.note(key, 'missed')
  if (!resuming) ringer.cancel()
  drawRinging()
  for (const key of met) people.note(key, 'call', {seconds})
  talk.render()
})
window.desktop.onHidden(() => endCall()) // never keep a camera or microphone on behind a closed window

$('ring').onclick = () => ringOpen(false)
$('ring-video').onclick = () => ringOpen(true)
const ringOpen = video => {
  if (inThisCall(talk.open) || hasGuest(talk.open)) return notify(`${nameOf(people.contacts.get(talk.open))} er allerede med.`)
  call([talk.open], video)
}

// ---------- Choosing who to call ----------

const openInviter = () => {
  const free = [...people.contacts.values()]
    .filter(c => c.state === 'accepted' && !inThisCall(c.key) && !hasGuest(c.key))
    .sort((a, b) => people.online(b.key) - people.online(a.key) || nameOf(a).localeCompare(nameOf(b), 'da'))
  $('inviter').querySelector('h2').textContent = currentCall() ? 'Hvem skal med i opkaldet?' : 'Hvem vil du ringe til?'
  $('invitees').replaceChildren(...free.map(contact => {
    const label = make('label', 'contact')
    const box = Object.assign(make('input'), {type: 'checkbox', value: contact.key})
    const avatar = make('span', 'avatar')
    setAvatar(avatar, {...contact, name: nameOf(contact)})
    const lines = make('span', 'lines')
    lines.append(make('b', '', nameOf(contact)), make('small', '', people.online(contact.key) ? 'Online' : 'Offline'))
    label.append(avatar, lines, box)
    return label
  }))
  if (!free.length) $('invitees').append(make('p', 'hint', currentCall() ? 'Alle dine kontakter er allerede med.' : 'Du har ingen kontakter endnu.'))
  $('invite-ring').disabled = true
  $('inviter').showModal()
}
const chosen = () => [...$('invitees').querySelectorAll('input:checked')].map(b => b.value)
$('invitees').onchange = () => ($('invite-ring').disabled = !chosen().length)
$('invite-ring').onclick = () => {
  const keys = chosen()
  $('inviter').close()
  call(keys)
}
$('new-call').onclick = $('invite').onclick = openInviter

// ---------- Room codes ----------

$('open-room').onclick = () => {
  $('code').value = prefs.code
  $('join-error').hidden = true
  $('room').showModal()
}
$('new-code').onclick = () => ($('code').value = newRoomCode())
$('join-form').onsubmit = async e => {
  e.preventDefault()
  const code = parseRoomCode($('code').value)
  $('join-error').textContent = 'Rumkoden skal være 16 tegn. Tjek, at hele koden er med.'
  $('join-error').hidden = Boolean(code)
  if (!code) return
  savePrefs({code})
  $('join').disabled = true
  await join({code, contacts: false})
  $('join').disabled = false
  $('room').close()
}

// ---------- Everything else ----------

for (const [id, icon] of [['open-settings', 'settings'], ['call-settings', 'settings'], ['invite', 'addPerson']]) $(id).innerHTML = icons[icon]
$('toggle-panel').insertAdjacentHTML('afterbegin', icons.chat)
for (const [id, icon, text] of [['add-contact', 'addPerson', 'Tilføj kontakt'], ['new-call', 'people', 'Nyt opkald'], ['open-room', 'key', 'Rumkode']]) {
  $(id).innerHTML = icons[icon]
  $(id).append(text)
}
$('toggle-panel').onclick = () => {
  document.body.classList.toggle('panel')
  talk.render()
}

const drawBackground = ({supported, stay, start}) => {
  $('background').hidden = !supported
  $('set-stay').checked = stay
  $('set-start').checked = start
}
$('open-settings').onclick = $('call-settings').onclick = async () => {
  drawBackground((await window.desktop.env()).background)
  openSettings()
}
$('set-stay').onchange = e => window.desktop.setBackground({stay: e.target.checked})
$('set-start').onchange = e => window.desktop.setBackground({start: e.target.checked})

// The offer to restart is in the contact list, which a call hides, so an update never interrupts one.
const showUpdate = version => {
  if (!version) return
  $('update').textContent = `Genstart og opdatér til ${version}`
  $('update').hidden = false
}
$('version').textContent = `Version ${env.version}`
$('update').onclick = () => {
  $('update').disabled = true
  window.desktop.installUpdate()
}
showUpdate(env.newVersion)
window.desktop.onUpdate(showUpdate)

$('app').hidden = false
showConnection()
drawUnread()

const resume = sessionStorage.getItem('resume')
sessionStorage.removeItem('resume')
if (resume) {
  const options = JSON.parse(resume)
  const contact = people.contacts.get(options.from)
  if ((await join(options)) && contact) welcome(contact)
}
