// Runs two copies of the installed program that become contacts, write and call through the real public relays.
import {access, mkdtemp} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {_electron} from 'playwright-core'
import {addEachOther, createProfile} from './helpers.mjs'

const launch = async (name, folder) => {
  const profile = folder ?? (await mkdtemp(join(tmpdir(), 'opencall-')))
  const app = await _electron.launch({
    executablePath: process.argv[2],
    args: [`--user-data-dir=${profile}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
  })
  const page = await app.firstWindow()
  const problems = new Set()
  page.on('console', m => ['error', 'warning'].includes(m.type()) && problems.add(m.text()))
  if (!folder) await createProfile(page, name)
  await page.waitForSelector('#app:not([hidden])')
  return {app, page, name, profile, problems}
}

const people = await Promise.all(['Anna', 'Bo'].map(name => launch(name)))
let [anna, bo] = people
const servers = p => p.page.getAttribute('#connection', 'title')
const timed = async (what, wait) => {
  const started = Date.now()
  await wait()
  console.log(`${what}: ${Date.now() - started} ms`)
}
try {
  for (const p of people) {
    await timed(`${p.name} is online through Tor`, () => p.page.waitForSelector('#connection.on', {timeout: 120000}))
    if (!(await servers(p)).includes('gennem Tor')) throw new Error('Tor is not used')
  }
  await anna.page.waitForTimeout(15000)
  console.log('Anna:', await servers(anna))
  await timed('Became contacts', () => addEachOther(anna, bo))
  await anna.page.locator('button.contact').click()
  await timed('Seen as online', () => anna.page.waitForSelector('#talk-status.on', {timeout: 90000}))

  await anna.page.fill('#text', 'Hej')
  await anna.page.press('#text', 'Enter')
  await timed('Message delivered', () => anna.page.locator('.message', {hasText: 'Leveret'}).waitFor({timeout: 60000}))

  await anna.page.setInputFiles('#chat-file', 'build/icon.png')
  await anna.page.click('#send')
  await bo.page.locator('button.contact').click()
  await timed('Picture fetched directly', () => bo.page.waitForFunction(() => document.querySelector('.photo img')?.naturalWidth > 0, null, {timeout: 60000}))

  // The relays must hold a message while the receiver is gone, also when the sender leaves before they return.
  await bo.app.close()
  await anna.page.fill('#text', 'Mens du var væk')
  await anna.page.press('#text', 'Enter')
  await anna.page.locator('.message', {hasText: 'Mens du var væk'}).locator('small', {hasText: 'Sendt'}).waitFor({timeout: 60000})
  await anna.page.waitForTimeout(3000)
  await anna.app.close()
  bo = await launch('Bo', bo.profile)
  await timed('Message held by the relays', () => bo.page.locator('button.contact', {hasText: 'Mens du var væk'}).waitFor({timeout: 60000}))

  anna = await launch('Anna', anna.profile)
  await anna.page.locator('button.contact').click()
  await anna.page.waitForSelector('#talk-status.on', {timeout: 90000})
  await anna.page.click('#ring')
  await timed('It rings', () => bo.page.waitForSelector('#incoming[open]', {timeout: 40000}))
  await bo.page.click('#answer')
  await timed('Connected', () => Promise.all([anna, bo].map(p => p.page.waitForSelector('.peer.person', {timeout: 90000}))))
  console.log('Own sound can be left out:', await anna.page.evaluate(async () => (await window.desktop.env()).ownAudioExcluded))
  const env = await anna.page.evaluate(() => window.desktop.env())
  if (!env.hotkeys) throw new Error('shortcuts are missing')
  const extension = await anna.page.evaluate(() => window.desktop.watch.folder())
  await access(join(extension, 'manifest.json'))
  console.log('Shortcuts and the browser extension are installed')
  console.log('PASS')
} catch (err) {
  console.error(err)
  for (const p of [anna, bo]) console.log(`${p.name} shows:`, await p.page.innerText('#people').catch(() => 'closed'))
  process.exitCode = 1
} finally {
  for (const p of [...new Set([...people, anna, bo])]) {
    console.log(`${p.name}:`, await servers(p).catch(() => 'closed'), [...p.problems].slice(0, 20))
    await p.app.close().catch(() => {})
  }
}
