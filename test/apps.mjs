import {mkdtemp, mkdir, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {_electron} from 'playwright-core'
import {createProfile} from './helpers.mjs'
import {startRelay} from './relay.mjs'

const RATE = 48000
const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '')
const shots = process.env.SHOTS
if (shots) await mkdir(shots, {recursive: true})

export const pause = ms => new Promise(r => setTimeout(r, ms))
export const tempFolder = () => mkdtemp(join(tmpdir(), 'opencall-'))

/** Writes a sound to a file: sample(seconds) is from -1 to 1. */
export const writeSound = async (seconds, sample) => {
  const file = join(await tempFolder(), 'sound.wav')
  const wav = Buffer.alloc(44 + RATE * seconds * 2)
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(RATE, 24); wav.writeUInt32LE(RATE * 2, 28)
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
  for (let i = 0; i < RATE * seconds; i++) wav.writeInt16LE(Math.round(Math.max(-1, Math.min(1, sample(i / RATE))) * 32767), 44 + i * 2)
  await writeFile(file, wav)
  return file
}

/** Something voice-like: syllables with a gliding pitch. */
export const speech = (() => {
  let phase = 0
  return t => {
    phase += (2 * Math.PI * (140 + 40 * Math.sin(2 * Math.PI * 0.7 * t) + 15 * Math.sin(2 * Math.PI * 3 * t))) / RATE
    let x = 0
    for (let h = 1; h <= 20; h++) x += Math.sin(h * phase) / h
    return x * 0.27 * Math.max(0, Math.sin(2 * Math.PI * 2 * t)) ** 0.5
  }
})()

export const until = async (what, check, ms = 30000) => {
  const end = Date.now() + ms
  let last
  while (Date.now() < end) {
    last = await check().catch(e => e.message)
    if (last === true) return console.log('ok  ', what)
    await pause(150)
  }
  throw new Error(`Timed out: ${what} (${JSON.stringify(last)})`)
}

export const shot = (p, file) => shots && (p.page ?? p).screenshot({path: join(shots, `${file}.png`)})

/** Runs a test with real copies of OpenCall and a relay of its own. test({launch, relay}) */
export const withApps = async test => {
  const apps = []
  const relay = await startRelay()
  const launch = async (name, {folder, sound, args = [], env = {}, from = root} = {}) => {
    const profile = folder ?? (await tempFolder())
    const app = await _electron.launch({
      args: [from, `--user-data-dir=${profile}`, '--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--disable-gpu', ...(process.env.SCALE ? [`--force-device-scale-factor=${process.env.SCALE}`] : []), ...(sound ? [`--use-file-for-fake-audio-capture=${sound}`] : []), ...args],
      env: {...process.env, OPENCALL_RELAYS: relay.url, NODE_OPTIONS: '', ...env}
    })
    const page = await app.firstWindow()
    const problems = []
    page.on('console', m => ['error', 'warning'].includes(m.type()) && problems.push(m.text()))
    page.on('pageerror', e => problems.push(String(e.stack ?? e)))
    apps.push({name, page, problems, app})
    if (!folder) {
      await page.waitForSelector('#welcome-name')
      await createProfile(page, name)
    }
    await page.waitForSelector('#app:not([hidden])')
    console.log('ok   started', name)
    return {app, page, name, profile, problems}
  }
  try {
    await test({launch, relay})
    for (const {name, problems} of apps) if (problems.length) console.log(`     ${name}'s warnings:`, [...new Set(problems)].slice(0, 5))
    console.log('PASS')
  } catch (err) {
    console.error(err)
    for (const {name, page, problems} of apps) console.error(name, problems, await page.evaluate(() => document.body.innerText).catch(() => ''))
    process.exitCode = 1
  } finally {
    await Promise.all(apps.map(a => a.app.close().catch(() => {})))
    relay.close()
  }
}
