import {icons} from './icons.js'
import {MotionPlayer} from './motion.js'
import {drawName, hueOf, motionOf, prefs, savePrefs, setAvatar} from './ui.js'
import {zoomFor} from './zoom.js'

const el = (tag, className) => Object.assign(document.createElement(tag), {className})
const button = (icon, title, act) => {
  const b = Object.assign(el('button'), {type: 'button', title, innerHTML: icons[icon], onclick: act})
  b.setAttribute('aria-label', title)
  return b
}

const play = (media, track) => {
  if ((media.srcObject?.getTracks()[0] ?? null) === track) return
  media.srcObject = track ? new MediaStream([track]) : null
}

/** What we hear from one person. An ordinary audio element, with an amplifier only while it is set above 100 %. */
class Sound {
  #audio = Object.assign(new Audio(), {autoplay: true})
  #volume = 1
  #deaf = false
  #sink = ''
  #boost = null

  set(track) {
    if ((this.#audio.srcObject?.getTracks()[0] ?? null) === track) return
    play(this.#audio, track)
    this.#endBoost()
    this.#apply()
  }
  setVolume(volume) {
    this.#volume = volume
    this.#apply()
  }
  setDeaf(deaf) {
    this.#deaf = deaf
    this.#apply()
  }
  setSink(id) {
    this.#sink = id
    const failed = err => {
      console.warn('speaker', err)
      if (id) this.setSink('')
    }
    this.#audio.setSinkId(id).catch(failed)
    this.#boost?.context.setSinkId(id).catch(failed)
  }
  close() {
    this.#endBoost()
    this.#audio.srcObject = null
  }

  #endBoost() {
    this.#boost?.context.close()
    this.#boost = null
  }
  #apply() {
    const loud = this.#volume > 1 && this.#audio.srcObject
    if (!loud) this.#endBoost()
    else {
      if (!this.#boost) {
        const context = new AudioContext()
        const gain = context.createGain()
        // Catches the peaks that would otherwise crackle.
        const limiter = new DynamicsCompressorNode(context, {threshold: -3, knee: 3, ratio: 20, attack: 0.002, release: 0.1})
        context.createMediaStreamSource(this.#audio.srcObject).connect(gain).connect(limiter).connect(context.destination)
        this.#boost = {context, gain}
        if (this.#sink) this.setSink(this.#sink)
      }
      this.#boost.gain.gain.value = this.#deaf ? 0 : this.#volume
    }
    this.#audio.volume = Math.min(1, this.#volume)
    this.#audio.muted = this.#deaf || Boolean(loud)
  }
}

const MOTION_REST_MS = 900 // a picture moves on through the short breaks between words

const IDLE_MS = 2500 // in full screen, what lies on top of the picture goes away when the mouse has been still this long

const LEVELS = {fair: 'Lidt ustabil forbindelse', poor: 'Dårlig forbindelse'}

/** One person or one shared screen. onHide(hidden) is called when the user hides a picture or shows it again. */
export class Tile {
  memory = {}
  hidden = false
  #sound = null
  #volume = null
  #volumeKey = ''
  #lastSound = -1000
  #player = null
  #tools
  #zoom = null
  #zoomed = false
  #resized = null
  #idle = 0

  constructor({key, self, screen, guest}, {speaker, deaf, onHide}) {
    this.el = el('div', `tile ${self ? 'self' : guest ? 'guest' : 'peer'} ${screen ? 'screen' : 'person'}`)
    this.el.dataset.key = key
    this.video = Object.assign(el('video'), {autoplay: true, muted: true, playsInline: true})
    this.avatar = el('div', 'avatar')
    this.label = el('div', 'label')
    this.name = el('span')
    this.who = el('b', 'whose')
    this.after = document.createTextNode('')
    this.name.append(this.who, this.after)
    this.icon = el('i', 'mic-off')
    this.icon.innerHTML = icons.micOff
    this.signal = el('i', 'signal')
    this.signal.innerHTML = icons.signal
    this.signal.hidden = true
    this.label.append(this.icon, this.name, this.signal)
    this.extras = el('div', 'extras')
    this.stats = el('span', 'stats')
    this.extras.append(this.stats)
    if (!self && !guest) {
      this.#sound = new Sound()
      this.#volume = Object.assign(el('input'), {type: 'range', min: 0, max: 200, step: 5, value: 100})
      this.#volume.setAttribute('aria-label', 'Lydstyrke')
      this.#volume.oninput = () => this.#setVolume(Number(this.#volume.value), true)
      this.#volume.ondblclick = () => this.#setVolume(100, true)
      this.extras.append(this.#volume)
      this.setSpeaker(speaker)
      this.setDeaf(deaf)
    }
    const full = button('full', 'Fuld skærm', () => (document.fullscreenElement ? document.exitFullscreen() : this.el.requestFullscreen()))
    const pop = button('popOut', 'Vis i sit eget lille vindue', () =>
      (document.pictureInPictureElement === this.video ? document.exitPictureInPicture() : this.video.requestPictureInPicture()).catch(err => console.warn('window', err)))
    this.#tools = [pop, full]
    this.extras.append(pop, full)
    if (!self && !guest) {
      const toggle = () => {
        this.hidden = !this.hidden
        if (this.hidden) {
          if (document.fullscreenElement === this.el) document.exitFullscreen().catch(() => {})
          if (document.pictureInPictureElement === this.video) document.exitPictureInPicture().catch(() => {})
        }
        onHide(this.hidden)
      }
      this.hide = button('eyeOff', '', toggle)
      full.before(this.hide)
      if (screen) {
        this.hide.classList.add('worded')
        this.#zoom = button('zoomIn', '', () => {
          this.#zoomed = !this.#zoomed
          this.#fit()
        })
        this.#zoom.classList.add('worded')
        this.hide.before(this.#zoom)
        this.watch = Object.assign(el('button', 'watch-again'), {type: 'button', innerHTML: `${icons.eye}<span>Se med igen</span>`, title: 'Se skærmdelingen igen', onclick: toggle})
        this.#resized = new ResizeObserver(() => this.#fit())
        this.#resized.observe(this.el)
        this.video.onresize = () => this.#fit()
      }
    }
    this.el.onpointermove = () => this.#stir()
    this.el.onfullscreenchange = () => this.#stir()
    this.el.ondblclick = e => !e.composedPath().includes(this.extras) && !this.video.hidden && full.click()
    this.el.append(this.video, this.avatar, this.label, this.extras)
    if (this.watch) this.el.append(this.watch)
  }

  update({name, note = '', person, muted, deaf, video, audio = null, screen, guest, status}) {
    const shown = video && !this.hidden ? video : null
    drawName(this.who, screen || !person ? {} : person, name)
    this.after.data = note + (status ? ` · ${status}` : video && this.hidden ? (screen ? ' · Du ser ikke med' : ' · Skjult') : '')
    this.icon.hidden = !muted && !deaf
    const icon = deaf ? 'headphonesOff' : 'micOff'
    if (this.icon.dataset.icon !== icon) {
      this.icon.dataset.icon = icon
      this.icon.innerHTML = icons[icon]
    }
    if (person) {
      setAvatar(this.avatar, person)
      this.el.style.setProperty('--hue', String(hueOf(person)))
    }
    this.#setMotion(person && !screen && !guest ? motionOf(person) : null)
    this.avatar.hidden = Boolean(shown) || Boolean(screen)
    this.video.hidden = !shown
    play(this.video, shown)
    for (const tool of this.#tools) tool.hidden = !shown
    if (this.hide) {
      const look = this.hidden ? 'eye' : 'eyeOff'
      this.hide.hidden = !video || Boolean(this.watch && this.hidden)
      if (this.hide.dataset.look !== look) {
        this.hide.dataset.look = look
        this.hide.innerHTML = icons[look] + (screen ? '<span>Stop med at se</span>' : '')
        this.hide.title = this.hidden ? 'Vis igen' : screen ? 'Stop med at se og høre skærmdelingen' : 'Skjul, og spar på forbindelsen'
        this.hide.setAttribute('aria-label', this.hide.title)
      }
    }
    if (this.watch) this.watch.hidden = !this.hidden
    this.#fit()
    if (!this.#sound) return
    // The sound of a shared screen belongs to its picture. A person can still be heard with the camera hidden.
    const heard = screen && this.hidden ? null : audio
    this.#sound.set(heard)
    this.#volume.hidden = !heard
    const key = person?.key || this.el.dataset.key
    const volumeKey = screen ? `screen/${key}` : key
    if (this.#volumeKey === volumeKey) return
    this.#volumeKey = volumeKey
    this.#setVolume(prefs.volumes[volumeKey] ?? 100)
  }

  /** Enlarges the picture if that is chosen, and only offers it where there is something to gain. */
  #fit() {
    if (!this.#zoom) return
    const {clientWidth: width, clientHeight: height} = this.el
    const zoom = this.video.hidden ? 1 : zoomFor({width, height}, {width: this.video.videoWidth, height: this.video.videoHeight})
    this.#zoom.hidden = zoom === 1
    this.video.style.transform = this.#zoomed && zoom > 1 ? `scale(${zoom.toFixed(4)})` : ''
    const look = this.#zoomed ? 'zoomOut' : 'zoomIn'
    if (this.#zoom.dataset.look === look) return
    this.#zoom.dataset.look = look
    this.#zoom.innerHTML = `${icons[look]}<span>${this.#zoomed ? 'Vis hele billedet' : 'Zoom ind'}</span>`
    this.#zoom.title = this.#zoomed ? 'Vis hele billedet' : 'Zoom ind, så en bred film fylder pladsen'
    this.#zoom.setAttribute('aria-label', this.#zoom.title)
  }

  /** The mouse is always over a picture in full screen, so there it has to move for the buttons to be shown. */
  #stir() {
    clearTimeout(this.#idle)
    this.el.classList.remove('idle')
    if (document.fullscreenElement === this.el) this.#idle = setTimeout(() => this.el.classList.add('idle'), IDLE_MS)
  }

  #setMotion(url) {
    if (this.#player?.url !== (url ?? undefined)) {
      this.#player?.close()
      this.#player = url ? new MotionPlayer(url) : null
    }
    if (this.#player && this.#player.canvas.parentElement !== this.avatar) this.avatar.append(this.#player.canvas)
  }

  #setVolume(percent, save) {
    this.#volume.value = String(percent)
    this.#volume.title = `Lydstyrke ${percent} %`
    this.#sound.setVolume(percent / 100)
    if (!save || !/[0-9a-f]{64}/.test(this.#volumeKey)) return
    const {[this.#volumeKey]: _old, ...volumes} = prefs.volumes
    savePrefs({volumes: percent === 100 ? volumes : {...volumes, [this.#volumeKey]: percent}})
  }

  /** Moving an element pauses its video, so start it again. */
  place(parent) {
    parent.append(this.el)
    if (this.video.srcObject) this.video.play().catch(() => {})
  }

  setSpeaker(id) {
    this.#sound?.setSink(id)
  }
  setDeaf(deaf) {
    this.#sound?.setDeaf(deaf)
  }

  /** The ring stays on briefly after the last sound, so it doesn't flicker between words. */
  setSpeaking(on) {
    if (on) this.#lastSound = performance.now()
    const quiet = performance.now() - this.#lastSound
    this.el.classList.toggle('speaking', quiet < 400)
    this.#player?.play(quiet < MOTION_REST_MS && !this.avatar.hidden)
  }

  setStats(text) {
    this.stats.textContent = text
  }

  /** Shows a warning when the direct connection to this person is bad. */
  setLink({ping, loss, level}) {
    this.signal.hidden = level === 'good'
    this.signal.className = `signal ${level}`
    this.signal.title = `${LEVELS[level] ?? ''}: ${ping ?? '?'} ms, ${String(loss).replace('.', ',')} % tabt`
  }

  remove() {
    clearTimeout(this.#idle)
    this.#resized?.disconnect()
    this.#player?.close()
    this.#sound?.close()
    if (document.pictureInPictureElement === this.video) document.exitPictureInPicture().catch(() => {})
    this.video.srcObject = null
    this.el.remove()
  }
}
