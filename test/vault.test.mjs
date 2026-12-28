import assert from 'node:assert/strict'
import {test} from 'node:test'
import {newRecoveryKey, openBackup, openVault, parseRecoveryKey, sealBackup} from '../src/renderer/vault.js'

test('recovery keys can be typed sloppily, but not wrongly', () => {
  const key = newRecoveryKey()
  assert.match(key, /^([a-z2-9]{4}-){5}[a-z2-9]{4}$/)
  assert.equal(parseRecoveryKey(` ${key.toUpperCase().replaceAll('-', ' ')}\n`), key)
  assert.equal(parseRecoveryKey(key.slice(0, -1)), null)
})

test('a backup opens with its key only, and damage is noticed', async () => {
  const key = newRecoveryKey()
  const content = {profile: {name: 'Åse'}, messages: [{id: '1', text: 'hej '.repeat(5000)}]}
  const bytes = await sealBackup(key, content)
  assert.ok(bytes.length < 2000)
  assert.deepEqual(await openBackup(key, bytes), content)
  await assert.rejects(openBackup(newRecoveryKey(), bytes), /wrong-key/)
  const broken = bytes.slice()
  broken[100] ^= 1
  await assert.rejects(openBackup(key, broken), /wrong-key/)
  await assert.rejects(openBackup(key, new TextEncoder().encode('x'.repeat(100))), /not-a-backup/)
})

test('a stored value can only be opened by the same profile, in the same place', async () => {
  const [a, b] = await Promise.all([1, 2].map(n => openVault(new Uint8Array(32).fill(n))))
  const locked = await a.lock({text: 'hemmeligt'}, 'messages/1')
  assert.deepEqual(await a.unlock(locked, 'messages/1'), {text: 'hemmeligt'})
  await assert.rejects(b.unlock(locked, 'messages/1'))
  await assert.rejects(a.unlock(locked, 'messages/2'))
})
