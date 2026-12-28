const {app} = require('electron')
const {spawn} = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const SLOW_MS = 90_000 // Tor normally needs 5 to 30 seconds. After this we say that something is wrong, but keep trying.
const AGAIN_MS = [1000, 5000, 30_000, 60_000]
const RELAYS = {urls: ['ws://*/*', 'wss://*/*']}

/** Where Tor is: [program, ...arguments], or null when there is none. The installed program ignores the variable. */
const findTor = () =>
  app.isPackaged ? [path.join(process.resourcesPath, 'tor', process.platform === 'win32' ? 'tor.exe' : 'tor')]
  : process.env.OPENCALL_TOR ? process.env.OPENCALL_TOR.split(path.delimiter)
  : null

/**
 * Runs Tor, and sends every WebSocket through it. The relays are the only ones OpenCall uses WebSockets for, both for
 * messages and for finding each other in a call. Sound, pictures and files use WebRTC, which goes directly as before.
 *
 * While Tor is wanted but not ready, WebSockets are refused. They never go around it.
 *
 * The status is {on, state, percent}, where state is 'missing' (not the installed program), 'off', 'starting',
 * 'ready' or 'failed' (still trying).
 */
const createTor = ({session, onStatus}) => {
  const program = findTor()
  const file = path.join(app.getPath('userData'), 'tor.json')
  let on = true
  try {
    on = JSON.parse(fs.readFileSync(file, 'utf8')).on !== false
  } catch {}

  let child = null
  let state = program ? 'off' : 'missing'
  let percent = 0
  let tries = 0
  let slow
  let again

  const status = () => ({on: Boolean(program) && on, state, percent})
  const set = (next, done = percent) => {
    if (state === next && percent === done) return
    state = next
    percent = done
    onStatus(status())
  }

  session.webRequest.onBeforeRequest(RELAYS, (_details, answer) => answer({cancel: Boolean(program) && on && state !== 'ready'}))

  const run = () => {
    let port = 0
    const mine = (child = spawn(program[0], [
      ...program.slice(1),
      // Settings from another Tor on the computer must not change ours.
      '-f', path.join(app.getPath('userData'), 'no-torrc'), '--ignore-missing-torrc',
      '--defaults-torrc', path.join(app.getPath('userData'), 'no-torrc'),
      '--DataDirectory', path.join(app.getPath('userData'), 'tor'),
      '--ClientOnly', '1',
      // Each relay gets its own route, so one that turns away a certain exit doesn't cost us the others.
      '--SocksPort', 'auto IsolateDestAddr',
      '--MaxCircuitDirtiness', '120',
      '--Log', 'notice stdout',
      '--__OwningControllerProcess', String(process.pid) // Tor stops by itself if OpenCall crashes
    ], {windowsHide: true, stdio: ['ignore', 'pipe', 'ignore']}))
    clearTimeout(slow)
    slow = setTimeout(() => child === mine && state !== 'ready' && set('failed'), SLOW_MS)

    const read = async line => {
      const found = line.match(/Opened Socks listener connection \(ready\) on 127\.0\.0\.1:(\d+)/)
      if (found) port = Number(found[1])
      if (/\[(warn|err)\]/.test(line)) console.warn('tor', line)
      const step = line.match(/Bootstrapped (\d+)%/)
      if (!step) return
      if (Number(step[1]) < 100) return set(state === 'failed' ? 'failed' : 'starting', Number(step[1]))
      if (!port) return
      // Without a rule for them, WebSockets take the one for socks. There is no direct:// after it to fall back on.
      await session.setProxy({proxyRules: `http=direct://;https=direct://;socks=socks5://127.0.0.1:${port}`})
      if (child !== mine) return
      tries = 0
      clearTimeout(slow)
      set('ready', 100)
    }
    let rest = ''
    mine.stdout.setEncoding('utf8').on('data', text => {
      const lines = (rest + text).split(/\r?\n/)
      rest = lines.pop()
      for (const line of lines) read(line).catch(err => console.warn('tor', err.message))
    })

    const ended = why => {
      if (child !== mine) return
      console.warn('tor stopped:', why)
      child = null
      clearTimeout(slow)
      // One stop may be an accident. If it won't run at all, say so.
      set(tries ? 'failed' : 'starting', 0)
      again = setTimeout(run, AGAIN_MS[Math.min(tries++, AGAIN_MS.length - 1)])
    }
    mine.on('error', err => ended(err.message))
    mine.on('exit', code => ended(`exit ${code}`))
  }

  const stop = () => {
    clearTimeout(slow)
    clearTimeout(again)
    const old = child
    child = null
    old?.kill()
  }

  const start = () => {
    tries = 0
    set('starting', 0)
    run()
  }

  if (program && on) start()
  return {
    status,
    stop,
    set: async wanted => {
      if (!program || typeof wanted !== 'boolean' || wanted === on) return status()
      on = wanted
      fs.writeFileSync(file, JSON.stringify({on}))
      if (on) start()
      else {
        stop()
        await session.setProxy({mode: 'system'})
        if (!on) set('off', 0)
      }
      return status()
    }
  }
}

module.exports = {createTor}
