import {icons} from './icons.js'
import {FilePlayer, SitePlayer, YouTubePlayer} from './players.js'
import {matchSite, SITES, youtubeId} from './sites.js'
import {$, copyFrom, make, notify} from './ui.js'
import {Watch} from './watch.js'

export const clock = seconds => {
  const s = Math.max(0, Math.floor(seconds))
  const two = n => String(n).padStart(2, '0')
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`
}
const AWAY_MS = 20_000 // how long a page may take to load the next episode
const nameOfSite = id => SITES.find(s => s.id === id)?.name ?? ''

/** What the browser is showing, for as long as OpenCall runs: tab → {match, title, state}. */
const tabs = new Map()
let connected = 0
const browser = new EventTarget()
window.desktop.onWatchStatus(n => {
  connected = n
  if (!n) tabs.clear()
  browser.dispatchEvent(new Event('change'))
})
window.desktop.onWatchMessage(({type, tab, url, title, state}) => {
  if (type === 'gone') tabs.delete(tab)
  else if (type === 'tab') {
    const number = n => (Number.isFinite(n) && n >= 0 ? n : 0)
    const ok = state && typeof state === 'object' && Number.isFinite(state.pos)
    tabs.set(tab, {
      match: matchSite(url),
      title: String(title ?? '').slice(0, 200),
      state: ok ? {pos: number(state.pos), duration: number(state.duration), playing: state.playing === true, buffering: state.buffering === true, ended: state.ended === true} : null
    })
  } else return
  browser.dispatchEvent(new CustomEvent('tab', {detail: tab}))
})

/** Watching something together in one call: the picture itself, the line above it, and the dialog for choosing. */
export class WatchView {
  el = make('div', 'watching')
  #watch
  #timer
  #player = null
  #port
  #names
  #onChange
  #title = ''
  #error = ''
  #left = {} // {tab, at}: the page we were watching in was closed or is being loaded again
  #tabKey = null // what our tab showed the last time we looked
  #end = new AbortController()

  /** `names(id)` is who somebody in the call is, and onChange() is called when the stage must be drawn again. */
  constructor({me, send, delayTo, names, onChange}) {
    this.#names = names
    this.#onChange = onChange
    this.#watch = new Watch({me, send, delayTo})
    this.#watch.addEventListener('change', ({detail}) => this.#changed(detail))
    this.#watch.addEventListener('status', () => this.#draw())
    this.#timer = setInterval(() => {
      this.#watch.tick()
      this.#draw()
    }, 250)
    const {signal} = this.#end
    browser.addEventListener('tab', ({detail}) => this.#onTab(detail), {signal})
    browser.addEventListener('change', () => this.#drawBrowser(), {signal})
    $('watch-stop').onclick = () => this.#watch.stop()
    $('watch-play').onclick = () => this.#watch.setPlaying(!this.#watch.playing)
    $('watch-open').onclick = () => this.#openSite()
    $('watch-form').onsubmit = e => {
      e.preventDefault()
      this.startAddress($('watch-address').value)
    }
    $('watch-pick').onclick = () => $('film-file').click()
    $('film-file').onchange = () => {
      const [file] = $('film-file').files
      $('film-file').value = ''
      if (file) this.#pickFile(file)
    }
    $('watch-folder').onclick = async e => copyFrom(e.target, await window.desktop.watch.folder())
    this.#port = window.desktop.watch.start().then(({port, connected: n}) => {
      connected = n
      this.#drawBrowser()
      return port
    })
    this.#port.catch(err => console.error('watch', err))
    this.#draw()
  }

  get item() {
    return this.#watch.item
  }
  /** Is there a picture to show in the call? A streaming service has its own window. */
  get onStage() {
    return Boolean(this.item) && this.item.kind !== 'site'
  }

  receive(from, data) {
    this.#watch.receive(from, data)
  }
  greet(send) {
    this.#watch.greet(send)
  }
  present(ids) {
    this.#watch.present(ids)
  }

  choose() {
    $('watch-error').hidden = true
    $('watch-address').value = ''
    $('watcher').showModal()
    this.#drawBrowser()
  }

  close() {
    clearInterval(this.#timer)
    this.#end.abort()
    this.#dropPlayer()
    this.el.remove()
    $('watch-bar').hidden = true
    $('watcher').close()
  }

  // ---------- Starting ----------

  startAddress(text) {
    const id = youtubeId(text)
    if (id) return this.#start({kind: 'youtube', ref: id, title: ''})
    const site = matchSite(text.trim())
    if (site) return this.#start({kind: 'site', ref: site.key, url: site.url, site: site.site, title: ''})
    $('watch-error').textContent = 'Det er ikke et link til en video på YouTube eller en af tjenesterne herunder.'
    $('watch-error').hidden = false
  }

  #start(item, pos = 0) {
    $('watcher').close()
    this.#watch.start(item, pos)
  }

  async #pickFile(file) {
    const wanted = this.item?.kind === 'file' && !$('watcher').open ? this.item : null
    const video = Object.assign(document.createElement('video'), {controls: true, disablePictureInPicture: false})
    const player = new FilePlayer(video, file)
    let duration
    try {
      duration = await player.loaded
    } catch (err) {
      console.warn('film', err?.message)
      player.close()
      return notify(`${file.name} kan ikke afspilles her. MP4 og WebM virker bedst. Du kan dele skærmen i stedet.`, 10_000)
    }
    if (wanted && this.item?.ref === wanted.ref) {
      if (Math.abs(duration - wanted.duration) > 2) notify('Din fil har ikke samme længde som de andres. Det er måske en anden udgave, så billedet kan være forskudt.', 10_000)
    } else {
      this.#start({kind: 'file', ref: crypto.randomUUID(), title: file.name, duration})
    }
    this.#usePlayer(player, video)
  }

  // ---------- Playing ----------

  #dropPlayer() {
    this.#player?.close()
    this.#player = null
    this.#tabKey = null
    this.#watch.attach(null)
    this.el.replaceChildren()
  }
  #usePlayer(player, element) {
    this.#dropPlayer()
    this.#player = player
    if (element) this.el.replaceChildren(element)
    this.#watch.attach(player)
    this.#onChange()
  }

  #changed({by, was, state}) {
    const {item} = state
    if (item?.ref !== was.item?.ref) {
      const old = this.#player
      this.#title = item?.title ?? ''
      this.#error = ''
      const tab = old instanceof SitePlayer ? old.tab : null
      this.#dropPlayer()
      if (by !== '' && item?.ref && was.item?.ref !== item.ref) this.#announce(by, item)
      if (item?.kind === 'youtube') this.#showYouTube(item)
      else if (item?.kind === 'site') this.#findTab(tab)
      else if (item?.kind === 'file') this.#askForFile(item)
      if (!item && was.item) notify(this.#names(by) === 'Dig' ? 'I ser ikke længere sammen.' : `${this.#names(by)} stoppede det, I så sammen.`)
      this.#onChange()
    }
    this.#draw()
  }

  #announce(by, item) {
    if (this.#names(by) === 'Dig') return
    notify(`${this.#names(by)} vil se ${item.title || (item.kind === 'site' ? nameOfSite(item.site) : 'en video')} sammen.`)
  }

  async #showYouTube(item) {
    const port = await this.#port
    if (this.item?.ref !== item.ref) return
    const player = new YouTubePlayer({
      parent: this.el, port, id: item.ref,
      onTitle: title => (this.#title = title),
      onError: code => {
        this.#error =
          code === 'offline' ? 'Kan ikke nå YouTube. Tjek internetforbindelsen.'
          : code === 101 || code === 150 ? 'Den, der har lagt videoen op, tillader ikke, at den vises her. Åbn den på youtube.com, og brug udvidelsen.'
          : `YouTube kan ikke vise videoen (fejl ${code}).`
        this.#draw()
      }
    })
    this.#player = player
    this.#watch.attach(player)
  }

  #askForFile(item) {
    const box = make('div', 'watch-ask')
    const pick = Object.assign(make('button', 'primary', 'Vælg din fil'), {type: 'button', onclick: () => $('film-file').click()})
    box.append(make('h2', '', item.title), make('p', 'hint', `Varer ${clock(item.duration)}. Alle skal have deres egen kopi af filen. Mangler du den, kan den sendes under Filer.`), pick)
    this.el.replaceChildren(box)
  }

  // ---------- Streaming services in the browser ----------

  #useTab(tab) {
    this.#tabKey = this.item.ref
    this.#player = new SitePlayer(tab, order => window.desktop.watch.browser(order))
    this.#player.told(tabs.get(tab)?.state)
    this.#watch.attach(this.#player)
  }

  /** Uses a tab that already shows the right thing, or takes the tab we were watching in along to the next episode. */
  #findTab(previous) {
    const {ref, url} = this.item
    const [tab] = [...tabs].find(([, t]) => t.match?.key === ref) ?? []
    if (tab !== undefined) this.#useTab(tab)
    else if (previous !== null && tabs.has(previous)) window.desktop.watch.browser({tab: previous, act: 'open', url})
  }

  #openSite() {
    if (this.item?.url) window.desktop.watch.open(this.item.url)
  }

  #onTab(tab) {
    this.#drawBrowser()
    if (this.item?.kind !== 'site') return
    const now = tabs.get(tab)
    const player = this.#player
    if (!player) {
      if (now?.match?.key === this.item.ref) this.#useTab(tab)
      else if (this.#left.tab === tab && Date.now() - this.#left.at < AWAY_MS) this.#follow(now?.match, now)
      return
    }
    if (player.tab !== tab) return
    if (now?.match?.key === this.#tabKey) {
      if (now.title) this.#title = now.title
      return player.told(now.state)
    }
    // The user went on to something else in the same place, for example the next episode. Everybody follows.
    if (now?.match && now.match.site === this.item.site) {
      return this.#follow(now.match, now)
    }
    if (!now) this.#left = {tab, at: Date.now()}
    this.#dropPlayer()
  }

  /** Everybody goes on to what our own page shows now. */
  #follow(match, {title, state} = {}) {
    if (match?.site !== this.item.site) return
    this.#player = null
    this.#left = {}
    this.#watch.start({kind: 'site', ref: match.key, url: match.url, site: match.site, title}, state?.pos ?? 0)
  }

  #drawBrowser() {
    if (!$('watcher').open) return
    $('watch-connected').hidden = !connected
    $('watch-install').hidden = connected > 0
    const films = [...tabs].filter(([, t]) => t.match)
    $('watch-none').hidden = !connected || films.length > 0
    const look = JSON.stringify(films.map(([id, t]) => [id, t.match.key, t.title, Boolean(t.state)]))
    if ($('watch-tabs').dataset.look === look) return
    $('watch-tabs').dataset.look = look
    $('watch-tabs').replaceChildren(...films.map(([id, {match, title, state}]) => {
      const row = make('li')
      const lines = make('span', 'lines')
      lines.append(make('b', '', title || match.name), make('small', '', state ? match.name : `${match.name} · Tryk på afspil i browseren først`))
      const start = Object.assign(make('button', 'primary', 'Se sammen'), {type: 'button', disabled: !state})
      start.onclick = () => this.#start({kind: 'site', ref: match.key, url: match.url, site: match.site, title}, tabs.get(id)?.state?.pos ?? 0)
      row.append(lines, start)
      return row
    }))
  }

  // ---------- The line above the picture ----------

  #statusText() {
    const watch = this.#watch
    const {kind, site} = this.item
    if (this.#error) return this.#error
    if (kind === 'site' && !this.#player) {
      return connected ? `Åbn den på ${nameOfSite(site)} i din browser, så følger den med.` : `Åbn den på ${nameOfSite(site)}. Din browser mangler OpenCalls udvidelse, se "Se sammen".`
    }
    if (kind === 'file' && !this.#player) return 'Vælg din kopi af filen'
    if (watch.holding) return this.#names(watch.holding) === 'Dig' ? 'De andre venter på din forbindelse' : `Venter på ${this.#names(watch.holding)}`
    if (watch.status === 'stuck') return kind === 'site' ? 'Tryk på afspil i browseren' : 'Tryk på afspil i billedet'
    if (watch.status === 'loading') return 'Henter…'
    return `${watch.playing ? 'Spiller' : 'Sat på pause'} · ${clock(watch.position)}`
  }

  #draw() {
    const {item} = this
    $('watch-bar').hidden = !item
    if (!item) return
    const name = this.#title || (item.kind === 'youtube' ? 'YouTube' : nameOfSite(item.site))
    $('watch-title').textContent = name
    $('watch-title').title = name
    $('watch-status').textContent = this.#statusText()
    $('watch-status').classList.toggle('error', Boolean(this.#error))
    const icon = this.#watch.playing ? 'pause' : 'play'
    if ($('watch-play').dataset.icon !== icon) {
      $('watch-play').dataset.icon = icon
      $('watch-play').innerHTML = icons[icon]
      $('watch-play').title = icon === 'pause' ? 'Pause for alle' : 'Afspil for alle'
      $('watch-play').setAttribute('aria-label', $('watch-play').title)
    }
    $('watch-open').hidden = item.kind !== 'site' || Boolean(this.#player)
  }
}
