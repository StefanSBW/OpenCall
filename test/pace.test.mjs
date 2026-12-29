import assert from 'node:assert/strict'
import {test} from 'node:test'
import {RateKeeper, StepKeeper} from '../src/renderer/pace.js'
import {readVideoStats} from '../src/renderer/stats.js'

test('an estimate that moves while there is room changes nothing', () => {
  const keeper = new RateKeeper()
  for (let t = 0; t < 60; t++) keeper.next({estimate: 6e6 + (t % 6) * 5e5, sent: 5e6}, t)
  assert.equal(keeper.rate, Infinity)
})

test('the rate stays below a full line, and tries for more ever more rarely', () => {
  const keeper = new RateKeeper()
  const LINE = 12e6
  let estimate = 5e6
  let sent = 5e6
  const drops = []
  for (let t = 0; t < 600; t++) {
    estimate = sent >= LINE ? LINE * 0.85 : estimate * 1.08
    if (sent >= LINE) drops.push(t)
    const rate = keeper.next({estimate, sent}, t)
    sent = Math.min(LINE, estimate * 0.95, rate)
  }
  assert.ok(sent > LINE * 0.6, `${sent}`)
  assert.ok(drops.length < 12, `${drops}`)
  assert.ok(drops.at(-1) - drops.at(-2) > 60, `${drops}`)
})

test('a line that gets better is used', () => {
  const keeper = new RateKeeper()
  keeper.next({estimate: 5e6, sent: 6e6}, 0)
  assert.equal(keeper.rate, 4.5e6)
  for (let t = 1; t < 90; t++) keeper.next({estimate: 30e6, sent: keeper.rate}, t)
  assert.ok(keeper.rate > 25e6)
})

test('it takes a while of missing frames to go a step down, and a better line to go back up', () => {
  const keeper = new StepKeeper(3)
  let t = 0
  const run = (seconds, reading) => {
    for (let i = 0; i < seconds; i++) keeper.next(reading, t++)
    return keeper.step
  }
  const good = {wanted: 60, sent: 60, room: 3e6}
  const bad = {wanted: 60, sent: 30, room: 3e6}
  assert.equal(run(2, bad), 0)
  assert.equal(run(1, good), 0)
  assert.equal(run(3, bad), 1)
  assert.equal(run(100, good), 1)
  assert.equal(run(1, {...good, room: 9e6}), 0)
  assert.equal(run(20, {wanted: 1, sent: 0, room: 3e6}), 0, 'a still picture is not a problem')
})

test('the numbers shown are an average over some seconds', () => {
  const memory = {}
  const read = (second, bytes, frames) => readVideoStats(new Map([['v', {type: 'inbound-rtp', kind: 'video', trackIdentifier: 't', timestamp: second * 1000, bytesReceived: bytes, framesDecoded: frames, frameWidth: 1280, frameHeight: 720}]]), 't', memory)
  assert.equal(read(0, 0, 0), '')
  assert.equal(read(1, 1e6, 60), '1280×720, 60 fps, 8,0 Mbit/s')
  read(2, 1e6, 60)
  assert.equal(read(3, 3e6, 180), '1280×720, 60 fps, 8,0 Mbit/s')
  assert.equal(read(4, 4e6, 240), '1280×720, 60 fps, 8,0 Mbit/s')
})
