import assert from 'node:assert/strict'
import test from 'node:test'
import {generateSecretKey, getPublicKey} from 'nostr-tools/pure'
import {WebSocketServer} from 'ws'
import {Mailbox} from '../src/renderer/mailbox.js'

/** A relay that answers as told, after a while. */
const relay = (t, ok, wait = 0) =>
  new Promise(resolve => {
    const server = new WebSocketServer({port: 0, host: '127.0.0.1'}, () => resolve({url: `ws://127.0.0.1:${server.address().port}`, took: () => took}))
    let took = false
    server.on('connection', ws => ws.on('message', raw => {
      const [type, event] = JSON.parse(raw)
      if (type === 'EVENT') setTimeout(() => {
        took = ok
        ws.send(JSON.stringify(['OK', event.id, ok, ok ? '' : 'rate-limited: slow down']))
      }, wait)
    }))
    t.after(() => {
      for (const c of server.clients) c.terminate()
      server.close()
    })
  })

const connect = async (t, relays) => {
  const secret = generateSecretKey()
  let box
  await new Promise(resolve => {
    box = new Mailbox({secret, key: getPublicKey(secret), onMessage() {}, onStatus: open => open === relays.length && resolve()})
    box.connect(relays.map(r => r.url))
  })
  t.after(() => box.close())
  return box
}
const to = getPublicKey(generateSecretKey())
const letter = {id: '1', type: 'text', data: {text: 'Hej'}, at: 1}

test('a message to be held is only sent when two relays have it', async t => {
  const relays = await Promise.all([relay(t, true), relay(t, false), relay(t, true, 200)])
  const box = await connect(t, relays)
  assert.equal(await box.send(to, letter, {days: 30}), true)
  assert.equal(relays[2].took(), true)
})

test('one is enough for a signal, or if the others refuse', async t => {
  const slow = await Promise.all([relay(t, true), relay(t, true, 400)])
  assert.equal(await (await connect(t, slow)).send(to, letter), true)
  assert.equal(slow[1].took(), false)
  const refusing = await Promise.all([relay(t, true), relay(t, false, 50)])
  assert.equal(await (await connect(t, refusing)).send(to, letter, {days: 30}), true)
})
