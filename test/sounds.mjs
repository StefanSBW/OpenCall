// The sounds for calls and messages: how each of them turns out, choosing them, and when they are heard.
import assert from 'node:assert/strict'
import {mkdir, mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {_electron} from 'playwright-core'
import {addEachOther, createProfile} from './helpers.mjs'
import {startRelay} from './relay.mjs'

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '')
const shots = process.env.SHOTS
if (shots) await mkdir(shots, {recursive: true})
const shot = (p, name) => shots && p.page.screenshot({path: join(shots, `${name}.png`)})
const relay = await startRelay()
const people = []
const problems = []
const launch = async name => {
  const profile = await mkdtemp(join(tmpdir(), 'opencall-'))
  const app = await _electron.launch({
    args: [root, `--user-data-dir=${profile}`, '--no-sandbox', '--disable-gpu', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    env: {...process.env, OPENCALL_RELAYS: relay.url, NODE_OPTIONS: ''}
  })
  const page = await app.firstWindow()
  page.on('pageerror', e => problems.push(String(e)))
  page.on('console', m => /^(sound|tone) /.test(m.text()) && problems.push(m.text()))
  const person = {name, app, page}
  people.push(person)
  await createProfile(page, name)
  // Writes down what is played, and what is shown by Windows.
  await page.evaluate(() => {
    window.played = []
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (...args) {
      if (this.context instanceof AudioContext && this.buffer) {
        const sound = {length: this.buffer.duration, loop: this.loop, on: true}
        window.played.push(sound)
        this.context.addEventListener('statechange', () => (sound.on = this.context.state !== 'closed'))
      }
      return start.apply(this, args)
    }
    window.focused = true
    document.hasFocus = () => window.focused
  })
  await app.evaluate(({ipcMain}) => {
    global.told = []
    ipcMain.removeHandler('notify')
    ipcMain.handle('notify', (_event, notice) => void global.told.push(notice))
  })
  return person
}
const until = async (what, check, ms = 15000) => {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    last = await check().catch(e => e.message)
    if (last === true) return console.log('ok  ', what)
    await new Promise(r => setTimeout(r, 100))
  }
  throw new Error(`Timed out: ${what} (${JSON.stringify(last)})`)
}
const played = p => p.page.evaluate(() => window.played)
const told = p => p.app.evaluate(() => global.told)
const on = async p => (await played(p)).filter(s => s.on)

try {
  const anna = await launch('Anna')
  const {page} = anna

  // ---------- Every sound ----------
  const {outputFiles: [{text}]} = await build({entryPoints: [join(root, 'src/renderer/tones.js')], bundle: true, format: 'iife', globalName: 'tones', write: false})
  await page.evaluate(`${text}; window.tones = tones`)
  const made = await page.evaluate(async () => {
    const out = []
    for (const [kind, sounds] of Object.entries(window.tones.SOUNDS)) {
      for (const sound of sounds) {
        const began = performance.now()
        const buffer = await window.tones.renderSound(sound)
        const ms = performance.now() - began
        const data = buffer.getChannelData(0)
        const first = data.findIndex(v => Math.abs(v) > 0.003) / buffer.sampleRate
        out.push({
          kind, id: sound.id, length: sound.length, duration: buffer.duration, ms, first,
          peak: data.reduce((m, v) => Math.max(m, Math.abs(v)), 0), end: Math.abs(data.at(-1)),
          loudness: window.tones.loudnessOf(data, buffer.sampleRate)
        })
      }
    }
    return out
  })
  if (process.env.VERBOSE) console.table(made.map(m => ({...m, ms: Math.round(m.ms), first: m.first.toFixed(3), peak: m.peak.toFixed(3), loudness: m.loudness.toFixed(4)})))
  const loudest = Math.max(...made.map(m => m.loudness))
  for (const m of made) {
    const what = JSON.stringify(m)
    assert.ok(Math.abs(m.duration - m.length) < 0.01, what)
    assert.ok(m.peak <= 0.61 && m.end < 0.001, `clips or clicks: ${what}`)
    assert.ok(m.loudness > loudest * 0.55, `too quiet: ${what}`)
    assert.ok(m.first >= 0 && m.first < 0.15, `starts late: ${what}`)
  }
  console.log(`ok   ${made.length} sounds are equally loud, and none of them clips`)

  // ---------- Choosing ----------
  await page.click('#open-settings')
  await page.click('#tab-sounds')
  await shot(anna, 'sounds-1')
  assert.deepEqual(await page.evaluate(() => ['incoming', 'outgoing', 'message'].map(k => document.getElementById(`tone-${k}`).value)), ['classic', 'classic', 'bubble'])
  await page.selectOption('#tone-incoming', 'jingle-bells')
  await until('a sound is heard when it is chosen', async () => (await on(anna)).length === 1)
  assert.equal(await page.textContent('#try-incoming'), 'Stop')
  await shot(anna, 'sounds-2')
  await page.click('#try-incoming')
  await until('and can be stopped', async () => (await on(anna)).length === 0 && (await page.textContent('#try-incoming')) === 'Prøv')
  await page.click('#try-incoming')
  await page.click('#try-outgoing')
  await until('only one is heard at a time', async () => (await on(anna)).length === 1 && (await page.textContent('#try-incoming')) === 'Prøv')
  await page.selectOption('#tone-outgoing', 'none')
  await until('no sound is silent', async () => (await on(anna)).length === 0 && (await page.isDisabled('#try-outgoing')))
  await page.selectOption('#tone-outgoing', 'sonar')
  await page.selectOption('#tone-message', 'owl')
  await until('a short one ends by itself', async () => (await on(anna)).length === 0 && (await page.textContent('#try-message')) === 'Prøv')
  await page.click('#try-incoming')
  await page.click('#settings [data-close]')
  await until('it stops when the settings are closed', async () => (await on(anna)).length === 0)

  // ---------- When they are heard ----------
  const bo = await launch('Bo')
  await addEachOther(anna, bo)
  const say = async text => {
    await bo.page.locator('button.contact', {hasText: 'Anna'}).click()
    await bo.page.fill('#text', text)
    await bo.page.press('#text', 'Enter')
    await until(`Anna gets "${text}"`, () => page.locator('button.contact small', {hasText: text}).first().isVisible())
    await page.waitForTimeout(300)
  }
  const clear = async () => {
    await page.waitForTimeout(1600) // sounds closer together are only heard as one
    await page.evaluate(() => (window.played = []))
    await anna.app.evaluate(() => (global.told = []))
  }
  const back = async () => (await page.isVisible('#back')) && page.click('#back')
  await back()
  await page.evaluate(() => (window.focused = false))
  await clear()
  await say('Et')
  await until('a message is heard with the chosen sound', async () => (await played(anna)).map(s => s.length.toFixed(1)).join() === '1.4')
  assert.equal((await told(anna))[0].silent, true)
  await say('To')
  await say('Tre')
  assert.ok((await played(anna)).length <= 2, 'several at once are not all heard')
  await page.locator('button.contact', {hasText: 'Bo'}).click()
  await page.evaluate(() => (window.focused = true))
  await clear()
  await say('Fire')
  assert.equal((await played(anna)).length, 0)
  console.log('ok   a message in the chat that is open is not heard')
  await page.evaluate(() => (window.focused = false))
  const choose = async (id, value) => {
    await page.click('#open-settings')
    await page.click('#tab-sounds')
    await page.selectOption(id, value)
    await page.click('#settings [data-close]')
    await clear()
  }
  await choose('#tone-message', 'windows')
  await say('Fem')
  assert.equal((await played(anna)).length, 0)
  assert.equal((await told(anna))[0].silent, false)
  console.log('ok   Windows makes the sound when that is chosen')
  await choose('#tone-message', 'none')
  await say('Seks')
  assert.equal((await played(anna)).length, 0)
  assert.equal((await told(anna))[0].silent, true)
  console.log('ok   and nobody does with no sound')

  await bo.page.click('#ring')
  await until('the chosen ring tone is heard over and over', async () => {
    const [ring, ...more] = await on(anna)
    return !more.length && ring?.loop === true && ring.length.toFixed(1) === '5.4'
  })
  await until('and Bo hears the usual one while waiting', async () => (await on(bo)).filter(s => s.loop).length === 1)
  await page.click('#decline')
  await until('both stop', async () => (await on(anna)).length === 0 && (await on(bo)).filter(s => s.loop).length === 0)
  await page.reload()
  await page.waitForSelector('#app:not([hidden])')
  await page.click('#open-settings')
  await page.click('#tab-sounds')
  assert.deepEqual(await page.evaluate(() => ['incoming', 'outgoing', 'message'].map(k => document.getElementById(`tone-${k}`).value)), ['jingle-bells', 'sonar', 'none'])
  console.log('ok   the choice is remembered')
  assert.deepEqual(problems, [])
  console.log('PASS')
} catch (err) {
  console.error(err)
  for (const p of people) await shot(p, `error-sounds-${p.name}`)?.catch(() => {})
  console.error(problems)
  process.exitCode = 1
} finally {
  for (const {app} of people) await app.close().catch(() => {})
  relay.close()
}
