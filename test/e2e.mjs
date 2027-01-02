// Runs three real copies of OpenCall that become contacts, write and call each other, with fake cameras and microphones and a local relay.
import assert from 'node:assert/strict'
import {mkdtemp, mkdir, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {_electron} from 'playwright-core'
import {addEachOther, createProfile} from './helpers.mjs'
import {startRelay} from './relay.mjs'

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '')
const shots = process.env.SHOTS
if (shots) await mkdir(shots, {recursive: true})
const relay = await startRelay()

// Chromium's own fake microphone beeps too briefly to measure, so play something voice-like: syllables with a gliding pitch.
const voice = join(await mkdtemp(join(tmpdir(), 'opencall-')), 'voice.wav')
{
  const rate = 48000
  const wav = Buffer.alloc(44 + rate * 6 * 2)
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
  for (let i = 0, phase = 0; i < rate * 6; i++) {
    const t = i / rate
    phase += (2 * Math.PI * (140 + 40 * Math.sin(2 * Math.PI * 0.7 * t) + 15 * Math.sin(2 * Math.PI * 3 * t))) / rate
    let x = 0
    for (let h = 1; h <= 20; h++) x += Math.sin(h * phase) / h
    wav.writeInt16LE(Math.round(x * 9000 * Math.max(0, Math.sin(2 * Math.PI * 2 * t)) ** 0.5), 44 + i * 2)
  }
  await writeFile(voice, wav)
}
const apps = []

const launch = async (name, folder) => {
  const profile = folder ?? (await mkdtemp(join(tmpdir(), 'opencall-')))
  const app = await _electron.launch({
    args: [root, `--user-data-dir=${profile}`, '--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-gpu', `--use-file-for-fake-audio-capture=${voice}`],
    env: {...process.env, OPENCALL_RELAYS: relay.url, NODE_OPTIONS: ''}
  })
  const page = await app.firstWindow()
  console.log('ok   started', name)
  page.problems = []
  page.on('console', m => ['error', 'warning'].includes(m.type()) && page.problems.push(m.text()))
  page.on('pageerror', e => page.problems.push(String(e)))
  apps.push(app)
  if (!folder) {
    await page.waitForSelector('#welcome-name')
    if (name === 'Anna') await shot(page, '0-welcome')
    await createProfile(page, name)
  }
  await page.waitForSelector('#app:not([hidden])')
  return {app, page, name, profile}
}

const until = async (what, check, ms = 30000) => {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    last = await check().catch(e => e.message)
    if (last === true) return console.log('ok  ', what)
    await new Promise(r => setTimeout(r, 250))
  }
  throw new Error(`Timed out: ${what} (${JSON.stringify(last)})`)
}
const count = (page, selector) => page.locator(selector).count()
const shot = async (page, file) => shots && page.screenshot({path: join(shots, `${file}.png`)})
const size = page => page.$$eval('.peer.person video', vs => vs.filter(v => v.srcObject).map(v => `${v.videoWidth}x${v.videoHeight}`))

try {
  const anna = await launch('Anna')
  const bo = await launch('Bo')
  const carl = await launch('Carl')
  const people = [anna, bo, carl]
  await shot(anna.page, '1-home')

  // ---------- Contacts and chat ----------
  await anna.page.click('#add-contact')
  await anna.page.fill('#their-code', 'npub1forkert')
  await anna.page.click('#add')
  assert.ok(await anna.page.isVisible('#add-error'))
  await shot(anna.page, '1-add')
  await anna.page.click('#adder [data-close]')
  await addEachOther(anna, bo)
  console.log('ok   Anna and Bo are contacts')
  await until('Anna sees that Bo is online', async () => (await count(anna.page, '.contact .online')) === 1)
  const row = (p, other) => p.page.locator('button.contact', {hasText: other.name})
  const status = async (p, text) => p.page.locator('.message.mine', {hasText: text}).locator('small').textContent({timeout: 1000})
  const say = async (p, other, text) => {
    await row(p, other).click()
    await p.page.fill('#text', text)
    await p.page.press('#text', 'Enter')
  }
  await say(anna, bo, 'Hej Bo! Skal vi se film? https://example.com/film. <b>ikke fed</b>')
  await until('Bo gets the message', () => row(bo, anna).locator('small', {hasText: 'Skal vi se film'}).first().isVisible())
  await row(bo, anna).click()
  await until('a message is only text and links', async () => (await bo.page.innerHTML('.message p')).includes('&lt;b&gt;') && (await bo.page.getAttribute('.message a', 'href')) === 'https://example.com/film')
  await until('Anna sees that it was delivered', async () => (await status(anna, 'Skal vi se film')).includes('Leveret'))
  await say(bo, anna, 'Ja! Giv mig 5 minutter')
  await until('Anna gets the answer', async () => (await count(anna.page, '.message.theirs')) === 1)

  // Bo leaves while Anna is writing, and is told about that after getting the message.
  await anna.page.fill('#text', 'Skriv')
  await anna.page.waitForTimeout(300)
  relay.late = true
  await bo.app.close()
  await until('Anna sees that Bo left', async () => (await anna.page.textContent('#talk-status')) === 'Offline')
  await say(anna, bo, 'Skriv når du er tilbage')
  await until('it is sent but not delivered', async () => (await status(anna, 'Skriv når du er tilbage')).includes('Sendt'))
  Object.assign(bo, await launch('Bo', bo.profile))
  await until('Bo keeps the profile and gets what was written meanwhile', () => row(bo, anna).locator('small', {hasText: 'Skriv når du er tilbage'}).first().isVisible())
  relay.late = false
  await anna.page.waitForTimeout(1500)
  assert.match(await row(bo, anna).textContent(), /Skriv når du er tilbage/)
  await row(bo, anna).click()
  await until('Bo still has the old messages', async () => (await count(bo.page, '.message')) === 3)
  await until('now it is delivered', async () => (await status(anna, 'Skriv når du er tilbage')).includes('Leveret'))
  await addEachOther(anna, carl)

  // ---------- Calling contacts ----------
  const inCall = async p => (await count(p.page, 'body.calling')) === 1
  await row(anna, bo).click()
  await anna.page.click('#ring')
  await bo.page.waitForSelector('#incoming[open]')
  await until('Anna sees that it rings', () => anna.page.locator('.tile.guest', {hasText: 'Ringer'}).isVisible())
  await shot(anna.page, '2-ringing')
  await shot(bo.page, '2-incoming')
  await bo.page.click('#decline')
  await until('a no ends the call', async () => !(await inCall(anna)))

  await anna.page.click('#ring')
  await bo.page.waitForSelector('#incoming[open]')
  await anna.page.click('#leave')
  await until('it stops ringing when Anna hangs up', async () => !(await bo.page.isVisible('#incoming')))
  await until('Bo sees a missed call', () => bo.page.locator('.event.missed').isVisible())
  await shot(bo.page, '2-chat')

  await anna.page.click('#ring')
  await bo.page.click('#answer')
  const others = async p => count(p.page, '.peer.person')
  await until('Anna and Bo are in a call', async () => (await others(anna)) === 1 && (await others(bo)) === 1 && !(await count(anna.page, '.guest')))
  await until('a call between contacts shows no room code', async () => !(await anna.page.isVisible('#waiting')))
  await bo.page.click('#leave')
  await until('the call ends for Anna too', async () => !(await inCall(anna)), 20000)
  await until('the call is noted in the chat', () => anna.page.locator('.event.call').isVisible())

  if (process.platform === 'win32') {
    const window = act => bo.app.evaluate(({BrowserWindow}, act) => {
      const [w] = BrowserWindow.getAllWindows()
      if (act === 'close') w.close()
      return w.isVisible()
    }, act)
    await window('close')
    await until('closing the window only hides it', async () => (await window()) === false)
    await anna.page.click('#ring')
    await until('a call brings the window back', () => window())
    await bo.page.click('#decline')
    await until('that call is over', async () => !(await inCall(anna)))
  }

  const started = Date.now()
  await anna.page.click('#new-call')
  for (const name of ['Bo', 'Carl']) await anna.page.locator('#invitees label', {hasText: name}).locator('input').check()
  await shot(anna.page, '2-new-call')
  await anna.page.click('#invite-ring')
  for (const p of [bo, carl]) await p.page.click('#answer')
  for (const p of people) await until(`${p.name} sees two others`, async () => (await others(p)) === 2)
  console.log('     connected in', Date.now() - started, 'ms')
  for (const p of people) {
    // The fake microphones beep at different moments, so collect who has been heard.
    await until(`${p.name} hears two others`, () => p.page.evaluate(() => {
      window.heard ??= new Set()
      for (const t of document.querySelectorAll('.peer.person.speaking')) window.heard.add(t.dataset.key)
      return window.heard.size === 2
    }))
  }

  for (const p of people) await p.page.click('#toggle-cam')
  for (const p of people) {
    await until(`${p.name} receives two 1080p cameras`, async () => {
      const got = await size(p.page)
      return (got.length === 2 && got.every(s => s === '1920x1080')) || got
    })
  }
  await shot(anna.page, '3-cameras')

  await bo.page.keyboard.press('m')
  await until('Anna sees that Bo is muted', () => anna.page.locator('.peer.person', {hasText: 'Bo'}).locator('.label .mic-off').isVisible())
  await until('muted Bo is silent', async () => {
    const bosTile = anna.page.locator('.peer.person.speaking', {hasText: 'Bo'})
    for (let i = 0; i < 15; i++) {
      if (await bosTile.count()) return false
      await new Promise(r => setTimeout(r, 100))
    }
    return true
  })

  await bo.page.click('#toggle-screen')
  await bo.page.waitForSelector('#sources button')
  await shot(bo.page, '4-picker')
  await bo.page.click('#share')
  for (const p of [anna, carl]) {
    // The fake camera also stands in for the screen here. test/screen.mjs shares a real one.
    await until(`${p.name} sees what Bo shares`, () => p.page.$eval('#stage .screen video', v => v.videoWidth > 0))
  }
  await anna.page.hover('#stage .tile')
  await until('picture quality is shown', async () => /\d+×\d+, \d+ fps/.test(await anna.page.textContent('#stage .stats')))
  await new Promise(r => setTimeout(r, 4000))
  console.log('     screen:', await anna.page.textContent('#stage .stats'))
  await shot(anna.page, '5-screen')
  await anna.page.hover('#stage .tile')
  await anna.page.click('#stage [title="Fuld skærm"]')
  await until('the buttons are on the full screen', () => anna.page.isVisible('.tile:fullscreen > #bar'))
  await bo.page.click('#bar [data-does="toggle-screen"]')
  await until('the screen goes away when Bo stops', async () => (await count(anna.page, '.tile.screen')) === 0)
  await until('and the buttons are back in the call', () => anna.page.isVisible('#call > #bar'))

  await bo.page.click('#toggle-panel')
  assert.equal(await bo.page.isVisible('#talk'), false)
  await anna.page.keyboard.press('c')
  await anna.page.waitForSelector('#talk', {state: 'visible'})
  if (await anna.page.isVisible('#back')) await anna.page.click('#back')
  await say(anna, bo, 'Kan du skrue op?')
  await until('the chat works during a call', async () => (await status(anna, 'Kan du skrue op?')).includes('Leveret'))
  assert.equal(await bo.page.textContent('#toggle-panel .badge'), '1')
  await shot(anna.page, '6-panel')
  await anna.page.click('#toggle-panel')

  // Carl leaves, and Anna fetches him back into the same call.
  await carl.page.click('#leave')
  await until('Carl is gone for Anna', async () => (await others(anna)) === 1, 8000)
  await anna.page.click('#invite')
  assert.equal(await count(anna.page, '#invitees label'), 1)
  await anna.page.locator('#invitees input').check()
  await anna.page.click('#invite-ring')
  await carl.page.click('#answer')
  await until('Carl can come back', async () => (await others(anna)) === 2 && (await others(carl)) === 2)
  await until('Carl is heard again', () => anna.page.locator('.peer.person.speaking', {hasText: 'Carl'}).isVisible())

  // On Windows, app.process() can be a wrapper, so ask the program itself which process it is.
  process.kill(await bo.app.evaluate(() => process.pid), 'SIGKILL')
  await until('Bo disappears after a crash', async () => (await count(anna.page, '.peer.person')) === 1, 40000)

  // ---------- Room codes still work for people who aren't contacts ----------
  for (const p of [anna, carl]) await p.page.click('#leave')
  await anna.page.click('#open-room')
  await anna.page.fill('#code', 'abc')
  await anna.page.click('#join')
  assert.ok(await anna.page.isVisible('#join-error'))
  await anna.page.click('#new-code')
  const code = await anna.page.inputValue('#code')
  await anna.page.click('#join')
  await until('Anna waits alone', () => anna.page.isVisible('#waiting'))
  await until('the relay is connected', async () => (await anna.page.textContent('#relay-status')).startsWith('Klar'))
  await shot(anna.page, '7-room')
  await carl.page.click('#open-room')
  await carl.page.fill('#code', code)
  await carl.page.click('#join')
  await until('Anna and Carl meet in the room', async () => (await others(anna)) === 1 && (await others(carl)) === 1)

  relay.close()
  await new Promise(r => setTimeout(r, 3000))
  await until('the call survives without any relay', async () =>
    anna.page.evaluate(() => document.querySelectorAll('.peer.person.speaking').length === 1))

  assert.ok(relay.events.length > 0)
  const traffic = JSON.stringify(relay.events)
  for (const secret of [code, 'candidate:', 'a=fingerprint', 'Anna', 'Skal vi se film']) assert.ok(!traffic.includes(secret), `relay saw ${secret}`)
  console.log('ok   the relay never saw the code, names, messages or addresses')
  for (const p of [anna, carl]) console.log(`     ${p.name}'s warnings:`, [...new Set(p.page.problems)].slice(0, 6))
  console.log('PASS')
} catch (err) {
  console.error(err)
  for (const app of apps) {
    const page = app.windows()[0]
    if (page) console.error(page.problems, await page.evaluate(() => document.body.innerText).catch(() => ''))
  }
  process.exitCode = 1
} finally {
  await Promise.all(apps.map(a => a.close().catch(() => {})))
  relay.close()
}
