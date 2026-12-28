// Everything to the relays goes through Tor, nothing goes around it when Tor is down, and calls still connect directly.
// A stand-in for Tor is used, see fake-tor.mjs. test/installed.mjs uses the real one.
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {readFile, rm, writeFile} from 'node:fs/promises'
import {delimiter, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {shot, tempFolder, until, withApps} from './apps.mjs'
import {addEachOther} from './helpers.mjs'

const fake = [process.execPath, fileURLToPath(new URL('fake-tor.mjs', import.meta.url))].join(delimiter)

await withApps(async ({launch, relay}) => {
  const port = new URL(relay.url).port
  const folder = await tempFolder()
  const log = async () => (existsSync(join(folder, 'log')) ? (await readFile(join(folder, 'log'), 'utf8')).trim().split('\n') : [])
  const through = async () => (await log()).filter(l => !l.startsWith('pid '))
  // The name works without Tor too, so a connection that goes around it would succeed, and be counted by the relay.
  const args = ['--host-resolver-rules=MAP relay.test 127.0.0.1']
  // Without Tor, OpenCall uses the computer's own proxy if it has one. The relay's name only works on this computer.
  const noProxy = Object.fromEntries(['http_proxy', 'https_proxy', 'all_proxy'].flatMap(n => [[n, ''], [n.toUpperCase(), '']]))
  const env = {...noProxy, OPENCALL_RELAYS: `ws://relay.test:${port}`, OPENCALL_TOR: fake, FAKE_TOR: folder, FAKE_TOR_RELAY: port}
  const status = p => p.page.textContent('#connection')
  const noneAround = async () => {
    const names = await through()
    assert.deepEqual([...new Set(names)], ['name relay.test'])
    assert.equal(relay.connections, names.length)
  }

  // ---------- Not ready ----------
  await writeFile(join(folder, 'slow'), '')
  const anna = await launch('Anna', {env, args})
  await until('it says that Tor is on its way', async () => (await status(anna)) === 'Forbinder til Tor… 45 %')
  await anna.page.evaluate(url => new Promise(r => (new WebSocket(url).onclose = r)), env.OPENCALL_RELAYS)
  await anna.page.waitForTimeout(3000)
  assert.equal(relay.connections, 0)
  console.log('ok   nothing goes around Tor while it starts')
  await rm(join(folder, 'slow'))
  await until('and it is online when Tor is ready', async () => (await status(anna)) === 'Online')
  assert.match(await anna.page.getAttribute('#connection', 'title'), /1 af 1 servere gennem Tor/)

  // ---------- Messages and calls ----------
  const bo = await launch('Bo', {env, args})
  await addEachOther(anna, bo)
  await anna.page.locator('button.contact').click()
  await anna.page.fill('#text', 'Hej')
  await anna.page.press('#text', 'Enter')
  await until('a message arrives', async () => (await anna.page.locator('.message.mine small').last().textContent()).includes('Leveret'))
  await anna.page.waitForSelector('#talk-status.on')
  await anna.page.click('#ring')
  await bo.page.click('#answer')
  await until('a call connects', async () => (await anna.page.locator('.peer.person').count()) === 1 && (await bo.page.locator('.peer.person').count()) === 1)
  await noneAround()
  console.log('ok   and only Tor has talked to the relay')
  await anna.page.click('#call-settings')
  await anna.page.click('#tab-privacy')
  assert.equal(await anna.page.isDisabled('#set-tor'), true)
  await anna.page.click('#settings [data-close]')
  await anna.page.click('#leave')

  // ---------- Tor stops ----------
  await writeFile(join(folder, 'slow'), '')
  const [first] = (await log()).filter(l => l.startsWith('pid '))
  process.kill(Number(first.slice(4)))
  await until('it is seen that Tor has stopped', async () => (await status(anna)).startsWith('Forbinder til Tor'))
  await anna.page.fill('#text', 'Mens Tor var væk')
  await anna.page.press('#text', 'Enter')
  await anna.page.waitForTimeout(3000)
  await noneAround()
  await rm(join(folder, 'slow'))
  await until('it starts again, and the message arrives', async () => (await anna.page.locator('.message', {hasText: 'Mens Tor var væk'}).textContent()).includes('Leveret'), 60000)
  await noneAround()

  // ---------- Turned off and on ----------
  await anna.page.click('#open-settings')
  await anna.page.click('#tab-privacy')
  await until('it can be seen in settings', async () => (await anna.page.textContent('#tor-status')) === 'Forbundet til Tor.')
  await shot(anna, 't1-privacy')
  const before = (await through()).length
  await anna.page.uncheck('#set-tor')
  await until('it can be turned off', async () => (await status(anna)) === 'Online' && !(await anna.page.getAttribute('#connection', 'title')).includes('Tor'))
  assert.equal((await through()).length, before)
  assert.ok(relay.connections > before)
  console.log('ok   and then connects directly')
  await anna.page.check('#set-tor')
  await until('and on again', async () => (await status(anna)) === 'Online' && (await through()).length > before)
  await anna.page.click('#settings [data-close]')

  // ---------- Tor can't run ----------
  const count = relay.connections
  const carl = await launch('Carl', {env: {...env, OPENCALL_TOR: join(folder, 'findes-ikke')}, args})
  await until('it says so when Tor cannot run', async () => (await status(carl)) === 'Kan ikke forbinde til Tor')
  await until('with a way out', async () => (await carl.page.textContent('#notice')).includes('slå Tor fra'))
  await shot(carl, 't2-failed')
  await carl.page.waitForTimeout(2000)
  assert.equal(relay.connections, count)
  await carl.page.click('#open-settings')
  await carl.page.click('#tab-privacy')
  await carl.page.uncheck('#set-tor')
  await until('and it works without', async () => (await status(carl)) === 'Online')
})
