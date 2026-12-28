const {app} = require('electron')
const {createHash} = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

/** The browser derives an extension's id from the key in its manifest, so it is the same on every computer. */
const idFrom = key =>
  [...createHash('sha256').update(Buffer.from(key, 'base64')).digest('hex').slice(0, 32)].map(h => String.fromCharCode(97 + parseInt(h, 16))).join('')

/**
 * Puts the browser extension in a folder of its own. The browser reads it from there every time it starts, so it must
 * stay in place while OpenCall itself is replaced by an update.
 */
const prepareExtension = () => {
  const source = app.isPackaged ? path.join(process.resourcesPath, 'browser-udvidelse') : path.join(__dirname, '..', '..', 'extension')
  const folder = path.join(app.getPath('userData'), 'browser-udvidelse')
  const {key, version} = JSON.parse(fs.readFileSync(path.join(source, 'manifest.json'), 'utf8'))
  try {
    fs.mkdirSync(folder, {recursive: true})
    for (const name of fs.readdirSync(source)) {
      const wanted = fs.readFileSync(path.join(source, name))
      const file = path.join(folder, name)
      if (!fs.existsSync(file) || !fs.readFileSync(file).equals(wanted)) fs.writeFileSync(file, wanted)
    }
  } catch (err) {
    console.warn('extension', err.message)
  }
  return {id: idFrom(key), version, folder}
}

module.exports = {prepareExtension}
