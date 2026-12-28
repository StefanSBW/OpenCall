import {icons} from './icons.js'
import {setAvatar} from './ui.js'

const el = (tag, className) => Object.assign(document.createElement(tag), {className})

const play = (media, track) => {
  if ((media.srcObject?.getTracks()[0] ?? null) === track) return
  media.srcObject = track ? new MediaStream([track]) : null
}

/** One person or one shared screen. */
export class Tile {
  memory = {}
  #audio = null
  #volume = null
  #lastSound = -1000

  constructor({key, self, screen, guest}, speaker) {
    this.el = el('div', `tile ${self ? 'self' : guest ? 'guest' : 'peer'} ${screen ? 'screen' : 'person'}`)
    this.el.dataset.key = key
    this.video = Object.assign(el('video'), {autoplay: true, muted: true, playsInline: true})
    this.avatar = el('div', 'avatar')
    this.label = el('div', 'label')
    this.name = el('span')
    this.icon = el('i')
    this.icon.innerHTML = icons.micOff
    this.label.append(this.icon, this.name)
    this.extras = el('div', 'extras')
    this.stats = el('span', 'stats')
    this.extras.append(this.stats)
    if (!self && !guest) {
      this.#audio = Object.assign(new Audio(), {autoplay: true})
      this.#volume = Object.assign(el('input'), {type: 'range', min: 0, max: 100, value: 100, title: 'Lydstyrke'})
      this.#volume.setAttribute('aria-label', 'Lydstyrke')
      this.#volume.oninput = () => (this.#audio.volume = this.#volume.value / 100)
      this.extras.append(this.#volume)
      this.setSpeaker(speaker)
    }
    const full = Object.assign(el('button'), {type: 'button', textContent: 'Fuld skærm'})
    full.onclick = () => (document.fullscreenElement ? document.exitFullscreen() : this.el.requestFullscreen())
    this.extras.append(full)
    this.el.ondblclick = e => !e.target.closest('.extras') && full.click()
    this.el.append(this.video, this.avatar, this.label, this.extras)
  }

  update({name, person, muted, video, audio = null, screen, status}) {
    this.name.textContent = status ? `${name} · ${status}` : name
    this.icon.hidden = !muted
    if (person) setAvatar(this.avatar, person)
    this.avatar.hidden = Boolean(video) || Boolean(screen)
    this.video.hidden = !video
    play(this.video, video ?? null)
    if (this.#audio) {
      play(this.#audio, audio)
      this.#volume.hidden = !audio
    }
  }

  /** Moving an element pauses its video, so start it again. */
  place(parent) {
    parent.append(this.el)
    if (this.video.srcObject) this.video.play().catch(() => {})
  }

  setSpeaker(id) {
    this.#audio?.setSinkId(id).catch(err => {
      console.warn('speaker', err)
      if (id) this.setSpeaker('')
    })
  }

  /** The ring stays on briefly after a sound, so it doesn't flicker between words. */
  setSpeaking(on) {
    if (on) this.#lastSound = performance.now()
    this.el.classList.toggle('speaking', performance.now() - this.#lastSound < 400)
  }

  setStats(text) {
    this.stats.textContent = text
  }

  remove() {
    if (this.#audio) this.#audio.srcObject = null
    this.video.srcObject = null
    this.el.remove()
  }
}
