// The three things that can be watched together, each as the player that watch.js expects.

/** A video file that is on this computer. */
export class FilePlayer {
  tolerance = 0.4
  settle = 600
  lead = 0.1
  #url
  constructor(video, file) {
    this.video = video
    this.#url = URL.createObjectURL(file)
    video.src = this.#url
  }
  /** Resolves to how long it is, or rejects if it can't be played. */
  get loaded() {
    return new Promise((resolve, reject) => {
      if (this.video.readyState) return resolve(this.video.duration)
      this.video.addEventListener('loadedmetadata', () => (this.video.videoWidth ? resolve(this.video.duration) : reject(new Error('no picture'))), {once: true})
      this.video.addEventListener('error', () => reject(this.video.error), {once: true})
    })
  }
  read() {
    const v = this.video
    if (!v.readyState) return null
    return {pos: v.currentTime, playing: !v.paused && !v.ended, buffering: v.seeking || (!v.paused && !v.ended && v.readyState < 3), ended: v.ended}
  }
  play() {
    this.video.play().catch(err => console.warn('film', err.message))
  }
  pause() {
    this.video.pause()
  }
  seek(pos) {
    this.video.currentTime = pos
  }
  rate(speed) {
    if (this.video.playbackRate !== speed) this.video.playbackRate = speed
  }
  close() {
    this.video.removeAttribute('src')
    this.video.load()
    URL.revokeObjectURL(this.#url)
  }
}

/** YouTube, inside the page that bridge.cjs serves. */
export class YouTubePlayer {
  tolerance = 1
  settle = 1500
  lead = 0.2
  title = ''
  #frame
  #origin
  #last = null
  #listen
  constructor({parent, port, id, onTitle, onError}) {
    this.#origin = `http://127.0.0.1:${port}`
    this.#frame = Object.assign(document.createElement('iframe'), {src: `${this.#origin}/youtube?v=${id}`, allow: 'autoplay; fullscreen; encrypted-media; picture-in-picture', title: 'YouTube'})
    this.#listen = ({source, origin, data}) => {
      if (source !== this.#frame.contentWindow || origin !== this.#origin || data?.opencall !== true) return
      if (data.type === 'error') onError(data.code)
      if (data.type !== 'state' || !Number.isFinite(data.pos)) return
      this.#last = {pos: data.pos, state: data.state, at: performance.now()}
      if (typeof data.title === 'string' && data.title && data.title !== this.title) onTitle((this.title = data.title.slice(0, 200)))
    }
    addEventListener('message', this.#listen)
    parent.append(this.#frame)
  }
  read() {
    if (!this.#last || this.#last.state === -1 || this.#last.state === 5) return this.#last && {pos: this.#last.pos, playing: false, buffering: false, ended: false}
    const {pos, state, at} = this.#last
    return {pos: state === 1 ? pos + (performance.now() - at) / 1000 : pos, playing: state === 1 || state === 3, buffering: state === 3, ended: state === 0}
  }
  #do(act, value) {
    this.#frame.contentWindow?.postMessage({act, value}, this.#origin)
  }
  play() {
    this.#do('play')
  }
  pause() {
    this.#do('pause')
  }
  seek(pos) {
    this.#do('seek', pos)
  }
  close() {
    removeEventListener('message', this.#listen)
    this.#frame.remove()
  }
}

/** A streaming service in the user's own browser, through the extension. */
export class SitePlayer {
  // Seeking makes these load for a while, so small differences are better left alone.
  tolerance = 2
  settle = 3000
  lead = 0.5
  #last = null
  constructor(tab, order) {
    this.tab = tab
    this.order = order
  }
  told(state) {
    this.#last = state && {...state, at: performance.now()}
  }
  read() {
    if (!this.#last || performance.now() - this.#last.at > 5000) return null
    const {pos, playing, buffering, ended, at} = this.#last
    return {pos: playing && !buffering ? pos + (performance.now() - at) / 1000 : pos, playing, buffering, ended}
  }
  play() {
    this.order({tab: this.tab, act: 'play'})
  }
  pause() {
    this.order({tab: this.tab, act: 'pause'})
  }
  seek(pos) {
    this.order({tab: this.tab, act: 'seek', pos})
  }
  close() {}
}
