const {app, BrowserWindow, Menu, desktopCapturer, ipcMain, nativeTheme, net, powerSaveBlocker, protocol, session} = require('electron')
const path = require('node:path')
const os = require('node:os')
const {pathToFileURL} = require('node:url')
const {startUpdates} = require('./updates.cjs')

const ORIGIN = 'app://opencall'
const DIST = path.join(__dirname, '..', '..', 'dist')

// Only for development and automated tests. The installed program ignores it.
const devRelays = !app.isPackaged && process.env.OPENCALL_RELAYS ? process.env.OPENCALL_RELAYS.split(',') : null

// Windows can only leave OpenCall's own sound out of a system-audio capture from Windows 11 (build 22000).
const ownAudioExcluded =
  process.platform === 'win32' && Number(os.release().split('.')[2]) >= 22000

// Room members get each other's real local addresses, so calls inside one home network connect directly.
// Addresses are encrypted with the room code before they reach a public relay.
app.commandLine.appendSwitch('disable-features', 'WebRtcHideLocalIpsWithMdns')
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')

protocol.registerSchemesAsPrivileged([
  {scheme: 'app', privileges: {standard: true, secure: true, supportFetchAPI: true, stream: true}}
])

let win = null
let sources = []
let pendingShare = null
let blocker = null
let updates = null
let newVersion = null

const fromApp = event => event.senderFrame?.url.startsWith(`${ORIGIN}/`)

const csp = [
  "default-src 'self'",
  "img-src 'self' data:",
  "media-src 'self' blob: mediastream:",
  "style-src 'self'",
  `connect-src wss:${devRelays ? ' ws:' : ''}`,
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'"
].join('; ')

const serveApp = async request => {
  const url = new URL(request.url)
  const file = path.normalize(path.join(DIST, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname)))
  if (url.host !== 'opencall' || !file.startsWith(DIST + path.sep)) return new Response('Not found', {status: 404})
  const res = await net.fetch(pathToFileURL(file).toString())
  const headers = new Headers(res.headers)
  headers.set('Content-Security-Policy', csp)
  return new Response(res.body, {status: res.status, headers})
}

const createWindow = () => {
  win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 520,
    minHeight: 420,
    backgroundColor: '#121416',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      // Keep the call running at full speed while the window is minimised or covered by a game.
      backgroundThrottling: false
    }
  })
  win.webContents.setWindowOpenHandler(() => ({action: 'deny'}))
  win.webContents.on('will-navigate', (event, url) => url !== `${ORIGIN}/` && event.preventDefault())
  win.on('closed', () => (win = null))
  win.loadURL(`${ORIGIN}/`)
}

ipcMain.handle('env', event => (fromApp(event) ? {devRelays, ownAudioExcluded, version: app.getVersion(), newVersion} : null))

ipcMain.handle('update:install', event => {
  if (fromApp(event)) updates?.install()
})

ipcMain.handle('screen:list', async event => {
  if (!fromApp(event)) return []
  // Asked for together, the whole list can come back empty when one of the kinds has nothing to show.
  const list = type => desktopCapturer.getSources({types: [type], thumbnailSize: {width: 384, height: 216}})
  sources = [...(await list('screen')), ...(await list('window'))]
  return sources
    .filter(s => s.id.startsWith('screen:') || s.name !== 'OpenCall')
    .map(s => ({id: s.id, name: s.name, screen: s.id.startsWith('screen:'), thumbnail: s.thumbnail.toDataURL()}))
})

ipcMain.handle('screen:choose', (event, choice) => {
  if (!fromApp(event)) return false
  const source = sources.find(s => s.id === choice?.id)
  pendingShare = source ? {source, audio: Boolean(choice.audio)} : null
  return Boolean(source)
})

ipcMain.handle('call:active', (event, active) => {
  if (!fromApp(event)) return
  if (active && blocker === null) blocker = powerSaveBlocker.start('prevent-display-sleep')
  if (!active && blocker !== null) {
    powerSaveBlocker.stop(blocker)
    blocker = null
  }
})

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (win?.isMinimized()) win.restore()
    win?.focus()
  })

  app.whenReady().then(() => {
    nativeTheme.themeSource = 'dark'
    Menu.setApplicationMenu(null)
    protocol.handle('app', serveApp)

    const allowed = new Set(['media', 'display-capture', 'speaker-selection', 'fullscreen', 'clipboard-sanitized-write'])
    const ses = session.defaultSession
    ses.setPermissionCheckHandler((_wc, permission, origin) => allowed.has(permission) && origin.replace(/\/$/, '') === ORIGIN)
    ses.setPermissionRequestHandler((_wc, permission, done, details) =>
      done(allowed.has(permission) && (details.requestingUrl ?? '').startsWith(`${ORIGIN}/`)))

    ses.setDisplayMediaRequestHandler((request, callback) => {
      const share = pendingShare
      pendingShare = null
      if (!share || !request.frame?.url.startsWith(`${ORIGIN}/`)) return callback({})
      callback({
        video: share.source,
        // Together with the restrictOwnAudio constraint, Electron captures everything except OpenCall itself.
        ...(share.audio && request.audioRequested ? {audio: 'loopback'} : {})
      })
    })

    createWindow()
    updates = startUpdates(version => {
      newVersion = version
      win?.webContents.send('update:ready', version)
    })
  })

  app.on('window-all-closed', () => app.quit())
}
