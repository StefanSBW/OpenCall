// A picture that moves, placing a picture, and the style of a name, between two real copies of OpenCall.
import assert from 'node:assert/strict'
import {mkdir, mkdtemp, readdir} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {_electron} from 'playwright-core'
import {addEachOther, createProfile} from './helpers.mjs'
import {startRelay} from './relay.mjs'

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '')
const relay = await startRelay()
const work = await mkdtemp(join(tmpdir(), 'opencall-'))
const shots = process.env.SHOTS
if (shots) await mkdir(shots, {recursive: true})
const shot = (p, file) => shots && p.page.screenshot({path: join(shots, `${file}.png`)})
const open = new Set()

const launch = async (name, folder) => {
  const profile = folder ?? (await mkdtemp(join(work, `${name}-`)))
  const app = await _electron.launch({
    args: [root, `--user-data-dir=${profile}`, '--no-sandbox', '--disable-gpu', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
      ...(process.env.SCALE ? [`--force-device-scale-factor=${process.env.SCALE}`] : [])],
    env: {...process.env, OPENCALL_RELAYS: relay.url, NODE_OPTIONS: ''}
  })
  const page = await app.firstWindow()
  const problems = []
  page.on('console', m => ['error', 'warning'].includes(m.type()) && problems.push(m.text()))
  page.on('pageerror', e => problems.push(String(e)))
  if (!folder) await createProfile(page, name)
  const person = {app, page, name, profile, problems}
  open.add(person)
  return person
}
const close = async p => {
  open.delete(p)
  await p.app.close()
}
const until = async (what, check, ms = 30000) => {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    last = await check().catch(e => e.message)
    if (last === true) return console.log('ok  ', what)
    await new Promise(r => setTimeout(r, 100))
  }
  throw new Error(`Timed out: ${what} (${JSON.stringify(last)})`)
}

/** A GIF, 80 wide and 40 high, that is red to the left and changes between blue and green to the right. */
const testGif = frames => {
  const [w, h] = [80, 40]
  const bytes = [...Buffer.from('GIF89a'), w, 0, h, 0, 0x91, 0, 0, 255, 0, 0, 0, 0, 255, 0, 200, 0, 0, 0, 0, 0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0]
  for (let f = 0; f < frames; f++) {
    bytes.push(0x21, 0xf9, 4, 0, 10, 0, 0, 0, 0x2c, 0, 0, 0, 0, w, 0, h, 0, 0, 2)
    // Without compression: a clear code before every other pixel keeps all codes three bits long.
    let [bits, filled, data] = [0, 0, []]
    const put = code => {
      bits |= code << filled
      filled += 3
      while (filled >= 8) {
        data.push(bits & 255)
        bits >>= 8
        filled -= 8
      }
    }
    for (let i = 0; i < w * h; i++) {
      if (i % 2 === 0) put(4)
      put(i % w < w / 2 ? 0 : 1 + (f % 2))
    }
    put(5)
    data.push(bits & 255)
    while (data.length) {
      const block = data.splice(0, 255)
      bytes.push(block.length, ...block)
    }
    bytes.push(0)
  }
  return Buffer.from([...bytes, 0x3b])
}
/** The colour in the middle of what an element shows, as 'red', 'green' or 'blue'. */
const colourOf = (p, selector) =>
  p.page.evaluate(async selector => {
    const el = document.querySelector(selector)
    if (!el) return 'nothing'
    if (el.decode) await el.decode()
    const canvas = Object.assign(document.createElement('canvas'), {width: 9, height: 9})
    const g = canvas.getContext('2d')
    g.drawImage(el, 0, 0, 9, 9)
    const rgb = [...g.getImageData(4, 4, 1, 1).data].slice(0, 3)
    return ['red', 'green', 'blue'][rgb.indexOf(Math.max(...rgb))]
  }, selector)
const row = (p, name) => p.page.locator('button.contact', {hasText: name})
const face = '#contacts .avatar'
const pick = async (p, file) => {
  const chooser = p.page.waitForEvent('filechooser')
  await p.page.click('#profile-picture')
  await (await chooser).setFiles(file)
  await p.page.waitForSelector('#cropper[open]')
}

try {
  let [anna, bo] = await Promise.all(['Anna', 'Bo'].map(n => launch(n)))
  await addEachOther(anna, bo)

  // ---------- Placing a picture ----------
  await anna.page.click('#me')
  await pick(anna, {name: 'sjov.gif', mimeType: 'image/gif', buffer: testGif(6)})
  const box = await anna.page.locator('#crop-stage').boundingBox()
  await anna.page.mouse.move(box.x + 200, box.y + 100)
  await anna.page.mouse.down()
  await anna.page.mouse.move(box.x - 150, box.y + 100, {steps: 5}) // farther than there is image
  await anna.page.mouse.up()
  await shot(anna, 'p1-crop')
  await anna.page.click('#crop-use')
  await anna.page.waitForSelector('#cropper', {state: 'hidden'})
  assert.notEqual(await colourOf(anna, '#profile-picture img'), 'red', 'the right half was moved into the circle')
  await anna.page.waitForSelector('#profile-picture .moving')
  console.log('ok   a GIF can be placed')

  // ---------- Style ----------
  await anna.page.click('[data-font="elegant"]')
  await anna.page.fill('#style-weight', '900')
  await anna.page.check('#style-italic')
  await anna.page.click('#style-colour [data-colour="#ff8fd0"]')
  await anna.page.click('#style-colour2 [data-colour="#7db4ff"]')
  await anna.page.click('#style-frame [data-colour="#b89bff"]')
  await anna.page.locator('#style-preview').scrollIntoViewIfNeeded()
  await shot(anna, 'p2-style')
  await anna.page.click('#profile-form [type=submit]')
  await until('Bo sees the style', () => row(bo, 'Anna').locator('b').evaluate(b => b.style.fontFamily.includes('Playfair') && b.style.fontWeight === '900' && b.classList.contains('shaded')))
  await until('the font comes with the program', () => bo.page.evaluate(() => [...document.fonts].some(f => f.family.includes('Playfair') && f.status === 'loaded')))
  await until('Bo fetches the film, and it moves in his list', () => bo.page.locator(`${face} .moving`).evaluate(i => i.complete && i.naturalWidth === 192))
  await row(bo, 'Anna').click()
  await bo.page.waitForSelector('#talk-head .moving')
  await anna.page.click('#contacts button')
  for (const text of ['Hej Bo!', 'Se mit nye navn']) {
    await anna.page.fill('#text', text)
    await anna.page.press('#text', 'Enter')
  }
  await bo.page.locator('.message', {hasText: 'Se mit nye navn'}).waitFor()
  await shot(bo, 'p3-list')
  await bo.page.evaluate(() => (document.querySelector('#contacts .moving').mine = true))
  await anna.page.fill('#text', 'En til')
  await anna.page.press('#text', 'Enter')
  await bo.page.locator('.message', {hasText: 'En til'}).waitFor()
  assert.equal(await bo.page.evaluate(() => document.querySelector('#contacts .moving')?.mine), true, 'the film goes on when the list is drawn again')

  // ---------- In a call ----------
  await anna.page.click('#ring')
  await bo.page.waitForSelector('#incoming[open] .moving')
  await shot(bo, 'p4-incoming')
  await bo.page.click('#answer')
  const tile = '.tile.peer.person'
  await bo.page.waitForSelector(`${tile} canvas.moving`)
  const playing = p => p.page.evaluate(async selector => {
    const canvas = document.querySelector(`${selector} canvas.moving`)
    const seen = new Set()
    for (let i = 0; i < 12; i++) {
      seen.add(canvas.toDataURL())
      await new Promise(r => setTimeout(r, 50))
    }
    return seen.size > 1
  }, tile)
  await until('it moves while Anna can be heard', () => playing(bo))
  await shot(bo, 'p5-call')
  await anna.page.click('#toggle-mic')
  await until('and stands still when she is quiet', async () => !(await playing(bo)))
  assert.notEqual(await colourOf(bo, `${tile} canvas.moving`), 'red')
  // A change during the call reaches the others in it.
  await anna.page.click('#me')
  await anna.page.click('[data-font="pixel"]')
  assert.equal(await anna.page.isDisabled('#style-weight'), true)
  await anna.page.click('#profile-form [type=submit]')
  await until('a new style is seen in the call', () => bo.page.locator(`${tile} .whose`).evaluate(b => b.style.fontFamily.includes('Press Start')))
  await anna.page.click('#leave')
  await bo.page.waitForSelector('#call', {state: 'hidden'})

  // ---------- Turned off by the viewer ----------
  await bo.page.click('#open-settings')
  await bo.page.waitForSelector('#settings[open]')
  await bo.page.uncheck('#set-styles')
  await bo.page.uncheck('#set-motion')
  await shot(bo, 'p6-settings')
  await bo.page.click('#settings [data-close]')
  await until('Bo can turn both off', async () => (await bo.page.locator(`${face} .moving`).count()) === 0 && row(bo, 'Anna').locator('b').evaluate(b => !b.style.fontFamily))
  await bo.page.click('#open-settings')
  await bo.page.waitForSelector('#settings[open]')
  await bo.page.check('#set-styles')
  await bo.page.check('#set-motion')
  await bo.page.click('#settings [data-close]')
  await bo.page.waitForSelector(`${face} .moving`)

  // ---------- Offline, and after a restart ----------
  await close(anna)
  await until('it stands still, toned down, when Anna is offline', async () => (await bo.page.locator(`${face} .moving`).count()) === 0 && bo.page.locator(face).evaluate(a => a.classList.contains('away')))
  await shot(bo, 'p7-offline')
  anna = await launch('Anna', anna.profile)
  await bo.page.waitForSelector(`${face} .moving`)
  await anna.page.waitForSelector('#me .moving')
  assert.match(await anna.page.locator('#me b').evaluate(b => b.style.fontFamily), /Press Start/)
  console.log('ok   Anna’s profile is the same after a restart')

  // ---------- On a new computer ----------
  const copy = join(work, 'OpenCall.ocbackup')
  await anna.app.evaluate(({dialog}, filePath) => { dialog.showSaveDialog = async () => ({canceled: false, filePath}) }, copy)
  await anna.page.click('#hint-open')
  await anna.page.waitForSelector('#backup[open]')
  const key = await anna.page.inputValue('#recovery-key')
  await anna.page.click('#save-backup')
  await until('the backup is saved', async () => (await anna.page.textContent('#backup-status')).includes(copy))
  await close(anna)
  anna = await launch('Anna', await mkdtemp(join(work, 'ny-')))
  await anna.page.click('#welcome-restore')
  await anna.page.setInputFiles('#restore-file', copy)
  await anna.page.fill('#restore-key', key)
  await anna.page.click('#restore-start')
  await until('the film and the style are in the backup', () => anna.page.locator('#me .moving').evaluate(i => i.complete && i.naturalWidth === 192 && document.querySelector('#me b').style.fontFamily.includes('Press Start')))
  await until('Bo gets it from there', () => bo.page.locator(`${face} .moving`).evaluate(i => i.complete && i.naturalWidth === 192))

  // ---------- Another picture ----------
  await anna.page.click('#me')
  await pick(anna, join(root, 'build', 'icon.png'))
  await anna.page.click('#crop-turn')
  await anna.page.click('#crop-use')
  await anna.page.waitForSelector('#cropper', {state: 'hidden'})
  await anna.page.click('#profile-form [type=submit]')
  await until('an ordinary picture takes over', async () => (await bo.page.locator(`${face} img`).count()) === 1)
  for (const p of [anna, bo]) await until(`nothing is left of the film at ${p.name}`, async () => (await readdir(join(p.profile, 'files'))).length === 0)
  for (const p of open) {
    console.log(`     ${p.name}'s warnings:`, [...new Set(p.problems)].slice(0, 8))
    assert.ok(!p.problems.some(t => /TypeError|ReferenceError|Content Security/.test(t)))
  }
  console.log('PASS')
} catch (err) {
  console.error(err)
  for (const p of open) {
    await shot(p, `error-${p.name}`)
    console.error(p.name, p.problems, await p.page.evaluate(() => document.body.innerText).catch(() => ''))
  }
  process.exitCode = 1
} finally {
  await Promise.all([...open].map(p => p.app.close().catch(() => {})))
  relay.close()
}
