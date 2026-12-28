const {app} = require('electron')
const {autoUpdater} = require('electron-updater')

const EVERY_MS = 4 * 60 * 60 * 1000

/**
 * Fetches new versions from the project's GitHub releases in the background. electron-updater checks the file
 * against the checksum in latest.yml. The update is installed when the program closes, or right away if asked.
 */
const startUpdates = onReady => {
  if (!app.isPackaged) return {install: () => {}}
  let ready = false
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.logger = console
  autoUpdater.on('error', err => console.warn('update', err.message))
  autoUpdater.on('update-downloaded', ({version}) => {
    ready = true
    onReady(version)
  })
  const check = () => autoUpdater.checkForUpdates().catch(() => {}) // the 'error' event has already logged it
  check()
  setInterval(check, EVERY_MS)
  return {install: () => ready && autoUpdater.quitAndInstall(true, true)}
}

module.exports = {startUpdates}
