// Measures what actually arrives through a MediaLink: codec, resolution, bitrate and stereo sound.
import {build} from 'esbuild'
import {createServer} from 'node:http'
import {chromium} from 'playwright-core'

const entry = `
import {MediaLink} from './link.js'
import {CAMERA, SCREEN_AUDIO_BITRATE, SCREEN_MODES} from './config.js'
window.run = async () => {
  let a, b
  const sid = 'x', none = () => {}
  const make = (initiator, other) => new MediaLink({sid, initiator, signal: d => queueMicrotask(() => other().handleSignal(d)), onState: none, onMessage: none, onOpen: none, onClosed: none})
  b = make(false, () => a)
  a = make(true, () => b)
  const canvas = Object.assign(document.createElement('canvas'), {width: 2560, height: 1440})
  const g = canvas.getContext('2d')
  let n = 0
  setInterval(() => {
    n++
    g.fillStyle = '#fff'; g.fillRect(0, 0, 2560, 1440); g.fillStyle = '#111'; g.font = '20px sans-serif'
    for (let i = 0; i < 400; i++) { g.fillStyle = "hsl(" + ((i * 37 + n) % 360) + " 60% 60%)"; g.fillRect((i * 97 + n * 6) % 2560, (i * 53) % 700, 90, 60) }
    g.fillStyle = '#111'
    for (let y = 0; y < 56; y++) g.fillText('Linje ' + (y + (n >> 3)) + ' ' + 'den hurtige brune ræv '.repeat(10), 10, 24 + y * 25)
  }, 1000 / 30)
  const screen = canvas.captureStream(30).getVideoTracks()[0]
  screen.contentHint = 'detail'
  // 440 Hz left, 1000 Hz right
  const ctx = new AudioContext(), merger = ctx.createChannelMerger(2), out = ctx.createMediaStreamDestination()
  out.channelCount = 2
  ;[440, 1000].forEach((f, i) => { const o = ctx.createOscillator(); o.frequency.value = f; o.connect(merger, 0, i); o.start() })
  merger.connect(out)
  await a.setTrack('screen', screen, SCREEN_MODES.sharp)
  await a.setTrack('screenAudio', out.stream.getAudioTracks()[0], {bitrate: SCREEN_AUDIO_BITRATE})
  while (b.state !== 'connected') await new Promise(r => setTimeout(r, 100))
  const video = Object.assign(document.createElement('video'), {muted: true, srcObject: new MediaStream([b.track('screen')])})
  const audio = Object.assign(new Audio(), {srcObject: new MediaStream([b.track('screenAudio')])})
  audio.muted = true
  await Promise.all([video.play(), audio.play()])
  const split = ctx.createChannelSplitter(2)
  ctx.createMediaStreamSource(audio.srcObject).connect(split)
  const an = [0, 1].map(i => { const x = ctx.createAnalyser(); x.fftSize = 8192; split.connect(x, i); return x })
  const read = async () => {
    const r = [...(await b.stats()).values()]
    const pick = (kind, id) => r.find(s => s.type === 'inbound-rtp' && s.trackIdentifier === id)
    const v = pick('video', b.track('screen').id), s = pick('audio', b.track('screenAudio').id)
    return {vd: v.jitterBufferDelay, ve: v.jitterBufferEmittedCount, sd: s.jitterBufferDelay, se: s.jitterBufferEmittedCount, vp: v.estimatedPlayoutTimestamp, sp: s.estimatedPlayoutTimestamp, freezes: v.freezeCount, t: v.timestamp, vb: v.bytesReceived, ab: s.bytesReceived, codec: r.find(c => c.id === v.codecId)?.mimeType, w: v.frameWidth, h: v.frameHeight, fps: v.framesPerSecond, opus: r.find(c => c.id === s.codecId)?.sdpFmtpLine}
  }
  const first = []
  for (let i = 0; i < 3; i++) { await new Promise(r => setTimeout(r, 1000)); first.push((x => x.w + 'x' + x.h + '@' + x.fps)(await read())) }
  await new Promise(r => setTimeout(r, 5000))
  const p = await read(); await new Promise(r => setTimeout(r, 5000)); const q = await read()
  const peak = an.map(x => { const d = new Float32Array(x.frequencyBinCount); x.getFloatFrequencyData(d); return Math.round(d.indexOf(Math.max(...d)) * ctx.sampleRate / x.fftSize) })
  const kbps = k => Math.round((q[k] - p[k]) * 8 / (q.t - p.t))
  const send = [...(await a.stats()).values()].find(s => s.type === 'outbound-rtp' && s.kind === 'video' && s.frameWidth)
  const ms = (d, e) => Math.round((q[d] - p[d]) / (q[e] - p[e]) * 1000)
  return {firstSeconds: first, videoBufferMs: ms('vd', 've'), soundBufferMs: ms('sd', 'se'), soundAheadMs: Math.round(q.sp - q.vp), freezes: q.freezes, video: q.codec + ' ' + q.w + 'x' + q.h + '@' + q.fps, videoKbps: kbps('vb'), audioKbps: kbps('ab'), leftHz: peak[0], rightHz: peak[1], opus: q.opus, limited: send?.qualityLimitationReason, encoder: send?.encoderImplementation}
}`
const {outputFiles: [{text}]} = await build({
  stdin: {contents: entry, resolveDir: new URL('../src/renderer', import.meta.url).pathname}, bundle: true, format: 'iife', write: false
})
const server = createServer((req, res) => {
  res.setHeader('content-type', req.url === '/t.js' ? 'text/javascript' : 'text/html; charset=utf-8')
  res.end(req.url === '/t.js' ? text : '<!doctype html><meta charset=utf-8><script src=/t.js></script>')
}).listen(0, '127.0.0.1')
await new Promise(r => server.on('listening', r))
const browser = await chromium.launch({channel: 'chrome', args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required', '--disable-features=WebRtcHideLocalIpsWithMdns']})
try {
  const page = await browser.newPage()
  page.on('console', m => console.log('page:', m.text()))
  await page.goto(`http://127.0.0.1:${server.address().port}/`)
  const result = await page.evaluate(() => window.run())
  console.log(result)
  if (result.leftHz === result.rightHz || !result.video.includes('2560x1440')) process.exitCode = 1
} finally {
  await browser.close()
  server.close()
}
