import {openVault} from './vault.js'

const IN_BACKUP = ['contacts', 'groups', 'messages', 'early', 'outbox', 'seen']

const done = request =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
const finished = tx =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = tx.onerror = () => reject(tx.error)
  })

/**
 * Contacts, messages and files on this computer. Every profile has its own database.
 *
 * Everything is encrypted except what is needed to look things up: ids, contact keys and times.
 */
export const openDb = async (key, secret) => {
  const vault = await openVault(secret)
  const name = `opencall-safe-${key.slice(0, 32)}`
  const request = indexedDB.open(name, 2)
  request.onupgradeneeded = ({oldVersion}) => {
    const db = request.result
    // Version 2, OpenCall 0.6.0. What version 1 holds is left as it is.
    db.createObjectStore('groups', {keyPath: 'key'})
    db.createObjectStore('early', {keyPath: 'id'})
    if (oldVersion) return
    for (const store of ['outbox', 'seen', 'files', 'about']) db.createObjectStore(store, {keyPath: 'id'})
    db.createObjectStore('contacts', {keyPath: 'key'})
    db.createObjectStore('messages', {keyPath: 'id'}).createIndex('talk', ['contact', 'at'])
  }
  const db = await done(request)
  const read = name => db.transaction(name).objectStore(name)
  const talk = contact => IDBKeyRange.bound([contact, 0], [contact, Infinity])

  const label = (store, value) => `${store}/${value.key ?? value.id}`
  const lock = async (store, value) => {
    if (store === 'seen') return {...value} // only an id and a time
    const plain = store === 'contacts' || store === 'groups' ? {key: value.key} : store === 'messages' ? {id: value.id, contact: value.contact, at: value.at} : {id: value.id}
    return {...plain, ...(await vault.lock(value, label(store, value)))}
  }
  const unlock = (store, row) => (store === 'seen' || !row ? row : vault.unlock(row, label(store, row)))

  // One thing at a time, because encrypting takes a moment and could otherwise let an older value win.
  let work = Promise.resolve()
  const next = step => (work = work.catch(() => {}).then(step))

  const putAll = async (store, values) => {
    const rows = await Promise.all(values.map(v => lock(store, v)))
    const tx = db.transaction(store, 'readwrite')
    for (const row of rows) tx.objectStore(store).put(row)
    await finished(tx)
  }
  const remove = async (store, id) => {
    const tx = db.transaction(store, 'readwrite')
    tx.objectStore(store).delete(id)
    await finished(tx)
  }
  const api = {
    all: store => next(async () => Promise.all((await done(read(store).getAll())).map(row => unlock(store, row)))),
    get: (store, id) => next(async () => unlock(store, await done(read(store).get(id)))),
    put: (store, value) => {
      const copy = structuredClone(value)
      return next(() => putAll(store, [copy]))
    },
    delete: (store, id) => next(() => remove(store, id)),
    /** The newest messages with one contact, oldest first. */
    messages: (contact, limit) =>
      next(async () => {
        const rows = await new Promise((resolve, reject) => {
          const found = []
          const cursor = read('messages').index('talk').openCursor(talk(contact), 'prev')
          cursor.onerror = () => reject(cursor.error)
          cursor.onsuccess = () => {
            if (!cursor.result || found.length === limit) return resolve(found.reverse())
            found.push(cursor.result.value)
            cursor.result.continue()
          }
        })
        return Promise.all(rows.map(row => unlock('messages', row)))
      }),
    /** How many messages there are with one contact from a certain time on. */
    countSince: (contact, at) => next(() => done(read('messages').index('talk').count(IDBKeyRange.bound([contact, at], [contact, Infinity])))),
    deleteMessages: contact =>
      next(async () => {
        const ids = await done(read('messages').index('talk').getAllKeys(talk(contact)))
        const tx = db.transaction('messages', 'readwrite')
        for (const id of ids) tx.objectStore('messages').delete(id)
        await finished(tx)
      }),
    /** Everything a backup holds. Pictures and shared files are not in it. */
    export: async () => Object.fromEntries(await Promise.all(IN_BACKUP.map(async s => [s, await api.all(s)]))),
    import: async content => {
      for (const store of IN_BACKUP) if (content[store]?.length) await next(() => putAll(store, content[store]))
    },
    close: () => next(() => db.close())
  }
  await moveOld(key, db, api)
  return api
}

/**
 * Until version 0.3.0, conversations were kept in the clear. Moves them here, and deletes the old copy only
 * when everything is safely in place. If the program closes halfway, it simply starts over next time.
 */
const moveOld = async (key, db, api) => {
  const name = `opencall-${key.slice(0, 32)}`
  if (!(await indexedDB.databases()).some(d => d.name === name)) return
  const moved = await done(db.transaction('about').objectStore('about').get('moved'))
  if (!moved) {
    const old = await done(indexedDB.open(name))
    const content = {}
    for (const store of old.objectStoreNames) content[store] = await done(old.transaction(store).objectStore(store).getAll())
    old.close()
    await api.import(content)
    const tx = db.transaction('about', 'readwrite')
    tx.objectStore('about').put({id: 'moved', at: Date.now()})
    await finished(tx)
  }
  await done(indexedDB.deleteDatabase(name))
}
