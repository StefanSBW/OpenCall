import assert from 'node:assert/strict'
import {test} from 'node:test'
import {cleanMotion, cleanStyle, contrast, FONTS, legible} from '../src/renderer/looks.js'
import {joinFrames} from '../src/renderer/motion.js'
import {cleanLook} from '../src/renderer/people.js'
import {friends, settle} from './world.mjs'

const PICTURE = 'data:image/jpeg;base64,/9j/AAAA'
const MOTION = {id: '01234567-89ab-cdef-0123-456789abcdef', size: 5000}

test('a style from someone else holds only what we know', () => {
  assert.deepEqual(cleanStyle({font: 'hand', weight: 900, italic: true, colour: '#FF0000', colour2: '#00ff00', frame: '#123456', evil: 1}),
    {font: 'hand', weight: 700, italic: true, colour: '#ff0000', colour2: '#00ff00', frame: '#123456'})
  for (const raw of [null, 'x', [], {}, {font: 'constructor', colour: 'red', frame: 'url(x)', weight: '900', italic: 1}, {font: 'standard', weight: 600}, {colour2: '#00ff00'}]) {
    assert.equal(cleanStyle(raw), null, JSON.stringify(raw))
  }
  assert.deepEqual(cleanStyle({font: 'pixel', weight: 900}), {font: 'pixel'}, 'that font has only one weight')
  for (const font of Object.keys(FONTS)) assert.equal(cleanStyle({font})?.font, font === 'standard' ? undefined : font)
})

test('a name can always be read', () => {
  for (const colour of ['#000000', '#0000ff', '#800000', '#2a2f33', '#ffffff', '#f2b84b']) assert.ok(contrast(legible(colour), '#2a2f33') >= 4.5, colour)
  assert.equal(legible('#f2b84b'), '#f2b84b', 'a light colour is left alone')
})

test('a moving picture needs a picture, and has a limit', () => {
  assert.deepEqual(cleanLook({picture: PICTURE, motion: {...MOTION, more: 1}}).motion, MOTION)
  assert.equal(cleanLook({picture: '', motion: MOTION}).motion, null)
  assert.equal(cleanMotion({...MOTION, size: 5e6}), null)
  assert.equal(cleanMotion({...MOTION, id: '../../profile'}), null)
})

test('contacts get the whole look, and an ordinary profile looks as before to older versions', async () => {
  const {w, a, b} = await friends()
  assert.deepEqual(Object.keys(w.log.find(m => m.message.type === 'accept').message.data), ['name', 'picture', 'v'])
  await a.people.setProfile({key: a.key, name: 'Anna', picture: PICTURE, style: {font: 'hand', colour: '#ff0000'}, motion: MOTION})
  await settle()
  const {style, motion, picture} = b.people.person(a.key)
  assert.deepEqual({style, motion, picture}, {style: {font: 'hand', colour: '#ff0000'}, motion: MOTION, picture: PICTURE})
  await a.people.setProfile({key: a.key, name: 'Anna', picture: '', style: null, motion: null})
  await settle()
  assert.deepEqual([b.people.person(a.key).style, b.people.person(a.key).motion], [null, null])
})

test('pictures are joined into one animated WebP', () => {
  const webp = body => {
    const file = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8 '), Buffer.alloc(4), Buffer.from(body), Buffer.alloc(body.length % 2)])
    file.writeUInt32LE(body.length, 16)
    return new Uint8Array(file)
  }
  const file = Buffer.from(joinFrames([{bytes: webp('abc'), ms: 40}, {bytes: webp('defg'), ms: 70_000}], 192))
  assert.equal(file.readUInt32LE(4), file.length - 8)
  const seen = []
  for (let at = 12; at < file.length; ) {
    const size = file.readUInt32LE(at + 4)
    const name = file.toString('latin1', at, at + 4)
    seen.push(name === 'ANMF' ? [file.readUIntLE(at + 14, 3) + 1, file.readUIntLE(at + 20, 3), file.toString('latin1', at + 32, at + 32 + file.readUInt32LE(at + 28))] : name)
    at += 8 + size + (size % 2)
  }
  assert.deepEqual(seen, ['VP8X', 'ANIM', [192, 40, 'abc'], [192, 70_000, 'defg']])
})
