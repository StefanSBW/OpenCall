const {app} = require('electron')
const {autoUpdater} = require('electron-updater')

const EVERY_MS = 4 * 60 * 60 * 1000

/**
 * Fetches new versions from the project's GitHub releases in the background. electron-updater checks the file
 * against the checksum in latest.yml. The update is installed when the program closes, or right away if asked.
 *
 * The status is {state, …}, where state is 'off' (not the installed program), 'checking', 'latest' ({at}),
 * 'downloading' ({version, percent}), 'ready' ({version}) or 'error'.
 */
const startUpdates = onStatus => {
  // A file that says where to look. Only for automated tests: the installed program ignores it.
  const testConfig = !app.isPackaged && process.env.OPENCALL_UPDATES
  if (!app.isPackaged && !testConfig) return {status: () => ({state: 'off'}), check: () => {}, install: () => {}}
  if (testConfig) {
    autoUpdater.forceDevUpdateConfig = true
    autoUpdater.updateConfigPath = testConfig
  }

  let status = {state: 'checking'}
  const set = next => {
    // An update that is ready stays ready, whatever a later check finds, until a newer one has arrived too.
    if (status.state === 'ready' && next.state !== 'ready') return
    status = next
    onStatus(status)
  }
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = !testConfig
  autoUpdater.logger = console
  autoUpdater.on('checking-for-update', () => set({state: 'checking'}))
  autoUpdater.on('update-not-available', () => set({state: 'latest', at: Date.now()}))
  autoUpdater.on('update-available', ({version}) => set({state: 'downloading', version, percent: 0}))
  autoUpdater.on('download-progress', ({percent}) => set({...status, state: 'downloading', percent}))
  autoUpdater.on('update-downloaded', ({version}) => set({state: 'ready', version}))
  autoUpdater.on('error', err => {
    console.warn('update', err.message)
    set({state: 'error'})
  })
  const check = () => autoUpdater.checkForUpdates().catch(() => {}) // the 'error' event has already logged it
  check()
  setInterval(check, EVERY_MS)
  return {
    status: () => status,
    check: () => {
      if (status.state === 'latest' || status.state === 'error') check()
    },
    install: () => status.state === 'ready' && autoUpdater.quitAndInstall(true, true)
  }
}

module.exports = {startUpdates}
