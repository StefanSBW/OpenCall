import {callEvents, currentCall, deviceChanged, deviceError} from './call.js'
import {sizeText} from './files-view.js'
import {listDevices, openCamera} from './media.js'
import {NEWS, newsSince} from './news.js'
import {testTone} from './sound.js'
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
    }
  }
}
let trying = null // the microphone that is being tried
testButton('test-mic', 'mikrofon', async () => {
  const voice = (trying = await openVoice(prefs))
  $('mic-level').hidden = false
  const timer = setInterval(() => {
    $('mic-level').value = Math.min(1, voice.level() * 6)
    $('mic-level').classList.toggle('shut', !voice.open())
  }, 60)
  return () => {
    clearInterval(timer)
    voice.stop()
    if (trying === voice) trying = null
    $('mic-level').hidden = true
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
$('test-speaker').onclick = () => testTone(100)

// ---------- Tabs ----------

const showTab = name => {
  stopTest()
  window.desktop.hotkeys.cancel()
  $('test-error').hidden = true
  for (const tab of tabs) {
    const on = tab.dataset.tab === name
    tab.setAttribute('aria-selected', String(on))
    tab.tabIndex = on ? 0 : -1
    $(tab.getAttribute('aria-controls')).hidden = !on
  }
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
}
$('set-noise').onchange = e => voiceChanged({noise: e.target.value})
for (const name of ['gain', 'gate']) {
  $(`set-${name}`).oninput = e => {
    // Going to or from the neutral setting restarts the microphone, so that waits until the user lets go.
    savePrefs({[name]: Number(e.target.value)})
    drawVoice()
    trying?.adjust(prefs)
  }
  $(`set-${name}`).onchange = () => voiceChanged({})
}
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
}
$('set-preview').onchange = e => savePrefs({preview: e.target.checked})
$('set-ring').onchange = e => {
  savePrefs({ring: Number(e.target.value)})
  testTone(prefs.ring)
}
$('set-stay').onchange = e => window.desktop.setBackground({stay: e.target.checked})
$('set-start').onchange = e => window.desktop.setBackground({start: e.target.checked})
$('choose-folder').onclick = async () => ($('folder').value = await window.desktop.shares.chooseFolder())

/** Opens settings on one of the tabs: 'general', 'media', 'keys', 'notices', 'files', 'privacy' or 'updates'. */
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
  $('keys-missing').hidden = hotkeys
  for (const button of dialog.querySelectorAll('[data-shortcut]')) button.disabled = !hotkeys
  drawKeys()
  $('set-mode').value = prefs.mode
  $('set-notices').checked = prefs.notices
  $('set-preview').checked = prefs.preview
  $('set-preview').disabled = !prefs.notices
  $('set-ring').value = String(prefs.ring)
  $('set-days').value = String(prefs.days)
  $('folder').value = folder
  $('pictures-used').textContent = `Billederne fylder ${sizeText(used)} på din computer. Dem, du har gemt et andet sted, bliver aldrig slettet.`
  drawTor()
  drawUpdate(update)
  showTab(tab)
  if (!dialog.open) dialog.showModal()
}
dialog.addEventListener('close', () => {
  stopTest()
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
  // The offer in the contact list is hidden by a call, so an update never interrupts one.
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
