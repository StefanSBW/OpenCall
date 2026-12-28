// Shares a real screen. Chromium's fake camera also replaces screen capture, so the sharer runs without fakes.
import {mkdir, mkdtemp, writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {_electron} from 'playwright-core'
import {startRelay} from './relay.mjs'

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '')
const relay = await startRelay()
const launch = async (name, args) => {
  const profile = await mkdtemp(join(tmpdir(), 'opencall-'))
  const app = await _electron.launch({
    args: [root, `--user-data-dir=${profile}`, '--no-sandbox', ...args],
    env: {...process.env, OPENCALL_RELAYS: relay.url, NODE_OPTIONS: ''}
  })
  const page = await app.firstWindow()
  page.on('console', m => ['error', 'warning'].includes(m.type()) && console.log(`     ${name}:`, m.text()))
  await page.fill('#name', name)
  return {app, page}
}

const viewer = await launch('Anna', ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'])
const sharer = await launch('Bo', [])
try {
  await viewer.page.click('#new-code')
  await sharer.page.fill('#code', await viewer.page.inputValue('#code'))
  await viewer.page.click('#join')
  await sharer.page.click('#join')
  await viewer.page.click('#toggle-cam') // gives Bo's screen something that moves
  await sharer.page.waitForSelector('.peer.person video:not([hidden])', {timeout: 30000})
  const [width, height] = await sharer.app.evaluate(({screen}) => {
    const {size, scaleFactor} = screen.getPrimaryDisplay()
    return [size.width * scaleFactor, size.height * scaleFactor]
  })

  for (const [mode, audio] of [['smooth', false], ['sharp', false], ['smooth', true]]) {
    await sharer.page.click('#toggle-screen')
    await sharer.page.waitForSelector('#sources button', {timeout: 60000})
    await sharer.page.check(`[name=mode][value=${mode}]`)
    await sharer.page.setChecked('#share-audio', audio)
    await sharer.page.click('#share')
    await viewer.page.waitForFunction(() => document.querySelector('#stage .screen video')?.videoWidth > 0, null, {timeout: 20000})
    await viewer.page.waitForTimeout(5000)
    const got = await viewer.page.evaluate(() => {
      const video = document.querySelector('#stage .screen video')
      const canvas = Object.assign(document.createElement('canvas'), {width: video.videoWidth, height: video.videoHeight})
      canvas.getContext('2d').drawImage(video, 0, 0)
      return {width: canvas.width, height: canvas.height, stats: document.querySelector('#stage .stats').textContent, png: canvas.toDataURL()}
    })
    if (process.env.SHOTS) {
      await mkdir(process.env.SHOTS, {recursive: true})
      await writeFile(join(process.env.SHOTS, `screen-${mode}${audio ? '-audio' : ''}.png`), Buffer.from(got.png.split(',')[1], 'base64'))
    }
    console.log(`     ${mode}, sound ${audio}: ${got.stats} (screen is ${width}×${height})`)
    console.log('     notice:', await sharer.page.evaluate(() => (document.querySelector('#notice').hidden ? '' : document.querySelector('#notice').textContent)))
    if (got.width !== width || got.height !== height) throw new Error(`Got ${got.width}×${got.height}`)
    await sharer.page.click('#toggle-screen')
    await viewer.page.waitForSelector('.tile.screen', {state: 'detached'})
  }
  console.log('PASS')
} catch (err) {
  console.error(err)
  console.error(await sharer.page.evaluate(() => document.body.innerText))
  process.exitCode = 1
} finally {
  await Promise.all([viewer, sharer].map(p => p.app.close()))
  relay.close()
}
