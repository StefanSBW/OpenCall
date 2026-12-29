import {callEvents, callVoice, currentCall, deviceChanged, deviceError} from './call.js'
import {sizeText} from './files-view.js'
import {listDevices, openCamera} from './media.js'
import {NEWS, newsSince} from './news.js'
import {Scope} from './scope.js'
import {stopTrying, trySound} from './sound.js'
import {HOLIDAYS, soundFor, SOUNDS} from './tones.js'
import {$, make, prefs, savePrefs} from './ui.js'
import {openVoice} from './voice.js'

const dialog = $('settings')
const tabs = [...dialog.querySelectorAll('[role=tab]')]

// ---------- Trying the equipment ----------

let stopTest = () => {}

/** Runs one test at a time. open() returns what stops it again. The button ends its own test. */
const testButton = (id, what, open) => {
  const button = $(id)
  const label = button.textContent
  button.onclick = async () => {
    const wasOn = button.classList.contains('testing')
    stopTest()
    $('test-error').hidden = true
    if (wasOn) return
    let stopped = false
    let end = null
    stopTest = () => {
      stopped = true
      stopTest = () => {}
      button.classList.remove('testing')
      button.textContent = label
      end?.()
    }
    button.classList.add('testing')
    button.textContent = 'Stop'
    try {
      end = await open()
      if (stopped) end() // closed while the equipment was starting
    } catch (err) {
      if (stopped) return
      stopTest()
      $('test-error').textContent = deviceError(what, err)
      $('test-error').hidden = false
      // Right under the equipment it is about, and where it can be seen.
      button.closest('.row').after($('test-error'))
      $('test-error').scrollIntoView({block: 'nearest'})
    }
  }
}
let trying = null // the microphone that is being tried
let following = null
/** Shows the microphone that is being tried, or the one in the call, which needs no trying. */
const followMic = () => {
  const inCall = callVoice()
  $('test-mic').hidden = Boolean(inCall) && !trying
  scope.follow(following ? (trying ?? inCall) : null)
}
testButton('test-mic', 'mikrofon', async () => {
  let voice = await openVoice(prefs)
  if (!voice.adjust(prefs)) { // a slider was moved meanwhile
    voice.stop()
    voice = await openVoice(prefs)
  }
  trying = voice
  followMic()
  return () => {
    voice.stop()
    if (trying === voice) trying = null
    followMic()
  }
})
testButton('test-cam', 'kamera', async () => {
  const track = await openCamera(prefs)
  $('cam-preview').srcObject = new MediaStream([track])
  $('cam-preview').hidden = false
  return () => {
    track.stop()
    $('cam-preview').srcObject = null
    $('cam-preview').hidden = true
  }
})
$('test-speaker').onclick = () => trySound('incoming', {volume: 1})

// ---------- Tabs ----------

const showTab = name => {
  stopTest()
  stopTrying()
  window.desktop.hotkeys.cancel()
  $('test-error').hidden = true
  clearInterval(following)
  // The call's microphone is replaced when it has to be opened again.
  following = name === 'media' ? setInterval(followMic, 200) : null
  for (const tab of tabs) {
    const on = tab.dataset.tab === name
    tab.setAttribute('aria-selected', String(on))
    tab.tabIndex = on ? 0 : -1
    $(tab.getAttribute('aria-controls')).hidden = !on
  }
  followMic()
  scope.draw() // it has had no size until now
}
for (const tab of tabs) tab.onclick = () => showTab(tab.dataset.tab)
dialog.querySelector('[role=tablist]').onkeydown = e => {
  const step = {ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1}[e.key]
  if (!step) return
  e.preventDefault()
  const next = tabs[(tabs.indexOf(document.activeElement) + step + tabs.length) % tabs.length]
  next.focus()
  next.click()
}

// ---------- Values ----------

const drawDevices = async () => {
  for (const [kind, list] of Object.entries(await listDevices())) {
    const select = $(`set-${kind}`)
    select.replaceChildren(
      new Option('Windows-standard', ''),
      ...list.filter(d => d.deviceId !== 'default').map(d => new Option(d.label || 'Ukendt enhed', d.deviceId))
    )
    select.value = prefs[kind]
    if (select.selectedIndex < 0) select.value = ''
  }
}
navigator.mediaDevices.addEventListener('devicechange', () => dialog.open && drawDevices())
for (const kind of ['mic', 'cam', 'speaker']) {
  $(`set-${kind}`).onchange = e => {
    stopTest() // it was for the old one
    savePrefs({[kind]: e.target.value})
    deviceChanged[kind]()
  }
}
/** Something about our own voice was changed. A test that is running shows the difference at once, if it can. */
const voiceChanged = change => {
  savePrefs(change)
  if (trying && !trying.adjust(prefs)) {
    stopTest()
    $('test-mic').click()
  }
  deviceChanged.voice()
}
const drawVoice = () => {
  $('gain-value').textContent = `${prefs.gain} %`
  $('gate-value').textContent = prefs.gate ? `${prefs.gate - 80} dB` : 'Fra'
  scope.draw()
}
/** Moves a slider's value. Going to or from the neutral setting restarts the microphone, so that waits until the user lets go. */
const slideVoice = change => {
  savePrefs(change)
  drawVoice()
  trying?.adjust(prefs)
  callVoice()?.adjust(prefs)
}
/** The limit can't be set without seeing the sound, so moving it turns the microphone on, until the settings or the tab is left. */
const listenForLimit = () => {
  // After an error it isn't tried again for every little movement.
  if (!callVoice() && !$('test-mic').classList.contains('testing') && $('test-error').hidden) $('test-mic').click()
}
const scope = new Scope((gate, done) => {
  $('set-gate').value = String(gate)
  slideVoice({gate})
  if (done) voiceChanged({})
  else listenForLimit()
})
$('set-noise').onchange = e => voiceChanged({noise: e.target.value})
for (const name of ['gain', 'gate']) {
  $(`set-${name}`).oninput = e => slideVoice({[name]: Number(e.target.value)})
  $(`set-${name}`).onchange = () => voiceChanged({})
}
$('set-gate').addEventListener('input', listenForLimit)
$('set-upload').onchange = e => {
  savePrefs({upload: Number(e.target.value)})
  deviceChanged.upload()
}
$('set-sounds').onchange = e => savePrefs({sounds: e.target.checked})
$('set-zoom').onchange = e => {
  savePrefs({zoom: Number(e.target.value)})
  window.desktop.zoom(prefs.zoom)
}
window.desktop.zoom(prefs.zoom)

// ---------- Shortcuts ----------

const drawKeys = () => {
  for (const button of dialog.querySelectorAll('[data-shortcut]')) {
    const chosen = prefs.keys[button.dataset.shortcut]
    button.classList.remove('waiting')
    button.textContent = chosen?.label ?? 'Vælg…'
    button.title = chosen ? 'Skift, eller tryk Esc for at fjerne' : ''
  }
  $('set-talk').value = prefs.talk
  $('talk-hint').hidden = prefs.talk !== 'push' || Boolean(prefs.keys.talk)
}
window.desktop.hotkeys.set(prefs.keys)
$('set-talk').onchange = e => {
  voiceChanged({talk: e.target.value})
  drawKeys()
}
for (const button of dialog.querySelectorAll('[data-shortcut]')) {
  button.onclick = async () => {
    if (button.classList.contains('waiting')) return window.desktop.hotkeys.cancel()
    const wanted = window.desktop.hotkeys.capture()
    drawKeys() // another one may have been waiting
    button.classList.add('waiting')
    button.textContent = 'Tryk på en tast…'
    const shortcut = await wanted
    if (!button.classList.contains('waiting')) return // something else took over
    if (shortcut === undefined) return drawKeys() // called off
    savePrefs({keys: {...prefs.keys, [button.dataset.shortcut]: shortcut}})
    window.desktop.hotkeys.set(prefs.keys)
    deviceChanged.voice()
    drawKeys()
  }
  // The key that is being chosen must not also press the button, or close the window.
  button.onkeydown = button.onkeyup = e => button.classList.contains('waiting') && e.preventDefault()
}
dialog.addEventListener('cancel', e => dialog.querySelector('[data-shortcut].waiting') && e.preventDefault())

// ---------- More values ----------

$('set-mode').onchange = e => savePrefs({mode: e.target.value})
$('set-notices').onchange = e => {
  savePrefs({notices: e.target.checked})
  $('set-preview').disabled = !prefs.notices
  drawTones()
}
$('set-preview').onchange = e => savePrefs({preview: e.target.checked})

// ---------- Sounds ----------

const EXTRA = {outgoing: [['none', 'Ingen lyd']], message: [['windows', 'Windows’ egen lyd'], ['none', 'Ingen lyd']]}
const drawTones = () => {
  for (const kind of Object.keys(SOUNDS)) {
    const id = prefs.tones[kind]
    const extra = (EXTRA[kind] ?? []).some(([name]) => name === id)
    $(`tone-${kind}`).value = extra ? id : soundFor(kind, id).id
    $(`try-${kind}`).disabled = extra
  }
  $('set-ping').disabled = $('try-message').disabled
  $('ping-hint').textContent = prefs.notices
    ? 'Du hører den ikke i den samtale, du sidder med, eller når du har valgt Forstyr ikke.'
    : 'Du hører den ikke, fordi du har slået besked om nye beskeder fra under Notifikationer.'
}
/** Plays what was chosen. The button stops it again. */
const tryTone = kind => {
  const button = $(`try-${kind}`)
  stopTrying()
  button.classList.add('testing')
  button.textContent = 'Stop'
  trySound(kind, {ended: () => {
    button.classList.remove('testing')
    button.textContent = 'Prøv'
  }})
}
for (const [kind, sounds] of Object.entries(SOUNDS)) {
  const options = list => list.map(({id, name}) => new Option(name, id))
  const group = (label, list) => {
    const part = Object.assign(make('optgroup'), {label})
    part.append(...options(list))
    return part
  }
  const select = $(`tone-${kind}`)
  select.append(
    ...(EXTRA[kind] ?? []).map(([id, name]) => new Option(name, id)),
    group('Hele året', sounds.filter(s => !s.holiday)),
    ...HOLIDAYS.map(day => group(day, sounds.filter(s => s.holiday === day))).filter(g => g.children.length)
  )
  select.onchange = () => {
    savePrefs({tones: {...prefs.tones, [kind]: select.value}})
    drawTones()
    if ($(`try-${kind}`).disabled) stopTrying()
    else tryTone(kind)
  }
  $(`try-${kind}`).onclick = e => (e.currentTarget.classList.contains('testing') ? stopTrying() : tryTone(kind))
}
for (const [name, kind] of [['ring', 'incoming'], ['ping', 'message']]) {
  $(`set-${name}`).onchange = e => {
    savePrefs({[name]: Number(e.target.value)})
    tryTone(kind)
  }
}

$('set-stay').onchange = e => window.desktop.setBackground({stay: e.target.checked})
$('set-start').onchange = e => window.desktop.setBackground({start: e.target.checked})
$('choose-folder').onclick = async () => ($('folder').value = await window.desktop.shares.chooseFolder())

/** Opens settings on one of the tabs: 'general', 'media', 'keys', 'sounds', 'notices', 'files', 'privacy' or 'updates'. */
export const openSettings = async (files, tab) => {
  const [{background, update, hotkeys}, folder, used] = await Promise.all([window.desktop.env(), window.desktop.shares.folder(), files.used(), drawDevices()])
  $('background').hidden = !background.supported
  $('set-stay').checked = background.stay
  $('set-start').checked = background.start
  $('set-noise').value = prefs.noise
  $('set-gain').value = String(prefs.gain)
  $('set-gate').value = String(prefs.gate)
  drawVoice()
  $('set-upload').value = String(prefs.upload)
  $('set-sounds').checked = prefs.sounds
  $('set-busy').checked = prefs.busy
  $('set-zoom').value = String(prefs.zoom)
  $('set-styles').checked = prefs.styles
  $('set-motion').checked = prefs.motion
  $('keys-missing').hidden = hotkeys
  for (const button of dialog.querySelectorAll('[data-shortcut]')) button.disabled = !hotkeys
  drawKeys()
  $('set-mode').value = prefs.mode
  $('set-notices').checked = prefs.notices
  $('set-preview').checked = prefs.preview
  $('set-preview').disabled = !prefs.notices
  $('set-ring').value = String(prefs.ring)
  $('set-ping').value = String(prefs.ping)
  drawTones()
  $('set-days').value = String(prefs.days)
  $('folder').value = folder
  $('pictures-used').textContent = `Billederne fylder ${sizeText(used.pictures)} på din computer. ${used.gifs ? `Din GIF-samling fylder ${sizeText(used.gifs)}. Den og de billeder,` : 'Dem,'} du har gemt et andet sted, bliver aldrig slettet.`
  drawTor()
  drawUpdate(update)
  showTab(tab)
  if (!dialog.open) dialog.showModal()
  scope.draw() // it has no size before
}
dialog.addEventListener('close', () => {
  stopTest()
  stopTrying()
  clearInterval(following)
  following = null
  followMic()
  window.desktop.hotkeys.cancel()
})
window.desktop.onHidden(() => dialog.close()) // never keep a camera or microphone on behind a closed window

// ---------- Updates ----------

const env = await window.desktop.env()
$('version').textContent = `Version ${env.version}`

let update = env.update
const drawUpdate = next => {
  update = next
  const {state, version, percent, at} = update
  const ready = state === 'ready'
  const inCall = Boolean(currentCall())
  // A call hides the offer in the contact list, so an update never interrupts one.
  $('update').hidden = !ready
  if (ready) $('update').textContent = `Genstart og opdatér til ${version}`
  $('update-status').textContent =
    state === 'checking' ? 'Søger efter opdateringer…'
    : state === 'latest' ? `Du har den nyeste version. Tjekket kl. ${new Intl.DateTimeFormat('da', {timeStyle: 'short'}).format(at)}.`
    : state === 'downloading' ? `Henter version ${version}… ${Math.round(percent)} %`
    : ready ? `Version ${version} er klar. ${inCall ? 'Du kan opdatere, når opkaldet er slut.' : 'Den installeres, når du genstarter eller lukker OpenCall.'}`
    : state === 'error' ? 'Der kunne ikke søges efter opdateringer. Tjek din internetforbindelse, og prøv igen.'
    : 'Opdateringer virker kun, når OpenCall er installeret.'
  $('update-progress').hidden = state !== 'downloading'
  $('update-progress').value = (percent ?? 0) / 100
  $('check-update').hidden = ready
  $('check-update').disabled = !['latest', 'error'].includes(state)
  $('settings-update').hidden = !ready
  $('settings-update').disabled = inCall
}
$('check-update').onclick = () => window.desktop.checkUpdate()
$('update').onclick = $('settings-update').onclick = () => {
  $('update').disabled = $('settings-update').disabled = true
  window.desktop.installUpdate()
}
window.desktop.onUpdate(drawUpdate)
callEvents.addEventListener('end', () => {
  drawUpdate(update)
  drawTor()
})
// Something may have happened between asking and listening.
drawUpdate((await window.desktop.env()).update)

// ---------- Tor ----------

let tor = env.tor
const drawTor = (next = tor) => {
  tor = next
  const {on, state, percent} = tor
  const inCall = Boolean(currentCall())
  $('set-tor').checked = on
  // Changing it drops the connections that keep a call together while it is being set up.
  $('set-tor').disabled = state === 'missing' || inCall
  $('tor-status').textContent =
    state === 'missing' ? 'Tor virker kun, når OpenCall er installeret.'
    : inCall ? 'Kan ændres, når opkaldet er slut.'
    : state === 'starting' ? `Forbinder til Tor… ${percent} %`
    : state === 'ready' ? 'Forbundet til Tor.'
    : state === 'failed' ? 'Tor kan ikke forbinde. OpenCall prøver igen. Nogle netværk blokerer Tor. Slår du det fra, kan serverne se din IP-adresse.'
    : 'Slået fra. Serverne kan se din IP-adresse.'
}
$('set-tor').onchange = async e => drawTor(await window.desktop.setTor(e.target.checked))
window.desktop.onTor(drawTor)
drawTor((await window.desktop.env()).tor)

// ---------- What is new ----------

const showNews = (list, title) => {
  $('news').querySelector('h2').textContent = title
  $('news-list').replaceChildren(...list.map(({version, items}) => {
    const part = make('section')
    if (list.length > 1) part.append(make('h3', '', `Version ${version}`))
    const ul = make('ul')
    ul.append(...items.map(([name, text]) => {
      const li = make('li')
      li.append(make('b', '', name), make('p', '', text))
      return li
    }))
    part.append(ul)
    return part
  }))
  $('news').showModal()
  $('news-list').scrollTop = 0
}
$('show-news').onclick = () => showNews(NEWS, 'Nyt i OpenCall')

/** Someone who has just started using OpenCall has nothing to catch up on. */
export const skipNews = () => savePrefs({seenVersion: env.version})

/** Tells what is new, the first time OpenCall runs after an update. */
export const newsAfterUpdate = () => {
  // Versions before 0.5.0 didn't remember this.
  const list = newsSince(prefs.seenVersion || '0.4.0', env.version)
  if (!list.length) return skipNews()
  $('news').addEventListener('close', skipNews, {once: true})
  showNews(list, `Nyt i OpenCall ${env.version}`)
}
