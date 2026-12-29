// The user's own collection of GIFs, between two real copies of OpenCall and a local relay.
import assert from 'node:assert/strict'
import {readdir, readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {shot, until, withApps} from './apps.mjs'
import {addEachOther, testGif} from './helpers.mjs'

const row = (p, name) => p.page.locator('button.contact', {hasText: name})
const tiles = p => p.page.locator('#gif-list .gif')
const gif = (name, frames) => ({name, mimeType: 'image/gif', buffer: testGif(frames)})
const loaded = (p, where) => p.page.$$eval(where, all => all.filter(i => i.complete && i.naturalWidth > 0).length)
const pick = async (p, files) => {
  const chooser = p.page.waitForEvent('filechooser')
  await p.page.click('#gif-add')
  await (await chooser).setFiles(files)
}
const notice = (p, text) => async () => (await p.page.textContent('#notice')).includes(text)

await withApps(async ({launch}) => {
  let [anna, bo] = await Promise.all(['Anna', 'Bo'].map(name => launch(name)))
  await addEachOther(anna, bo)
  await row(anna, 'Bo').click()
  await row(bo, 'Anna').click()

  // ---------- Adding ----------
  await anna.page.click('#open-gifs')
  await until('it starts out empty', () => anna.page.getByText('Din samling er tom').isVisible())
  await shot(anna, 'j1-empty')
  await pick(anna, [gif('kat.gif', 2), gif('hund.gif', 4), {name: 'snyd.gif', mimeType: 'image/gif', buffer: Buffer.from('ikke en gif')}])
  await until('two are added and shown', async () => (await loaded(anna, '#gif-list img')) === 2)
  await until('one that is broken is refused', notice(anna, 'snyd.gif kunne ikke tilføjes'))
  assert.equal(await anna.page.locator('#gifs').isVisible(), true, 'the panel stays open')
  await pick(anna, [gif('kat igen.gif', 2)])
  await until('the same one is only there once', notice(anna, 'allerede i din samling'))
  assert.equal(await tiles(anna).count(), 2)
  await anna.page.evaluate(bytes => {
    const data = new DataTransfer()
    data.items.add(new File([new Uint8Array(bytes)], 'dans.gif', {type: 'image/gif'}))
    document.getElementById('gif-list').dispatchEvent(new DragEvent('drop', {bubbles: true, cancelable: true, dataTransfer: data}))
  }, [...testGif(6)])
  await until('one can be dropped on the panel', async () => (await loaded(anna, '#gif-list img')) === 3)

  // ---------- Names ----------
  const box = anna.page.locator('.gif-box', {has: anna.page.locator('[title="Send hund"]')})
  await box.hover()
  await box.locator('.gif-edit').click()
  await shot(anna, 'j2-edit')
  await anna.page.fill('.gif-form input', 'Hemmelig vovse')
  await anna.page.press('.gif-form input', 'Enter')
  await anna.page.fill('#gif-search', 'VOVSE')
  await until('it is found by its new name', async () => (await tiles(anna).count()) === 1)
  await shot(anna, 'j3-search')

  // ---------- Sending ----------
  await anna.page.keyboard.press('Escape')
  await anna.page.fill('#text', 'halvfærdig')
  await anna.page.click('#open-gifs')
  await anna.page.click('[title="Send Hemmelig vovse"]')
  await until('one click sends it', async () => (await loaded(bo, '.photo img')) === 1)
  assert.equal(await anna.page.locator('#gifs').isVisible(), false)
  assert.equal(await anna.page.inputValue('#text'), 'halvfærdig', 'what was being written is still there')
  assert.equal(await bo.page.getAttribute('.photo', 'title'), 'hund.gif', 'the name Anna gave it is her own')
  assert.deepEqual(await bo.page.evaluate(async () => [...new Uint8Array(await (await fetch(document.querySelector('.photo img').src)).arrayBuffer())]), [...testGif(4)])
  await anna.page.click('#open-gifs')
  await until('the one used last is first', async () => (await tiles(anna).first().getAttribute('title')) === 'Send Hemmelig vovse')
  await shot(anna, 'j4-panel')
  await anna.page.keyboard.press('Escape')

  // ---------- Keeping someone else's ----------
  const keep = async () => {
    await bo.page.locator('.message').last().hover()
    await bo.page.locator('.message').last().locator('.tools [title="Mere"]').click()
    await bo.page.locator('#menu button', {hasText: 'Gem i mine GIF’er'}).click()
  }
  await keep()
  await until('Bo keeps it', notice(bo, 'Gemt i din GIF-samling'))
  await keep()
  await until('but only once', notice(bo, 'allerede i din samling'))
  await anna.page.setInputFiles('#chat-file', {name: 'logo.png', mimeType: 'image/png', buffer: await readFile(new URL('../build/icon.png', import.meta.url))})
  await anna.page.press('#text', 'Enter')
  await until('an ordinary picture arrives', async () => (await loaded(bo, '.photo img')) === 2)
  await bo.page.locator('.message', {has: bo.page.locator('[title="logo.png"]')}).hover()
  await bo.page.locator('.message', {has: bo.page.locator('[title="logo.png"]')}).locator('.tools [title="Mere"]').click()
  assert.equal(await bo.page.locator('#menu button', {hasText: 'GIF' }).count(), 0)
  await bo.page.keyboard.press('Escape')

  // ---------- Later ----------
  await bo.page.clock.install({time: Date.now() + 31 * 86_400_000})
  await bo.page.reload()
  await row(bo, 'Anna').click()
  await until('pictures in the chat are gone after 30 days', async () => (await bo.page.locator('.photo', {hasText: 'findes ikke længere'}).count()) === 2)
  await bo.page.click('#open-gifs')
  await until('but not the collection', async () => (await loaded(bo, '#gif-list img')) === 1)
  await bo.page.keyboard.press('Escape')

  await anna.app.close()
  anna = await launch('Anna', {folder: anna.profile})
  for (const file of await readdir(join(anna.profile, 'files'))) assert.equal((await readFile(join(anna.profile, 'files', file))).includes('NETSCAPE'), false)
  console.log('ok   they are not readable on disk')
  await row(anna, 'Bo').click()
  await anna.app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setSize(520, 420))
  await anna.page.click('#open-gifs')
  await until('they are here after a restart', async () => (await loaded(anna, '#gif-list img')) === 3)
  await shot(anna, 'j5-small')
  const count = async () => (await readdir(join(anna.profile, 'files'))).length
  const before = await count()
  await anna.page.locator('.gif-box').first().hover()
  await anna.page.locator('.gif-edit').first().click()
  await anna.page.locator('.gif-form .danger').click()
  await until('one can be deleted', async () => (await tiles(anna).count()) === 2 && (await count()) === before - 1)
  await anna.page.keyboard.press('Escape')
  assert.equal(await loaded(anna, '.photo img') >= 1, true, 'what was sent is still in the chat')
})
