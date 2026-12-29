import assert from 'node:assert/strict'
import {test} from 'node:test'

const stopped = []
globalThis.window = {
  desktop: {
    files: {list: async () => []},
    shares: {
      add: async (_id, file) => ({name: file.name, size: 10}),
      stop: async id => void stopped.push(id),
      forget: async () => {}
    }
  }
}
const {Files} = await import('../src/renderer/files.js')

const setup = async (saved = []) => {
  stopped.length = 0
  const store = new Map(saved.map(f => [f.id, f]))
  const people = Object.assign(new EventTarget(), {contacts: new Map(), groups: new Map(), offer: () => {}, withdraw: () => {}, accepted: () => true, online: () => false})
  const db = {all: async () => [...store.values()], put: async (_s, f) => void store.set(f.id, f), delete: async (_s, id) => void store.delete(id)}
  const files = new Files({people, db, inCall: () => false, days: () => 30})
  await files.load()
  return {files, store}
}
const shared = async (...to) => {
  const {files, store} = await setup()
  await files.share({name: 'film.mkv'}, to)
  const [{id}] = files.list('share', true)
  return {files, store, id}
}

test('a file is shared until everyone it was offered to has it', async () => {
  const {files, store, id} = await shared('bo', 'cy')
  await files.delivered('bo', id)
  await files.delivered('bo', id)
  await files.delivered('someone else', id)
  assert.deepEqual(stopped, [])
  await files.delivered('cy', id)
  assert.deepEqual(stopped, [id])
  assert.equal(store.get(id).state, 'done')
})

test('someone who is no longer a contact is not waited for', async () => {
  const {files, id} = await shared('bo', 'cy')
  await files.delivered('bo', id)
  await files.dropContact('cy')
  assert.deepEqual(stopped, [id])
  assert.equal(files.all.get(id).state, 'done')
})

test('files that everyone got before the update are stopped too', async () => {
  const share = {type: 'share', mine: true, name: 'x', size: 1, at: 1}
  const {files} = await setup([
    {...share, id: 'old', to: ['bo'], got: ['bo']},
    {...share, id: 'waiting', to: ['bo', 'cy'], got: ['bo']}
  ])
  assert.deepEqual(stopped, ['old'])
  assert.equal(files.all.get('waiting').state, undefined)
})
