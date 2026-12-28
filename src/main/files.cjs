const {app} = require('electron')
const crypto = require('node:crypto')
const fsp = require('node:fs/promises')
const path = require('node:path')

const CHUNK = 1024 * 1024
const EXTRA = 28 // iv and tag around every chunk

const folder = () => path.join(app.getPath('userData'), 'files')
const fileFor = id => {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) throw new Error('bad file id')
  return path.join(folder(), id)
}

/**
 * Pictures from the chat, encrypted in chunks of 1 MB with a key made from the profile's secret.
 * A chunk only opens at its own place in its own file.
 */
const createFiles = () => {
  let key = null
  const label = (id, index) => Buffer.from(`${id}/${index}`)
  const bytesOf = async id => {
    const {size} = await fsp.stat(fileFor(id)).catch(() => ({size: 0}))
    return size
  }

  const append = async (id, index, data) => {
    const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
    if (!bytes.length || bytes.length > CHUNK) throw new Error('bad chunk')
    await fsp.mkdir(folder(), {recursive: true})
    const iv = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv).setAAD(label(id, index))
    const sealed = Buffer.concat([iv, cipher.update(bytes), cipher.final(), cipher.getAuthTag()])
    const handle = await fsp.open(fileFor(id), index ? 'r+' : 'w', 0o600)
    try {
      await handle.write(sealed, 0, sealed.length, index * (CHUNK + EXTRA))
    } finally {
      await handle.close()
    }
  }

  const readFrom = async (handle, id, index) => {
    const sealed = Buffer.alloc(CHUNK + EXTRA)
    const {bytesRead} = await handle.read(sealed, 0, sealed.length, index * sealed.length)
    if (bytesRead <= EXTRA) return null
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12)).setAAD(label(id, index))
    decipher.setAuthTag(sealed.subarray(bytesRead - 16, bytesRead))
    return Buffer.concat([decipher.update(sealed.subarray(12, bytesRead - 16)), decipher.final()])
  }
  const read = async (id, index) => {
    const handle = await fsp.open(fileFor(id))
    try {
      return await readFrom(handle, id, index)
    } finally {
      await handle.close()
    }
  }
  const each = async function* (id) {
    const handle = await fsp.open(fileFor(id))
    try {
      for (let i = 0, data; (data = await readFrom(handle, id, i)); i++) yield data
    } finally {
      await handle.close()
    }
  }

  return {
    setSecret: secret => (key = Buffer.from(crypto.hkdfSync('sha256', Buffer.from(secret, 'hex'), '', 'opencall files', 32))),
    append,
    read,
    /** How many whole chunks have arrived. A half-written one is fetched again. */
    count: async id => Math.floor((await bytesOf(id)) / (CHUNK + EXTRA)),
    all: async id => {
      const parts = []
      for await (const data of each(id)) parts.push(data)
      return Buffer.concat(parts)
    },
    saveAs: async (id, target) => {
      const part = `${target}.del`
      const out = await fsp.open(part, 'w')
      try {
        for await (const data of each(id)) await out.writeFile(data)
        await out.close()
        await fsp.rename(part, target)
      } catch (err) {
        await out.close().catch(() => {})
        await fsp.rm(part, {force: true})
        throw err
      }
    },
    remove: id => fsp.rm(fileFor(id), {force: true}),
    list: async () => {
      const names = await fsp.readdir(folder()).catch(() => [])
      return Promise.all(names.filter(n => /^[0-9a-f-]{36}$/.test(n)).map(async id => ({id, bytes: await bytesOf(id)})))
    }
  }
}

module.exports = {createFiles}
