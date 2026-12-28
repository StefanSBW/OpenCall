const {app, Menu, Notification, Tray, nativeImage} = require('electron')
const fs = require('node:fs')
const path = require('node:path')

// Linux desktops don't all show tray icons, and a hidden window with no icon could never be opened again.
const SUPPORTED = process.platform === 'win32'

/** Keeps OpenCall running by the clock when the window is closed, so calls and messages still arrive. */
const createBackground = ({open, icon}) => {
  const file = path.join(app.getPath('userData'), 'background.json')
  const saved = {stay: true, explained: false}
  try {
    Object.assign(saved, JSON.parse(fs.readFileSync(file, 'utf8')))
  } catch {}
  const save = change => {
    Object.assign(saved, change)
    fs.writeFileSync(file, JSON.stringify(saved))
  }
  let tray = null

  const update = () => {
    if (!SUPPORTED || !saved.stay) {
      tray?.destroy()
      tray = null
    } else if (!tray) {
      tray = new Tray(nativeImage.createFromPath(icon).resize({width: 32, height: 32, quality: 'best'}))
      tray.setToolTip('OpenCall')
      tray.setContextMenu(Menu.buildFromTemplate([
        {label: 'Åbn OpenCall', click: open},
        {type: 'separator'},
        {label: 'Afslut', click: () => app.quit()}
      ]))
      tray.on('click', open)
    }
  }
  update()

  const startsWithWindows = () => app.getLoginItemSettings({args: ['--hidden']}).openAtLogin

  return {
    staysOpen: () => Boolean(tray),
    settings: () => ({supported: SUPPORTED, stay: saved.stay, start: SUPPORTED && app.isPackaged && startsWithWindows()}),
    set: ({stay, start}) => {
      if (typeof stay === 'boolean') save({stay})
      if (typeof start === 'boolean' && SUPPORTED && app.isPackaged) app.setLoginItemSettings({openAtLogin: start, args: ['--hidden']})
      update()
    },
    explainOnce: () => {
      if (saved.explained) return
      save({explained: true})
      new Notification({title: 'OpenCall kører stadig', body: 'Så kan dine kontakter ringe til dig. Luk helt ved at højreklikke på ikonet ved uret.'}).show()
    }
  }
}

module.exports = {createBackground}
