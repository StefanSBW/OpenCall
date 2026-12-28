// Checks that the menu with contacts and groups stays where it is during a call, in windows of different sizes.
import assert from 'node:assert/strict'
import {shot, until, withApps} from './apps.mjs'
import {addEachOther} from './helpers.mjs'

await withApps(async ({launch}) => {
  const [anna, bo] = await Promise.all([launch('Anna'), launch('Bo')])
  await addEachOther(anna, bo)
  const {page} = anna
  const box = id => page.locator(id).boundingBox()
  const resize = async (width, height = 760) => {
    await anna.app.evaluate(({BrowserWindow}, size) => BrowserWindow.getAllWindows()[0].setContentSize(...size), [width, height])
    await until(`the window is ${width} wide`, async () => (await page.evaluate(() => innerWidth)) === width || page.evaluate(() => innerWidth))
  }
  /** Nothing that can be seen reaches outside the window or across what is beside it. */
  const fits = async () => {
    const [call, controls] = [await box('#call'), await box('#leave')]
    const mic = await box('#toggle-mic')
    assert.ok(mic.x >= call.x && controls.x + controls.width <= call.x + call.width, 'the buttons fit under the call')
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  }

  await resize(1180)
  const before = await box('#people')
  const contact = page.locator('#contacts button.contact')
  await contact.click()
  await page.click('#ring')
  await bo.page.click('#answer')
  await page.waitForSelector('.peer.person')
  await until('the menu is the same in a call', async () => JSON.stringify(await box('#people')) === JSON.stringify(before))
  assert.equal(await page.isVisible('#talk'), false)
  await fits()
  await shot(anna, 'm1-call')

  await contact.click()
  await until('a chat opens beside the call', async () => (await page.isVisible('#talk')) && (await box('#talk')).x >= (await box('#call')).x + (await box('#call')).width - 1)
  assert.deepEqual(await box('#people'), before)
  assert.equal(await page.isVisible('#back'), false)
  await page.fill('#text', 'Hej fra opkaldet')
  await page.press('#text', 'Enter')
  await until('Bo gets what is written there', () => bo.page.locator('#contacts small', {hasText: 'Hej fra opkaldet'}).isVisible())
  await fits()
  await shot(anna, 'm2-chat')
  await page.click('#open-files')
  await until('so do the files', async () => (await page.isVisible('#files')) && !(await page.isVisible('#talk')))
  await shot(anna, 'm3-files')
  await page.click('#toggle-panel')
  await until('and the button puts them away', async () => !(await page.isVisible('#files')))
  await page.click('#toggle-panel')
  await until('it brings the chat with the one in the call', async () => (await page.isVisible('#talk')) && (await page.textContent('#talk-name')) === 'Bo')

  await resize(900)
  assert.ok(await page.isVisible('#people'))
  await fits()
  await page.click('#toggle-mic')
  await page.click('#toggle-mic')
  await shot(anna, 'm4-medium')
  await page.click('#toggle-panel')
  await resize(770)
  await fits()
  await resize(600)
  assert.equal(await page.isVisible('#people'), false)
  await fits()
  await page.click('#toggle-panel')
  await page.click('#back')
  await until('a small window has the menu behind the button', () => page.isVisible('#people'))
  await shot(anna, 'm5-small')
  await page.click('#toggle-panel')

  await resize(1180)
  await page.click('#leave')
  await until('and it is there after the call', async () => JSON.stringify(await box('#people')) === JSON.stringify(before))
})
