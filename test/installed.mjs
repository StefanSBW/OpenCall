// Runs two copies of the installed program and connects them through the real public relays.
import {mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {_electron} from 'playwright-core'

const launch = async name => {
  const profile = await mkdtemp(join(tmpdir(), 'opencall-'))
  const app = await _electron.launch({
    executablePath: process.argv[2],
    args: [`--user-data-dir=${profile}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
  })
  const page = await app.firstWindow()
  await page.fill('#name', name)
  return {app, page}
}

const [anna, bo] = await Promise.all(['Anna', 'Bo'].map(launch))
try {
  await anna.page.click('#new-code')
  await bo.page.fill('#code', await anna.page.inputValue('#code'))
  await anna.page.click('#join')
  await anna.page.waitForTimeout(6000)
  console.log('Relays:', await anna.page.textContent('#relay-status'))
  const started = Date.now()
  await bo.page.click('#join')
  await anna.page.waitForSelector('.peer.person', {timeout: 90000})
  await bo.page.waitForSelector('.peer.person', {timeout: 90000})
  console.log('Connected through public relays in', Date.now() - started, 'ms')
  console.log('Own sound can be left out:', await anna.page.evaluate(async () => (await window.desktop.env()).ownAudioExcluded))
  console.log('PASS')
} catch (err) {
  console.error(err)
  console.error('Relays:', await anna.page.textContent('#relay-status'), '/', await bo.page.textContent('#relay-status'))
  process.exitCode = 1
} finally {
  await Promise.all([anna, bo].map(p => p.app.close()))
}
