import {CAMERA, MIC_BITRATE, SCREEN_AUDIO_BITRATE, SCREEN_MODES} from './config.js'
import {icons} from './icons.js'
import {listDevices, openCamera, openMic, openScreen} from './media.js'
import {newRoomCode, parseRoomCode} from './room-code.js'
import {CallSession} from './session.js'
import {readVideoStats} from './stats.js'
import {Tile} from './tile.js'

const $ = id => document.getElementById(id)
const env = await window.desktop.env()

const prefs = {name: '', code: '', mic: '', cam: '', speaker: '', noise: true}
try {
  Object.assign(prefs, JSON.parse(localStorage.getItem('prefs') ?? '{}'))
} catch {}
const savePrefs = change => localStorage.setItem('prefs', JSON.stringify(Object.assign(prefs, change)))

/** @type {CallSession | null} */
let session = null
const local = {mic: null, cam: null, screen: null, screenAudio: null, micOn: false}
const tiles = new Map()
let focused = null // tile key the user picked, or null for automatic
let timers = []
let meter = null

// ---------- Messages ----------

let noticeTimer
const notify = (text, ms = 7000) => {
  $('notice').textContent = text
  $('notice').hidden = false
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => ($('notice').hidden = true), ms)
}

const deviceError = (what, err) => {
  console.warn(what, err)
  if (err.name === 'NotFoundError') return `Der blev ikke fundet ${what === 'mikrofon' ? 'en mikrofon' : 'et kamera'}.`
  if (err.name === 'NotAllowedError') return `Windows giver ikke OpenCall adgang til ${what}. Tjek Privatliv og sikkerhed i Windows-indstillinger.`
  if (err.name === 'NotReadableError') return `Dit ${what} kunne ikke startes. Et andet program bruger det måske.`
  return `Dit ${what} kunne ikke startes.`
}

const copyCode = async button => {
  await navigator.clipboard.writeText(prefs.code)
  button.textContent = 'Kopieret'
  setTimeout(() => (button.textContent = prefs.code), 1200)
}

// ---------- Home ----------

$('name').value = prefs.name
$('code').value = prefs.code
$(prefs.name ? 'join' : 'name').focus()
$('new-code').onclick = () => ($('code').value = newRoomCode())
$('join-form').onsubmit = async event => {
  event.preventDefault()
  const name = $('name').value.trim()
  const code = parseRoomCode($('code').value)
  $('join-error').hidden = Boolean(code && name)
  $('join-error').textContent = name ? 'Rumkoden skal være 16 tegn. Tjek, at hele koden er med.' : 'Skriv dit navn.'
  if (!code || !name) return
  savePrefs({name, code})
  $('join').disabled = true
  try {
    await enterCall()
  } catch (err) {
    console.error(err)
    await endCall()
    $('join-error').textContent = 'Opkaldet kunne ikke startes. Prøv igen.'
    $('join-error').hidden = false
  } finally {
    $('join').disabled = false
  }
}

// The offer to restart is on the home screen only, so an update never interrupts a call.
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

// ---------- Call ----------

const enterCall = async () => {
  const call = (session = new CallSession(prefs.name))
  await startMic()
  call.addEventListener('change', render)
  call.addEventListener('unreachable', () =>
    notify('Der kunne ikke oprettes direkte forbindelse til en af de andre. Et netværk blokerer måske for det. OpenCall prøver igen.', 15000))
  await call.join(prefs.code, env.devRelays)

  $('home').hidden = true
  $('call').hidden = false
  for (const id of ['copy-code', 'settings-code']) $(id).textContent = prefs.code
  window.desktop.setCallActive(true)
  const started = Date.now()
  const relayStatus = () => {
    const {open, total} = call.relays()
    $('relay-status').textContent =
      open > 0 ? `Klar. Forbundet til ${open} af ${total} søgetjenester.`
      : Date.now() - started < 10000 ? 'Forbinder…'
      : 'Kan ikke nå søgetjenesterne. Tjek din internetforbindelse.'
  }
  relayStatus()
  timers = [setInterval(relayStatus, 1000), setInterval(updateLevels, 150), setInterval(updateStats, 1000)]
  render()
}

const endCall = async () => {
  timers.forEach(clearInterval)
  timers = []
  const call = session
  session = null
  for (const slot of ['mic', 'cam', 'screen', 'screenAudio']) {
    local[slot]?.stop()
    local[slot] = null
  }
  local.micOn = false
  stopMeter()
  for (const tile of tiles.values()) tile.remove()
  tiles.clear()
  focused = null
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close()
  $('notice').hidden = true
  $('call').hidden = true
  $('home').hidden = false
  window.desktop.setCallActive(false)
  await call?.leave()
}
// A fresh page gets a new identity in the room, so the others can't mistake a quick return for the old connection.
const leaveCall = () => {
  document.body.hidden = true
  return endCall().finally(() => location.reload())
}
addEventListener('beforeunload', () => session?.leave())

// ---------- Own microphone, camera and screen ----------

const startMic = async () => {
  try {
    const track = await openMic(prefs)
    if (!session) return track.stop()
    local.mic?.stop()
    local.mic = track
    local.micOn = true
    track.onended = () => {
      if (local.mic !== track) return
      local.mic = null
      local.micOn = false
      session?.setTrack('mic', null)
      session?.setState({mic: false})
      notify('Mikrofonen blev afbrudt.')
      render()
    }
    startMeter(track)
    await session.setTrack('mic', track, {bitrate: MIC_BITRATE})
    session?.setState({mic: true})
  } catch (err) {
    notify(deviceError('mikrofon', err))
  }
  render()
}

const toggleMic = async () => {
  if (!local.mic) return startMic()
  local.micOn = !local.micOn
  local.mic.enabled = local.micOn
  session.setState({mic: local.micOn})
  render()
}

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

const startScreen = async ({id, mode, audio}) => {
  try {
    const capture = async sound => {
      if (!(await window.desktop.chooseScreen({id, audio: sound}))) throw new Error('source is gone')
      return openScreen({mode, audio: sound})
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
  startScreen({id: chosen, mode: document.querySelector('[name=mode]:checked').value, audio: $('share-audio').checked})
}

// ---------- Settings ----------

const openSettings = async () => {
  const devices = await listDevices()
  for (const [kind, list] of Object.entries(devices)) {
    const select = $(`set-${kind}`)
    select.replaceChildren(
      new Option('Windows-standard', ''),
      ...list.filter(d => d.deviceId !== 'default').map(d => new Option(d.label || 'Ukendt enhed', d.deviceId))
    )
    select.value = prefs[kind]
    if (select.selectedIndex < 0) select.value = ''
  }
  $('set-noise').checked = prefs.noise
  $('settings').showModal()
}
const restartMic = async () => {
  const muted = local.mic && !local.micOn
  await startMic()
  if (muted && local.micOn) await toggleMic()
}
$('set-mic').onchange = e => (savePrefs({mic: e.target.value}), restartMic())
$('set-noise').onchange = e => (savePrefs({noise: e.target.checked}), restartMic())
$('set-cam').onchange = e => {
  savePrefs({cam: e.target.value})
  if (local.cam) startCamera()
}
$('set-speaker').onchange = e => {
  savePrefs({speaker: e.target.value})
  for (const tile of tiles.values()) tile.setSpeaker(prefs.speaker)
}
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelector('[data-close]').onclick = () => dialog.close()
}

// ---------- Controls ----------

$('toggle-mic').onclick = toggleMic
$('toggle-cam').onclick = () => (local.cam ? stopCamera() : startCamera())
$('toggle-screen').onclick = () => (local.screen ? stopScreen() : openPicker())
$('open-settings').onclick = openSettings
$('leave').onclick = leaveCall
$('copy-code').onclick = e => copyCode(e.currentTarget)
$('settings-code').onclick = e => copyCode(e.currentTarget)
$('open-settings').innerHTML = icons.settings
$('leave').innerHTML = icons.leave

addEventListener('keydown', e => {
  if (!session || e.repeat || e.ctrlKey || e.altKey || e.metaKey) return
  if (document.querySelector('dialog[open]') || e.target.matches('input, select')) return
  const id = {m: 'toggle-mic', v: 'toggle-cam', s: 'toggle-screen'}[e.key.toLowerCase()]
  if (id) $(id).click()
})

// ---------- Drawing ----------

/** Everything that should be on screen right now, as plain data keyed by tile. */
const wantedTiles = () => {
  const wanted = []
  for (const peer of session.peers.values()) {
    if (!peer.state) continue
    const {id, state, link} = peer
    wanted.push({
      key: `${id}/person`, peer, slot: 'cam', name: state.name, muted: !state.mic,
      video: state.cam ? link.track('cam') : null, audio: link.track('mic'),
      status: link.state === 'connected' ? '' : 'Genopretter forbindelsen…'
    })
    if (state.screen) wanted.push({
      key: `${id}/screen`, peer, slot: 'screen', name: `${state.name} deler skærm`, screen: true,
      video: link.track('screen'), audio: state.screenAudio ? link.track('screenAudio') : null
    })
  }
  wanted.push({key: 'self/person', self: true, name: `${prefs.name} (dig)`, muted: !local.micOn, video: local.cam})
  if (local.screen) wanted.push({key: 'self/screen', self: true, screen: true, name: 'Du deler skærm', video: local.screen})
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
  const wanted = wantedTiles()
  const keys = new Set(wanted.map(t => t.key))
  for (const [key, tile] of tiles) {
    if (keys.has(key)) continue
    tile.remove()
    tiles.delete(key)
    if (focused === key) focused = null
  }

  const remoteScreen = wanted.find(t => t.screen && !t.self)
  const stageKey = focused ?? remoteScreen?.key ?? null
  for (const data of wanted) {
    let tile = tiles.get(data.key)
    if (!tile) {
      tile = new Tile(data, prefs.speaker)
      tile.el.onclick = e => {
        if (e.target.closest('.extras')) return
        focused = focused === data.key ? null : data.key
        render()
      }
      tiles.set(data.key, tile)
    }
    tile.update(data)
    const parent = data.key === stageKey ? $('stage') : $('tiles')
    if (tile.el.parentElement !== parent) tile.place(parent)
  }

  const inGrid = wanted.length - (stageKey ? 1 : 0)
  $('tiles').style.setProperty('--cols', String(inGrid <= 1 ? 1 : inGrid <= 4 ? 2 : 3))
  $('tiles').classList.toggle('three', inGrid === 3)
  const alone = wanted.every(t => t.self)
  $('call').classList.toggle('alone', alone && !stageKey)
  setButton('toggle-mic', local.micOn ? 'mic' : 'micOff', local.micOn ? '' : 'off', local.micOn ? 'Slå mikrofonen fra' : 'Slå mikrofonen til')
  setButton('toggle-cam', local.cam ? 'cam' : 'camOff', local.cam ? '' : 'off', local.cam ? 'Slå kameraet fra' : 'Slå kameraet til')
  setButton('toggle-screen', 'screen', local.screen ? 'live' : '', local.screen ? 'Stop deling' : 'Del skærm')
  $('leave').setAttribute('aria-label', 'Forlad opkaldet')
  $('open-settings').setAttribute('aria-label', 'Indstillinger')
}

// ---------- Who is speaking, and picture quality ----------

const startMeter = track => {
  stopMeter()
  const context = new AudioContext()
  const analyser = context.createAnalyser()
  analyser.fftSize = 1024
  context.createMediaStreamSource(new MediaStream([track])).connect(analyser)
  const samples = new Float32Array(analyser.fftSize)
  meter = {
    context,
    level: () => {
      analyser.getFloatTimeDomainData(samples)
      return Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length)
    }
  }
}
const stopMeter = () => {
  meter?.context.close()
  meter = null
}

const updateLevels = () => {
  tiles.get('self/person')?.setSpeaking(local.micOn && meter?.level() > 0.015)
  for (const peer of session.peers.values()) {
    const [source] = peer.link.receiver('mic')?.getSynchronizationSources() ?? []
    tiles.get(`${peer.id}/person`)?.setSpeaking(peer.state?.mic && source?.audioLevel > 0.015)
  }
}

const updateStats = async () => {
  for (const peer of session?.peers.values() ?? []) {
    const report = await peer.link.stats()
    for (const slot of ['cam', 'screen']) {
      const tile = tiles.get(`${peer.id}/${slot === 'cam' ? 'person' : 'screen'}`)
      const track = peer.link.track(slot)
      if (tile && track) tile.setStats(peer.state?.[slot] ? readVideoStats(report, track.id, tile.memory) : '')
    }
  }
}
