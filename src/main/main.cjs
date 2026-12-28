const {app, BrowserWindow, Menu, Notification, desktopCapturer, ipcMain, nativeTheme, net, powerMonitor, powerSaveBlocker, protocol, session, shell} = require('electron')
const path = require('node:path')
const os = require('node:os')
const {pathToFileURL} = require('node:url')
const {createBackground} = require('./background.cjs')
const {loadProfile, saveProfile} = require('./profile.cjs')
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
let background = null
let quitting = false
const notices = new Map() // keeps shown notifications alive, so clicking them works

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

const showWindow = () => {
  if (!win) return createWindow()
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

const createWindow = ({hidden = false} = {}) => {
  win = new BrowserWindow({
    show: !hidden,
    width: 1180,
    height: 760,
    minWidth: 520,
    minHeight: 420,
    backgroundColor: '#131517',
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
  // Links in the chat open in the ordinary browser, never inside OpenCall.
  win.webContents.setWindowOpenHandler(({url}) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url).catch(err => console.warn('link', err.message))
    return {action: 'deny'}
  })
  win.webContents.on('will-navigate', (event, url) => url !== `${ORIGIN}/` && event.preventDefault())
  win.on('close', event => {
    if (quitting || !background.staysOpen()) return
    event.preventDefault()
    win.webContents.send('window:hidden')
    win.hide()
    background.explainOnce()
  })
  win.on('focus', () => win.flashFrame(false))
  win.on('closed', () => (win = null))
  win.loadURL(`${ORIGIN}/`)
}

ipcMain.handle('env', event => (fromApp(event) ? {devRelays, ownAudioExcluded, version: app.getVersion(), newVersion, background: background.settings()} : null))

ipcMain.handle('update:install', event => {
  if (fromApp(event)) updates?.install()
})

ipcMain.handle('profile:load', event => (fromApp(event) ? loadProfile() : null))
ipcMain.handle('profile:save', (event, profile) => {
  if (fromApp(event)) return saveProfile(profile)
})
ipcMain.handle('background:set', (event, change) => {
  if (fromApp(event)) return background.set(change)
})

/** Tells the user about a message or a call, unless they are already looking at OpenCall. */
ipcMain.handle('notify', (event, {title, body, talk, call}) => {
  if (!fromApp(event) || !win || win.isFocused()) return
  // A call brings the window forward without taking the keyboard from what the user is doing.
  if (call && !win.isVisible()) win.showInactive()
  win.flashFrame(true)
  if (!Notification.isSupported()) return
  notices.get(talk)?.close()
  const notice = new Notification({title: String(title).slice(0, 80), body: String(body).slice(0, 200), silent: Boolean(call)})
  const forget = () => notices.get(talk) === notice && notices.delete(talk)
  notice.on('click', () => {
    forget()
    showWindow()
    win.webContents.send('talk:open', talk)
  })
  notice.on('close', forget)
  notices.set(talk, notice)
  notice.show()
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
  app.setAppUserModelId('app.opencall.desktop')
  app.on('second-instance', () => app.isReady() && showWindow())
  app.on('before-quit', () => (quitting = true))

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

    background = createBackground({open: showWindow, icon: path.join(DIST, 'icon.png')})
    createWindow({hidden: process.argv.includes('--hidden') && background.staysOpen()})
    powerMonitor.on('resume', () => win?.webContents.send('computer:awake'))
    updates = startUpdates(version => {
      newVersion = version
      win?.webContents.send('update:ready', version)
    })
  })

  app.on('window-all-closed', () => app.quit())
}
