import {toDb} from './gate.js'
import {$, prefs} from './ui.js'

const FLOOR = -80 // dB at the bottom, where the slider for the limit starts too
const TOP = -10
const POINTS = 130 // about 6 seconds
const SILENT = 40 // about 2 seconds without anything at all, so something may be wrong
const RECENT = 30 // a key press is over before anyone can read about it, so the words follow the loudest for a while

export const heightOf = db => Math.min(1, Math.max(0, (db - FLOOR) / (TOP - FLOOR)))

/**
 * Draws the last seconds of the microphone with the noise limit across it, so a key press can be seen to be above or below.
 * It shows what the gate hears: after noise removal, but before the volume is set. The line can be dragged.
 */
export class Scope {
  #canvas = $('scope')
  #levels = [] // in dB, newest last
  #source = null
  #unlisten = null

  /** onLimit(value, done) is called with a new value for prefs.gate while the line is dragged, and when it is let go. */
  constructor(onLimit) {
    const set = (e, done) => {
      const {top, height} = this.#canvas.getBoundingClientRect()
      const db = TOP - ((e.clientY - top) / height) * (TOP - FLOOR)
      onLimit(Math.round(Math.min(60, Math.max(0, db - FLOOR))), done)
    }
    this.#canvas.onpointerdown = e => {
      if (e.button) return
      this.#canvas.setPointerCapture(e.pointerId)
      set(e, false)
    }
    this.#canvas.onpointermove = e => this.#canvas.hasPointerCapture(e.pointerId) && set(e, false)
    this.#canvas.onpointerup = e => this.#canvas.hasPointerCapture(e.pointerId) && set(e, true)
  }

  /** Follows a microphone from voice.js, or none. */
  follow(voice) {
    if (voice === this.#source) return
    this.#unlisten?.()
    this.#source = voice
    this.#unlisten = voice?.listen(({level}) => {
      this.#levels.push(toDb(level))
      if (this.#levels.length > POINTS) this.#levels.shift()
      this.draw()
    })
    if (!voice) this.#levels = []
    this.draw()
  }

  draw() {
    const {clientWidth: width, clientHeight: height} = this.#canvas
    if (!width) return
    const scale = devicePixelRatio
    if (this.#canvas.width !== Math.round(width * scale)) this.#canvas.width = Math.round(width * scale)
    if (this.#canvas.height !== Math.round(height * scale)) this.#canvas.height = Math.round(height * scale)
    const g = this.#canvas.getContext('2d')
    g.setTransform(scale, 0, 0, scale, 0, 0)
    g.clearRect(0, 0, width, height)
    const style = getComputedStyle(this.#canvas)
    const over = style.getPropertyValue('--accent')
    const under = style.getPropertyValue('--under')
    const limit = prefs.gate ? FLOOR + prefs.gate : -Infinity
    const step = width / POINTS
    this.#levels.forEach((db, i) => {
      const tall = Math.max(1, heightOf(db) * height)
      g.fillStyle = db >= limit ? over : under
      g.fillRect(width - (this.#levels.length - i) * step, height - tall, Math.max(1, step - 1), tall)
    })
    const y = Math.min(height - 1, height - heightOf(limit) * height)
    g.strokeStyle = style.getPropertyValue('--text')
    g.lineWidth = 2
    g.setLineDash([6, 4])
    g.beginPath()
    g.moveTo(0, y)
    g.lineTo(width, y)
    g.stroke()
    this.#tell(limit)
  }

  #tell(limit) {
    const loudest = Math.max(...this.#levels.slice(-RECENT), -Infinity)
    const silent = this.#levels.length >= SILENT && this.#levels.slice(-SILENT).every(db => db <= FLOOR)
    $('scope-on').hidden = !this.#source
    const state = !this.#source || !this.#levels.length ? 'none' : silent ? 'silent' : !prefs.gate ? 'all' : loudest >= limit ? 'over' : 'under'
    $('scope-state').dataset.state = state
    $('scope-state').textContent = {
      none: this.#source ? 'Starter…' : 'Mikrofonen er slukket. Den tænder, når du trækker i stregen.',
      silent: 'Der kommer ingen lyd. Sig noget, eller tjek, at den rigtige mikrofon er valgt.',
      all: 'Ingen grænse, så alt slipper igennem. Træk stregen op over den støj, du vil have væk.',
      over: 'Over grænsen: slipper igennem',
      under: 'Under grænsen: bliver holdt ude'
    }[state]
  }
}
