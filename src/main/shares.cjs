const {app, shell} = require('electron')
const fs = require('node:fs')
const fsp = require('node:fs/promises')
const path = require('node:path')

const CHUNK = 1024 * 1024
const isId = id => typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id)

/** A plain file name. It comes from another person, so nothing in it may choose a folder. */
const plainName = name =>
  path.basename(String(name).replace(/[\\/:*?"<>|\u0000-\u001f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '_')).replace(/^[. ]+|[. ]+$/g, '').slice(-120) || 'fil'

/**
 * Files that are offered from where they already are on this computer, and files being downloaded from others.
 * The page only ever knows ids. Which file an id means is remembered here.
 */
const createShares = () => {
  const settings = path.join(app.getPath('userData'), 'shares.json')
  const known = {mine: {}, theirs: {}, folder: null}
  try {
    Object.assign(known, JSON.parse(fs.readFileSync(settings, 'utf8')))
  } catch {}
  let saving = Promise.resolve()
  const save = () => (saving = saving.catch(() => {}).then(async () => {
    await fsp.writeFile(`${settings}.ny`, JSON.stringify(known))
    await fsp.rename(`${settings}.ny`, settings)
  }))

  /** A file that has been changed since it was offered isn't the one that was offered. */
  const unchanged = async mine => {
    const info = await fsp.stat(mine.file).catch(() => null)
    return Boolean(info?.isFile() && info.size === mine.size && info.mtimeMs === mine.changed)
  }

  const folderNow = () => known.folder ?? app.getPath('downloads')

  const freeName = async name => {
    let folder = folderNow()
    try {
      await fsp.mkdir(folder, {recursive: true})
    } catch (err) {
      // The chosen folder may be on a drive that isn't there right now.
      console.warn('download folder', err.message)
      folder = app.getPath('downloads')
      await fsp.mkdir(folder, {recursive: true})
    }
    const {name: base, ext} = path.parse(plainName(name))
    const taken = new Set(Object.values(known.theirs).map(t => t.file))
    for (let n = 1; ; n++) {
      const file = path.join(folder, n === 1 ? `${base}${ext}` : `${base} (${n})${ext}`)
      if (!taken.has(file) && !fs.existsSync(file) && !fs.existsSync(`${file}.del`)) return file
    }
  }

  return {
    /** Where new downloads are put. One that has begun stays where it is. */
    folder: folderNow,
    setFolder: async folder => {
      known.folder = folder
      await save()
    },

    /** Offers a file the user has picked. Returns {name, size}, or null if it isn't an ordinary file. */
    add: async (id, file) => {
      const info = isId(id) && file ? await fsp.stat(file).catch(() => null) : null
      if (!info?.isFile() || !info.size) return null
      known.mine[id] = {file, size: info.size, changed: info.mtimeMs}
      await save()
      return {name: path.basename(file), size: info.size}
    },
    stop: async id => {
      delete known.mine[id]
      await save()
    },
    ready: async id => Object.hasOwn(known.mine, id) && unchanged(known.mine[id]),
    read: async (id, index) => {
      const mine = Object.hasOwn(known.mine, id) ? known.mine[id] : null
      if (!mine || !(await unchanged(mine))) throw new Error('file has changed')
      const handle = await fsp.open(mine.file)
      try {
        const data = Buffer.alloc(Math.min(CHUNK, mine.size - index * CHUNK))
        const {bytesRead} = await handle.read(data, 0, data.length, index * CHUNK)
        if (bytesRead !== data.length) throw new Error('file has changed')
        return data
      } finally {
        await handle.close()
      }
    },

    /** Prepares a download and returns how many whole chunks we already have. */
    begin: async (id, name) => {
      if (!isId(id)) throw new Error('bad id')
      if (!Object.hasOwn(known.theirs, id)) {
        known.theirs[id] = {file: await freeName(name)}
        await save()
      }
      const {size} = await fsp.stat(`${known.theirs[id].file}.del`).catch(() => ({size: 0}))
      return Math.floor(size / CHUNK)
    },
    write: async (id, index, data) => {
      const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength)
      const handle = await fsp.open(`${known.theirs[id].file}.del`, index ? 'r+' : 'w')
      try {
        await handle.write(bytes, 0, bytes.length, index * CHUNK)
      } finally {
        await handle.close()
      }
    },
    finish: async (id, size) => {
      const {file} = known.theirs[id]
      if ((await fsp.stat(`${file}.del`)).size !== size) throw new Error('wrong size')
      await fsp.rename(`${file}.del`, file)
      // Makes Windows treat it like any other download, so it warns before running a program.
      if (process.platform === 'win32') await fsp.writeFile(`${file}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => {})
      known.theirs[id].done = true
      await save()
    },
    /** Forgets a download. A finished file stays where it is; half a file is deleted. */
    forget: async id => {
      const theirs = Object.hasOwn(known.theirs, id) ? known.theirs[id] : null
      if (!theirs) return
      if (!theirs.done) await fsp.rm(`${theirs.file}.del`, {force: true})
      delete known.theirs[id]
      await save()
    },
    show: async id => {
      const theirs = Object.hasOwn(known.theirs, id) ? known.theirs[id] : null
      if (!theirs?.done || !fs.existsSync(theirs.file)) return false
      shell.showItemInFolder(theirs.file)
      return true
    }
  }
}

module.exports = {createShares, plainName}
