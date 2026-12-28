import assert from 'node:assert/strict'
import {test} from 'node:test'
import {generateSecretKey, getPublicKey} from 'nostr-tools/pure'
import {contactCode, KEPT, LIVE, parseContactCode, seal, unseal} from '../src/renderer/envelope.js'
import {People} from '../src/renderer/people.js'
import {Ringer} from '../src/renderer/ringer.js'

const settle = () => new Promise(r => setTimeout(r, 20))
const person = () => {
  const secret = generateSecretKey()
  return {secret, key: getPublicKey(secret)}
}

const memoryDb = () => {
  const stores = {contacts: new Map(), messages: new Map(), outbox: new Map(), seen: new Map()}
  return {
    all: async s => structuredClone([...stores[s].values()]),
    get: async (s, id) => structuredClone(stores[s].get(id)),
    put: async (s, v) => void stores[s].set(v.key ?? v.id, structuredClone(v)),
    delete: async (s, id) => void stores[s].delete(id),
    messages: async (c, n) => [...stores.messages.values()].filter(m => m.contact === c).sort((a, b) => a.at - b.at).slice(-n),
    deleteMessages: async c => stores.messages.forEach((m, id) => m.contact === c && stores.messages.delete(id))
  }
}

/** A pretend relay network that people can leave, and that can lose or repeat messages. */
const world = () => {
  const w = {now: 1_800_000_000_000, all: new Map(), held: [], holds: true, log: []}
  w.join = async (name, key, db = memoryDb()) => {
    const people = new People({db, profile: {name, picture: ''}, now: () => w.now})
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
const friends = async () => {
  const w = world()
  const a = await w.join('Anna', 'a'.repeat(64))
  const b = await w.join('Bo', 'b'.repeat(64))
  await a.people.add(b.key)
  await settle()
  await b.people.accept(a.key)
  await settle()
  return {w, a, b}
}
const texts = async (from, to) => (await from.people.messages(to.key, 99)).map(m => m.text ?? m.kind)

test('contact codes catch typing mistakes', () => {
  const {key} = person()
  const code = contactCode(key)
  assert.equal(parseContactCode(`  Min kode: ${code.toUpperCase()}\n`), key)
  assert.equal(parseContactCode(code.slice(0, -1) + (code.at(-1) === 'q' ? 'p' : 'q')), null)
  assert.equal(parseContactCode(code.slice(0, 40)), null)
  assert.equal(parseContactCode('hej'), null)
})

test('only the receiver can open a message, and the sender is hidden and proven', () => {
  const [a, b, c] = [person(), person(), person()]
  const event = seal(a.secret, b.key, {type: 'text', data: {text: 'hemmeligt'}}, {kind: KEPT, days: 30})
  assert.equal(unseal(b.secret, event).from, a.key)
  assert.equal(unseal(b.secret, event).message.data.text, 'hemmeligt')
  assert.equal(unseal(c.secret, event), null)
  assert.ok(!JSON.stringify(event).includes(a.key))
  assert.equal(unseal(b.secret, {...event, content: event.content.slice(0, -4) + 'AAAA'}), null)
  assert.ok(event.tags.some(t => t[0] === 'expiration'))
  assert.ok(!seal(a.secret, b.key, {type: 'here'}, {kind: LIVE}).tags.some(t => t[0] === 'expiration'))
})

test('a request, a yes, and both are contacts and online', async () => {
  const {a, b} = await friends()
  for (const [me, other] of [[a, b], [b, a]]) {
    assert.equal(me.people.contacts.get(other.key).state, 'accepted')
    assert.equal(me.people.contacts.get(other.key).name, other.name)
    assert.ok(me.people.online(other.key))
  }
})

test('strangers can ask but not write or ring, and a no is final', async () => {
  const w = world()
  const a = await w.join('Anna', 'a'.repeat(64))
  const b = await w.join('Bo', 'b'.repeat(64))
  const signals = []
  a.people.addEventListener('signal', e => signals.push(e.detail))
  await a.people.receive(b.key, {id: '1', type: 'text', data: {text: 'køb!'}, at: w.now}, true)
  await a.people.receive(b.key, {id: '2', type: 'ring', data: {call: 'x', code: 'y'}, at: w.now}, false)
  await a.people.receive(b.key, {id: '3', type: 'accept', data: {name: 'Bo'}, at: w.now}, true)
  assert.equal(a.people.contacts.size, 0)
  assert.equal(signals.length, 0)
  await b.people.add(a.key)
  await settle()
  await a.people.decline(b.key)
  await b.people.remove(a.key)
  await b.people.add(a.key)
  await settle()
  assert.equal(a.people.contacts.get(b.key).state, 'ignored')
  assert.equal(b.people.contacts.get(a.key).state, 'sent')
})

test('two who add each other at once become contacts without asking', async () => {
  const w = world()
  const a = await w.join('Anna', 'a'.repeat(64))
  const b = await w.join('Bo', 'b'.repeat(64))
  a.off()
  await b.people.add(a.key)
  await settle()
  await a.people.add(b.key)
  await a.back()
  assert.ok(a.people.accepted(b.key) && b.people.accepted(a.key))
})

test('messages reach someone who was offline, once, also if the relays forgot them', async () => {
  for (const holds of [true, false]) {
    const {w, a, b} = await friends()
    w.holds = holds
    b.off()
    await a.people.say(b.key, 'er du der?')
    await settle()
    assert.equal((await a.people.messages(b.key, 9))[0].status, 'sent')
    assert.deepEqual(await texts(b, a), [])
    w.now += 3 * 3_600_000
    await b.back()
    w.now += 10_000
    a.people.tick({fresh: true})
    await settle()
    assert.deepEqual(await texts(b, a), ['er du der?'], `holds: ${holds}`)
    assert.equal(b.people.unread, 1)
    assert.equal((await a.people.messages(b.key, 9))[0].status, 'delivered')
    // The relay delivers the same thing again after a restart.
    const again = await w.join('Bo', b.key, b.db)
    await again.back()
    assert.deepEqual(await texts(again, a), ['er du der?'])
    assert.equal(again.people.unread, 1)
  }
})

test('messages written without a connection are sent after a restart', async () => {
  const {w, a, b} = await friends()
  a.off()
  await a.people.say(b.key, 'skrevet i toget')
  await settle()
  assert.equal((await a.people.messages(b.key, 9))[0].status, 'sending')
  const again = await w.join('Anna', a.key, a.db)
  again.people.tick({fresh: true})
  await settle()
  assert.deepEqual(await texts(b, a), ['skrevet i toget'])
  assert.equal((await again.people.messages(b.key, 9))[0].status, 'delivered')
})

test('a contact cannot overwrite another message, or confirm one that was not for them', async () => {
  const {w, a, b} = await friends()
  const c = await w.join('Carl', 'c'.repeat(64))
  await c.people.add(a.key)
  await settle()
  await a.people.accept(c.key)
  await settle()
  b.off()
  await a.people.say(b.key, 'til Bo')
  await settle()
  const [{id}] = await a.people.messages(b.key, 9)
  await a.people.receive(c.key, {id, type: 'text', data: {text: 'falsk'}, at: w.now}, true)
  await a.people.receive(c.key, {id: 'z', type: 'ack', data: {id}, at: w.now}, false)
  assert.deepEqual(await texts(a, b), ['til Bo'])
  assert.equal((await a.people.messages(b.key, 9))[0].status, 'sent')
})

test('a new name reaches contacts, and an old one arriving late does not win', async () => {
  const {w, a, b} = await friends()
  w.now += 1000
  a.people.setProfile({name: 'Anna B', picture: ''})
  await settle()
  assert.equal(b.people.contacts.get(a.key).name, 'Anna B')
  await b.people.receive(a.key, {id: 'old', type: 'profile', data: {name: 'Anna'}, at: w.now - 500}, true)
  assert.equal(b.people.contacts.get(a.key).name, 'Anna B')
})

const ringers = async () => {
  const {w, a, b} = await friends()
  for (const n of [a, b]) {
    n.ringer = new Ringer({people: n.people, me: n.key, now: () => w.now})
    n.heard = []
    for (const type of ['answered', 'declined', 'unanswered', 'crossed']) n.ringer.addEventListener(type, () => n.heard.push(type))
  }
  return {w, a, b}
}
const call = {code: 'abcd', video: false}

test('ringing: answer, decline and give up', async () => {
  const {w, a, b} = await ringers()
  a.ringer.ring([b.key], call)
  await settle()
  assert.equal(b.ringer.incoming.code, 'abcd')
  b.ringer.answer(true)
  await settle()
  assert.deepEqual([a.heard, a.ringer.ringing], [['answered'], []])

  a.ringer.ring([b.key], call)
  await settle()
  b.ringer.answer(false)
  await settle()
  assert.deepEqual(a.heard, ['answered', 'declined'])
  assert.deepEqual(await texts(b, a), [])

  a.ringer.ring([b.key], call)
  for (let i = 0; i < 46; i++) {
    w.now += 1000
    a.ringer.tick()
    b.ringer.tick()
    await new Promise(r => setTimeout(r))
    if (i === 30) assert.equal(b.ringer.incoming?.code, 'abcd')
  }
  await settle()
  assert.equal(a.heard.at(-1), 'unanswered')
  assert.equal(b.ringer.incoming, null)
  assert.deepEqual(await texts(b, a), ['missed'])
})

test('ringing stops if the caller disappears', async () => {
  const {w, a, b} = await ringers()
  a.ringer.ring([b.key], call)
  await settle()
  a.off()
  w.now += 15_000
  b.ringer.tick()
  assert.equal(b.ringer.incoming, null)
})

test('a lost answer is repeated', async () => {
  const {w, a, b} = await ringers()
  a.ringer.ring([b.key], call)
  await settle()
  b.off()
  b.ringer.answer(true)
  b.on = true
  w.now += 4000
  a.ringer.tick()
  await settle()
  assert.deepEqual(a.heard, ['answered'])
})

test('two who ring each other at once end in the same call', async () => {
  const {a, b} = await ringers()
  a.ringer.ring([b.key], call)
  b.ringer.ring([a.key], call)
  await settle()
  assert.deepEqual([a.heard, b.heard], [['answered'], ['crossed']])
  assert.deepEqual([a.ringer.ringing, b.ringer.ringing, a.ringer.incoming, b.ringer.incoming], [[], [], null, null])
})
