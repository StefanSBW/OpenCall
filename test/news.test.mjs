import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {NEWS, newsSince} from '../src/renderer/news.js'

const {version} = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))
const versions = (seen, current) => newsSince(seen, current).map(n => n.version)

test('the version about to be released says what is new', () => {
  assert.equal(NEWS[0].version, version, 'write what is new in src/renderer/news.js')
  assert.ok(NEWS[0].items.length)
})

test('an update shows everything since the version before', () => {
  assert.deepEqual(versions('0.4.0', '0.5.0'), ['0.5.0'])
  assert.deepEqual(versions('0.3.0', '0.5.0'), ['0.5.0', '0.4.0'])
  assert.deepEqual(versions('0.4.0', '0.10.0').includes('0.5.0'), true)
})

test('nothing is shown without an update', () => {
  assert.deepEqual(versions('0.5.0', '0.5.0'), [])
  assert.deepEqual(versions('0.5.0', '0.4.0'), [])
  assert.deepEqual(versions('0.10.0', '0.10.1'), [])
})
