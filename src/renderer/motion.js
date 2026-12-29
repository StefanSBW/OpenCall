import {MOTION_FRAMES, MOTION_FRAME_MAX} from './config.js'

// ---------- Writing an animated WebP ----------
// The browser can make a WebP out of one picture. An animation is the same pictures in one file, with a little about each.

const text = (bytes, at) => String.fromCharCode(...bytes.subarray(at, at + 4))
const chunk = (name, ...contents) => {
  const size = contents.reduce((n, c) => n + c.length, 0)
  const out = new Uint8Array(8 + size + (size % 2))
  for (let i = 0; i < 4; i++) out[i] = name.charCodeAt(i)
  new DataView(out.buffer).setUint32(4, size, true)
  let at = 8
  for (const c of contents) {
    out.set(c, at)
    at += c.length
  }
  return out
}
const u24 = n => [n & 255, (n >> 8) & 255, (n >> 16) & 255]

/** The parts of a WebP that hold the picture itself. */
const pictureIn = file => {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength)
  const found = []
  for (let at = 12; at + 8 <= file.length; ) {
    const size = view.getUint32(at + 4, true)
    if (['ALPH', 'VP8 ', 'VP8L'].includes(text(file, at))) found.push(chunk(text(file, at), file.subarray(at + 8, at + 8 + size)))
    at += 8 + size + (size % 2)
  }
  if (!found.length) throw new Error('not a WebP')
  return found
}

/** Joins WebP pictures of the same size: [{bytes, ms}]. It plays over and over. */
export const joinFrames = (frames, side) => {
  const wide = [...u24(side - 1), ...u24(side - 1)]
  const body = [
    chunk('VP8X', Uint8Array.from([2, 0, 0, 0, ...wide])), // 2: it is animated
    chunk('ANIM', new Uint8Array(6)),
    ...frames.map(({bytes, ms}) => chunk('ANMF', Uint8Array.from([0, 0, 0, 0, 0, 0, ...wide, ...u24(Math.round(ms)), 2]), ...pictureIn(bytes)))
  ]
  return chunk('RIFF', Uint8Array.from([...'WEBP'].map(c => c.charCodeAt(0))), ...body)
}

// ---------- Reading ----------

const openFrames = async (data, type) => {
  const decoder = new ImageDecoder({data, type})
  await decoder.tracks.ready
  await decoder.completed
  return {decoder, count: decoder.tracks.selectedTrack.frameCount}
}
/** Browsers show frames without a sensible time for a tenth of a second. */
const timeOf = image => (image.duration >= 20_000 ? image.duration / 1000 : 100)

/** Does this file have more than one picture in it? */
export const isMoving = async file => {
  try {
    if (!(await ImageDecoder.isTypeSupported(file.type))) return false
    const {decoder, count} = await openFrames(await file.arrayBuffer(), file.type)
    decoder.close()
    return count > 1
  } catch {
    return false
  }
}

/**
 * Makes a small square animation of a GIF, an animated WebP or PNG. draw(g, image) puts each picture in its place.
 * Long ones lose some of their pictures, but keep their speed.
 */
export const recordMotion = async (file, side, draw, onProgress = () => {}) => {
  const {decoder, count} = await openFrames(await file.arrayBuffer(), file.type)
  try {
    const canvas = Object.assign(document.createElement('canvas'), {width: side, height: side})
    const g = canvas.getContext('2d', {alpha: false})
    const encode = async quality => new Uint8Array(await (await new Promise(r => canvas.toBlob(r, 'image/webp', quality))).arrayBuffer())
    const step = Math.ceil(count / MOTION_FRAMES)
    const frames = []
    for (let i = 0; i < count; i++) {
      const {image} = await decoder.decode({frameIndex: i})
      const ms = timeOf(image)
      if (i % step) frames.at(-1).ms += ms
      else {
        draw(g, image)
        let bytes
        for (const quality of [0.78, 0.5, 0.2, 0]) if ((bytes = await encode(quality)).length <= MOTION_FRAME_MAX) break
        frames.push({bytes, ms})
      }
      image.close()
      onProgress((i + 1) / count)
    }
    return new Blob([joinFrames(frames, side)], {type: 'image/webp'})
  } finally {
    decoder.close()
  }
}

/** Plays an animation on a canvas, so it can stop at any picture and go on from there. Empty until it first plays. */
export class MotionPlayer {
  canvas = Object.assign(document.createElement('canvas'), {className: 'moving'})
  #frames = null
  #index = 0
  #playing = false
  #running = false
  #closed = false

  constructor(url) {
    this.url = url
    this.#load().catch(err => console.warn('Motion', err.message))
  }

  play(on) {
    this.#playing = on
    if (on) this.#run()
  }
  close() {
    this.#closed = true
    this.#frames?.decoder.close()
    this.canvas.remove()
  }

  async #load() {
    const res = await fetch(this.url)
    if (!res.ok) throw new Error(`status ${res.status}`)
    const frames = await openFrames(await res.arrayBuffer(), 'image/webp')
    if (this.#closed) return frames.decoder.close()
    this.#frames = frames
    this.#run()
  }

  async #run() {
    if (this.#running || !this.#frames) return
    this.#running = true
    try {
      while (this.#playing && !this.#closed) {
        const begun = performance.now()
        const {image} = await this.#frames.decoder.decode({frameIndex: this.#index})
        const {canvas} = this
        if (!this.#index || !canvas.dataset.on) Object.assign(canvas, {width: Math.min(512, image.displayWidth), height: Math.min(512, image.displayHeight)}).dataset.on = 'yes'
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
        const ms = timeOf(image)
        image.close()
        this.#index = (this.#index + 1) % this.#frames.count
        await new Promise(r => setTimeout(r, Math.max(5, ms - (performance.now() - begun))))
      }
    } catch (err) {
      if (!this.#closed) console.warn('Motion', err.message)
      return // stays as it is
    }
    this.#running = false
  }
}
