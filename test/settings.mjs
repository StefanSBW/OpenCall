// Settings, updates and what is new, in a real copy of OpenCall with a local update server.
import assert from 'node:assert/strict'
import {mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {_electron} from 'playwright-core'
import {createProfile} from './helpers.mjs'
import {startRelay} from './relay.mjs'

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '')
const {version} = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const shots = process.env.SHOTS
if (shots) await mkdir(shots, {recursive: true})
const shot = name => shots && page.screenshot({path: join(shots, `${name}.png`)})

// Offers the version in `offered`, and has a download that never gets further than half.
let offered = version
let online = true
const feed = createServer((req, res) => {
  if (!online) return res.writeHead(500).end()
  const {pathname} = new URL(req.url, 'http://x')
  if (pathname.endsWith('.yml')) {
    const file = process.platform === 'win32' ? 'setup.exe' : 'setup.AppImage'
    const sha512 = Buffer.alloc(64).toString('base64')
    return res.end(`version: ${offered}\nfiles:\n  - url: ${file}\n    sha512: ${sha512}\n    size: 2000000\npath: ${file}\nsha512: ${sha512}\n`)
  }
  if (!/setup\.(exe|AppImage)$/.test(pathname)) return res.writeHead(404).end()
  res.writeHead(200, {'content-length': 2_000_000})
  res.write(Buffer.alloc(500_000))
  setTimeout(() => res.write(Buffer.alloc(500_000)), 1500)
}).listen(0, '127.0.0.1')
await new Promise(r => feed.on('listening', r))

const relay = await startRelay()
const profile = await mkdtemp(join(tmpdir(), 'opencall-'))
const updates = join(profile, 'app-update.yml')
await writeFile(updates, `provider: generic\nurl: http://127.0.0.1:${feed.address().port}\nupdaterCacheDirName: ${join('opencall-test', String(process.pid))}\n`)
let app
let page
const problems = []
const log = []
const launch = async () => {
  app = await _electron.launch({
    args: [root, `--user-data-dir=${profile}`, '--no-sandbox', '--disable-gpu', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    env: {...process.env, OPENCALL_RELAYS: relay.url, OPENCALL_UPDATES: updates, NODE_OPTIONS: '', APPIMAGE: join(profile, 'none')}
  })
  app.process().stderr.on('data', d => /update/i.test(d) && log.push(String(d).trim()))
  page = await app.firstWindow()
  page.on('pageerror', e => problems.push(String(e)))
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
const status = text => async () => (await page.textContent('#update-status')).includes(text) || page.textContent('#update-status')
const ready = () => page.waitForSelector('#app:not([hidden])')
const saved = change => page.evaluate(c => localStorage.setItem('prefs', JSON.stringify({...JSON.parse(localStorage.getItem('prefs')), ...c})), change)

try {
  await launch()
  await createProfile(page, 'Anna')
  assert.equal(await page.isVisible('#news'), false)
  console.log('ok   a new user is not told what is new')

  // ---------- Updates ----------
  await page.click('#open-settings')
  await page.waitForSelector('#settings[open]')
  await shot('s1-general')
  await page.click('#tab-updates')
  assert.equal(await page.textContent('#version'), `Version ${version}`)
  await until('it is the newest version', status('Du har den nyeste version'))
  await shot('s2-updates')
  online = false
  await page.click('#check-update')
  await until('a failed check says so', status('kunne ikke søges'))
  online = true
  await page.click('#check-update')
  await until('it can be tried again', status('Du har den nyeste version'))
  offered = '98.0.0'
  await page.click('#check-update')
  await until('a new version is fetched', status('Henter version 98.0.0'))
  await until('and the progress is shown', async () => (await page.$eval('#update-progress', p => p.value)) >= 0.25)
  assert.equal(await page.isDisabled('#check-update'), true)
  await shot('s3-downloading')
  const tell = value => app.evaluate(({BrowserWindow}, v) => BrowserWindow.getAllWindows()[0].webContents.send('update:status', v), value)
  await tell({state: 'ready', version: '98.0.0'})
  await until('it can be installed from settings', () => page.isVisible('#settings-update'))
  await shot('s4-ready')
  await page.click('#settings [data-close]')
  assert.equal(await page.textContent('#update'), 'Genstart og opdatér til 98.0.0')
  assert.equal(await page.isVisible('#update'), true)

  // ---------- Sound and picture ----------
  await page.click('#open-settings')
  await page.click('#tab-media')
  const scope = state => () => page.isVisible(`#scope-state[data-state="${state}"]`)
  await until('the microphone is off at first', scope('none'))
  assert.equal(await page.isVisible('#scope-on'), false)
  // Count what is turned on, to see that it is turned off again.
  await page.evaluate(() => {
    window.opened = []
    const open = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    navigator.mediaDevices.getUserMedia = async wanted => {
      if (window.refuse) throw new DOMException('', 'NotFoundError')
      const stream = await open(wanted)
      window.opened.push(...stream.getTracks())
      return stream
    }
  })
  const live = () => page.evaluate(() => window.opened.filter(t => t.readyState === 'live').length)
  const box = await page.locator('#scope').boundingBox()
  await page.mouse.move(box.x + 100, box.y + box.height - 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 100, box.y + box.height * 0.6, {steps: 5})
  await until('dragging the limit turns it on', () => page.isVisible('#scope-on'))
  await page.mouse.up()
  await until('and the sound is shown', async () => /over|under/.test(await page.getAttribute('#scope-state', 'data-state')))
  assert.equal(await page.textContent('#test-mic'), 'Stop')
  await page.waitForTimeout(2500)
  await shot('s5-limit')
  await page.click('#tab-notices')
  await until('it is turned off when the tab is left', async () => (await live()) === 0)
  await page.click('#tab-media')
  await page.focus('#set-gate')
  await page.keyboard.press('ArrowRight')
  await until('the slider turns it on too', async () => (await page.isVisible('#scope-on')) && (await live()) > 0)
  await page.click('#settings [data-close]')
  await until('and it is off when the settings are closed', async () => (await live()) === 0)
  await page.click('#open-settings')
  await page.click('#tab-media')
  await page.evaluate(() => { window.refuse = true })
  await page.focus('#set-gate')
  await page.keyboard.press('ArrowRight')
  await until('a missing microphone is told about where it can be seen', () => page.evaluate(() => {
    const {top, bottom, height} = document.getElementById('test-error').getBoundingClientRect()
    const panel = document.getElementById('set-media').getBoundingClientRect()
    return height > 0 && top >= panel.top && bottom <= panel.bottom
  }))
  await page.evaluate(() => { window.refuse = false })
  await page.$eval('#set-gate', el => {
    el.value = '0'
    el.dispatchEvent(new Event('change'))
  })
  await saved({gate: 0})
  await page.reload()
  await ready()
  await page.click('#open-settings')
  await page.click('#tab-media')
  await page.click('#test-mic')
  await until('the microphone can be tried', () => page.isVisible('#scope-state[data-state="all"]'))
  await page.click('#test-cam')
  await until('and the camera', () => page.$eval('#cam-preview', v => v.videoWidth > 0))
  await until('one at a time', () => page.isVisible('#scope-state[data-state="none"]'))
  await page.click('#test-speaker')
  await shot('s5-media')
  const track = await page.evaluateHandle(() => document.getElementById('cam-preview').srcObject.getTracks()[0])
  await page.selectOption('#set-mode', 'sharp')
  await page.click('#tab-notices')
  await until('the camera stops when the tab is left', async () => (await track.evaluate(t => t.readyState)) === 'ended')
  await page.uncheck('#set-notices')
  assert.equal(await page.isDisabled('#set-preview'), true)
  await shot('s6-notices')
  await page.click('#tab-sounds')
  await page.fill('#set-ring', '40')

  // ---------- Files ----------
  await page.click('#tab-files')
  const folder = join(profile, 'min mappe')
  await app.evaluate(({dialog}, f) => { dialog.showOpenDialog = async () => ({canceled: false, filePaths: [f]}) }, folder)
  await page.click('#choose-folder')
  await until('another folder can be chosen', async () => (await page.inputValue('#folder')) === folder)
  await shot('s7-files')
  const put = await page.evaluate(async () => {
    const id = crypto.randomUUID()
    await window.desktop.shares.begin(id, 'a.txt')
    await window.desktop.shares.write(id, 0, new Uint8Array([104, 101, 106]))
    await window.desktop.shares.finish(id, 3)
  })
  assert.equal(put, undefined)
  assert.equal(await readFile(join(folder, 'a.txt'), 'utf8'), 'hej')
  console.log('ok   downloads end up there')
  await page.setViewportSize({width: 520, height: 420}).catch(() => {})
  await shot('s8-narrow')
  await page.click('#settings [data-close]')

  // ---------- After an update ----------
  offered = version
  await page.waitForTimeout(500)
  await saved({seenVersion: '0.4.0'})
  await page.reload()
  await ready()
  await until('what is new is shown after an update', () => page.isVisible('#news'))
  assert.equal(await page.textContent('#news-title'), `Nyt i OpenCall ${version}`)
  await page.click('#news [data-close]')
  await until('it is remembered', () => page.evaluate(v => JSON.parse(localStorage.getItem('prefs')).seenVersion === v, version))
  await page.reload()
  await ready()
  await page.waitForTimeout(300)
  assert.equal(await page.isVisible('#news'), false)
  console.log('ok   but only once')
  await page.evaluate(() => {
    const {seenVersion, ...old} = JSON.parse(localStorage.getItem('prefs'))
    localStorage.setItem('prefs', JSON.stringify(old))
  })
  await page.reload()
  await ready()
  await until('also when coming from a version that did not keep track', () => page.isVisible('#news'))
  await page.setViewportSize({width: 1180, height: 760}).catch(() => {})
  await shot('s9-news')
  await page.click('#news [data-close]')

  await page.click('#open-settings')
  await page.waitForSelector('#settings[open]')
  assert.deepEqual(
    [await page.isChecked('#set-notices'), await page.inputValue('#set-ring'), await page.inputValue('#set-mode'), await page.inputValue('#folder')],
    [false, '40', 'sharp', folder])
  console.log('ok   settings are remembered')
  await page.click('#tab-updates')
  await page.click('#show-news')
  await until('older news can be read too', async () => (await page.locator('#news h3').count()) > 1)
  await page.click('#news [data-close]')
  await page.click('#settings [data-close]')

  // ---------- In a call ----------
  await tell({state: 'ready', version: '98.0.0'})
  await page.click('#open-room')
  await page.click('#new-code')
  await page.click('#join')
  await page.waitForSelector('body.calling')
  await page.click('#call-settings')
  await page.waitForSelector('#settings[open]')
  assert.equal(await page.getAttribute('#tab-media', 'aria-selected'), 'true')
  await page.click('#tab-updates')
  assert.equal(await page.isDisabled('#settings-update'), true)
  console.log('ok   an update cannot cut off a call')
  await page.click('#settings [data-close]')
  await page.click('#toggle-screen')
  assert.equal(await page.isChecked('[name=mode][value=sharp]'), true)
  await page.click('#picker [data-close]')
  await page.click('#leave')
  await until('and is offered again afterwards', () => page.isEnabled('#settings-update').then(e => e === true))
  assert.deepEqual(problems, [])
  console.log('PASS')
} catch (err) {
  console.error(err)
  await shot('error-settings')
  console.error(problems, log)
  process.exitCode = 1
} finally {
  await app?.close().catch(() => {})
  relay.close()
  feed.closeAllConnections()
  feed.close()
}
