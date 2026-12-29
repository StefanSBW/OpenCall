import assert from 'node:assert/strict'
import {test} from 'node:test'
import {applyChange, cleanChange, reactionsOf} from '../src/renderer/changes.js'
import {cleanGroup, lookOfGroup, membersOf, mergeGroups, newGroup, setGroupLook, setGroupName, setMember} from '../src/renderer/groups.js'
import {friends, settle, texts, world} from './world.mjs'

const [A, B, C, D] = 'abcd'.split('').map(c => c.repeat(64))
const p = (key, name) => ({key, name})

/** Anna knows Bo and Carl, who don't know each other. All three are in a group. */
const club = async () => {
  const {w, a, b} = await friends()
  const c = await w.join('Carl', C)
  await a.people.add(c.key)
  await settle()
  await c.people.accept(a.key)
  await settle()
  const key = await a.people.createGroup('Filmklub', [b.key, c.key])
  await settle()
  return {w, a, b, c, key}
}
const read = async (n, key) => (await n.people.messages(key, 99)).filter(m => m.kind !== 'note').map(m => m.text ?? m.kind)

test('a group ends the same whatever order changes arrive in', () => {
  const start = newGroup('Film', p(A, 'Anna'), [p(B, 'Bo'), p(C, 'Carl')])
  const changes = [
    setGroupName(start, 'Serier', B),
    setGroupName(start, 'Spil', C),
    setMember(start, p(D, 'Dina'), true, A),
    setMember(setMember(start, p(C, 'Carl'), false, C), p(C, 'Carl'), true, A)
  ]
  const forward = changes.reduce(mergeGroups, start)
  const back = [...changes].reverse().reduce(mergeGroups, start)
  assert.deepEqual(membersOf(forward), [A, B, C, D])
  assert.deepEqual({...forward.name}, {...back.name})
  assert.deepEqual(forward.members, back.members)
  assert.deepEqual(mergeGroups(forward, start), forward)
  assert.deepEqual(cleanGroup(JSON.parse(JSON.stringify(forward))), forward)
  assert.equal(cleanGroup({key: 'g:x', name: {v: 'x', c: 1, by: A}, members: {}}), null)
})

test('changes to a message can come in any order', () => {
  const message = {id: '1', contact: B, kind: 'text', text: 'hej', mine: false, at: 1}
  const change = (act, by, data, at) => cleanChange(act, by, data, at, 100)
  const all = [change('edit', B, {text: 'hej igen'}, 5), change('edit', B, {text: 'hej hej'}, 3), change('react', A, {list: ['👍', '👍', '<b>']}, 4), change('react', A, {list: []}, 2)]
  const forward = all.reduce(applyChange, message)
  assert.equal(forward.text, 'hej igen')
  assert.deepEqual(reactionsOf(forward), [['👍', [A]]])
  assert.deepEqual([...all].reverse().reduce(applyChange, message), forward)
  const gone = [change('delete', B, {}, 1), ...all].reduce(applyChange, forward)
  assert.equal(gone.kind, 'deleted')
  assert.equal(gone.text, undefined)
})

test('a group reaches everyone, also members who are not each other’s contacts', async () => {
  const {a, b, c, key} = await club()
  assert.equal(b.people.groups.get(key).name.v, 'Filmklub')
  await b.people.say(key, 'hej alle')
  await settle()
  await c.people.say(key, 'hej Bo')
  await settle()
  for (const n of [a, b, c]) assert.deepEqual(await read(n, key), ['hej alle', 'hej Bo'], n.name)
  assert.equal(c.people.person(B).name, 'Bo')
  assert.ok(c.people.online(B) && b.people.online(C))
  const [first] = (await b.people.messages(key, 99)).filter(m => m.kind === 'text')
  assert.equal(first.status, 'delivered')
  assert.deepEqual(first.got.sort(), [A, C])
  assert.equal(a.people.unread, 2)
  // Only the group is shared. Bo and Carl still can't write to each other directly.
  await c.people.receive(B, {id: 'x', type: 'text', data: {text: 'privat'}, at: 1}, true)
  assert.deepEqual(await texts(c, b), [])
})

test('a member who was away gets everything, and the group itself with it', async () => {
  const {w, a, b, c, key} = await club()
  c.off()
  await a.people.customizeGroup(key, {name: 'Seriehulen'})
  await b.people.say(key, 'mens du var væk')
  await settle()
  const [m] = (await b.people.messages(key, 99)).filter(m => m.kind === 'text')
  assert.equal(m.status, 'sent')
  w.held.reverse() // relays hand out the newest first
  await c.back()
  assert.equal(c.people.groups.get(key).name.v, 'Seriehulen')
  assert.deepEqual(await read(c, key), ['mens du var væk'])
})

test('leaving, being removed and coming back', async () => {
  const {a, b, c, key} = await club()
  await b.people.leaveGroup(key)
  await settle()
  assert.deepEqual(a.people.others(key), [C])
  assert.equal(b.people.canOpen(key), false)
  await a.people.say(key, 'uden Bo')
  await settle()
  assert.deepEqual(await read(b, key), [])
  await a.people.addToGroup(key, [B])
  await settle()
  await a.people.say(key, 'med Bo')
  await settle()
  assert.deepEqual(await read(b, key), ['med Bo'])

  await a.people.removeFromGroup(key, C)
  await settle()
  assert.equal(c.people.canWrite(key), false)
  assert.equal(c.people.canOpen(key), true)
  // Carl can't put himself back.
  const own = c.people.groups.get(key)
  await a.people.receive(C, {id: 'y', type: 'group', data: {g: setMember(own, p(C, 'Carl'), true, C), act: 'say', id: crypto.randomUUID(), text: 'hæ'}, at: 1}, true)
  assert.equal(a.people.others(key).includes(C), false)
  assert.ok(!(await read(a, key)).includes('hæ'))
})

test('strangers can neither make up a group nor get into one', async () => {
  const {a, w, key} = await club()
  const d = await w.join('Dina', D)
  await a.people.receive(D, {id: '1', type: 'group', data: {g: newGroup('Spam', p(D, 'Dina'), [p(A, 'Anna')])}, at: w.now}, true)
  assert.equal(a.people.groups.size, 1)
  await a.people.receive(D, {id: '2', type: 'group', data: {g: setMember(a.people.groups.get(key), p(D, 'Dina'), true, D), act: 'say', id: crypto.randomUUID(), text: 'hej'}, at: w.now}, true)
  assert.deepEqual(await read(a, key), [])
  assert.ok(d)
})

test('replies, edits, reactions and deletions, in a chat and in a group', async () => {
  const {a, b, c, key} = await club()
  for (const [talk, theirs, others] of [[B, A, [b]], [key, key, [b, c]]]) {
    const mine = async (n, k) => (await n.people.messages(k, 99)).filter(m => m.kind !== 'note')
    await a.people.say(talk, 'skal vi se film?')
    await settle()
    const [question] = await mine(b, theirs)
    await b.people.say(theirs, 'ja!', {reply: question})
    await b.people.react(question, '🎬')
    await settle()
    const [q, answer] = await mine(a, talk)
    assert.equal(answer.reply.text, 'skal vi se film?')
    assert.equal(a.people.localId(answer.reply), q.id)
    assert.deepEqual(reactionsOf(q), [['🎬', [B]]])
    await a.people.edit(q, 'skal vi se serier?')
    await a.people.edit(answer, 'falsk')
    await settle()
    for (const n of others) assert.equal((await mine(n, n === b ? theirs : key))[0].text, 'skal vi se serier?')
    // Nobody can change or delete what someone else has written.
    await a.people.receive(B, {id: `bad-${talk.slice(0, 5)}`, type: 'delete', data: {id: q.id}, at: Date.now()}, true)
    assert.equal((await mine(a, talk))[0].kind, 'text')
    await a.people.retract((await mine(a, talk))[0])
    await settle()
    for (const n of others) assert.equal((await mine(n, n === b ? theirs : key))[0].kind, 'deleted')
    assert.equal((await mine(b, theirs))[1].text, 'ja!')
    if (talk === key) assert.equal(c.people.groups.get(key).last.text, 'ja!')
  }
})

test('an edit and a deletion that arrive before their message still count', async () => {
  const {w, a, b} = await friends()
  b.off()
  await a.people.say(b.key, 'første udkast')
  await a.people.say(b.key, 'fortryder')
  await settle()
  const [one, two] = await a.people.messages(b.key, 9)
  await a.people.edit(one, 'færdig')
  await a.people.retract(two)
  await settle()
  w.held.reverse()
  await b.back()
  const got = await b.people.messages(a.key, 9)
  assert.deepEqual(got.map(m => m.text ?? m.kind).sort(), ['deleted', 'færdig'])
})

test('muting, being busy and searching', async () => {
  const {a, b, c, key} = await club()
  await b.people.mute(key, true)
  await a.people.say(key, 'Popcorn og æblecider')
  await settle()
  assert.equal(b.people.unread, 0)
  assert.equal(b.people.groups.get(key).unread, 1)
  a.people.setBusy(true)
  await settle()
  assert.ok(b.people.busy(A) && c.people.busy(A))
  assert.equal((await b.people.search('ÆBLE pop')).length, 1)
  assert.equal((await b.people.search('pop', A)).length, 0)
})

test('someone with an older OpenCall is recognised', async () => {
  const {w, a, b} = await friends()
  assert.ok(a.people.modern(B))
  await a.people.receive(C, {id: '1', type: 'request', data: {name: 'Carl', picture: ''}, at: w.now}, true)
  await a.people.accept(C)
  assert.equal(a.people.modern(C), false)
  assert.ok(b)
})

const PICTURE = 'data:image/jpeg;base64,/9j/AAAA'
const OTHER = 'data:image/jpeg;base64,/9j/BBBB'
const MOTION = {id: '01234567-89ab-cdef-0123-456789abcdef', size: 5000}
const notes = async (n, key) => (await n.people.messages(key, 99)).filter(m => m.kind === 'note').map(m => m.what)

test('a look ends the same whatever order it arrives in, and only holds what we know', () => {
  const start = newGroup('Film', p(A, 'Anna'), [p(B, 'Bo')])
  assert.equal(setGroupLook(start, {about: '', colour: ''}, A), start, 'nothing is chosen')
  const changes = [
    setGroupLook(start, {colour: '#FF0000', about: ' Hver  fredag '}, A),
    setGroupLook(start, {colour: '#00ff00', emoji: '🎬'}, B),
    setGroupLook(start, {style: {font: 'hand', frame: '#123456', evil: 1}}, B)
  ]
  const forward = changes.reduce(mergeGroups, start)
  assert.deepEqual([...changes].reverse().reduce(mergeGroups, start).look, forward.look)
  const {colour, ...rest} = lookOfGroup(forward)
  assert.ok(['#ff0000', '#00ff00'].includes(colour))
  assert.deepEqual(rest, {face: null, style: {font: 'hand', frame: '#123456'}, about: 'Hver fredag', emoji: '🎬'})
  assert.deepEqual(cleanGroup(JSON.parse(JSON.stringify(forward))), forward)
  // Someone with an older version sends the group without its look.
  assert.deepEqual(mergeGroups(forward, start).look, forward.look)
  const bad = part => cleanGroup({...start, look: {[part]: {v: {id: 'x', font: 'x'}, c: 1, by: A}, evil: {v: 1, c: 1, by: A}}})
  for (const part of ['face', 'style', 'colour', 'emoji']) assert.deepEqual(lookOfGroup(bad(part)), lookOfGroup(start), part)
  assert.equal(cleanGroup({...start, look: {colour: {v: '#ffffff', c: 1e13, by: A}}}).look, undefined)
})

test('everyone in a group sees how it looks, and can change it', async () => {
  const {a, b, c, key} = await club()
  await a.people.customizeGroup(key, {name: 'Filmklub', picture: PICTURE, motion: MOTION, about: 'Hver fredag', colour: '#ff0000'})
  await settle()
  await c.people.customizeGroup(key, {colour: '#00ff00', emoji: '🎬'})
  await settle()
  for (const n of [a, b, c]) {
    assert.deepEqual(n.people.groupLook(key), {picture: PICTURE, motion: MOTION, about: 'Hver fredag', colour: '#00ff00', emoji: '🎬', style: null}, n.name)
    assert.deepEqual((await notes(n, key)).slice(1), ['pictured', 'described', 'styled', 'styled'], n.name)
  }
  await b.people.customizeGroup(key, {picture: ''})
  await settle()
  assert.deepEqual([a.people.groupLook(key).picture, a.people.groupLook(key).motion], ['', null])
  assert.equal((await notes(a, key)).at(-1), 'unpictured')
})

test('the picture only goes along when it is new, and whoever lacks it can get it from any member', async () => {
  const {w, a, b, c, key} = await club()
  await a.people.customizeGroup(key, {picture: PICTURE})
  await settle()
  w.log.length = 0
  await b.people.say(key, 'flot')
  await settle()
  assert.ok(!JSON.stringify(w.log).includes(PICTURE))
  // Dina comes later, while Anna, who chose it, is away.
  const d = await w.join('Dina', D)
  await b.people.add(D)
  await settle()
  await d.people.accept(B)
  await settle()
  a.off()
  await b.people.addToGroup(key, [D])
  await settle()
  assert.equal(d.people.groupLook(key).picture, PICTURE)
  // A picture other than the one that was chosen is not taken.
  await d.people.receive(C, {id: 'z', type: 'group', data: {g: c.people.groups.get(key), act: 'picture', picture: OTHER}, at: w.now}, true)
  assert.equal(d.people.groupLook(key).picture, PICTURE)
})
