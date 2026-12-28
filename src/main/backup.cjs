const {app} = require('electron')
const fsp = require('node:fs/promises')
const path = require('node:path')

/** Remembers where the user keeps the backup, so it can be kept up to date there. */
const settingsFile = () => path.join(app.getPath('userData'), 'backup.json')

const status = async () => {
  try {
    const {file, at, profile} = JSON.parse(await fsp.readFile(settingsFile(), 'utf8'))
    return {file, at, profile}
  } catch {
    return null
  }
}

/** Replaces the backup only when the new one is completely written. */
const write = async (file, bytes, profile) => {
  await fsp.writeFile(`${file}.ny`, bytes)
  await fsp.rename(`${file}.ny`, file)
  const saved = {file, at: Date.now(), profile}
  await fsp.writeFile(settingsFile(), JSON.stringify(saved))
  return saved
}

module.exports = {status, write}
