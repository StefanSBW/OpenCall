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
  notices: true, preview: true, ring: 100, sounds: true, busy: false, zoom: 100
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

/** Shows a person's picture, or their first letter on a colour of their own. */
export const setAvatar = (el, {name, picture, key = ''}) => {
  const look = `${picture || name}|${key}`
  if (el.dataset.look === look) return
  el.dataset.look = look
  el.replaceChildren()
  el.style.setProperty('--hue', String(key ? (parseInt(key.slice(0, 4), 16) % 12) * 30 : 210))
  el.classList.toggle('coloured', Boolean(key) && !picture)
  if (picture) el.append(Object.assign(new Image(), {src: picture, alt: ''}))
  else el.textContent = [...(name || '?')][0].toUpperCase()
}

/** Lets the user pick an image, and returns it as a small square JPEG, or null. */
export const choosePicture = () =>
  new Promise(resolve => {
    const input = $('picture-file')
    input.value = ''
    input.oncancel = () => resolve(null)
    input.onchange = async () => {
      try {
        const image = await createImageBitmap(input.files[0])
        const side = Math.min(image.width, image.height)
        const canvas = Object.assign(document.createElement('canvas'), {width: 128, height: 128})
        const g = canvas.getContext('2d')
        g.imageSmoothingQuality = 'high'
        g.fillStyle = '#fff'
        g.fillRect(0, 0, 128, 128)
        g.drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, 128, 128)
        resolve(canvas.toDataURL('image/jpeg', 0.85))
      } catch (err) {
        console.warn('picture', err)
        notify('Billedet kunne ikke åbnes. Prøv en anden fil.')
        resolve(null)
      }
    }
    input.click()
  })

for (const dialog of document.querySelectorAll('dialog')) {
  dialog.querySelector('[data-close]')?.addEventListener('click', () => dialog.close())
}
