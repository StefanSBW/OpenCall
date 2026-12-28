const done = request =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

/** Contacts and messages on this computer. Every profile has its own database. */
export const openDb = async key => {
  const request = indexedDB.open(`opencall-${key.slice(0, 32)}`, 1)
  request.onupgradeneeded = () => {
    const db = request.result
    db.createObjectStore('contacts', {keyPath: 'key'})
    db.createObjectStore('messages', {keyPath: 'id'}).createIndex('talk', ['contact', 'at'])
    db.createObjectStore('outbox', {keyPath: 'id'})
    db.createObjectStore('seen', {keyPath: 'id'})
  }
  const db = await done(request)
  const store = (name, mode) => db.transaction(name, mode).objectStore(name)
  const talk = key => IDBKeyRange.bound([key, 0], [key, Infinity])

  return {
    all: name => done(store(name).getAll()),
    get: (name, id) => done(store(name).get(id)),
    put: (name, value) => done(store(name, 'readwrite').put(value)),
    delete: (name, id) => done(store(name, 'readwrite').delete(id)),
    /** The newest messages with one contact, oldest first. */
    messages: (contact, limit) =>
      new Promise((resolve, reject) => {
        const found = []
        const cursor = store('messages').index('talk').openCursor(talk(contact), 'prev')
        cursor.onerror = () => reject(cursor.error)
        cursor.onsuccess = () => {
          if (!cursor.result || found.length === limit) return resolve(found.reverse())
          found.push(cursor.result.value)
          cursor.result.continue()
        }
      }),
    deleteMessages: contact =>
      new Promise((resolve, reject) => {
        const cursor = store('messages', 'readwrite').index('talk').openCursor(talk(contact))
        cursor.onerror = () => reject(cursor.error)
        cursor.onsuccess = () => {
          if (!cursor.result) return resolve()
          cursor.result.delete()
          cursor.result.continue()
        }
      })
  }
}
