// Two friends watch together: a film they both have, a YouTube video, and streaming services in their own browsers.
// The services are pretend pages, built the way the real ones are. The browser extension is the real one.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {cp, readFile, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {chromium} from 'playwright-core'
import {pause, shot, tempFolder, until, withApps} from './apps.mjs'
import {addEachOther} from './helpers.mjs'

const film = join(await tempFolder(), 'Vores film.webm')
execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=90', '-f', 'lavfi', '-i', 'sine=frequency=300:duration=90', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-g', '24', '-b:v', '600k', '-c:a', 'libopus', film])
const filmBytes = await readFile(film)

/** What YouTube's script does, as far as OpenCall uses it. */
const YOUTUBE = `
window.YT = {Player: class {
  constructor(id, {videoId, events}) {
    this.pos = 0; this.state = -1; this.at = performance.now()
    const canvas = document.getElementById(id); canvas.textContent = 'Video ' + videoId; canvas.style.cssText = 'color:#fff;font:40px sans-serif;padding:40px'
    window.fake = this
    setInterval(() => { const now = performance.now(); if (this.state === 1) this.pos += (now - this.at) / 1000; this.at = now }, 20)
    setTimeout(() => { events.onReady(); this.playVideo() }, 150)
    this.changed = () => events.onStateChange({data: this.state})
  }
  playVideo() { this.state = 3; this.changed(); setTimeout(() => { this.state = 1; this.changed() }, 200) }
  pauseVideo() { this.state = 2; this.changed() }
  seekTo(s) { this.pos = s; this.changed() }
  getPlayerState() { return this.state } getCurrentTime() { return this.pos } getDuration() { return 600 } getVideoData() { return {title: 'Den store kattevideo'} } setVolume() {}
}}
onYouTubeIframeAPIReady()`

const PAGES = {
  // Netflix breaks if somebody moves its picture from outside, so that must never happen.
  'www.netflix.com': `<title>Netflix</title><video id=v muted src=/film></video><script>
    const v = document.getElementById('v'), own = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime')
    window.broken = false
    Object.defineProperty(v, 'currentTime', {get: () => own.get.call(v), set: () => (window.broken = true)})
    const player = {getCurrentTime: () => own.get.call(v) * 1000, getDuration: () => 90000, seek: ms => own.set.call(v, ms / 1000), play: () => v.play(), pause: () => v.pause()}
    window.netflix = {appContext: {state: {playerApp: {getAPI: () => ({videoPlayer: {getAllPlayerSessionIds: () => ['motion-billboard-1', 'watch-7'], getVideoPlayerBySessionId: id => id === 'watch-7' ? player : null}})}}}}
    navigator.mediaSession.metadata = new MediaMetadata({title: 'Afsnit ' + location.pathname.split('/')[2]})
    v.play()</script>`,
  // Disney+ hides its player inside its own elements, and the picture has a time of its own that says nothing.
  'www.disneyplus.com': `<title>Disney+</title><disney-web-player></disney-web-player><script>
    const el = document.querySelector('disney-web-player'), v = Object.assign(document.createElement('video'), {muted: true, src: '/film'})
    el.attachShadow({mode: 'open'}).append(v)
    window.v = v
    el.mediaPlayer = {timeline: {info: {get playheadPositionMs() { return v.currentTime * 1000 + 5000 }, playableRangeEndMs: 95000}}, seek: ms => (v.currentTime = (ms - 5000) / 1000), play: () => v.play(), pause: () => v.pause()}
    v.play()</script>`,
  'play.hbomax.com': `<title>HBO Max</title><video id=v muted src=/film></video><script>window.v = document.getElementById('v'); v.play()</script>`
}
const STYLE = '<!doctype html><style>body{margin:0;background:#000}video{width:640px;height:360px}</style>'

const extension = fileURLToPath(new URL('../extension', import.meta.url))
/** A browser with the extension. Both run on one computer here, so each is told which OpenCall is its own. */
const openBrowser = async port => {
  const folder = join(await tempFolder(), 'extension')
  await cp(extension, folder, {recursive: true})
  const script = join(folder, 'background.js')
  await writeFile(script, (await readFile(script, 'utf8')).replace(/const PORTS = .*/, `const PORTS = [${port}]`))
  const context = await chromium.launchPersistentContext(await tempFolder(), {
    executablePath: process.env.CHROMIUM || undefined, headless: false, viewport: {width: 700, height: 420}, ignoreDefaultArgs: ['--disable-extensions'],
    args: [`--disable-extensions-except=${folder}`, `--load-extension=${folder}`, '--no-sandbox', '--autoplay-policy=no-user-gesture-required']
  })
  for (const [host, page] of Object.entries(PAGES)) {
    await context.route(`https://${host}/**`, route => {
      if (!route.request().url().endsWith('/film')) return route.fulfill({contentType: 'text/html', body: STYLE + page})
      // Parts of the film must be fetched one by one, or the browser can't jump in it.
      const [, from, to] = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range ?? 'bytes=0-') ?? []
      const start = Number(from), end = to ? Number(to) : filmBytes.length - 1
      return route.fulfill({status: 206, contentType: 'video/webm', headers: {'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${filmBytes.length}`}, body: filmBytes.subarray(start, end + 1)})
    })
  }
  return context
}

const browsers = []
try {
  await withApps(async ({launch}) => {
    // Anna first, so that she gets the first port.
    const [anna, bo] = await Promise.all([launch('Anna'), launch('Bo')])
    await addEachOther(anna, bo)
    for (const p of [anna, bo]) await p.page.route('https://www.youtube.com/iframe_api', route => route.fulfill({contentType: 'text/javascript', body: YOUTUBE}))
    await anna.page.locator('#contacts button.contact').click()
    await anna.page.click('#ring')
    await bo.page.click('#answer')
    await until('both are in a call', async () => (await bo.page.locator('.peer.person').count()) === 1 && (await anna.page.locator('.peer.person').count()) === 1)
    const status = p => p.page.textContent('#watch-status')

    /** Compares two places read at the same moment, as nearly as possible. */
    const together = (what, read, limit) => until(what, async () => {
      const places = await Promise.all([anna, bo].map(read))
      const apart = Math.abs(places[0].pos - places[1].pos)
      return (places.every(p => p.playing) && apart < limit) || JSON.stringify(places)
    }, 20_000)
    const both = async (what, read, check) => until(what, async () => {
      const places = await Promise.all([anna, bo].map(read))
      return places.every(check) || JSON.stringify(places)
    }, 20_000)

    // ---------- A film they both have ----------
    await anna.page.click('#toggle-watch')
    await anna.page.fill('#watch-address', 'https://example.com/film')
    await anna.page.press('#watch-address', 'Enter')
    assert.ok(await anna.page.isVisible('#watch-error'))
    await shot(anna, 'w1-choose')
    await anna.page.setInputFiles('#film-file', film)
    await until('Bo is asked for the same file', () => bo.page.locator('.watch-ask', {hasText: 'Vores film.webm'}).isVisible())
    await shot(bo, 'w2-ask')
    await bo.page.setInputFiles('#film-file', film)
    const video = p => p.page.$eval('#film video', v => ({pos: v.currentTime, playing: !v.paused, width: v.videoWidth}))
    await together('the film runs at the same place', video, 0.5)
    await pause(2500)
    await shot(anna, 'w3-film')
    await bo.page.$eval('#film video', v => v.pause())
    await both('a pause is for everyone', video, v => !v.playing)
    await bo.page.$eval('#film video', v => (v.currentTime = 60))
    await both('so is a jump', video, v => Math.abs(v.pos - 60) < 0.6)
    await anna.page.click('#watch-play')
    await together('and going on', video, 0.5)
    await pause(3000)
    const [a, b] = await Promise.all([anna, bo].map(video))
    console.log(`     apart after a while: ${Math.round(Math.abs(a.pos - b.pos) * 1000)} ms`)

    // ---------- YouTube, from a link in the chat ----------
    await anna.page.click('#toggle-panel')
    await anna.page.fill('#text', 'Se den her https://youtu.be/dQw4w9WgXcQ?t=3')
    await anna.page.press('#text', 'Enter')
    await anna.page.locator('.message').last().hover()
    await anna.page.locator('.message').last().locator('[title="Mere"]').click()
    await anna.page.locator('#menu button', {hasText: 'Se sammen'}).click()
    const tube = async p => {
      const frame = p.page.frames().find(f => f.url().includes('/youtube'))
      return frame.evaluate(() => ({pos: window.fake.pos, playing: window.fake.state === 1}))
    }
    await together('a YouTube video runs at the same place', tube, 1.2)
    await until('its title is shown', async () => (await bo.page.textContent('#watch-title')) === 'Den store kattevideo')
    await pause(2500)
    await shot(anna, 'w4-youtube')
    await bo.page.click('#watch-play')
    await both('a pause is for everyone there too', tube, v => !v.playing)
    await pause(1000)
    await anna.page.frames().find(f => f.url().includes('/youtube')).evaluate(() => { window.fake.seekTo(300); window.fake.playVideo() })
    await together('and a jump in YouTube’s own player', tube, 1.2)
    await until('they have both jumped', async () => (await tube(bo)).pos > 299)
    await bo.page.click('#watch-stop')
    await until('anyone can stop it', async () => !(await anna.page.isVisible('#watch-bar')) && !(await anna.page.isVisible('#film')))

    // ---------- Streaming services ----------
    await anna.page.click('#toggle-watch')
    assert.ok((await anna.page.isVisible('#watch-install')) && !(await anna.page.isVisible('#watch-connected')))
    await anna.page.click('#watch-folder')
    await until('the folder with the extension can be copied', async () => (await anna.app.evaluate(({clipboard}) => clipboard.readText())).endsWith('browser-udvidelse'))
    await shot(anna, 'w5-install')
    const ports = await Promise.all([anna, bo].map(p => p.page.evaluate(() => window.desktop.watch.start().then(r => r.port))))
    assert.notEqual(ports[0], ports[1])
    browsers.push(...(await Promise.all(ports.map(openBrowser))))
    const [annas, bos] = browsers.map(c => c.pages()[0])
    await annas.goto('https://www.netflix.com/watch/111?trackId=5')
    await until('Anna’s film appears in OpenCall', () => anna.page.locator('#watch-tabs li', {hasText: 'Afsnit 111'}).locator('button:enabled').isVisible())
    await shot(anna, 'w6-found')
    await anna.page.locator('#watch-tabs button').click()
    await until('Bo is told what to open', async () => (await status(bo)).includes('Netflix') && (await bo.page.isVisible('#watch-open')))
    await shot(bo, 'w7-open')
    await bo.app.evaluate(({shell}) => (shell.openExternal = async url => void (globalThis.opened = url)))
    await bo.page.click('#watch-open')
    const address = await bo.app.evaluate(() => globalThis.opened)
    assert.equal(address, 'https://www.netflix.com/watch/111')
    await bos.goto(address)
    const pages = new Map([[anna, annas], [bo, bos]])
    const stream = p => pages.get(p).evaluate(() => {
      const v = window.v ?? document.querySelector('video')
      return {pos: v.currentTime, playing: !v.paused, broken: window.broken === true}
    })
    await together('Netflix runs at the same place', stream, 2.2)
    await pause(3500)
    await bos.evaluate(() => document.querySelector('video').pause())
    await both('a pause in one browser pauses the other', stream, v => !v.playing)
    await bo.page.click('#watch-play')
    await together('and OpenCall can start both again', stream, 2.2)
    await pause(1500)
    await annas.evaluate(() => netflix.appContext.state.playerApp.getAPI().videoPlayer.getVideoPlayerBySessionId('watch-7').seek(70_000))
    await both('a jump takes the other along', stream, v => v.pos > 69)
    await together('to the same place', stream, 2.2)
    await shot(anna, 'w8-netflix')
    await annas.goto('https://www.netflix.com/watch/222')
    await until('the next episode opens for Bo as well', async () => bos.url() === 'https://www.netflix.com/watch/222')
    await together('and runs at the same place', stream, 2.2)
    await both('Netflix’ picture was never moved from outside', stream, v => !v.broken)

    for (const [name, url] of [['Disney+', 'https://www.disneyplus.com/da-dk/play/7df81cf5-6be5'], ['HBO Max', 'https://play.hbomax.com/video/watch/aa-1/bb-2']]) {
      await Promise.all([annas.goto(url), bos.goto(url)])
      await anna.page.click('#toggle-watch')
      await anna.page.locator('#watch-tabs li', {hasText: name}).locator('button:enabled').click()
      await together(`${name} runs at the same place`, stream, 2.2)
      await pause(3500)
      await annas.evaluate(() => (window.v.currentTime = 50))
      await both(`a jump works on ${name}`, stream, v => v.pos > 49)
      await pause(3500)
      await bos.evaluate(() => window.v.pause())
      await both(`and a pause`, stream, v => !v.playing)
    }
    await bos.close()
    await until('Bo is told when the page is closed', async () => (await status(bo)).startsWith('Åbn den på HBO Max'))
    await anna.page.click('#leave')
    await until('it is over when the call is', async () => !(await bo.page.isVisible('#watch-bar')))
  })
} finally {
  await Promise.all(browsers.map(b => b.close().catch(() => {})))
}
