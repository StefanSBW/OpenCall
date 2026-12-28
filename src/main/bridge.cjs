const {createServer} = require('node:http')
const {createHash} = require('node:crypto')
const {WebSocketServer} = require('ws')

// The browser extension tries the same ports, in the same order.
const PORTS = [47653, 47654, 47655]
const MAX_MESSAGE = 64 * 1024

// Embedded YouTube only works inside an ordinary web page, so it gets one here. It also keeps YouTube's own script
// away from OpenCall: the page has another origin, and can only talk with messages.
const YOUTUBE_SCRIPT = `
const app = 'app://opencall'
const say = data => parent.postMessage({opencall: true, ...data}, app)
let player
let video = new URLSearchParams(location.search).get('v')
const read = () => player?.getPlayerState && say({type: 'state', state: player.getPlayerState(), pos: player.getCurrentTime() || 0, duration: player.getDuration() || 0, title: player.getVideoData?.().title || ''})
window.onYouTubeIframeAPIReady = () => {
  player = new YT.Player('player', {
    width: '100%', height: '100%', videoId: video, host: 'https://www.youtube-nocookie.com',
    playerVars: {autoplay: 1, rel: 0, playsinline: 1, hl: 'da'},
    events: {
      onReady: () => { say({type: 'ready'}); setInterval(read, 200) },
      onStateChange: read,
      onError: e => say({type: 'error', code: e.data})
    }
  })
}
addEventListener('message', e => {
  if (e.origin !== app || !player?.playVideo) return
  const {act, value} = e.data
  if (act === 'play') player.playVideo()
  else if (act === 'pause') player.pauseVideo()
  else if (act === 'seek') player.seekTo(value, true)
  else if (act === 'volume') player.setVolume(value)
})
const script = document.createElement('script')
script.src = 'https://www.youtube.com/iframe_api'
script.onerror = () => say({type: 'error', code: 'offline'})
document.head.append(script)
`
const hash = `'sha256-${createHash('sha256').update(YOUTUBE_SCRIPT).digest('base64')}'`
const YOUTUBE_PAGE = `<!doctype html><html lang="da"><meta charset="utf-8"><title>YouTube</title><style>html,body{margin:0;height:100%;background:#000;overflow:hidden}iframe{display:block;border:0}</style><div id="player"></div><script>${YOUTUBE_SCRIPT}</script></html>`

/**
 * A small server that only this computer can reach. It serves the page around embedded YouTube videos, and lets the
 * browser extension tell what is playing in the browser. Nobody but the extension is let in: a web page can't choose
 * the origin it connects with.
 */
const createBridge = ({extension, onMessage, onStatus}) => {
  const clients = new Set()
  let port = 0
  let server = null

  const allowedHost = req => req.headers.host === `127.0.0.1:${port}`
  const answer = (req, res) => {
    const {pathname} = new URL(req.url, 'http://127.0.0.1')
    if (!allowedHost(req) || req.method !== 'GET' || pathname !== '/youtube') return res.writeHead(404).end()
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Content-Security-Policy': `default-src 'none'; script-src ${hash} https://www.youtube.com; style-src 'unsafe-inline'; frame-src https://www.youtube-nocookie.com https://www.youtube.com; frame-ancestors app:`
    }).end(YOUTUBE_PAGE)
  }

  const listen = async () => {
    // Port 0 means any free one. YouTube works there too, but the browser won't find us.
    for (const wanted of [...PORTS, 0]) {
      const made = createServer(answer)
      const ok = await new Promise(resolve => {
        made.once('error', () => resolve(false))
        made.listen(wanted, '127.0.0.1', () => resolve(true))
      })
      if (!ok) continue
      server = made
      port = made.address().port
      return
    }
    throw new Error('no free port')
  }

  const accept = () => {
    const sockets = new WebSocketServer({
      server,
      path: '/browser',
      maxPayload: MAX_MESSAGE,
      verifyClient: ({req}) => allowedHost(req) && req.headers.origin === `chrome-extension://${extension.id}`
    })
    sockets.on('connection', ws => {
      ws.isAlive = true
      clients.add(ws)
      ws.send(JSON.stringify({type: 'hello', version: extension.version}))
      onStatus(clients.size)
      ws.on('error', () => {})
      ws.on('close', () => {
        clients.delete(ws)
        onStatus(clients.size)
      })
      ws.on('message', raw => {
        try {
          onMessage(JSON.parse(raw))
        } catch {}
      })
    })
  }

  return {
    start: async () => {
      if (!server) {
        await listen()
        accept()
      }
      return port
    },
    connected: () => clients.size,
    send: message => {
      for (const ws of clients) ws.send(JSON.stringify(message))
    }
  }
}

module.exports = {createBridge, PORTS}
