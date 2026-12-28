// Several people in one process, with a pretend relay network between them.
import {People} from '../src/renderer/people.js'

export const settle = () => new Promise(r => setTimeout(r, 20))
export const memoryDb = () => {
  const stores = Object.fromEntries(['contacts', 'groups', 'messages', 'early', 'outbox', 'seen'].map(s => [s, new Map()]))
  return {
    all: async s => structuredClone([...stores[s].values()]),
    get: async (s, id) => structuredClone(stores[s].get(id)),
    put: async (s, v) => void stores[s].set(v.key ?? v.id, structuredClone(v)),
    delete: async (s, id) => void stores[s].delete(id),
    messages: async (c, n) => [...stores.messages.values()].filter(m => m.contact === c).sort((a, b) => a.at - b.at).slice(-n),
    countSince: async (c, at) => [...stores.messages.values()].filter(m => m.contact === c && m.at >= at).length,
    deleteMessages: async c => stores.messages.forEach((m, id) => m.contact === c && stores.messages.delete(id))
  }
}

/** A pretend relay network that people can leave, and that can lose or repeat messages. */
export const world = () => {
  const w = {now: 1_800_000_000_000, all: new Map(), held: [], holds: true, log: []}
  w.join = async (name, key, db = memoryDb()) => {
    const people = new People({db, profile: {key, name, picture: ''}, now: () => w.now})
    await people.load()
    const node = {people, db, key, name, on: true}
    w.all.set(key, node)
    people.start({
      get open() { return node.on ? 1 : 0 },
      send: async (to, message, {days = 0} = {}) => {
        if (!node.on) return false
        const mail = {from: key, to, message: structuredClone(message), kept: days > 0}
        w.log.push(mail)
        const target = w.all.get(to)
        if (target?.on) target.people.receive(key, mail.message, mail.kept)
        else if (mail.kept && w.holds) w.held.push(mail)
        return true
      }
    })
    node.off = () => (node.on = false)
    node.back = async () => {
      node.on = true
      for (const m of w.held.filter(m => m.to === key)) people.receive(m.from, m.message, true)
      people.tick({fresh: true})
      await settle()
    }
    return node
  }
  return w
}
export const friends = async () => {
  const w = world()
  const a = await w.join('Anna', 'a'.repeat(64))
  const b = await w.join('Bo', 'b'.repeat(64))
  await a.people.add(b.key)
  await settle()
  await b.people.accept(a.key)
  await settle()
  return {w, a, b}
}
export const texts = async (from, to) => (await from.people.messages(to.key, 99)).map(m => m.text ?? m.kind)
