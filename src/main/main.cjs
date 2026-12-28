const {app, BrowserWindow, Menu, Notification, desktopCapturer, dialog, ipcMain, nativeTheme, net, powerMonitor, powerSaveBlocker, protocol, session, shell} = require('electron')
const path = require('node:path')
const os = require('node:os')
const {pathToFileURL} = require('node:url')
const backup = require('./backup.cjs')
const {createBackground} = require('./background.cjs')
const {createBridge} = require('./bridge.cjs')
const {prepareExtension} = require('./extension.cjs')
const {createFiles} = require('./files.cjs')
const {startHotkeys} = require('./hotkeys.cjs')
const {loadProfile, saveProfile} = require('./profile.cjs')
const {createShares, plainName} = require('./shares.cjs')
const {createTor} = require('./tor.cjs')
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
let background = null
const files = createFiles()
let shares = null
let quitting = false
let hotkeys = null
let extension = null
let bridge = null
let tor = null
const notices = new Map() // keeps shown notifications alive, so clicking them works

const fromApp = event => event.senderFrame?.url.startsWith(`${ORIGIN}/`)

const csp = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob: mediastream:",
  "style-src 'self'",
  // Noise removal is WebAssembly, and YouTube is shown inside a page from this computer, see bridge.cjs.
  "script-src 'self' 'wasm-unsafe-eval'",
  'frame-src http://127.0.0.1:*',
  `connect-src 'self' wss:${devRelays ? ' ws:' : ''}`,
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'"
].join('; ')

// Only pictures are ever shown inside OpenCall, and never as anything that could run code.
const PICTURES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp'])
const servePicture = async url => {
  const type = url.searchParams.get('type')
  if (!PICTURES.has(type)) return new Response('Not a picture', {status: 415})
  try {
    const headers = {'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'"}
    return new Response(await files.all(url.pathname.slice('/chat-file/'.length)), {headers})
  } catch (err) {
    console.warn('picture', err.message)
    return new Response('Not found', {status: 404})
  }
}

const serveApp = async request => {
  const url = new URL(request.url)
  if (url.host === 'opencall' && url.pathname.startsWith('/chat-file/')) return servePicture(url)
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

ipcMain.handle('env', event => (fromApp(event) ? {devRelays, ownAudioExcluded, version: app.getVersion(), update: updates.status(), background: background.settings(), hotkeys: Boolean(hotkeys), tor: tor.status()} : null))

const handle = (channel, act) => ipcMain.handle(channel, (event, ...args) => (fromApp(event) ? act(...args) : null))

handle('update:check', () => updates.check())
handle('update:install', () => void updates.install())

handle('tor:set', on => tor.set(on))

handle('profile:load', async () => {
  const profile = await loadProfile()
  if (profile?.secret) files.setSecret(profile.secret)
  return profile
})
handle('profile:save', async profile => {
  await saveProfile(profile)
  files.setSecret(profile.secret)
})

handle('hotkeys:set', shortcuts => hotkeys?.set(shortcuts))
handle('hotkeys:capture', () => hotkeys?.capture() ?? null)
handle('hotkeys:cancel', () => hotkeys?.cancel())

// Starts the first time somebody wants to watch something together.
handle('watch:start', async () => ({port: await bridge.start(), connected: bridge.connected()}))
handle('watch:browser', message => bridge.send(message))
handle('watch:folder', () => extension.folder)
handle('watch:open', url => {
  if (typeof url === 'string' && /^https:\/\//.test(url)) return shell.openExternal(url)
})

handle('files:append', (id, index, data) => files.append(id, index, data))
handle('files:read', (id, index) => files.read(id, index))
handle('files:count', id => files.count(id))
handle('files:remove', id => files.remove(id))
handle('files:list', () => files.list())
handle('files:save', async (id, name) => {
  const {canceled, filePath} = await dialog.showSaveDialog(win, {defaultPath: path.join(app.getPath('downloads'), plainName(name))})
  if (canceled || !filePath) return false
  await files.saveAs(id, filePath)
  return true
})

for (const act of ['add', 'stop', 'ready', 'read', 'begin', 'write', 'finish', 'forget', 'show']) {
  handle(`shares:${act}`, (...args) => shares[act](...args))
}

handle('shares:folder', () => shares.folder())
handle('shares:chooseFolder', async () => {
  const {canceled, filePaths} = await dialog.showOpenDialog(win, {defaultPath: shares.folder(), properties: ['openDirectory', 'createDirectory']})
  if (!canceled && filePaths[0]) await shares.setFolder(filePaths[0])
  return shares.folder()
})

handle('backup:status', () => backup.status())
handle('backup:choose', async () => {
  const {canceled, filePath} = await dialog.showSaveDialog(win, {
    defaultPath: path.join(app.getPath('documents'), 'OpenCall.ocbackup'),
    filters: [{name: 'OpenCall-sikkerhedskopi', extensions: ['ocbackup']}]
  })
  return canceled || !filePath ? null : filePath
})
handle('backup:write', (file, bytes, profile) => backup.write(file, bytes, profile))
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
  hotkeys?.setActive(active)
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

    const allowed = new Set(['media', 'display-capture', 'speaker-selection', 'fullscreen', 'clipboard-sanitized-write', 'picture-in-picture'])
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

    // Before the window, so nothing can reach a relay ahead of it.
    tor = createTor({session: ses, onStatus: status => win?.webContents.send('tor:status', status)})
    shares = createShares()
    hotkeys = startHotkeys(event => win?.webContents.send('hotkey', event))
    extension = prepareExtension()
    bridge = createBridge({
      extension,
      onMessage: message => win?.webContents.send('watch:message', message),
      onStatus: connected => win?.webContents.send('watch:status', connected)
    })
    background = createBackground({open: showWindow, icon: path.join(DIST, 'icon.png')})
    createWindow({hidden: process.argv.includes('--hidden') && background.staysOpen()})
    powerMonitor.on('resume', () => win?.webContents.send('computer:awake'))
    updates = startUpdates(status => win?.webContents.send('update:status', status))
  })

  app.on('will-quit', () => {
    hotkeys?.stop()
    tor?.stop()
  })
  app.on('window-all-closed', () => app.quit())
}
