import assert from 'node:assert/strict'
import {createRequire} from 'node:module'
import {test} from 'node:test'
import {isOnlyEmoji, parseText, plainText} from '../src/renderer/format.js'
import {Gate, soften} from '../src/renderer/gate.js'
import {GroupCalls} from '../src/renderer/group-calls.js'
import {readLinkStats} from '../src/renderer/stats.js'
import {cleanDemand, splitUpload} from '../src/renderer/upload.js'
import {zoomFor} from '../src/renderer/zoom.js'
import {friends, settle} from './world.mjs'

const {createHotkeys} = createRequire(import.meta.url)('../src/main/hotkeys.cjs')

// ---------- Text ----------

test('text is split into its formatting, and strange input stays text', () => {
  assert.deepEqual(parseText('Hej **du** og *dig*'), ['Hej ', {kind: 'bold', parts: ['du']}, ' og ', {kind: 'italic', parts: ['dig']}])
  assert.deepEqual(parseText('2 * 3 * 4 og snake_case_navn og **'), ['2 * 3 * 4 og snake_case_navn og **'])
  assert.deepEqual(parseText('`**kode**`'), [{kind: 'code', text: '**kode**'}])
  assert.deepEqual(parseText('Se https://da.wikipedia.org/wiki/Film_(medie). God, ikke?'), ['Se ', {kind: 'link', text: 'https://da.wikipedia.org/wiki/Film_(medie)'}, '. God, ikke?'])
  assert.deepEqual(parseText('(https://x.dk/a_b_c)'), ['(', {kind: 'link', text: 'https://x.dk/a_b_c'}, ')'])
  assert.deepEqual(parseText('||**Han** dør||'), [{kind: 'spoiler', parts: [{kind: 'bold', parts: ['Han']}, ' dør']}])
  assert.deepEqual(parseText('```js\nconst a = 1\n```\nslut'), [{kind: 'block', text: 'const a = 1'}, 'slut'])
  assert.deepEqual(parseText('> et\n> to\ntre'), [{kind: 'quote', parts: ['et\nto']}, 'tre'])
  assert.equal(plainText('> et\nto'), 'et\nto')
  assert.equal(plainText('**Hej** ||hemmeligt|| `x` https://x.dk'), 'Hej ▇▇▇ x https://x.dk')
})

test('only names in the chat can be mentioned', () => {
  const names = ['Bo', 'Bo Hansen', 'Åse']
  assert.deepEqual(parseText('@bo hansen og @Åse, ikke @Bodil eller a@bo.dk', names), [{kind: 'mention', text: 'bo hansen'}, ' og ', {kind: 'mention', text: 'Åse'}, ', ikke @Bodil eller a@bo.dk'])
  assert.deepEqual(parseText('@Bo', []), ['@Bo'])
})

test('odd text does not take forever', () => {
  const started = performance.now()
  for (const piece of ['*a ', '||', '**', '_a', '`', '> ', '@Bo ', '~~a', 'https://x.dk ']) parseText(piece.repeat(Math.floor(4000 / piece.length)), ['Bo'])
  assert.ok(performance.now() - started < 1500, `${performance.now() - started} ms`)
})

test('only a few emojis alone are large', () => {
  for (const text of ['🎉', '👍🏽 ❤️', '👨‍👩‍👧‍👦', '🇩🇰']) assert.ok(isOnlyEmoji(text), text)
  for (const text of ['123', '🎉 ja', '', '🎉'.repeat(7)]) assert.ok(!isOnlyEmoji(text), text)
})

// ---------- Sound ----------

test('the gate lets a voice through and closes softly after it', () => {
  const gate = new Gate()
  const frame = level => new Float32Array(480).fill(level)
  assert.equal(gate.run(frame(0.0001)) > 0 && gate.open, true, 'without a threshold it is always open')
  gate.threshold = -40
  for (let i = 0; i < 60; i++) gate.run(frame(0.001))
  assert.equal(gate.open, false)
  const start = frame(0.1)
  gate.run(start)
  assert.ok(gate.open && start[479] > 0.099)
  for (let i = 0; i < 20; i++) gate.run(frame(0.001))
  assert.ok(gate.open, 'a short pause does not close it')
  let before = 1
  for (let i = 0; i < 20; i++) {
    const quiet = frame(0.001)
    gate.run(quiet)
    for (const x of quiet) {
      assert.ok(x / 0.001 <= before + 1e-6 && before - x / 0.001 < 0.01, 'no clicks')
      before = x / 0.001
    }
  }
  assert.equal(before, 0)
})

test('loud peaks are bent and never cut off', () => {
  assert.equal(soften(0.5), 0.5)
  assert.ok(Math.abs(soften(4)) <= 1 && soften(-4) < -0.99)
  assert.ok(Math.abs(soften(0.8001) - 0.8001) < 1e-4)
})

// ---------- Sending ----------

test('everyone is sent what they look at, within what the line can take', () => {
  const limits = {cam: {bitrate: 6_000_000, fps: 30}, screen: {bitrate: 20_000_000, fps: 60}}
  const full = cleanDemand(undefined)
  assert.deepEqual(full, {cam: 'full', screen: true}, 'older versions say nothing and get everything')
  const free = splitUpload([full, {cam: 'none', screen: false}, {cam: 'small', screen: true}], limits)
  assert.equal(free[0].screen.bitrate, 20_000_000)
  assert.deepEqual(free[1], {cam: {active: false}, screen: {active: false}})
  assert.equal(free[2].cam.bitrate, 1_000_000)
  const four = splitUpload([full, full, full, full], limits, 40_000_000)
  const total = four.flatMap(p => [p.cam.bitrate, p.screen.bitrate]).reduce((a, b) => a + b)
  assert.ok(total <= 40_000_100 && total > 39_000_000, `${total}`)
  assert.deepEqual(splitUpload([full], {cam: null, screen: null})[0], {cam: {active: false}, screen: {active: false}})
})

test('a shared screen can be enlarged to fill a wider one, without losing its sides', () => {
  const shared = {width: 1920, height: 1080}
  const zoom = (width, height, picture = shared) => zoomFor({width, height}, picture)
  assert.ok(Math.abs(shared.width * zoom(3440, 1440) * (1440 / 1080) - 3440) < 1, 'a 21:9 screen is filled from side to side')
  assert.equal(zoom(5120, 1440), zoom(2400, 1000), 'an even wider place does not cut into the film')
  assert.equal(zoom(2560, 1440), 1)
  assert.equal(zoom(1000, 1000), 1)
  assert.equal(zoom(3440, 1440, {width: 3440, height: 1440}), 1)
  assert.equal(zoom(3440, 1440, {width: 0, height: 0}), 1)
})

test('a bad connection is noticed, and one bad second is not', () => {
  const memory = {}
  const report = (rtt, lost, received) => new Map([['p', {type: 'candidate-pair', nominated: true, currentRoundTripTime: rtt}], ['a', {type: 'inbound-rtp', packetsLost: lost, packetsReceived: received}]])
  assert.deepEqual(readLinkStats(report(0.02, 0, 100), memory), {ping: 20, loss: 0, level: 'good'})
  assert.equal(readLinkStats(report(0.02, 5, 195), memory).level, 'good')
  let result
  for (let i = 1; i < 10; i++) result = readLinkStats(report(0.02, 5 + i * 10, 195 + i * 90), memory)
  assert.equal(result.level, 'poor')
  assert.equal(readLinkStats(report(0.2, 95, 2000), {}).level, 'fair')
})

// ---------- Shortcuts ----------

test('shortcuts: choosing, holding down and leaving Windows alone between calls', async () => {
  const on = {}
  const hook = {running: false, on: (type, act) => (on[type] = act), start: () => (hook.running = true), stop: () => (hook.running = false)}
  const heard = []
  const keys = createHotkeys({hook, keys: {Escape: 1, Ctrl: 29, M: 50, F9: 67}, onHotkey: ({name, down}) => heard.push(`${name} ${down}`)})
  const press = (type, keycode, held = {}) => on[type]({keycode, ctrlKey: false, altKey: false, shiftKey: false, ...held})

  const talk = keys.capture()
  assert.ok(hook.running)
  press('keydown', 67)
  assert.deepEqual(await talk, {key: 'k67', ctrl: false, alt: false, shift: false, label: 'F9'})
  assert.equal(hook.running, false)
  const combined = keys.capture()
  press('keydown', 29, {ctrlKey: true})
  press('keydown', 50, {ctrlKey: true})
  assert.equal((await combined).label, 'Ctrl + M')
  const alone = keys.capture()
  press('keydown', 29, {ctrlKey: true})
  press('keyup', 29)
  assert.equal((await alone).label, 'Venstre Ctrl')
  const removed = keys.capture()
  press('keydown', 1)
  assert.equal(await removed, null)
  const off = keys.capture()
  keys.cancel()
  assert.equal(await off, undefined)

  keys.set({talk: await talk, mute: await combined, deafen: null})
  assert.equal(hook.running, false, 'nothing is listened to outside calls')
  keys.setActive(true)
  press('keydown', 67, {shiftKey: true})
  press('keydown', 67, {shiftKey: true}) // Windows repeats a key that is held down
  press('keyup', 67)
  press('keydown', 50)
  press('keydown', 50, {ctrlKey: true})
  press('keydown', 67)
  keys.setActive(false)
  assert.deepEqual(heard, ['talk true', 'talk false', 'mute true', 'talk true', 'mute false', 'talk false'], 'a key that is held when the call ends is let go')
  assert.equal(hook.running, false)
})

// ---------- The call of a group ----------

test('a group’s call: seen by the others, forgotten when they vanish, and never two of them', async () => {
  const {w, a, b} = await friends()
  const calls = {a: new GroupCalls({people: a.people, now: () => w.now}), b: new GroupCalls({people: b.people, now: () => w.now})}
  const group = await a.people.createGroup('Os', [b.key])
  await settle()
  const codes = ['abcd-efgh-jkmn-pqrs', 'bbcd-efgh-jkmn-pqrs']
  let opened = 0
  calls.b.addEventListener('opened', () => opened++)
  calls.a.enter(group, codes[0])
  await settle()
  assert.deepEqual([calls.b.inside(group), calls.b.code(group), opened], [[a.key], codes[0], 1])
  assert.ok(calls.a.isMine(group) && !calls.b.isMine(group))
  w.now += 60_000
  calls.b.tick()
  assert.deepEqual(calls.b.inside(group), [], 'silence for a minute means gone')
  calls.a.tick()
  await settle()
  assert.equal(calls.b.inside(group).length, 1)
  calls.a.leave()
  await settle()
  assert.deepEqual([calls.b.inside(group), calls.b.code(group)], [[], null])

  const moves = []
  for (const side of ['a', 'b']) calls[side].addEventListener('switch', ({detail}) => moves.push([side, detail.code]))
  a.off()
  calls.b.enter(group, codes[1])
  await a.back()
  calls.a.enter(group, codes[0])
  await settle()
  calls.b.tick()
  await settle()
  assert.ok(moves.length && moves.every(([side, code]) => side === 'b' && code === codes[0]), JSON.stringify(moves))
})
