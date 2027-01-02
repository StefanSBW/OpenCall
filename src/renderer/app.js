import './bar.js'
import {MAILBOX_RELAYS} from './config.js'
import {callEvents, callSize, callState, currentCall, endCall, enterCall, hasGuest, inThisCall, looksChanged, othersHere, setGuest, watchTogether} from './call.js'
import {choosePicture} from './cropper.js'
import {Crew} from './crew.js'
import {openDb} from './db.js'
import {openEmojis} from './emoji.js'
import {contactCode, parseContactCode} from './envelope.js'
import {Files, motionAddress, readMotion, storeMotion} from './files.js'
import {FilesView, sizeText} from './files-view.js'
import {plainText} from './format.js'
import {GroupCalls} from './group-calls.js'
import {isGroup, MAX_MEMBERS, membersOf} from './groups.js'
import {icons} from './icons.js'
import {Mailbox} from './mailbox.js'
import {cleanLook, cleanName, People} from './people.js'
import {Ringer} from './ringer.js'
import {newRoomCode, parseRoomCode} from './room-code.js'
import {renewRelays} from './session.js'
import {newsAfterUpdate, openSettings, skipNews} from './settings.js'
import {ping, ringTone} from './sound.js'
import {colourRow, StyleEditor} from './style-editor.js'
import {listTime, lookOf, nameOf, TalkView} from './talk.js'
import {$, copyFrom, drawChat, drawName, looks, make, notify, prefs, savePrefs, setAvatar} from './ui.js'
import {generateSecretKey, getPublicKey} from 'nostr-tools/pure'
import {newRecoveryKey, openBackup, parseRecoveryKey, sealBackup} from './vault.js'
import {bytesToHex, hexToBytes} from 'nostr-tools/utils'

const WEEK = 7 * 86_400_000
const MAX_CALL = 5 // everyone sends their picture to everyone else, so more would be too much for an ordinary connection
const env = await window.desktop.env()

// ---------- Profile ----------

/**
 * A picture button that remembers what was picked: {picture, motion, film, url}. `motion` is a film that is already
 * stored, and `film` a new one. onChange is called when the picture or the name is another. `crop` is for choosePicture().
 */
const PROFILE_CROP = {hint: 'GIF’en bevæger sig, når du er online, og i et opkald, når du taler.'}
const pictureButton = (id, nameField, onChange = () => {}, crop = PROFILE_CROP) => {
  const button = $(id)
  let now = {picture: '', motion: null}
  const draw = () => {
    setAvatar(button, {name: $(nameField).value || '+', picture: now.picture}, {film: now.url})
    button.title = now.picture ? 'Skift billede' : 'Vælg billede eller GIF'
    onChange()
  }
  /** `address` is where the stored film is, when it isn't our own. */
  const set = next => {
    if (now.film) URL.revokeObjectURL(now.url)
    now = {...next, url: next.film ? URL.createObjectURL(next.film) : next.motion ? (next.address === undefined ? motionAddress(next.motion.id) : next.address) : null}
    draw()
  }
  button.onclick = async () => {
    const chosen = await choosePicture(crop)
    if (chosen) set({...chosen, motion: null})
  }
  $(nameField).addEventListener('input', draw)
  return {get: () => now, set}
}

// ---------- Restoring ----------

const openRestore = () => {
  $('restore-form').reset()
  $('restore-error').hidden = true
  $('restore').showModal()
}
$('welcome-restore').onclick = openRestore
$('profile-restore').onclick = () => {
  $('profile').close()
  openRestore()
}
$('restore-form').onsubmit = async e => {
  e.preventDefault()
  const fail = text => {
    $('restore-error').textContent = text
    $('restore-error').hidden = false
  }
  $('restore-error').hidden = true
  const key = parseRecoveryKey($('restore-key').value)
  if (!key) return fail('Nøglen skal være 24 tegn. Tjek, at hele nøglen er med.')
  $('restore-start').disabled = true
  try {
    const content = await openBackup(key, new Uint8Array(await $('restore-file').files[0].arrayBuffer()))
    const {name, secret, film} = content.profile
    const bytes = hexToBytes(secret)
    const db = await openDb(getPublicKey(bytes), bytes)
    await db.import(content)
    await db.close()
    // The profile comes last, so a restore that is cut short changes nothing.
    const look = {name: cleanName(name), ...cleanLook(content.profile), motion: null, secret, recovery: key}
    await window.desktop.saveProfile(look)
    // Its film can only be stored once the profile is in place.
    if (film) await window.desktop.saveProfile({...look, motion: await storeMotion(new Blob([Uint8Array.fromBase64(film)]))}).catch(err => console.warn('film', err))
    skipNews()
    location.reload()
  } catch (err) {
    console.warn('restore', err)
    fail(
      err.message === 'wrong-key' ? 'Nøglen passer ikke til filen.'
      : err.message === 'not-a-backup' ? 'Filen er ikke en sikkerhedskopi fra OpenCall.'
      : 'Sikkerhedskopien kunne ikke læses.'
    )
  } finally {
    $('restore-start').disabled = false
  }
}

const createProfile = unreadable =>
  new Promise(resolve => {
    if (unreadable) {
      $('welcome-text').textContent = 'Din gamle profil kan ikke læses på denne computer, så du skal oprette en ny. Dine kontakter skal tilføje dig igen.'
    }
    const picture = pictureButton('welcome-picture', 'welcome-name')
    $('welcome-name').value = prefs.name // from before OpenCall had profiles
    picture.set({picture: '', motion: null})
    $('welcome').hidden = false
    $('welcome-name').focus()
    $('welcome-form').onsubmit = async e => {
      e.preventDefault()
      const name = cleanName($('welcome-name').value)
      if (!name) return
      $('create-profile').disabled = true
      const {picture: still, film} = picture.get()
      const made = {name, picture: still, style: null, motion: null, secret: bytesToHex(generateSecretKey())}
      try {
        await window.desktop.saveProfile(made)
        if (film) {
          // Films are encrypted with the profile's key, so the profile has to be there first.
          made.motion = await storeMotion(film)
          await window.desktop.saveProfile(made)
        }
        skipNews()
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
const {secret, recovery: savedRecovery, ...shown} = saved?.secret ? saved : await createProfile(saved?.unreadable)
let recovery = savedRecovery ?? ''
const secretBytes = hexToBytes(secret)
const profile = {...shown, key: getPublicKey(secretBytes)}
const ownCode = contactCode(profile.key)

/** Saves the profile with some of it changed. */
const keepProfile = change => {
  const {name, picture, style, motion} = profile
  return window.desktop.saveProfile({name, picture, style, motion, secret, recovery, ...change})
}

looks.me = profile.key
let connected = false
const drawProfile = () => {
  setAvatar($('me').querySelector('.avatar'), profile, {moves: connected, away: !connected})
  drawName($('me').querySelector('b'), profile)
}

const drawPreview = () => {
  const {picture, url} = profilePicture.get()
  const person = {key: profile.key, name: cleanName($('profile-name').value) || '?', picture, style: styleEditor.get()}
  setAvatar($('style-preview').querySelector('.avatar'), person, {film: url})
  drawName($('style-preview').querySelector('b'), person)
}
const styleEditor = new StyleEditor('style', () => drawPreview())
const profilePicture = pictureButton('profile-picture', 'profile-name', () => {
  $('drop-picture').hidden = !profilePicture.get().picture
  styleEditor.setName(cleanName($('profile-name').value))
  drawPreview()
})
$('me').onclick = () => {
  $('profile-name').value = profile.name
  styleEditor.set(profile.style)
  profilePicture.set({picture: profile.picture, motion: profile.motion})
  $('profile-code').value = ownCode
  $('profile').showModal()
  $('profile').scrollTop = 0
}
$('drop-picture').onclick = () => profilePicture.set({picture: '', motion: null})
$('profile-copy').onclick = e => copyFrom(e.currentTarget, ownCode)
$('profile-form').onsubmit = async e => {
  e.preventDefault()
  const name = cleanName($('profile-name').value)
  if (!name) return
  const {picture, motion, film} = profilePicture.get()
  const next = {name, picture, motion, style: styleEditor.get()}
  const old = profile.motion
  try {
    if (film) next.motion = await storeMotion(film)
    await keepProfile(next)
  } catch (err) {
    console.error(err)
    return notify('Profilen kunne ikke gemmes på computeren. Prøv igen.')
  }
  $('profile').close()
  profilePicture.set(next)
  if (Object.keys(next).every(k => JSON.stringify(next[k]) === JSON.stringify(profile[k]))) return
  Object.assign(profile, next)
  drawProfile()
  people.setProfile(profile)
  looksChanged({tell: true})
  talk.redraw()
  if (old && old.id !== next.motion?.id) window.desktop.files.remove(old.id)
}

// ---------- Contacts ----------

const db = await openDb(profile.key, secretBytes)
const people = new People({db, profile})
await people.load()
people.setBusy(prefs.busy)
const calls = new GroupCalls({people})
/** {key, name, picture, style} for someone, with something to show even if we don't know their name. */
const personOf = key => ({...people.person(key), key, name: nameOf({...people.person(key), key})})
const files = new Files({people, db, inCall: () => Boolean(currentCall()), days: () => Number(prefs.days)})
await files.load()
looks.motion = person => files.motion(person)
drawProfile()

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
let tor = env.tor
let begun = Date.now()
const torText = () =>
  tor.state === 'starting' ? `Forbinder til Tor… ${tor.percent} %`
  : tor.state === 'failed' ? 'Ingen Tor-forbindelse'
  : ''
const showConnection = () => {
  const {open} = mailbox
  if (connected !== open > 0) {
    connected = open > 0
    drawProfile()
  }
  $('connection').textContent = open ? (prefs.busy ? 'Forstyr ikke' : 'Online') : torText() ? torText() : Date.now() - begun < (tor.on ? 30_000 : 10_000) ? 'Forbinder…' : 'Ingen forbindelse'
  $('connection').classList.toggle('on', open > 0 && !prefs.busy)
  $('connection').title = `Forbundet til ${open} af ${mailbox.total} servere${tor.on ? ' gennem Tor' : ''}`
}
people.start(mailbox)
const ringer = new Ringer({people, me: profile.key})

/** Follows Tor. Until it is ready, the main process refuses connections to the relays, so there is no use in trying. */
const torChanged = next => {
  const was = tor
  tor = next
  if (tor.state === 'failed' && was.state !== 'failed') {
    notify('Tor kan ikke forbinde, så beskeder og opkald kommer ikke igennem lige nu. OpenCall prøver igen. Du kan slå Tor fra under Indstillinger og Privatliv.', 15000)
  }
  const usable = ['ready', 'off', 'missing'].includes(tor.state)
  if (tor.state !== was.state || !mailbox.total) {
    if (usable) begun = Date.now()
    if (usable && !mailbox.total) mailbox.connect(env.devRelays ?? MAILBOX_RELAYS)
    else if (mailbox.total) {
      mailbox.reconnect()
      renewRelays()
    }
  }
  showConnection()
}
window.desktop.onTor(torChanged)
torChanged((await window.desktop.env()).tor) // something may have happened between asking and listening

setInterval(() => {
  people.tick()
  files.pump()
  showConnection()
  if (mailbox.open) localStorage.setItem(lastOnline, String(Date.now()))
}, 5000)
setInterval(() => {
  ringer.tick()
  calls.tick()
}, 1000)
window.desktop.onAwake(() => mailbox.reconnect())
addEventListener('online', () => mailbox.reconnect())
addEventListener('pagehide', () => {
  people.goodbye()
  if (!resuming) ringer.cancel()
})

// ---------- Notifications ----------

/** Shows a notification from Windows. Calls get through unless the user doesn't want to be disturbed at all. */
const tell = notice => {
  if (prefs.busy || !(notice.call || prefs.notices)) return
  // Windows only makes a sound of its own when that is what the user has chosen.
  window.desktop.notify({...notice, silent: notice.call || prefs.tones.message !== 'windows'})
  if (!notice.call && !callState().deaf && !inSight(notice.talk)) ping()
}
/** Whether the user is looking at the chat, or the list of files. */
const inSight = key => document.hasFocus() && $(key === 'files' ? 'files' : 'talk').checkVisibility() && (key === 'files' || talk.open === key)

// ---------- Files ----------

const shareWith = async (picked, keys) => {
  const failed = []
  for (const file of picked) if (!(await files.share(file, keys))) failed.push(file.name)
  if (failed.length) notify(`${failed.join(', ')} kunne ikke deles. Mapper og tomme filer kan ikke deles.`)
  if (failed.length < picked.length) showFiles()
}
const pickReceivers = async picked => {
  const keys = await choosePeople({title: picked.length === 1 ? `Hvem må hente ${picked[0].name}?` : `Hvem må hente de ${picked.length} filer?`, button: 'Del'})
  if (keys.length) shareWith(picked, keys)
}

const talk = new TalkView({
  people, files, calls,
  actions: {open: key => reveal(() => talk.show(key)), share: shareWith, joinGroup: key => joinGroup(key), menu: key => talkMenu(key), watch: () => (currentCall() ? watchTogether : null)}
})
/** In a call, chats and files are under it, where they may be closed. */
const reveal = show => {
  if (currentCall()) document.body.classList.add('panel')
  return show()
}
const showFiles = () =>
  reveal(() => {
    talk.show(null)
    $('app').classList.add('filing')
    filesView.render()
  })
/** Names and pictures are to be shown in another way. */
const redraw = () => {
  drawProfile()
  talk.redraw()
  crew.draw({again: true})
  looksChanged()
}
files.addEventListener('motion', redraw)
const crew = new Crew({
  people, calls,
  actions: {
    open: key => (key === profile.key ? $('me').click() : people.canOpen(key) ? reveal(() => talk.show(key)) : openMembers(talk.open)),
    add: key => addMembers(key),
    all: key => openMembers(key),
    group: () => talk.open,
    connected: () => connected
  }
})
const filesView = new FilesView({files, people, pick: pickReceivers, back: () => talk.show(null)})
$('open-files').onclick = showFiles
addEventListener('focus', () => filesView.render())
files.addEventListener('offered', ({detail: {file}}) =>
  tell({title: `${personOf(file.contact).name} deler en fil`, body: `${file.name} · ${sizeText(file.size)}`, talk: 'files'}))
files.addEventListener('failed', ({detail: {file, full}}) =>
  notify(full ? `Der er ikke plads til ${file.name} på computeren.` : `${file.name} kunne ikke gemmes på computeren.`))
setInterval(() => files.sweep(), 3_600_000)

// Files can be dropped on a chat or on the file list. Anywhere else, nothing happens.
for (const [id, drop] of [['talk', picked => talk.attach(picked)], ['files', pickReceivers]]) {
  const hasFiles = e => e.dataTransfer.types.includes('Files')
  $(id).ondragover = e => hasFiles(e) && $(id).classList.add('dropping')
  $(id).ondragleave = e => !$(id).contains(e.relatedTarget) && $(id).classList.remove('dropping')
  $(id).ondrop = e => {
    $(id).classList.remove('dropping')
    drop([...e.dataTransfer.files])
  }
}
for (const type of ['dragover', 'drop']) addEventListener(type, e => e.dataTransfer.types.includes('Files') && e.preventDefault())

const drawUnread = () => {
  const {unread} = people
  document.title = unread ? `(${unread}) OpenCall` : 'OpenCall'
  for (const badge of document.querySelectorAll('#toggle-panel .badge, #bar .badge')) {
    badge.hidden = !unread
    badge.textContent = unread > 99 ? '99+' : String(unread)
  }
}
people.addEventListener('change', drawUnread)
people.addEventListener('message', ({detail: {contact, message, isNew}}) => {
  if (!isNew || message.mine || ['note', 'deleted'].includes(message.kind)) return
  const chat = people.talk(contact)
  if (chat.muted) return
  const body = message.kind === 'text' ? (prefs.preview ? plainText(message.text) : 'Ny besked') : message.kind === 'picture' ? 'Sendte et billede' : 'Ubesvaret opkald'
  tell({title: message.from ? `${personOf(message.from).name} i ${nameOf(chat)}` : nameOf(chat), body, talk: contact})
})
people.addEventListener('grouped', ({detail: {group, by}}) =>
  tell({title: nameOf(group), body: `${personOf(by).name} har tilføjet dig til gruppen`, talk: group.key}))
people.addEventListener('request', ({detail: {contact}}) =>
  tell({title: contact.name, body: 'Vil være din kontakt', talk: contact.key}))
window.desktop.onOpenTalk(key => {
  if (key === 'files') return showFiles()
  if (people.canOpen(key)) reveal(() => talk.show(key))
})

$('add-contact').onclick = $('first-contact').onclick = () => {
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

/** What can be done with a chat, from the button at its top. */
const talkMenu = key => {
  const chat = people.talk(key)
  const group = isGroup(key)
  return [
    [icons.search, 'Søg i samtalen', () => openFinder(key)],
    group && people.inGroup(key) && [icons.edit, 'Tilpas gruppen', () => openDresser(key)],
    group && people.inGroup(key) && [icons.people, 'Medlemmer', () => openMembers(key)],
    [icons.bellOff, chat.muted ? 'Slå notifikationer til' : 'Slå notifikationer fra', () => people.mute(key, !chat.muted)],
    [group ? icons.leave : icons.remove, !group ? 'Fjern kontakt' : people.inGroup(key) ? 'Forlad gruppen' : 'Slet samtalen', () => openRemover(key), true]
  ]
}

let removing = null
const openRemover = key => {
  removing = key
  const name = nameOf(people.talk(key))
  const member = people.inGroup(key)
  $('remover').querySelector('h2').textContent = !isGroup(key) ? `Fjern ${name}?` : member ? `Forlad ${name}?` : `Slet samtalen i ${name}?`
  $('remover').querySelector('p').textContent = isGroup(key) ? 'Samtalen slettes på denne computer. De andre beholder deres.' : 'Jeres samtale slettes også på denne computer.'
  $('remove').textContent = !isGroup(key) ? 'Fjern kontakt' : member ? 'Forlad gruppen' : 'Slet samtalen'
  $('remover').showModal()
}
$('remove').onclick = async () => {
  $('remover').close()
  if (isGroup(removing)) {
    if (calls.isMine(removing)) await endCall()
    return people.leaveGroup(removing)
  }
  ringer.cancel([removing])
  setGuest({key: removing}, null)
  await people.remove(removing)
}

// ---------- Groups ----------

const OLD = 'Skal opdatere OpenCall først'
/** A list of contacts with a box to tick for each. No more than `room` can be chosen. */
const pickList = (list, {free, room = Infinity, note = () => '', onChange}) => {
  list.replaceChildren(...free.map(contact => {
    const label = make('label', 'contact')
    const reason = note(contact.key)
    const box = Object.assign(make('input'), {type: 'checkbox', value: contact.key, disabled: Boolean(reason)})
    const avatar = make('span', 'avatar')
    const online = people.online(contact.key)
    setAvatar(avatar, {...contact, name: nameOf(contact)}, {moves: online, away: !online})
    const lines = make('span', 'lines')
    const name = make('b')
    drawName(name, contact, nameOf(contact))
    lines.append(name, make('small', '', reason || (people.busy(contact.key) ? 'Vil ikke forstyrres' : online ? 'Online' : 'Offline')))
    label.append(avatar, lines, box)
    return label
  }))
  const chosen = () => [...list.querySelectorAll('input:checked')].map(b => b.value)
  list.onchange = () => {
    const full = chosen().length >= room
    for (const box of list.querySelectorAll('input:not(:checked)')) box.disabled = full || Boolean(note(box.value))
    onChange(chosen())
  }
  return chosen
}
const friends = (leaveOut = () => false) =>
  [...people.contacts.values()]
    .filter(c => c.state === 'accepted' && !leaveOut(c.key))
    .sort((a, b) => people.online(b.key) - people.online(a.key) || nameOf(a).localeCompare(nameOf(b), 'da'))
const tooOld = key => (people.modern(key) ? '' : OLD)

$('new-group').onclick = () => {
  $('group-name').value = ''
  let chosen = []
  const check = () => ($('create-group').disabled = !chosen.length || !$('group-name').value.trim())
  pickList($('group-people'), {free: friends(), room: MAX_MEMBERS - 1, note: tooOld, onChange: keys => {
    chosen = keys
    check()
  }})
  $('group-name').oninput = check
  check()
  $('group-form').onsubmit = async e => {
    e.preventDefault()
    if ($('create-group').disabled) return
    $('grouper').close()
    const key = await people.createGroup($('group-name').value, chosen)
    reveal(() => talk.show(key))
  }
  $('grouper').showModal()
}

let membersFor = null
const openMembers = key => {
  membersFor = key
  drawMembers()
  $('members').showModal()
}
const drawMembers = () => {
  if (!people.inGroup(membersFor)) return $('members').close()
  const all = membersOf(people.groups.get(membersFor)).sort((a, b) => (b === profile.key) - (a === profile.key) || personOf(a).name.localeCompare(personOf(b).name, 'da'))
  $('member-list').replaceChildren(...all.map(key => {
    const person = personOf(key)
    const row = make('li', 'contact')
    const avatar = make('span', 'avatar')
    const mine = key === profile.key
    const online = mine ? connected : people.online(key)
    setAvatar(avatar, person, {moves: online, away: !online})
    const lines = make('span', 'lines')
    const name = make('b')
    drawName(name, person, mine ? `${person.name} (dig)` : person.name)
    lines.append(name, make('small', '', mine ? '' : online ? 'Online' : 'Offline'))
    row.append(avatar, lines)
    if (mine) return row
    const {state} = people.contacts.get(key) ?? {}
    if (state === 'sent') row.append(make('small', '', 'Anmodning sendt'))
    else if (state !== 'accepted') row.append(Object.assign(make('button', '', 'Tilføj kontakt'), {type: 'button', onclick: () => people.add(key)}))
    const out = Object.assign(make('button', 'icon'), {type: 'button', title: `Fjern ${person.name} fra gruppen`, innerHTML: icons.close, onclick: () => people.removeFromGroup(membersFor, key)})
    out.setAttribute('aria-label', out.title)
    row.append(out)
    return row
  }))
  $('add-members').disabled = all.length >= MAX_MEMBERS
}
people.addEventListener('change', () => $('members').open && drawMembers())
$('add-members').onclick = () => {
  $('members').close()
  addMembers(membersFor)
}
const addMembers = async key => {
  const inside = membersOf(people.groups.get(key))
  const keys = await choosePeople({
    title: `Tilføj til ${nameOf(people.groups.get(key))}`, button: 'Tilføj', room: MAX_MEMBERS - inside.length, note: tooOld,
    leaveOut: k => inside.includes(k), none: 'Alle dine kontakter er allerede med.'
  })
  if (keys.length) people.addToGroup(key, keys)
}

// ---------- How a group looks ----------

const GROUP_PICTURE = 20_000 // smaller than a profile's, because the group's members go with it
let dressing = null // {key, before, colour, emoji} while a group is being changed
const groupNow = () => ({
  name: cleanName($('group-rename').value), about: $('group-about').value.trim(), picture: groupPicture.get().picture,
  style: groupStyle.get(), colour: dressing.colour, emoji: dressing.emoji
})
const drawDresser = () => {
  if (!dressing) return
  const {name, about, picture, style, colour, emoji} = groupNow()
  const look = {key: dressing.key.slice(2), name: name || '?', picture, style, own: true}
  setAvatar($('group-preview').querySelector('.avatar'), look, {film: groupPicture.get().url})
  drawName($('group-preview').querySelector('b'), look)
  $('group-preview').querySelector('small').textContent = about || 'Sådan ser alle i gruppen den'
  drawChat($('chat-preview'), {colour, emoji, own: true})
  $('drop-group-picture').hidden = !picture
  showColour(colour)
  $('group-emoji').textContent = emoji || 'Vælg emoji'
  $('group-emoji').classList.toggle('chosen', Boolean(emoji))
  $('drop-group-emoji').hidden = !emoji
}
const showColour = colourRow($('group-colour'), 'Almindelig', colour => {
  dressing.colour = colour
  drawDresser()
})
const groupStyle = new StyleEditor('group-style', drawDresser)
const groupPicture = pictureButton('group-picture', 'group-rename', () => {
  groupStyle.setName(cleanName($('group-rename').value))
  drawDresser()
}, {most: GROUP_PICTURE, hint: 'GIF’en bevæger sig, når andre i gruppen er online.', square: true})
$('group-about').oninput = drawDresser
$('drop-group-picture').onclick = () => groupPicture.set({picture: '', motion: null})
$('group-emoji').onclick = e => openEmojis(e.currentTarget, emoji => {
  dressing.emoji = emoji
  drawDresser()
})
$('drop-group-emoji').onclick = () => {
  dressing.emoji = ''
  drawDresser()
}
const openDresser = key => {
  const group = people.groups.get(key)
  const {picture, motion, style, about, colour, emoji} = people.groupLook(key)
  dressing = null // nothing is drawn until all of it is in place
  $('group-rename').value = nameOf(group)
  $('group-about').value = about
  groupStyle.set(style)
  groupPicture.set({picture, motion, address: files.motion(lookOf(people, group))})
  dressing = {key, colour, emoji}
  dressing.before = groupNow()
  drawDresser()
  $('dresser').showModal()
  $('dresser').scrollTop = 0
}
people.addEventListener('change', () => $('dresser').open && !people.inGroup(dressing.key) && $('dresser').close())
$('dress-form').onsubmit = async e => {
  e.preventDefault()
  const {key, before} = dressing
  const now = groupNow()
  if (!now.name) return
  const {film} = groupPicture.get()
  // Only what was changed here, so it doesn't undo what someone else has changed in the meantime.
  const parts = Object.fromEntries(Object.entries(now).filter(([part, v]) => JSON.stringify(v) !== JSON.stringify(before[part]) || (part === 'picture' && film)))
  $('dress-save').disabled = true
  try {
    if (film) await files.giveMotion(key, film, motion => people.customizeGroup(key, {...parts, motion}))
    else await people.customizeGroup(key, parts)
    $('dresser').close()
  } catch (err) {
    console.error(err)
    notify('Gruppens udseende kunne ikke gemmes på computeren. Prøv igen.')
  } finally {
    $('dress-save').disabled = false
  }
}

// ---------- Searching ----------

let findIn = null
let findTimer = null
const openFinder = key => {
  findIn = key
  $('find-words').value = ''
  $('find-scope').hidden = !key
  $('find-here').checked = Boolean(key)
  if (key) $('find-scope').querySelector('span').textContent = `Kun i ${isGroup(key) ? '' : 'samtalen med '}${nameOf(people.talk(key))}`
  $('found').replaceChildren()
  $('finder').showModal()
  $('find-words').focus()
}
/** The part of a text around the first of the words, with the words marked. */
const excerptOf = (text, words) => {
  const flat = plainText(text).replace(/\s+/g, ' ')
  const lower = flat.toLocaleLowerCase('da')
  const first = Math.max(0, Math.min(...words.map(w => lower.indexOf(w)).filter(i => i >= 0), flat.length) - 30)
  const part = flat.slice(first, first + 160)
  const out = make('span', 'excerpt', first ? '…' : '')
  const pattern = new RegExp(`(${words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi')
  out.append(...part.split(pattern).map((t, i) => (i % 2 ? make('mark', '', t) : t)))
  return out
}
const find = async () => {
  const words = $('find-words').value
  const found = await people.search(words, $('find-here').checked ? findIn : undefined)
  if (words !== $('find-words').value) return
  const wanted = words.toLocaleLowerCase('da').split(/\s+/).filter(Boolean)
  $('found').replaceChildren(...found.slice(0, 100).map(m => {
    const chat = people.talk(m.contact)
    const row = Object.assign(make('button', 'contact'), {type: 'button'})
    const avatar = make('span', `avatar ${isGroup(chat.key) ? 'crowd' : ''}`)
    setAvatar(avatar, lookOf(people, chat))
    const lines = make('span', 'lines')
    const who = m.mine ? 'Dig' : personOf(m.from ?? m.contact).name
    lines.append(make('b', '', isGroup(chat.key) || m.mine ? `${who} · ${nameOf(chat)}` : who), excerptOf(m.text, wanted))
    row.append(avatar, lines, make('small', '', listTime(m.at)))
    row.onclick = () => {
      $('finder').close()
      $('app').classList.remove('filing')
      reveal(() => talk.jumpTo(m))
    }
    return row
  }))
  if (!found.length && wanted.length) $('found').append(make('p', 'hint', 'Ingen beskeder passer.'))
}
$('find-words').oninput = () => {
  clearTimeout(findTimer)
  findTimer = setTimeout(find, 120)
}
$('find-here').onchange = find
$('open-search').onclick = () => openFinder(null)
addEventListener('keydown', e => {
  if (e.key.toLowerCase() !== 'f' || !e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return
  e.preventDefault()
  openFinder(talk.visible ? talk.open : null)
})

// ---------- Calls ----------

const usedCodes = new Set()
let resuming = false

const hasPanel = () => document.body.classList.contains('panel')
const ROOMY = matchMedia('(min-width: 761px)') // the same width as in style.css

/** Shows the chat that belongs to a call under it. Without one, or in a small window, the call gets all the room. */
const showUnder = key => {
  const panel = Boolean(key) && people.canOpen(key) && ROOMY.matches
  document.body.classList.toggle('panel', panel)
  // The keys for the microphone and so on only work outside a text field, so stay out of it unless something is being written.
  if (panel && (talk.open !== key || filesView.open)) talk.show(key, {focus: false})
  if (document.activeElement === $('text') && !$('text').value) $('text').blur()
}

/** Joins a call, and tells the user if it can't start. `panel` leaves what is under the call as it was. */
const join = async options => {
  $('settings').close() // it would cover the call, and may be using the camera
  // Coming back to a room needs a new identity there, or the others mistake us for the old connection.
  // Only a fresh page has one, so pick up from here after a reload.
  if (usedCodes.has(options.code)) {
    resuming = true
    sessionStorage.setItem('resume', JSON.stringify({...options, panel: options.panel ?? (currentCall() ? hasPanel() : undefined), talk: talk.open, drafts: talk.drafts}))
    await endCall()
    location.reload()
    return false
  }
  usedCodes.add(options.code)
  try {
    await enterCall({...options, profile})
    if (!currentCall()) return false
    if (options.group) calls.enter(options.group, options.code)
    if (options.panel === undefined) showUnder(options.group ?? options.from ?? options.to)
    else document.body.classList.toggle('panel', options.panel)
    return true
  } catch (err) {
    console.error(err)
    notify('Opkaldet kunne ikke startes. Prøv igen.')
    return false
  }
}

/** Goes into the call that a group always has. */
const joinGroup = async (group, video = false) => {
  if (busy || calls.isMine(group) || !people.inGroup(group)) return
  if (!mailbox.open) return notify('Du har ikke forbindelse lige nu. Tjek dit internet, og prøv igen.')
  if (calls.inside(group).length >= MAX_CALL) return notify(`Der er allerede ${MAX_CALL} i opkaldet, og der kan ikke være flere.`)
  busy = true
  await join({code: calls.code(group) ?? newRoomCode(), contacts: true, group, title: nameOf(people.groups.get(group)), video})
  busy = false
  if (moveTo) moveGroup(moveTo)
}
let moveTo = null
/** Two of us started the group's call at the same moment, so one of us moves over to the other. */
const moveGroup = async code => {
  moveTo = busy ? code : null
  const {group, title} = currentCall() ?? {}
  if (busy || !group || currentCall().code === code) return
  busy = true
  await join({code, contacts: true, group, title, panel: hasPanel(), ...callState()})
  busy = false
}
calls.addEventListener('switch', ({detail: {code}}) => moveGroup(code))
calls.addEventListener('opened', ({detail: {group, key}}) => {
  const {muted} = people.groups.get(group)
  if (!muted) tell({title: `${personOf(key).name} er i opkald i ${nameOf(people.groups.get(group))}`, body: 'Du kan hoppe ind, når du vil.', talk: group})
})
people.addEventListener('change', () => {
  const {group, title} = currentCall() ?? {}
  if (!group || people.inGroup(group)) return
  endCall()
  notify(`Du er ikke længere med i ${title}.`)
})
callEvents.addEventListener('people', () => calls.count(othersHere()))
callEvents.addEventListener('ring', () => {
  const {group} = currentCall()
  const missing = people.others(group).filter(k => !inThisCall(k) && !hasGuest(k))
  const here = missing.filter(k => people.online(k) && !people.busy(k)).slice(0, MAX_CALL - callSize())
  if (here.length) return call(here)
  notify(missing.length ? 'Ingen af de andre kan ringes op lige nu.' : 'Alle er her allerede.')
})

/** Rings contacts, into the call we are in or a new one. */
const call = async (keys, video = false) => {
  if (!keys.length || busy) return
  if (!mailbox.open) return notify('Du har ikke forbindelse lige nu. Tjek dit internet, og prøv igen.')
  if (callSize() + keys.length > MAX_CALL) return notify(`Der kan højst være ${MAX_CALL} i et opkald.`)
  busy = true
  try {
    if (!currentCall() && !(await join({code: newRoomCode(), contacts: true, video, to: keys.length === 1 ? keys[0] : undefined}))) return
  } finally {
    busy = false
  }
  const {code, group} = currentCall()
  // The guests must be there before the first check for an empty call.
  for (const key of keys) setGuest(personOf(key), 'Ringer…')
  const members = group ? people.others(group) : []
  ringer.ring(keys.filter(k => members.includes(k)), {code, video, group})
  ringer.ring(keys.filter(k => !members.includes(k)), {code, video})
  drawRinging()
}
let busy = false

const drawRinging = () => ringTone(ringer.incoming && !prefs.busy ? 'incoming' : ringer.ringing.length && currentCall() ? 'outgoing' : null)

const settle = (key, status, text) => {
  setGuest(personOf(key), status)
  if (text) notify(`${personOf(key).name} ${text}`)
  drawRinging()
}
ringer.addEventListener('answered', ({detail: {key}}) => settle(key, inThisCall(key) ? null : 'Forbinder…'))
ringer.addEventListener('declined', ({detail: {key}}) => settle(key, null, 'tog ikke imod opkaldet.'))
ringer.addEventListener('unanswered', ({detail: {key}}) => {
  settle(key, null, 'svarede ikke.')
  if (!currentCall()?.group) people.note(key, 'missed')
})
ringer.addEventListener('crossed', ({detail: {ring}}) => answer(ring, false))
ringer.addEventListener('incoming', () => {
  drawRinging()
  const ring = ringer.incoming
  if (!ring) return $('incoming').close()
  const {name} = personOf(ring.from)
  const group = ring.group && nameOf(people.groups.get(ring.group))
  setAvatar($('incoming').querySelector('.avatar'), personOf(ring.from), {moves: true})
  drawName($('incoming-name').querySelector('span'), personOf(ring.from))
  $('incoming-text').textContent = [
    group && `Gruppeopkald i ${group}.`,
    currentCall() ? 'Hvis du svarer, forlader du det opkald, du er i.' : ring.video ? 'Videoopkald' : ''
  ].filter(Boolean).join(' ')
  $('incoming-text').hidden = !$('incoming-text').textContent
  $('incoming').showModal()
  $('answer').focus()
  tell({title: `${name} ringer${group ? ` fra ${group}` : ''}`, body: 'Åbn OpenCall for at svare.', talk: ring.from, call: true})
})

const answer = async (ring, video) => {
  const code = parseRoomCode(ring.code)
  if (!code) return
  if (currentCall()?.code === code) return
  ringer.cancel()
  const group = ring.group && people.inGroup(ring.group) ? {group: ring.group, title: nameOf(people.groups.get(ring.group))} : {}
  if (await join({code, contacts: true, video, from: ring.from, ...group})) welcome(ring.from)
}
// The person who rang is already in the room.
const welcome = key => inThisCall(key) || setGuest(personOf(key), 'Forbinder…')

const pickUp = video => {
  const ring = ringer.answer(true)
  if (ring) answer(ring, video)
}
$('answer').onclick = () => pickUp(false)
$('answer-video').onclick = () => pickUp(true)
$('decline').onclick = () => ringer.answer(false)
$('incoming').oncancel = e => e.preventDefault() // Escape shouldn't turn a friend away by accident

callEvents.addEventListener('end', ({detail: {met, seconds, group}}) => {
  if (!group) for (const key of ringer.ringing) people.note(key, 'missed')
  if (!resuming) ringer.cancel()
  drawRinging()
  if (!group) for (const key of met) people.note(key, 'call', {seconds})
  else {
    calls.leave()
    if (met.length) people.note(group, 'call', {seconds})
  }
  talk.render()
})
window.desktop.onHidden(() => endCall()) // never keep a camera or microphone on behind a closed window

$('ring').onclick = () => ringOpen(false)
$('ring-video').onclick = () => ringOpen(true)
const ringOpen = video => {
  const key = talk.open
  if (isGroup(key)) return calls.isMine(key) ? notify('Du er allerede i gruppens opkald.') : joinGroup(key, video)
  if (inThisCall(key) || hasGuest(key)) return notify(`${personOf(key).name} er allerede med.`)
  call([key], video)
}

// ---------- Choosing who to call ----------

/** Asks the user to pick contacts. Resolves to their keys, or an empty list. */
const choosePeople = ({title, button, leaveOut, room, note, none = 'Du har ingen kontakter endnu.'}) =>
  new Promise(resolve => {
    const dialog = $('inviter')
    const free = friends(leaveOut)
    dialog.querySelector('h2').textContent = title
    $('invite-ring').textContent = button
    const chosen = pickList($('invitees'), {free, room, note, onChange: keys => ($('invite-ring').disabled = !keys.length)})
    if (!free.length) $('invitees').append(make('p', 'hint', none))
    let result = []
    $('invite-ring').disabled = true
    $('invite-ring').onclick = () => {
      result = chosen()
      dialog.close()
    }
    dialog.onclose = () => resolve(result)
    dialog.showModal()
  })

$('new-call').onclick = $('invite').onclick = async () => {
  const room = MAX_CALL - callSize()
  if (room < 1) return notify(`Der kan højst være ${MAX_CALL} i et opkald.`)
  call(await choosePeople({
    title: currentCall() ? 'Hvem skal med i opkaldet?' : 'Hvem vil du ringe til?',
    button: 'Ring op',
    room,
    leaveOut: key => inThisCall(key) || hasGuest(key),
    none: currentCall() ? 'Alle dine kontakter er allerede med.' : undefined
  }))
}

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

// ---------- Backup ----------

const BACKUP_EVERY = 86_400_000
const backupIsOurs = saved => saved?.profile === profile.key

const writeBackup = async file => {
  const {name, picture, style, motion} = profile
  const film = motion && (await readMotion(motion).then(async b => new Uint8Array(await b.arrayBuffer()).toBase64()).catch(err => console.warn('film', err)))
  const content = {profile: {name, picture, style, ...(film && {film}), secret}, ...(await db.export())}
  return window.desktop.backup.write(file, await sealBackup(recovery, content), profile.key)
}
const drawBackup = async () => {
  const saved = await window.desktop.backup.status()
  const late = backupIsOurs(saved) && Date.now() - saved.at > 7 * BACKUP_EVERY
  const when = backupIsOurs(saved) && new Intl.DateTimeFormat('da', {dateStyle: 'long', timeStyle: 'short'}).format(saved.at)
  $('backup-status').textContent = when ? `Senest gemt ${when} i ${saved.file}` : 'Du har ingen sikkerhedskopi endnu.'
  $('backup-hint').hidden = backupIsOurs(saved) ? !late : prefs.noBackupHint || ![...people.contacts.values()].some(c => c.state === 'accepted')
  $('backup-hint').querySelector('p').textContent = late
    ? 'Din sikkerhedskopi er ikke blevet opdateret i over en uge. Er USB-stikket eller mappen væk?'
    : 'Uden en sikkerhedskopi mister du profil og samtaler, hvis computeren går i stykker.'
  $('hint-open').textContent = late ? 'Se sikkerhedskopi' : 'Lav sikkerhedskopi'
  $('hint-close').hidden = late
}
const refreshBackup = async () => {
  const saved = await window.desktop.backup.status()
  if (recovery && backupIsOurs(saved) && Date.now() - saved.at > BACKUP_EVERY) await writeBackup(saved.file).catch(err => console.warn('backup', err.message))
  drawBackup()
}
const openBackupDialog = async () => {
  if (!recovery) {
    const made = newRecoveryKey()
    // Saved first, so a key the user writes down is always the one in use.
    await keepProfile({recovery: made})
    recovery = made
  }
  $('recovery-key').value = recovery
  await drawBackup()
  $('settings').close()
  $('backup').showModal()
}
$('open-backup').onclick = $('hint-open').onclick = () =>
  openBackupDialog().catch(err => {
    console.error(err)
    notify('Nøglen kunne ikke gemmes på computeren. Prøv igen.')
  })
$('hint-close').onclick = () => {
  savePrefs({noBackupHint: true})
  drawBackup()
}
$('copy-recovery').onclick = e => copyFrom(e.currentTarget, recovery)
$('save-backup').onclick = async () => {
  const file = await window.desktop.backup.choose()
  if (!file) return
  try {
    await writeBackup(file)
    await drawBackup()
  } catch (err) {
    console.warn('backup', err)
    $('backup-status').textContent = 'Filen kunne ikke gemmes der. Vælg et andet sted.'
  }
}
people.addEventListener('change', () => $('backup-hint').hidden && !prefs.noBackupHint && drawBackup())
setInterval(refreshBackup, 3_600_000)

// ---------- Everything else ----------

for (const [id, icon] of [['open-settings', 'gear'], ['call-settings', 'settings'], ['invite', 'addPerson'], ['open-search', 'search'], ['new-group', 'plus'], ['toggle-crew', 'people'], ['add-contact', 'addPerson']]) $(id).insertAdjacentHTML('afterbegin', icons[icon])
$('toggle-panel').insertAdjacentHTML('afterbegin', icons.chat)
for (const [id, icon, text] of [['open-files', 'shared', 'Filer'], ['new-call', 'people', 'Nyt opkald'], ['open-room', 'key', 'Rumkode']]) {
  $(id).insertAdjacentHTML('afterbegin', icons[icon])
  $(id).querySelector('svg').after(text)
}
$('toggle-panel').onclick = () => {
  const open = document.body.classList.toggle('panel')
  // It is the chat that is asked for, so if there is none, take the one with those in the call.
  if (open && (filesView.open || !talk.open)) return talk.show(currentCall().group ?? friends().find(c => inThisCall(c.key) || hasGuest(c.key))?.key ?? null)
  talk.render()
}

// ---------- The height of the call ----------

const setSplit = (percent, save) => {
  const split = Math.round(Math.min(80, Math.max(25, percent)))
  $('main').style.setProperty('--split', `${split}%`)
  $('split').ariaValueNow = String(split)
  if (save) savePrefs({split})
  return split
}
let split = setSplit(prefs.split)
$('split').onpointerdown = e => {
  $('split').setPointerCapture(e.pointerId)
  $('split').onpointermove = e => {
    const {top, height} = $('main').getBoundingClientRect()
    split = setSplit(((e.clientY - top) / height) * 100)
  }
}
$('split').onlostpointercapture = () => {
  $('split').onpointermove = null
  setSplit(split, true)
}
$('split').ondblclick = () => (split = setSplit(58, true))
$('split').onkeydown = e => {
  const step = {ArrowUp: -4, ArrowDown: 4}[e.key]
  if (!step) return
  e.preventDefault()
  split = setSplit(split + step, true)
}

$('open-settings').onclick = () => openSettings(files, 'general')
$('call-settings').onclick = () => openSettings(files, 'media')
$('set-days').onchange = e => {
  savePrefs({days: Number(e.target.value)})
  files.sweep()
}
$('set-busy').onchange = e => {
  savePrefs({busy: e.target.checked})
  people.setBusy(prefs.busy)
  showConnection()
  drawRinging()
}
for (const what of ['styles', 'motion']) $(`set-${what}`).onchange = e => {
  savePrefs({[what]: e.target.checked})
  redraw()
}
$('edit-profile').onclick = () => {
  $('settings').close()
  $('me').click()
}

$('app').hidden = false
refreshBackup()
showConnection()
drawUnread()

const resume = sessionStorage.getItem('resume')
sessionStorage.removeItem('resume')
if (!resume) newsAfterUpdate()
else {
  const {talk: open, drafts, ...options} = JSON.parse(resume)
  talk.drafts = drafts
  if (open) talk.show(open)
  const joined = await join(options)
  if (joined && options.from) welcome(options.from)
}
