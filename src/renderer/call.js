import {AUDIBLE, CAMERA, MIC_BITRATE, SCREEN_AUDIO_BITRATE, SCREEN_MODES} from './config.js'
import {icons} from './icons.js'
import {openCamera, openScreen} from './media.js'
import {CallSession} from './session.js'
import {blip} from './sound.js'
import {readLinkStats, readVideoStats} from './stats.js'
import {Tile} from './tile.js'
import {$, copyFrom, notify, prefs} from './ui.js'
import {openVoice} from './voice.js'
import {clock, WatchView} from './watch-view.js'

const ALONE_MS = 5000 // a short drop-out shouldn't end the call
const CONNECT_MS = 45_000
const LEVELS_MS = 10 // sound comes in pieces of 20 ms, and only the newest can be seen, so looking less often misses some
const RELEASE_MS = 200 // push-to-talk lets the end of a word through

const env = await window.desktop.env()

/** @type {CallSession | null} */
let session = null
let details = null // the call's {code, contacts, group, title} from enterCall
let me = null
const guests = new Map() // contacts on their way in: key → {name, picture, status, since}
const met = new Set() // contacts who have been in this call
let entered = 0
let started = 0 // when somebody else was first in the call
let aloneSince = 0
// `voice` is the microphone from voice.js. `micOn` is what the user wants, `talking` whether the push-to-talk key is held.
const local = {voice: null, cam: null, screen: null, screenAudio: null, micOn: false, deaf: false, talking: false}
const tiles = new Map()
let focused = null // tile key the user picked, or null for automatic
let timers = []
let watch = null
let releasing = null

/**
 * 'end' ({met, seconds, group}) after every call, 'people' when someone comes or goes, 'ring' when a group should be rung,
 * 'drawn' when something about those in the call may have changed.
 */
export const callEvents = new EventTarget()

export const deviceError = (what, err) => {
  console.warn(what, err)
  if (err.name === 'NotFoundError') return `Der blev ikke fundet ${what === 'mikrofon' ? 'en mikrofon' : 'et kamera'}.`
  if (err.name === 'NotAllowedError') return `Windows giver ikke OpenCall adgang til ${what}. Tjek Privatliv og sikkerhed i Windows-indstillinger.`
  if (err.name === 'NotReadableError') return `Dit ${what} kunne ikke startes. Et andet program bruger det måske.`
  return `Dit ${what} kunne ikke startes.`
}

// ---------- Call ----------

export const currentCall = () => details

/** How the user has set the microphone and the sound, to go on with after moving to another room. */
export const callState = () => ({muted: Boolean(local.voice) && !local.micOn, deaf: local.deaf, video: Boolean(local.cam)})

/** Our own microphone in the call, from voice.js. */
export const callVoice = () => local.voice

/** How many others are in the call. */
export const othersHere = () => [...(session?.peers.values() ?? [])].filter(p => p.state).length
/** How many there are, with those on their way in and ourselves. */
export const callSize = () => (session ? othersHere() + guests.size + 1 : 1)

/**
 * Joins the room behind `code`. A call between contacts ends by itself when nobody else is left. A group's call, and a
 * room that was opened with a room code, stay open and wait.
 */
export const enterCall = async ({code, contacts, group = null, title = '', video = false, muted = false, deaf = false, profile}) => {
  if (session) await endCall({moving: true})
  details = {code, contacts, group, title}
  me = profile
  local.deaf = deaf
  const joining = (session = new CallSession({name: me.name, picture: me.picture, style: me.style, key: me.key}))
  const here = () => session === joining
  try {
    await startMic({muted: muted || deaf})
    if (!here()) return
    joining.setBudget(prefs.upload * 1_000_000)
    joining.addEventListener('change', render)
    joining.addEventListener('unreachable', () =>
      notify('Der kunne ikke oprettes direkte forbindelse til en af de andre. Et netværk blokerer måske for det. OpenCall prøver igen.', 15000))
    joining.addEventListener('message', ({detail: {from, type, data}}) => type === 'watch' && watch?.receive(from, data))
    joining.addEventListener('joined', ({detail: peer}) => {
      if (!here()) return
      watch?.greet(state => peer.link.send({type: 'watch', data: state}))
      if (Date.now() - entered > 2500) blip('join')
      peopleChanged()
    })
    joining.addEventListener('gone', () => {
      if (!here()) return
      blip('leave')
      peopleChanged()
    })
    await joining.join(code, env.devRelays)
    if (!here()) return joining.leave()
  } catch (err) {
    if (here()) await endCall()
    throw err
  }

  entered = Date.now()
  watch = new WatchView({
    me: joining.id,
    send: state => joining.send('watch', state),
    delayTo: id => (joining.peers.get(id)?.ping ?? 60) / 2,
    names: id => (id === joining.id ? 'Dig' : (joining.peers.get(id)?.state?.name ?? 'En, der er gået,')),
    onChange: render
  })
  $('notice').hidePopover()
  document.body.classList.add('calling')
  $('call').hidden = false
  $('copy-code').textContent = code
  window.desktop.setCallActive(true)
  const opened = Date.now()
  const relayStatus = () => {
    const {open, total} = joining.relays()
    $('relay-status').textContent =
      open > 0 ? (group ? '' : `Klar. Forbundet til ${open} af ${total} søgetjenester.`)
      : Date.now() - opened < 30000 ? 'Forbinder…'
      : 'Kan ikke nå søgetjenesterne. Tjek din internetforbindelse.'
  }
  relayStatus()
  drawInfo()
  timers = [setInterval(relayStatus, 1000), setInterval(updateLevels, LEVELS_MS), setInterval(updateStats, 1000), setInterval(checkAlone, 500), setInterval(drawInfo, 1000)]
  render()
  if (video) startCamera()
}

const peopleChanged = () => {
  watch?.present([...session.peers.values()].filter(p => p.state).map(p => p.id))
  callEvents.dispatchEvent(new Event('people'))
}

/** `moving` is for going straight on to another room. */
export const endCall = async ({moving = false} = {}) => {
  timers.forEach(clearInterval)
  timers = []
  clearTimeout(releasing)
  const call = session
  const result = {met: [...met], seconds: started ? Math.round((Date.now() - started) / 1000) : 0, group: details?.group ?? null, moving}
  session = details = null
  watch?.close()
  watch = null
  guests.clear()
  met.clear()
  started = aloneSince = 0
  for (const slot of ['voice', 'cam', 'screen', 'screenAudio']) {
    local[slot]?.stop()
    local[slot] = null
  }
  local.micOn = local.deaf = local.talking = false
  for (const tile of tiles.values()) tile.remove()
  tiles.clear()
  focused = null
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {})
  $('picker').close()
  $('call').hidden = true
  document.body.classList.remove('calling', 'panel')
  window.desktop.setCallActive(false)
  if (!call) return
  callEvents.dispatchEvent(new CustomEvent('end', {detail: result}))
  await call.leave()
}

const drawInfo = () => {
  const names = [...(session?.peers.values() ?? [])].filter(p => p.state).map(p => p.state.name)
  $('call-title').textContent = details?.title || [...names, ...[...guests.values()].map(g => g.name)].join(', ') || 'Ingen andre endnu'
  $('call-title').title = $('call-title').textContent
  $('call-time').textContent = started ? clock((Date.now() - started) / 1000) : ''
}

/** Shows a contact as on their way in. status is 'Ringer…' until they answer. */
export const setGuest = (contact, status) => {
  if (!session) return
  if (status) guests.set(contact.key, {...contact, status, since: Date.now()})
  else guests.delete(contact.key)
  render()
}
export const hasGuest = key => guests.has(key)
/** After a change to how people are shown. `tell` when it is our own profile, so the others see it too. */
export const looksChanged = ({tell = false} = {}) => {
  if (tell) session?.setState({name: me.name, picture: me.picture, style: me.style})
  render()
}
/** Is this person, who may be ourselves, sharing a screen in the call we are in? */
export const isSharing = key => (key === me?.key ? Boolean(local.screen) : [...(session?.peers.values() ?? [])].some(p => p.state?.key === key && p.state.screen))
export const inThisCall = key => [...(session?.peers.values() ?? [])].some(p => p.state?.key === key)

const checkAlone = () => {
  for (const [key, guest] of guests) {
    if (guest.status === 'Ringer…' || Date.now() - guest.since < CONNECT_MS) continue
    guests.delete(key)
    notify(`Der kunne ikke oprettes forbindelse til ${guest.name}.`)
    render()
  }
  if (!details?.contacts || details.group || session.peers.size || guests.size) return void (aloneSince = 0)
  aloneSince ||= Date.now()
  if (!met.size && !started) endCall()
  else if (Date.now() - aloneSince > ALONE_MS) {
    notify('Opkaldet er slut.')
    endCall()
  }
}
addEventListener('beforeunload', () => session?.leave())

// ---------- Own microphone and sound ----------

const pushing = () => prefs.talk === 'push' && Boolean(prefs.keys.talk) && env.hotkeys

/** Opens or closes the microphone, the way the user has set it. */
const applyMic = () => {
  if (local.voice) local.voice.track.enabled = local.micOn && (!pushing() || local.talking)
}

const startMic = async ({muted = false} = {}) => {
  try {
    const voice = await openVoice(prefs)
    if (!session) return voice.stop()
    local.voice?.stop()
    local.voice = voice
    local.micOn = !muted
    applyMic()
    voice.listen(({audible}) => audible && voice.track.enabled && tiles.get('self/person')?.setSpeaking(true))
    voice.raw.onended = () => {
      if (local.voice !== voice) return
      voice.stop()
      local.voice = null
      local.micOn = false
      session?.setTrack('mic', null)
      session?.setState({mic: false})
      notify('Mikrofonen blev afbrudt.')
      render()
    }
    await session.setTrack('mic', voice.track, {bitrate: MIC_BITRATE})
    session?.setState({mic: local.micOn, deaf: local.deaf})
    if (voice.simple) notify('Mikrofonen virker, men uden den valgte støjfjernelse og lydstyrke.')
  } catch (err) {
    session?.setState({deaf: local.deaf})
    notify(deviceError('mikrofon', err))
  }
  render()
}

const setMic = on => {
  local.micOn = on
  applyMic()
  session.setState({mic: on, deaf: local.deaf})
  blip(on ? 'on' : 'off')
  render()
}
const setDeaf = deaf => {
  local.deaf = deaf
  for (const tile of tiles.values()) tile.setDeaf(deaf)
}

const toggleMic = () => {
  if (!local.voice) return startMic()
  if (local.deaf) setDeaf(false) // talking to people you can't hear makes no sense
  setMic(!local.micOn)
}

let micBefore = true
/** Turns off everything we hear, and our own microphone with it. */
const toggleDeaf = () => {
  if (!local.deaf) micBefore = local.micOn
  setDeaf(!local.deaf)
  setMic(local.voice ? !local.deaf && micBefore : false)
}

window.desktop.onHotkey(({name, down}) => {
  if (!session) return
  if (name === 'mute') return down && toggleMic()
  if (name === 'deafen') return down && toggleDeaf()
  if (name !== 'talk' || !pushing()) return
  clearTimeout(releasing)
  const set = talking => {
    local.talking = talking
    applyMic()
  }
  if (down) set(true)
  else releasing = setTimeout(() => set(false), RELEASE_MS)
})

// ---------- Own camera and screen ----------

const stopCamera = async () => {
  local.cam?.stop()
  local.cam = null
  session?.setState({cam: false})
  render()
  await session?.setTrack('cam', null)
}

const startCamera = async () => {
  try {
    const track = await openCamera(prefs)
    if (!session) return track.stop()
    local.cam?.stop()
    local.cam = track
    track.onended = () => local.cam === track && stopCamera()
    await session.setTrack('cam', track, CAMERA)
    session?.setState({cam: true})
  } catch (err) {
    notify(deviceError('kamera', err))
  }
  render()
}

const stopScreen = async () => {
  local.screen?.stop()
  local.screenAudio?.stop()
  local.screen = local.screenAudio = null
  session?.setState({screen: false, screenAudio: false})
  render()
  await Promise.all([session?.setTrack('screen', null), session?.setTrack('screenAudio', null)])
}

const startScreen = async ({id, mode, audio, height}) => {
  try {
    const capture = async sound => {
      if (!(await window.desktop.chooseScreen({id, audio: sound}))) throw new Error('source is gone')
      return openScreen({mode, audio: sound, height})
    }
    // A PC whose sound can't be captured should still be able to share the picture.
    const {video, sound} = await capture(audio).catch(err => {
      if (!audio) throw err
      console.warn('sharing without sound', err)
      return capture(false)
    })
    if (!session) return [video, sound].forEach(t => t?.stop())
    local.screen = video
    local.screenAudio = sound
    video.onended = () => local.screen === video && stopScreen()
    await Promise.all([
      session.setTrack('screen', video, SCREEN_MODES[mode]),
      session.setTrack('screenAudio', sound, {bitrate: SCREEN_AUDIO_BITRATE})
    ])
    session?.setState({screen: true, screenAudio: Boolean(sound)})
    if (audio && !sound) notify('Skærmen deles uden computerens lyd, fordi lyden ikke kunne optages.')
  } catch (err) {
    console.warn('screen', err)
    notify('Skærmen kunne ikke deles. Vinduet er måske lukket. Prøv igen.')
  }
  render()
}

// ---------- Screen picker ----------

let chosen = null
const openPicker = async () => {
  chosen = null
  $('share').disabled = true
  $('sources').textContent = 'Henter skærme og vinduer…'
  $('share-audio').checked = env.ownAudioExcluded
  $('echo-warning').hidden = env.ownAudioExcluded
  document.querySelector(`[name=mode][value=${prefs.mode}]`).checked = true
  $('screen-height').value = String(prefs.height)
  $('picker').showModal()
  let sources = []
  for (let tries = 0; !sources.length && tries < 3 && $('picker').open; tries++) {
    sources = await window.desktop.listScreens().catch(err => (console.warn('screens', err), []))
  }
  if (!$('picker').open) return
  if (!sources.length) return ($('sources').textContent = 'Der blev ikke fundet noget at dele. Luk vinduet, og prøv igen.')
  const screens = sources.filter(s => s.screen).length
  let n = 0
  $('sources').replaceChildren(...sources.map(source => {
    const button = document.createElement('button')
    const img = document.createElement('img')
    const name = document.createElement('span')
    img.src = source.thumbnail
    img.alt = ''
    name.textContent = source.screen ? (screens > 1 ? `Skærm ${++n}` : 'Hele skærmen') : source.name
    button.type = 'button'
    button.title = name.textContent
    button.append(img, name)
    button.onclick = () => {
      chosen = source.id
      for (const b of $('sources').children) b.setAttribute('aria-pressed', String(b === button))
      $('share').disabled = false
    }
    button.ondblclick = () => $('share').click()
    return button
  }))
  $('sources').firstElementChild?.click()
}
$('share').onclick = () => {
  $('picker').close()
  startScreen({id: chosen, mode: document.querySelector('[name=mode]:checked').value, audio: $('share-audio').checked, height: Number($('screen-height').value)})
}

// ---------- Another device ----------

const restartMic = async () => {
  if (session) await startMic({muted: !local.micOn && Boolean(local.voice)})
}
/** What to do in a running call when something has been changed under settings. */
export const deviceChanged = {
  mic: restartMic,
  voice: () => {
    if (local.voice && !local.voice.adjust(prefs)) return restartMic()
    applyMic()
  },
  cam: () => local.cam && startCamera(),
  speaker: () => {
    for (const tile of tiles.values()) tile.setSpeaker(prefs.speaker)
  },
  upload: () => session?.setBudget(prefs.upload * 1_000_000)
}

// ---------- Controls ----------

$('toggle-mic').onclick = toggleMic
$('toggle-deaf').onclick = toggleDeaf
$('toggle-cam').onclick = () => (local.cam ? stopCamera() : startCamera())
$('toggle-screen').onclick = () => (local.screen ? stopScreen() : openPicker())
$('toggle-watch').onclick = () => watch?.choose()
/** Starts a video from a link in the chat. */
export const watchTogether = address => watch?.startAddress(address)
$('copy-code').onclick = e => copyFrom(e.currentTarget, details.code)
$('ring-group').onclick = () => callEvents.dispatchEvent(new Event('ring'))
$('leave').onclick = () => endCall()
$('leave').innerHTML = icons.leave
$('toggle-watch').innerHTML = icons.watch

addEventListener('keydown', e => {
  if (!session || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return
  if (document.querySelector('dialog[open]') || e.target.matches('input, select, textarea, video')) return
  const id = {m: 'toggle-mic', d: 'toggle-deaf', v: 'toggle-cam', s: 'toggle-screen', w: 'toggle-watch', c: 'toggle-panel'}[e.key.toLowerCase()]
  if (!id) return
  e.preventDefault() // or opening the chat would type the letter there
  $(id).click()
})

// ---------- Drawing ----------

/** Everything that should be on screen right now, as plain data keyed by tile. */
const wantedTiles = () => {
  const wanted = []
  for (const peer of session.peers.values()) {
    if (!peer.state) continue
    const {id, state, link} = peer
    wanted.push({
      key: `${id}/person`, peer, slot: 'cam', name: state.name, person: state, muted: !state.mic, deaf: state.deaf,
      video: state.cam ? link.track('cam') : null, audio: link.track('mic'),
      status: link.state === 'connected' ? '' : 'Genopretter forbindelsen…'
    })
    if (state.screen) wanted.push({
      key: `${id}/screen`, peer, slot: 'screen', name: `${state.name} deler skærm`, person: state, screen: true,
      video: link.track('screen'), audio: state.screenAudio ? link.track('screenAudio') : null
    })
  }
  for (const guest of guests.values()) wanted.push({key: `guest/${guest.key}`, guest: true, name: guest.name, person: guest, status: guest.status})
  wanted.push({key: 'self/person', self: true, name: me.name, note: ' (dig)', person: me, muted: !local.micOn, deaf: local.deaf, video: local.cam})
  if (local.screen) {
    const watching = [...session.peers.values()].filter(p => p.state && p.demand.screen).length
    wanted.push({key: 'self/screen', self: true, screen: true, name: `Du deler skærm · ${watching} ser med`, video: local.screen})
  }
  return wanted
}

const setButton = (id, icon, cls, label) => {
  const button = $(id)
  button.className = cls
  button.setAttribute('aria-label', label)
  if (button.dataset.icon !== icon) {
    button.dataset.icon = icon
    button.innerHTML = icons[icon]
  }
}

function render() {
  if (!session) return
  for (const {state} of session.peers.values()) {
    if (!state) continue
    started ||= Date.now()
    if (state.key) met.add(state.key)
    guests.delete(state.key)
  }
  const wanted = wantedTiles()
  const keys = new Set(wanted.map(t => t.key))
  for (const [key, tile] of tiles) {
    if (keys.has(key)) continue
    tile.remove()
    tiles.delete(key)
    if (focused === key) focused = null
  }

  const remoteScreen = wanted.find(t => t.screen && !t.self && !tiles.get(t.key)?.hidden)
  const film = Boolean(watch?.onStage)
  const stageKey = focused ?? (film ? null : (remoteScreen?.key ?? null))
  for (const data of wanted) {
    let tile = tiles.get(data.key)
    if (!tile) {
      const onHide = hidden => {
        if (hidden && focused === data.key) focused = null
        render()
      }
      tile = new Tile(data, {speaker: prefs.speaker, deaf: local.deaf, onHide})
      tile.el.onclick = e => {
        if (e.composedPath().includes(tile.extras)) return // also when the button has just redrawn itself
        if (tile.watch?.contains(e.target)) return
        if (tile.watch && tile.hidden) return tile.watch.click()
        focused = focused === data.key ? null : data.key
        render()
      }
      tiles.set(data.key, tile)
    }
    tile.update(data)
    const parent = data.key === stageKey ? $('stage') : $('tiles')
    if (tile.el.parentElement !== parent) tile.place(parent)
  }
  // Moving a frame or a video in the page starts it over, so what is being watched stays where it is and is only covered.
  if (film && !watch.el.isConnected) $('film').append(watch.el)
  $('film').hidden = !film
  $('film').classList.toggle('behind', film && Boolean(stageKey))
  const staged = film || Boolean(stageKey)
  $('call').classList.toggle('staged', staged)

  // Everyone only sends us what we are looking at, in the size we see it.
  for (const peer of session.peers.values()) {
    if (!peer.state) continue
    const person = tiles.get(`${peer.id}/person`)
    const size = person.hidden ? 'none' : staged && stageKey !== `${peer.id}/person` ? 'small' : 'full'
    session.demand(peer.id, {cam: size, screen: !tiles.get(`${peer.id}/screen`)?.hidden})
  }

  const alone = wanted.every(t => t.self) && !staged && (!details.contacts || Boolean(details.group))
  $('call').classList.toggle('alone', alone)
  $('waiting-room').hidden = Boolean(details.group)
  $('waiting-group').hidden = !details.group
  setButton('toggle-mic', local.micOn ? 'mic' : 'micOff', local.micOn ? '' : 'off', local.micOn ? 'Slå mikrofonen fra' : 'Slå mikrofonen til')
  setButton('toggle-deaf', local.deaf ? 'headphonesOff' : 'headphones', local.deaf ? 'off' : '', local.deaf ? 'Slå lyden til igen' : 'Slå al lyd fra')
  setButton('toggle-cam', local.cam ? 'cam' : 'camOff', local.cam ? '' : 'off', local.cam ? 'Slå kameraet fra' : 'Slå kameraet til')
  setButton('toggle-screen', 'screen', local.screen ? 'live' : '', local.screen ? 'Stop deling' : 'Del skærm')
  $('toggle-watch').classList.toggle('live', Boolean(watch?.item))
  fitTiles()
  drawInfo()
  callEvents.dispatchEvent(new Event('drawn'))
}

const GAP = 8
/** Gives the pictures in the grid the largest size, in the shape of a screen, that there is room for. */
const fitTiles = () => {
  const box = $('tiles')
  const n = box.childElementCount
  const {clientWidth: width, clientHeight: height} = box
  if (!n || !width || $('call').classList.contains('staged')) return void (box.style.paddingInline = '')
  let best = {size: 0, cols: 1}
  for (let cols = 1; cols <= n; cols++) {
    const rows = Math.ceil(n / cols)
    const size = Math.floor(Math.min((width - GAP * (cols - 1)) / cols, ((height - GAP * (rows - 1)) / rows) * (16 / 9)))
    if (size > best.size) best = {size, cols}
  }
  box.style.setProperty('--size', `${best.size}px`)
  // Without the space at the sides, more of them could end up in the first row than we have counted on.
  box.style.paddingInline = `${Math.max(0, Math.floor((width - best.cols * best.size - GAP * (best.cols - 1)) / 2))}px`
}
new ResizeObserver(fitTiles).observe($('tiles'))

// ---------- Who is speaking, and how good the connection is ----------

/** Our own ring is lit by the microphone itself, see startMic. The others' is looked at often, or short sounds would be missed. */
const updateLevels = () => {
  tiles.get('self/person')?.setSpeaking(false)
  for (const peer of session.peers.values()) {
    const [source] = peer.link.receiver('mic')?.getSynchronizationSources() ?? []
    tiles.get(`${peer.id}/person`)?.setSpeaking(peer.state?.mic && source?.audioLevel > AUDIBLE)
  }
}

const updateStats = async () => {
  for (const peer of session?.peers.values() ?? []) {
    const report = await peer.link.stats()
    const link = readLinkStats(report, (peer.memory ??= {}))
    peer.ping = link.ping
    const person = tiles.get(`${peer.id}/person`)
    person?.setLink(link)
    for (const slot of ['cam', 'screen']) {
      const tile = slot === 'cam' ? person : tiles.get(`${peer.id}/screen`)
      const track = peer.link.track(slot)
      if (!tile || !track) continue
      const video = peer.state?.[slot] && !tile.hidden ? readVideoStats(report, track.id, tile.memory) : ''
      tile.setStats([video, slot === 'cam' && link.ping !== null ? `${link.ping} ms` : ''].filter(Boolean).join(', '))
    }
  }
}
