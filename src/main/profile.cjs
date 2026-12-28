const {app, safeStorage} = require('electron')
const {readFile, rename, writeFile} = require('node:fs/promises')
const path = require('node:path')

const file = () => path.join(app.getPath('userData'), 'profile.json')

/**
 * The profile lives in one file on this computer. Its secret key is encrypted by Windows for this user account,
 * so a copy of the file is no use on another computer.
 *
 * Returns the profile, null if there is none, or {unreadable: true}.
 */
const loadProfile = async () => {
  let text
  try {
    text = await readFile(file(), 'utf8')
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
  try {
    const {name, picture, sealed, secret} = JSON.parse(text)
    const key = sealed ? (await safeStorage.decryptStringAsync(Buffer.from(sealed, 'base64'))).result : secret
    if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('no key')
    return {name, picture, secret: key}
  } catch (err) {
    console.warn('profile', err.message)
    return {unreadable: true}
  }
}

let saving = Promise.resolve()
const saveProfile = profile => {
  const save = async () => {
    const {name, picture, secret} = profile
    if (typeof name !== 'string' || typeof picture !== 'string' || !/^[0-9a-f]{64}$/.test(secret)) throw new Error('bad profile')
    // Never write over a profile that belongs to someone else or can't be read right now.
    const old = await loadProfile()
    if (old && old.secret !== secret) await rename(file(), `${file()}.${Date.now()}.old`)
    const canSeal = await safeStorage.isAsyncEncryptionAvailable()
    const key = canSeal ? {sealed: (await safeStorage.encryptStringAsync(secret)).toString('base64')} : {secret}
    // Written next to the old file first, so a crash can't leave half a profile.
    await writeFile(`${file()}.new`, JSON.stringify({name, picture, ...key}), {mode: 0o600})
    await rename(`${file()}.new`, file())
  }
  saving = saving.catch(() => {}).then(save)
  return saving
}

module.exports = {loadProfile, saveProfile}
