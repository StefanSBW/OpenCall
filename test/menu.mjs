// Checks where everything is during a call: the menu, the call, the chat under it and the buttons, in windows of different sizes.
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
  /** What can be seen has its own place, and nothing reaches outside the window. */
  const fits = async () => {
    const [width, height] = await page.evaluate(() => [innerWidth, innerHeight])
    const seen = []
    for (const id of ['#people', '#dock', '#call', '#chat', '#crew', '#files']) if (await page.isVisible(id)) seen.push([id, await box(id)])
    for (const [id, a] of seen) {
      assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.width <= width + 1 && a.y + a.height <= height + 1, `${id} is inside the window`)
      for (const [other, b] of seen) {
        if (id >= other) continue
        const apart = a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1
        assert.ok(apart, `${id} and ${other} are apart`)
      }
    }
    const dock = await box('#dock')
    for (const id of ['#toggle-mic', '#toggle-deaf', '#toggle-cam', '#toggle-screen', '#toggle-watch', '#invite', '#toggle-panel', '#call-settings', '#leave', '#open-settings']) {
      const b = await box(id)
      assert.ok(b.width >= 24 && b.x >= dock.x && b.x + b.width <= dock.x + dock.width, `${id} fits`)
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  }
  /** Nobody's picture is cut off, and all are in the shape of a screen. */
  const tilesFit = () => page.evaluate(() => {
    const call = document.querySelector('#call').getBoundingClientRect()
    return [...document.querySelectorAll('#tiles .tile')].every(t => {
      const r = t.getBoundingClientRect()
      return r.width > 60 && Math.abs(r.width / r.height - 16 / 9) < 0.03 && r.left >= call.left && r.right <= call.right && r.top >= call.top && r.bottom <= call.bottom
    })
  })

  await resize(1180)
  const before = await box('#people')
  const contact = page.locator('#contacts button.contact')
  await contact.click()
  assert.equal(await page.isVisible('#toggle-mic'), false)
  await shot(anna, 'm0-chat')
  await page.click('#ring')
  await bo.page.click('#answer')
  await page.waitForSelector('.peer.person')
  await until('the chat is under the call', async () => {
    const [call, talk] = [await box('#call'), await box('#talk')]
    return Math.abs(call.y + call.height - talk.y) <= 1 && call.x === talk.x && call.width === talk.width
  })
  assert.equal((await box('#people')).width, before.width)
  assert.equal((await box('#people')).y, before.y)
  await until('Bo has the chat with Anna there too', async () => (await bo.page.isVisible('#talk')) && (await bo.page.textContent('#talk-name')) === 'Anna')
  await until('it says who is in the call', async () => (await page.textContent('#call-title')) === 'Bo')
  await until('the pictures fit', tilesFit)
  await fits()
  await shot(anna, 'm1-call')

  // The buttons in the call itself do the same as those at the bottom left.
  const bar = name => `#bar [data-does="${name}"]`
  const inside = async (id, outer) => {
    const [a, b] = [await box(id), await box(outer)]
    return a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height
  }
  assert.ok(await inside('#bar', '#call'))
  await page.click(bar('toggle-mic'))
  await until('the microphone is turned off from the call', () => page.evaluate(() => ['#toggle-mic', '#bar [data-does="toggle-mic"]'].every(b => document.querySelector(b).className === 'off')))
  await until('and Bo sees it', () => bo.page.isVisible('.peer.person .mic-off'))
  await page.click(bar('toggle-mic'))
  await page.click(bar('toggle-cam'))
  await until('the camera is turned on from the call', () => page.isVisible('.self.person video'))
  await page.click('#bar [data-choose=mic]')
  await until('the equipment can be chosen there', async () => (await page.locator('#menu small').allTextContents()).join() === 'Mikrofon,Højttaler')
  await shot(anna, 'm1-choose')
  const second = page.locator('#menu button').nth(1)
  const chosen = await second.textContent()
  await second.click()
  await page.click('#bar [data-choose=mic]')
  await until('and the choice is remembered', () => page.evaluate(name => [...document.querySelectorAll('#menu button')].find(b => b.textContent === name).querySelector('path') !== null, chosen))
  await page.keyboard.press('Escape')

  await page.hover('.self.person')
  await page.click('.self.person [title="Fuld skærm"]')
  await until('the buttons follow into a full screen', () => page.isVisible('.tile:fullscreen > #bar'))
  await shot(anna, 'm1-full')
  await page.mouse.move(300, 300)
  await until('and rest with the mouse', () => page.evaluate(() => getComputedStyle(document.querySelector('#bar')).opacity === '0'))
  await page.mouse.move(320, 320)
  await until('until it moves', () => page.evaluate(() => getComputedStyle(document.querySelector('#bar')).opacity === '1'))
  await page.click('#bar [data-choose=cam]')
  await until('a menu opens on top of it', () => page.evaluate(() => {
    const r = document.querySelector('#menu button').getBoundingClientRect()
    return Boolean(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('#menu'))
  }))
  await page.locator('#menu button').nth(1).click()
  await page.click(bar('toggle-screen'))
  await page.click('#picker [data-close]')
  await page.click(bar('toggle-mic'))
  assert.equal(await page.evaluate(() => Boolean(document.fullscreenElement)), true)
  await page.click(bar('toggle-mic'))
  await page.click(bar('toggle-panel'))
  await until('asking for the chat leaves it', async () => (await page.isVisible('#call > #bar')) && (await page.isVisible('#talk')))
  await page.click(bar('toggle-cam'))
  await until('the camera is off again', async () => !(await page.isVisible('.self.person video')))

  await page.fill('#text', 'Hej fra opkaldet')
  await page.press('#text', 'Enter')
  await until('Bo gets what is written there', () => bo.page.locator('#contacts small', {hasText: 'Hej fra opkaldet'}).isVisible())

  const height = async () => (await box('#call')).height
  const was = await height()
  const edge = await box('#split')
  await page.mouse.move(edge.x + 200, edge.y + 4)
  await page.mouse.down()
  await page.mouse.move(edge.x + 200, edge.y - 96, {steps: 5})
  await page.mouse.up()
  await until('the edge between them can be moved', async () => Math.abs(was - (await height()) - 100) < 12)
  await until('and the pictures follow', tilesFit)
  await fits()
  await page.dblclick('#split')
  await until('and put back', async () => (await height()) === was)

  await page.click('#open-files')
  await until('the files can be there instead', async () => (await page.isVisible('#files')) && !(await page.isVisible('#talk')))
  await fits()
  await shot(anna, 'm3-files')
  await page.click('#toggle-panel')
  await until('the button gives the call all the room', async () => !(await page.isVisible('#files')) && (await height()) === 760)
  await until('and the pictures use it', tilesFit)
  await fits()
  await shot(anna, 'm2-only-call')
  await page.click('#toggle-panel')
  await until('it brings the chat with the one in the call', async () => (await page.isVisible('#talk')) && (await page.textContent('#talk-name')) === 'Bo')

  for (const [width, high] of [[900, 760], [770, 600], [760, 760], [600, 600], [520, 420]]) {
    await resize(width, high)
    assert.equal(await page.isVisible('#people'), width > 760)
    await until('the pictures fit', tilesFit)
    await fits()
    assert.ok(await inside('#bar', '#call'), `the buttons fit in ${width}`)
    await shot(anna, `m4-${width}`)
  }
  await resize(600)
  await page.click('#back')
  await until('a small window has the menu on top of the call', () => page.isVisible('#people'))
  await shot(anna, 'm5-small')
  await page.click('#toggle-panel')
  await until('behind the same button as the chat', async () => !(await page.isVisible('#people')) && (await page.isVisible('#call')))

  await resize(1180)
  await page.click(bar('leave'))
  await until('and it is there after the call', async () => JSON.stringify(await box('#people')) === JSON.stringify(before))
})
