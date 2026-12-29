// Sends a moving picture through a line with a limit, and measures how much the frame rate and the bitrate swing.
// ONLY=slowLine,wide picks other cases, SECONDS sets the length of each, and ROWS=1 shows every second.
import {createSocket} from 'node:dgram'
import {mkdtemp, readFile, writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {_electron} from 'playwright-core'

const QUEUE_MS = 120
const DELAY_MS = 15

/** Two UDP ports that stand between A and B. What A sends is held to `rate(seconds)` bits per second. */
const openLine = async rate => {
  const [toA, toB] = await Promise.all([0, 1].map(() => new Promise(done => {
    const socket = createSocket('udp4')
    socket.bind(0, () => done(socket))
  })))
  const real = {}
  const began = Date.now()
  let free = 0 // when the line has sent all it holds
  // A talks to `toA`, which passes it on to B from `toB`, and the other way round.
  toA.on('message', data => {
    const now = performance.now()
    free = Math.max(free, now)
    if (free - now > QUEUE_MS) return
    free += (data.length * 8000) / rate((Date.now() - began) / 1000)
    setTimeout(() => real.b && toB.send(data, real.b.port, real.b.address), free - now + DELAY_MS)
  })
  toB.on('message', data => setTimeout(() => real.a && toA.send(data, real.a.port, real.a.address), DELAY_MS))
  return {real, ports: {a: toA.address().port, b: toB.address().port}, close: () => [toA, toB].forEach(s => s.close())}
}

const entry = `
import {MediaLink} from './link.js'
import {refill} from './media.js'
import {CAMERA, SCREEN_MODES} from './config.js'
window.run = async ({slot, mode, seconds, still, ports, width, height}) => {
  let a, b
  const none = () => {}
  const make = (initiator, side, other) => new MediaLink({sid: 'x', initiator, onState: none, onMessage: none, onOpen: none, onClosed: none, signal: async d => {
    if (d.candidate) {
      const f = d.candidate.candidate.split(' ')
      if (f[2].toLowerCase() !== 'udp' || f[7] !== 'host' || !/^[\\d.]+$/.test(f[4])) return
      if (!(await window.real(side, f[4], Number(f[5])))) return
      f[5] = String(side === 'a' ? ports.b : ports.a) // the port that the other side can reach us on
      d = {...d, candidate: {...d.candidate, candidate: f.join(' ')}}
    }
    other().handleSignal(d)
  }})
  b = make(false, 'b', () => a)
  a = make(true, 'a', () => b)
  const limits = slot === 'cam' ? CAMERA : SCREEN_MODES[mode]
  const canvas = Object.assign(document.createElement('canvas'), {width, height})
  const g = canvas.getContext('2d')
  const noise = Object.assign(document.createElement('canvas'), {width: 512, height: 512})
  const ng = noise.getContext('2d'), px = ng.createImageData(512, 512)
  for (let i = 0; i < px.data.length; i++) px.data[i] = i % 4 === 3 ? 255 : Math.random() * 255
  ng.putImageData(px, 0, 0)
  const start = performance.now()
  let n = 0
  setInterval(() => {
    const t = (performance.now() - start) / 1000
    if (still && t > 3) return // a screen where nothing happens gives no new frames
    n++
    // Like a game: calm for a while, then a lot at once.
    const busy = 0.15 + 0.35 * (Math.sin(t / 2) > 0.3)
    g.filter = 'none'
    g.fillStyle = 'hsl(' + (n % 360) + ' 40% 40%)'; g.fillRect(0, 0, width, height)
    for (let i = 0; i < 24; i++) { g.fillStyle = 'hsl(' + i * 40 + ' 70% 60%)'; g.fillRect((i * 97 + n * (3 + i % 5)) % width, (i * 53) % height, 90, 60) }
    g.drawImage(noise, (n * 1.5) % 300, (n * 0.5) % 300, 200, 200, 0, height * (1 - busy), width, height * busy)
  }, 1000 / limits.fps)
  const canvasTrack = canvas.captureStream(limits.fps).getVideoTracks()[0]
  const track = slot === 'cam' ? canvasTrack : refill(canvasTrack, limits.fps)
  track.contentHint = limits.hint
  await a.setTrack(slot, track, limits)
  for (let i = 0; b.state !== 'connected'; i++) {
    if (i > 400) throw new Error('No connection: ' + a.state + ', ' + b.state)
    await new Promise(r => setTimeout(r, 50))
  }
  const video = Object.assign(document.createElement('video'), {muted: true, srcObject: new MediaStream([b.track(slot)])})
  document.body.append(video)
  video.play()
  const rows = []
  let old
  for (let i = 0; i <= seconds; i++) {
    const r = [...(await b.stats()).values()], s = [...(await a.stats()).values()]
    const v = r.find(x => x.type === 'inbound-rtp' && x.trackIdentifier === b.track(slot).id) ?? {}
    const o = s.find(x => x.type === 'outbound-rtp' && x.kind === 'video' && x.frameWidth) ?? {}
    const m = s.find(x => x.id === o.mediaSourceId) ?? {}
    const p = s.find(x => x.type === 'candidate-pair' && x.nominated) ?? {}
    if (old) rows.push({made: Math.round((m.frames - old.made) * 1000 / (o.timestamp - old.sentAt)), sent: Math.round((o.framesEncoded - old.framesEncoded) * 1000 / (o.timestamp - old.sentAt)), fps: Math.round((v.framesDecoded - old.framesDecoded) * 1000 / (v.timestamp - old.timestamp)), mbit: +((v.bytesReceived - old.bytesReceived) * 8 / (v.timestamp - old.timestamp) / 1000).toFixed(1), h: v.frameHeight, lost: v.packetsLost - old.packetsLost, freezes: v.freezeCount, est: +(p.availableOutgoingBitrate / 1e6).toFixed(1), target: +(o.targetBitrate / 1e6).toFixed(1), why: o.qualityLimitationReason, qp: Math.round((o.qpSum - old.qpSum) / (o.framesEncoded - old.framesEncoded))})
    old = {...v, qpSum: o.qpSum, framesEncoded: o.framesEncoded, sentAt: o.timestamp, made: m.frames}
    await new Promise(r => setTimeout(r, 1000))
  }
  a.close(); b.close()
  return rows
}`
const worker = await readFile(new URL('../src/renderer/refill-worker.js', import.meta.url))
const {outputFiles: [{text}]} = await build({
  stdin: {contents: entry, resolveDir: fileURLToPath(new URL('../src/renderer', import.meta.url))}, bundle: true, format: 'iife', write: false
})
const server = createServer((req, res) => {
  res.setHeader('content-type', req.url.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8')
  res.end(req.url === '/t.js' ? text : req.url === '/refill-worker.js' ? worker : '<!doctype html><meta charset=utf-8><body><script src=/t.js></script>')
}).listen(0, '127.0.0.1')
await new Promise(r => server.on('listening', r))

const dir = await mkdtemp(join(tmpdir(), 'opencall-'))
await writeFile(join(dir, 'main.cjs'), `
const {app, BrowserWindow} = require('electron')
require(${JSON.stringify(fileURLToPath(new URL('../src/main/webrtc.cjs', import.meta.url)))}).setUpWebRtc(app)
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
app.whenReady().then(() => new BrowserWindow({width: 1000, height: 700, webPreferences: {backgroundThrottling: false}}).loadURL(process.env.PAGE))`)
const size = {width: 1280, height: 720}
const CASES = {
  wide: {rate: () => 100e6, slot: 'screen', mode: 'smooth', ...size},
  steadyLine: {rate: () => 12e6, slot: 'screen', mode: 'smooth', ...size},
  unevenLine: {rate: t => (12 + 4 * Math.sin(t / 3)) * 1e6, slot: 'screen', mode: 'smooth', ...size},
  slowLine: {rate: () => 4e6, slot: 'screen', mode: 'smooth', ...size},
  camera: {rate: () => 5e6, slot: 'cam', ...size},
  still: {rate: () => 100e6, slot: 'screen', mode: 'smooth', still: true, ...size}
}
const spread = list => {
  const s = [...list].sort((x, y) => x - y)
  const at = p => s[Math.round((s.length - 1) * p)]
  const steps = list.slice(1).map((x, i) => Math.abs(x - list[i]))
  return {low: at(0.05), middle: at(0.5), high: at(0.95), step: +(steps.reduce((x, y) => x + y, 0) / steps.length).toFixed(1)}
}
const seconds = Number(process.env.SECONDS ?? 35)
for (const [name, {rate, ...options}] of Object.entries(CASES)) {
  if (!(process.env.ONLY ?? 'steadyLine,camera').split(',').includes(name)) continue
  const line = await openLine(rate)
  const app = await _electron.launch({args: [join(dir, 'main.cjs'), '--no-sandbox'], env: {...process.env, PAGE: `http://127.0.0.1:${server.address().port}/`, NODE_OPTIONS: ''}})
  try {
    const page = await app.firstWindow()
    page.on('console', m => process.env.LOG && console.log('page:', m.text()))
    await page.exposeFunction('real', (side, address, port) => !line.real[side] && Boolean((line.real[side] = {address, port})))
    await page.waitForFunction(() => window.run)
    const rows = await page.evaluate(o => window.run(o), {...options, seconds, ports: line.ports})
    if (process.env.ROWS) console.table(rows)
    const late = rows.slice(15)
    const fps = spread(late.map(r => r.fps))
    if (!options.still && fps.low < fps.middle * 0.7) process.exitCode = 1
    console.log(name, 'fps', fps, 'mbit', spread(late.map(r => r.mbit)), 'lost', late.reduce((x, r) => x + r.lost, 0), 'freezes', rows.at(-1).freezes)
  } finally {
    await app.close()
    line.close()
  }
}
server.close()
