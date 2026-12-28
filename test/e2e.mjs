// Runs three real copies of OpenCall in one call, with fake cameras and microphones and a local relay.
import assert from 'node:assert/strict'
import {mkdtemp, mkdir, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {_electron} from 'playwright-core'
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

const launch = async name => {
  const profile = await mkdtemp(join(tmpdir(), 'opencall-'))
  const app = await _electron.launch({
    args: [root, `--user-data-dir=${profile}`, '--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-gpu', `--use-file-for-fake-audio-capture=${voice}`],
    env: {...process.env, OPENCALL_RELAYS: relay.url, NODE_OPTIONS: ''}
  })
  const page = await app.firstWindow()
  console.log('ok   started', name)
  page.problems = []
  page.on('console', m => ['error', 'warning'].includes(m.type()) && page.problems.push(m.text()))
  page.on('pageerror', e => page.problems.push(String(e)))
  await page.waitForSelector('#name')
  await page.fill('#name', name)
  apps.push(app)
  return {app, page, name}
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

  await anna.page.fill('#code', 'abc')
  await anna.page.click('#join')
  assert.ok(await anna.page.isVisible('#join-error'))
  await anna.page.click('#new-code')
  const code = await anna.page.inputValue('#code')
  await anna.page.click('#join')
  await until('Anna waits alone', () => anna.page.isVisible('#waiting'))
  await until('the relay is connected', async () => (await anna.page.textContent('#relay-status')).startsWith('Klar'))
  await shot(anna.page, '2-waiting')

  const started = Date.now()
  for (const p of [bo, carl]) {
    await p.page.fill('#code', code)
    await p.page.click('#join')
  }
  for (const p of people) await until(`${p.name} sees two others`, async () => (await count(p.page, '.peer.person')) === 2)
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
  await until('Anna sees that Bo is muted', () => anna.page.locator('.peer.person', {hasText: 'Bo'}).locator('.label i').isVisible())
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
  await bo.page.click('#toggle-screen')
  await until('the screen goes away when Bo stops', async () => (await count(anna.page, '.tile.screen')) === 0)

  await carl.page.click('#leave')
  await until('Carl is gone for Anna', async () => (await count(anna.page, '.peer.person')) === 1, 8000)
  await carl.page.waitForSelector('#join')
  assert.equal(await carl.page.inputValue('#code'), code)
  await carl.page.click('#join')
  await until('Carl can come back', async () => (await count(anna.page, '.peer.person')) === 2)
  await until('Carl is heard again', () => anna.page.locator('.peer.person.speaking', {hasText: 'Carl'}).isVisible())

  // On Windows, app.process() can be a wrapper, so ask the program itself which process it is.
  process.kill(await bo.app.evaluate(() => process.pid), 'SIGKILL')
  await until('Bo disappears after a crash', async () => (await count(anna.page, '.peer.person')) === 1, 40000)

  relay.close()
  await new Promise(r => setTimeout(r, 3000))
  await until('the call survives without any relay', async () =>
    anna.page.evaluate(() => document.querySelectorAll('.peer.person.speaking').length === 1))

  assert.ok(relay.events.length > 0)
  const traffic = JSON.stringify(relay.events)
  for (const secret of [code, 'candidate:', 'a=fingerprint', 'Anna']) assert.ok(!traffic.includes(secret), `relay saw ${secret}`)
  console.log('ok   the relay never saw the code, names or addresses')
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
