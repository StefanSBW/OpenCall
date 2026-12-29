// A group that is given a picture that moves, a style, a colour and an emoji, seen by three real copies of OpenCall.
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {readdir} from 'node:fs/promises'
import {shot, until, withApps} from './apps.mjs'
import {addEachOther, testGif} from './helpers.mjs'

const row = p => p.page.locator('#groups button.contact')
const moving = p => p.page.locator('#groups .avatar .moving')
const dress = async p => {
  await p.page.click('#talk-more')
  await p.page.locator('#menu button', {hasText: 'Tilpas gruppen'}).click()
  await p.page.waitForSelector('#dresser[open]')
}
const say = async (p, text) => {
  await p.page.fill('#text', text)
  await p.page.press('#text', 'Enter')
}

await withApps(async ({launch}) => {
  let [anna, bo, carl] = await Promise.all(['Anna', 'Bo', 'Carl'].map(name => launch(name)))
  for (const p of [bo, carl]) await addEachOther(anna, p)
  await until('Anna can make a group with both', async () => {
    await anna.page.click('#new-group')
    const free = await anna.page.locator('#group-people input:enabled').count()
    if (free < 2) await anna.page.click('#grouper [data-close]')
    return free === 2
  })
  await anna.page.fill('#group-name', 'Filmklubben')
  for (const box of await anna.page.locator('#group-people input').all()) await box.check()
  await anna.page.click('#create-group')
  for (const p of [bo, carl]) await row(p).filter({hasText: 'Filmklubben'}).click()
  // Carl is away while it happens.
  await carl.app.close()

  // ---------- Choosing ----------
  await dress(anna)
  const chooser = anna.page.waitForEvent('filechooser')
  await anna.page.click('#group-picture')
  await (await chooser).setFiles({name: 'sjov.gif', mimeType: 'image/gif', buffer: testGif(6)})
  await anna.page.waitForSelector('#cropper[open]')
  await shot(anna, 'l1-crop')
  await anna.page.click('#crop-use')
  await anna.page.waitForSelector('#cropper', {state: 'hidden'})
  await anna.page.waitForSelector('#group-picture .moving')
  await anna.page.fill('#group-about', 'Film og popcorn hver fredag')
  await anna.page.click('#group-colour [data-colour="#b89bff"]')
  await anna.page.click('#group-emoji')
  await anna.page.fill('#emoji-search', 'popcorn')
  await anna.page.locator('#emoji-grid button').first().click()
  assert.equal(await anna.page.textContent('#group-emoji'), '🍿')
  await shot(anna, 'l2-dresser')
  await anna.page.click('[id="group-style-fonts"] [data-font="poster"]')
  await anna.page.click('#group-style-colour [data-colour="#ff8fd0"]')
  await anna.page.click('#group-style-frame [data-colour="#f2b84b"]')
  await shot(anna, 'l3-style')
  await anna.page.click('#dress-save')
  await anna.page.waitForSelector('#dresser', {state: 'hidden'})

  // ---------- Seen by the others ----------
  const looks = p => row(p).locator('b').evaluate(b => b.style.fontFamily.includes('Bebas') && b.closest('button').querySelector('.framed') !== null)
  await until('Bo sees the style', () => looks(bo))
  await until('the chat has its colour and emoji', () => bo.page.evaluate(() => ['tinted', 'sprinkled'].every(c => document.querySelector('#messages').classList.contains(c))))
  await until('Bo sees what it is about', async () => (await bo.page.textContent('#talk-status')).includes('Film og popcorn'))
  await until('Bo fetches the film', () => moving(bo).evaluate(i => i.complete && i.naturalWidth === 192))
  await say(anna, 'Hvad siger I til det nye look?')
  await bo.page.locator('.message', {hasText: 'nye look'}).waitFor()
  await say(bo, 'Det er flot!')
  await bo.page.locator('.message', {hasText: 'nye look'}).hover()
  await bo.page.locator('.message', {hasText: 'nye look'}).locator('[title="Reagér"]').click()
  assert.equal(await bo.page.locator('#quick-react button').first().textContent(), '🍿')
  await bo.page.locator('#quick-react button').first().click()
  await shot(bo, 'l4-chat')

  // ---------- From someone else than the one who chose it ----------
  await anna.app.close()
  carl = await launch('Carl', {folder: carl.profile})
  await until('Carl gets the picture although Anna is gone', () => looks(carl))
  await until('and the film from Bo', () => moving(carl).evaluate(i => i.complete && i.naturalWidth === 192), 60000)

  // ---------- Turned off by the viewer ----------
  await row(carl).click()
  await carl.page.click('#open-settings')
  await carl.page.waitForSelector('#settings[open]')
  await carl.page.uncheck('#set-styles')
  await carl.page.click('#settings [data-close]')
  await until('Carl can turn it off', () => carl.page.evaluate(() => !document.querySelector('#messages').matches('.tinted, .sprinkled') && !document.querySelector('#groups b').style.fontFamily))
  await carl.page.click('#open-settings')
  await carl.page.waitForSelector('#settings[open]')
  await carl.page.check('#set-styles')
  await carl.page.click('#settings [data-close]')

  // ---------- Changed again ----------
  await dress(carl)
  assert.equal(await carl.page.inputValue('#group-about'), 'Film og popcorn hver fredag')
  await carl.page.waitForSelector('#group-picture .moving')
  await carl.page.click('#drop-group-picture')
  await carl.page.fill('#group-rename', 'Seriehulen')
  await carl.page.click('#dress-save')
  await until('Carl can change it too', async () => (await row(bo).textContent()).includes('Seriehulen') && (await bo.page.locator('#groups .avatar img').count()) === 0)
  assert.ok(await looks(bo), 'the rest is as it was')
  for (const p of [bo, carl]) await until(`nothing is left of the film at ${p.name}`, async () => (await readdir(join(p.profile, 'files'))).length === 0)
  anna = await launch('Anna', {folder: anna.profile})
  await until('Anna gets it when she is back', async () => (await row(anna).textContent()).includes('Seriehulen'))
  for (const p of [anna, bo, carl]) assert.ok(!p.problems.some(t => /TypeError|ReferenceError|Content Security/.test(t)), p.problems.join('\n'))
})
