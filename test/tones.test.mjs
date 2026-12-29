import assert from 'node:assert/strict'
import {test} from 'node:test'
import {hertz, HOLIDAYS, soundFor, SOUNDS} from '../src/renderer/tones.js'

test('notes have the right pitch', () => {
  assert.equal(hertz('A4'), 440)
  assert.equal(Math.round(hertz('C4')), 262)
  assert.equal(hertz('D#5'), hertz('Eb5'))
  assert.throws(() => hertz('H4'))
})

test('there is something for every holiday, of every kind', () => {
  for (const [kind, sounds] of Object.entries(SOUNDS)) {
    assert.deepEqual(HOLIDAYS.filter(day => !sounds.some(s => s.holiday === day)), [], kind)
    assert.deepEqual(sounds.filter(s => s.holiday && !HOLIDAYS.includes(s.holiday)), [], kind)
  }
})

test('sounds can be told apart, and fit in their length', () => {
  for (const [kind, sounds] of Object.entries(SOUNDS)) {
    for (const what of ['id', 'name']) assert.equal(new Set(sounds.map(s => s[what])).size, sounds.length, `${kind} ${what}`)
    for (const {id, length, notes} of sounds) {
      assert.ok(!['none', 'windows'].includes(id))
      for (const n of notes) assert.ok(n.at >= 0 && n.volume > 0 && n.pitch > 20 && n.at + n.length <= length, `${kind} ${id}: ${JSON.stringify(n)}`)
    }
  }
})

test('a sound that is gone gives the first one', () => {
  assert.equal(soundFor('incoming', 'harp').id, 'harp')
  assert.equal(soundFor('message', 'gone').id, SOUNDS.message[0].id)
})
