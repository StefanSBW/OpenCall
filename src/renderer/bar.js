import {callEvents, deviceChanged} from './call.js'
import {openMenu} from './emoji.js'
import {icons} from './icons.js'
import {listDevices} from './media.js'
import {$, prefs, savePrefs} from './ui.js'

// The buttons in the call itself. They press the ones at the bottom left and look like them, so there is only one of everything.

const REST_MS = 2500 // on a full screen, the buttons go away when the mouse has been still for this long

const bar = $('bar')
const menu = $('menu')
const buttons = [...bar.querySelectorAll('[data-does]')]

const draw = () => {
  for (const button of buttons) {
    const twin = $(button.dataset.does)
    for (const look of ['off', 'live']) button.classList.toggle(look, twin.classList.contains(look))
    button.setAttribute('aria-label', twin.getAttribute('aria-label'))
    const icon = twin.querySelector('svg')
    if (button.querySelector('svg')?.outerHTML === icon.outerHTML) continue
    button.querySelector('svg')?.remove()
    button.prepend(icon.cloneNode(true))
  }
}
callEvents.addEventListener('drawn', draw)
for (const button of bar.querySelectorAll('[data-choose]')) button.innerHTML = icons.down

/** The equipment to choose between, with a tick at the one in use. */
const choices = (kind, list) => {
  const known = list.filter(d => d.deviceId !== 'default')
  const used = known.some(d => d.deviceId === prefs[kind]) ? prefs[kind] : ''
  return [{deviceId: '', label: 'Windows-standard'}, ...known].map(({deviceId, label}) => [
    deviceId === used ? icons.tick : icons.blank,
    label || 'Ukendt enhed',
    () => {
      if (deviceId === used) return
      savePrefs({[kind]: deviceId})
      deviceChanged[kind]()
    }
  ])
}
const openChoices = async anchor => {
  const {mic, cam, speaker} = await listDevices()
  openMenu(anchor, [
    ...(anchor.dataset.choose === 'cam' ? ['Kamera', ...choices('cam', cam)] : ['Mikrofon', ...choices('mic', mic), 'Højttaler', ...choices('speaker', speaker)]),
    [icons.settings, 'Flere indstillinger', () => $('call-settings').click()]
  ])
}

bar.onclick = async e => {
  e.stopPropagation() // on a full screen it lies in a picture, which does something else when it is clicked
  const button = e.target.closest('button')
  if (!button) return
  if (button.dataset.choose) return openChoices(button)
  // The chat can't be seen from a full screen.
  if (button.dataset.does === 'toggle-panel' && document.fullscreenElement) {
    await document.exitFullscreen()
    if (document.body.classList.contains('panel')) return
  }
  $(button.dataset.does).click()
}
bar.ondblclick = e => e.stopPropagation()

// ---------- Full screen ----------

let resting
const wake = () => {
  clearTimeout(resting)
  const tile = bar.closest('.tile')
  tile?.classList.remove('resting')
  if (tile) resting = setTimeout(() => (bar.matches(':hover, :has(:focus-visible)') || menu.matches(':popover-open') ? wake() : tile.classList.add('resting')), REST_MS)
}
// Only what is inside the picture can be seen on a full screen, so the buttons go in there and back again.
document.addEventListener('fullscreenchange', () => {
  bar.closest('.tile')?.classList.remove('resting')
  const tile = document.fullscreenElement?.closest('.tile')
  ;(tile ?? $('call')).append(bar)
  if (!tile) document.body.append(menu)
  wake()
})
for (const type of ['pointermove', 'pointerdown', 'keydown']) addEventListener(type, () => document.fullscreenElement && wake())
