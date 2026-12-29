import {FONTS, legible, NORMAL_WEIGHT, weightIn} from './looks.js'

export const $ = id => document.getElementById(id)

export const make = (tag, className = '', text = '') => Object.assign(document.createElement(tag), {className, textContent: text})

export const prefs = {
  name: '', code: '', seenVersion: '', days: 30,
  mic: '', cam: '', speaker: '',
  noise: 'standard', // 'off', 'standard' (the browser's own) or 'strong' (RNNoise)
  gain: 100, // the microphone's volume in percent
  gate: 0, // sounds quieter than this many dB above -80 are left out; 0 lets everything through
  talk: 'open', // or 'push': only heard while a key is held down
  keys: {talk: null, mute: null, deafen: null},
  volumes: {}, // how loud others are, in percent, by contact key
  mode: 'smooth', height: 0, upload: 0, // for shared screens, and for everything we send in Mbit/s
  notices: true, preview: true, ring: 100, ping: 100, sounds: true, busy: false, zoom: 100,
  tones: {incoming: 'classic', outgoing: 'classic', message: 'bubble'}, // see tones.js; 'none' is silence, and 'windows' is its own sound
  split: 58, crew: true, // how much of the height a call takes with a chat under it, and whether a group's members are shown
  styles: true, motion: true // other people's names in their own style, and pictures that move
}
try {
  Object.assign(prefs, JSON.parse(localStorage.getItem('prefs') ?? '{}'))
} catch {}
// Until version 0.5.0 it was only on or off.
if (typeof prefs.noise === 'boolean') prefs.noise = prefs.noise ? 'standard' : 'off'
export const savePrefs = change => localStorage.setItem('prefs', JSON.stringify(Object.assign(prefs, change)))

let noticeTimer
export const notify = (text, ms = 7000) => {
  $('notice').textContent = text
  $('notice').hidePopover()
  $('notice').showPopover() // above any open dialog
  clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => $('notice').hidePopover(), ms)
}

/** Copies text and says so on the button itself. */
export const copyFrom = async (button, text) => {
  await navigator.clipboard.writeText(text)
  button.dataset.label ??= button.textContent
  button.textContent = 'Kopieret'
  clearTimeout(button.copied)
  button.copied = setTimeout(() => {
    button.textContent = button.dataset.label
    delete button.dataset.label
  }, 1400)
}

/** Set by app.js: which key is ours, and where to find someone's picture in motion. */
export const looks = {me: '', motion: () => null}

const calm = matchMedia('(prefers-reduced-motion: reduce)')
/** The address of someone's picture in motion, if there is one and the user wants to see it. */
export const motionOf = person => (prefs.motion && !calm.matches ? looks.motion(person) : null)
/** `own` is for something the user is working on, which is shown whatever they have chosen to see of others. */
export const styleOf = ({key, style, own}) => (style && (prefs.styles || own || key === looks.me) ? style : null)

/** A colour for someone, as a hue, that is the same everywhere. */
export const hueOf = ({key = ''}) => (key ? (parseInt(key.slice(0, 4), 16) % 12) * 30 : 210)

/**
 * Shows a person's picture, or their first letter on a colour of their own. `moves` lets a picture that can move do so,
 * `film` is where to find it if it isn't theirs yet, and `away` tones it down.
 */
export const setAvatar = (el, person, {moves = false, away = false, film = moves ? motionOf(person) : null} = {}) => {
  const {name, picture, key = ''} = person
  const frame = styleOf(person)?.frame ?? ''
  el.classList.toggle('away', away)
  const look = `${picture || name}|${key}|${frame}|${film ?? ''}`
  if (el.dataset.look === look) return
  el.dataset.look = look
  el.replaceChildren()
  el.style.setProperty('--hue', String(hueOf(person)))
  el.classList.toggle('coloured', Boolean(key) && !picture)
  el.classList.toggle('framed', Boolean(frame))
  if (frame) el.style.setProperty('--frame', frame)
  if (picture) el.append(Object.assign(new Image(), {src: picture, alt: ''}))
  else el.textContent = [...(name || '?')][0].toUpperCase()
  // On top of the picture, which is there until this has been read.
  if (picture && film) el.append(Object.assign(new Image(), {src: film, alt: '', className: 'moving'}))
}

/** Writes a name the way its owner wants it. */
export const drawName = (el, person, text = person.name) => {
  const {font = 'standard', weight, italic, colour, colour2} = styleOf(person) ?? {}
  const {family, size} = FONTS[font]
  el.textContent = text
  el.classList.toggle('shaded', Boolean(colour2))
  Object.assign(el.style, {
    fontFamily: family && `"${family}"`,
    fontSizeAdjust: size ? String(size) : '',
    fontWeight: weight || font !== 'standard' ? String(weight ?? weightIn(font, NORMAL_WEIGHT)) : '',
    fontStyle: italic ? 'italic' : '',
    color: colour && !colour2 ? legible(colour) : '',
    backgroundImage: colour2 ? `linear-gradient(90deg, ${legible(colour)}, ${legible(colour2)})` : ''
  })
}

const SPOTS = [[36, 48, -14], [128, 30, 12], [196, 92, -8], [76, 118, 18], [150, 160, -20], [30, 196, 8], [214, 206, 16]] // x, y and turn
/** Gives a chat the colour and the emoji of its group, or makes it ordinary again. */
export const drawChat = (el, {colour, emoji, own} = {}) => {
  if (!prefs.styles && !own) colour = emoji = ''
  const look = `${colour || ''}|${emoji || ''}`
  if ((el.dataset.chat ?? '|') === look) return
  el.dataset.chat = look
  el.classList.toggle('tinted', Boolean(colour))
  el.classList.toggle('sprinkled', Boolean(emoji))
  if (colour) el.style.setProperty('--chat', colour)
  if (!emoji) return el.style.removeProperty('--sprinkles')
  const safe = emoji.replaceAll('&', '&amp;')
  const spots = SPOTS.map(([x, y, turn]) => `<text transform="translate(${x} ${y}) rotate(${turn})">${safe}</text>`).join('')
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="240" font-size="26" text-anchor="middle" opacity=".13">${spots}</svg>`
  el.style.setProperty('--sprinkles', `url("data:image/svg+xml,${encodeURIComponent(svg)}")`)
}

for (const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelector('[data-close]')?.addEventListener('click', () => dialog.close())
}
