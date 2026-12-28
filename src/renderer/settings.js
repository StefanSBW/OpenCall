import {callEvents, currentCall, deviceChanged, deviceError} from './call.js'
import {sizeText} from './files-view.js'
import {listDevices, openCamera, openMeter, openMic} from './media.js'
import {NEWS, newsSince} from './news.js'
import {testTone} from './sound.js'
import {$, make, prefs, savePrefs} from './ui.js'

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
testButton('test-mic', 'mikrofon', async () => {
  const track = await openMic(prefs)
  const meter = openMeter(track)
  $('mic-level').hidden = false
  const timer = setInterval(() => ($('mic-level').value = Math.min(1, meter.level() * 6)), 60)
  return () => {
    clearInterval(timer)
    meter.close()
    track.stop()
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
$('set-noise').onchange = e => {
  stopTest()
  savePrefs({noise: e.target.checked})
  deviceChanged.mic()
}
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

/** Opens settings on one of the tabs: 'general', 'media', 'notices', 'files' or 'updates'. */
export const openSettings = async (files, tab) => {
  const [{background, update}, folder, used] = await Promise.all([window.desktop.env(), window.desktop.shares.folder(), files.used(), drawDevices()])
  $('background').hidden = !background.supported
  $('set-stay').checked = background.stay
  $('set-start').checked = background.start
  $('set-noise').checked = prefs.noise
  $('set-mode').value = prefs.mode
  $('set-notices').checked = prefs.notices
  $('set-preview').checked = prefs.preview
  $('set-preview').disabled = !prefs.notices
  $('set-ring').value = String(prefs.ring)
  $('set-days').value = String(prefs.days)
  $('folder').value = folder
  $('pictures-used').textContent = `Billederne fylder ${sizeText(used)} på din computer. Dem, du har gemt et andet sted, bliver aldrig slettet.`
  drawUpdate(update)
  showTab(tab)
  if (!dialog.open) dialog.showModal()
}
dialog.addEventListener('close', () => stopTest())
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
callEvents.addEventListener('end', () => drawUpdate(update))
// Something may have happened between asking and listening.
drawUpdate((await window.desktop.env()).update)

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
