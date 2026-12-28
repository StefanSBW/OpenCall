// Pictures, shared files, encryption on disk and backups, between two real copies of OpenCall and a local relay.
import assert from 'node:assert/strict'
import {createHash, randomBytes} from 'node:crypto'
import {appendFile, mkdir, mkdtemp, readdir, readFile, stat, writeFile} from 'node:fs/promises'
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

const launch = async (name, folder, {fresh = !folder} = {}) => {
  const profile = folder ?? (await mkdtemp(join(work, `${name}-`)))
  const downloads = join(profile, 'hentet')
  await mkdir(downloads, {recursive: true})
  const app = await _electron.launch({
    args: [root, `--user-data-dir=${profile}`, '--no-sandbox', '--disable-gpu', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
    env: {...process.env, OPENCALL_RELAYS: relay.url, NODE_OPTIONS: ''}
  })
  const page = await app.firstWindow()
  await app.evaluate(({app}, dir) => app.setPath('downloads', dir), downloads)
  const problems = []
  page.on('console', m => ['error', 'warning'].includes(m.type()) && problems.push(m.text()))
  page.on('pageerror', e => problems.push(String(e)))
  if (fresh) await createProfile(page, name)
  const person = {app, page, name, profile, downloads, problems}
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
const row = (p, name) => p.page.locator('button.contact', {hasText: name})
const share = (p, name) => p.page.locator('.file', {hasText: name})
const hash = async file => createHash('sha256').update(await readFile(file)).digest('hex')
const saveDialog = (p, file) => p.app.evaluate(({dialog}, filePath) => { dialog.showSaveDialog = async () => ({canceled: false, filePath}) }, file)
/** Is this text anywhere in the program's folder, in the clear? */
const onDisk = async (dir, text) => {
  const files = await readdir(dir, {recursive: true, withFileTypes: true})
  for (const f of files) {
    if (!f.isFile()) continue
    const data = await readFile(join(f.parentPath, f.name)).catch(() => Buffer.alloc(0))
    if (data.includes(Buffer.from(text)) || data.includes(Buffer.from(text, 'utf16le'))) return join(f.parentPath, f.name)
  }
  return false
}

try {
  let [anna, bo] = await Promise.all(['Anna', 'Bo'].map(n => launch(n)))
  await addEachOther(anna, bo)

  // ---------- Pictures ----------
  const png = await readFile(join(root, 'build', 'icon.png'))
  // A small animated GIF with two frames.
  const gif = Buffer.from('R0lGODlhAgACAIAAAP8AAAAA/yH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAAgACAAACAoRRACH5BAAKAAAALAAAAAACAAIAgAAA//8AAAIChFEAOw==', 'base64')
  await row(anna, 'Bo').click()
  await anna.page.setInputFiles('#chat-file', [{name: 'logo.png', mimeType: 'image/png', buffer: png}, {name: 'sjov.gif', mimeType: 'image/gif', buffer: gif}])
  await anna.page.waitForSelector('.attachment >> nth=1')
  await until('they are shown before they are sent', () => anna.page.$$eval('.attachment img', all => all.every(i => i.complete && i.naturalWidth > 0)))
  await shot(anna, 'f1-attached')
  await anna.page.fill('#text', 'hemmeligbesked-æøå')
  await anna.page.press('#text', 'Enter')
  await row(bo, 'Anna').click()
  const loaded = p => p.page.$$eval('.photo img', all => all.filter(i => i.complete && i.naturalWidth > 0).length)
  await until('Bo sees both pictures', async () => (await loaded(bo)) === 2)
  await until('the text follows', () => bo.page.locator('.message', {hasText: 'hemmeligbesked'}).isVisible())
  await until('Anna sees them too', async () => (await loaded(anna)) === 2)
  await shot(bo, 'f2-pictures')
  await bo.page.locator('.photo').first().click()
  await saveDialog(bo, join(work, 'gemt.png'))
  await bo.page.click('#save-picture')
  await until('a saved picture is the original', async () => (await readFile(join(work, 'gemt.png'))).equals(png))
  await bo.page.click('#viewer [data-close]')

  await close(bo)
  await until('Anna sees that Bo left', async () => (await anna.page.textContent('#talk-status')) === 'Offline')
  await anna.page.setInputFiles('#chat-file', {name: 'senere.png', mimeType: 'image/png', buffer: png})
  await anna.page.click('#send')
  await until('a picture for someone offline is sent', async () => (await anna.page.locator('.message.mine small').last().textContent()).includes('Sendt'))
  bo = await launch('Bo', bo.profile)
  await row(bo, 'Anna').click()
  await until('and fetched when both are online', async () => (await loaded(bo)) === 3)

  // ---------- Shared files ----------
  const film = join(work, 'film.mkv')
  await writeFile(film, randomBytes(150 * 1024 * 1024 + 12345))
  await anna.page.click('#open-files')
  await anna.page.setInputFiles('#any-file', film)
  await anna.page.locator('#invitees input').check()
  await shot(anna, 'f3-share')
  await anna.page.click('#invite-ring')
  await until('Bo is told about the file', async () => (await bo.page.textContent('#open-files .badge')) === '1')
  assert.equal(await bo.page.locator('.message', {hasText: 'film.mkv'}).count(), 0)
  await bo.page.click('#open-files')
  await shot(bo, 'f4-offered')
  assert.deepEqual(await readdir(bo.downloads), [])
  const started = Date.now()
  await share(bo, 'film.mkv').getByText('Hent', {exact: true}).click()
  await until('it is on its way', () => share(bo, 'film.mkv').locator('progress').isVisible())
  await shot(bo, 'f5-downloading')
  await share(bo, 'film.mkv').getByText('Stop').click()
  await until('Bo can stop it', () => share(bo, 'film.mkv').getByText('Hent', {exact: true}).isVisible())
  await bo.page.waitForTimeout(500)
  const half = (await stat(join(bo.downloads, 'film.mkv.del'))).size
  assert.ok(half > 0 && half < 150e6, `half: ${half}`)
  await close(bo)
  bo = await launch('Bo', bo.profile)
  await bo.page.click('#open-files')
  await share(bo, 'film.mkv').getByText('Hent', {exact: true}).click()
  await until('it goes on after a restart', () => share(bo, 'film.mkv').getByText('Vis i mappe').isVisible(), 60000)
  assert.equal(await hash(join(bo.downloads, 'film.mkv')), await hash(film))
  console.log(`     the file is identical, ${Math.round(half / 1e6)} MB was kept, ${Date.now() - started} ms in all`)
  await until('Anna sees that Bo has it', async () => (await share(anna, 'film.mkv').textContent()).includes('Hentet af Bo · Deles ikke længere'))
  assert.deepEqual(JSON.parse(await readFile(join(anna.profile, 'shares.json'), 'utf8')).mine, {})
  assert.equal(await hash(film), await hash(join(bo.downloads, 'film.mkv')), 'the original is untouched')
  await shot(anna, 'f6-shared')

  const notes = join(work, 'noter.txt')
  await writeFile(notes, 'første udgave')
  await anna.page.setInputFiles('#any-file', notes)
  await anna.page.locator('#invitees input').check()
  await anna.page.click('#invite-ring')
  await share(bo, 'noter.txt').waitFor()
  await appendFile(notes, ' og noget, der ikke skulle deles')
  await share(bo, 'noter.txt').getByText('Hent', {exact: true}).click()
  await until('a file that has changed is not handed out', async () => (await share(bo, 'noter.txt').textContent()).includes('Deles ikke længere'))
  await anna.page.setInputFiles('#any-file', join(root, 'package.json'))
  await anna.page.locator('#invitees input').check()
  await anna.page.click('#invite-ring')
  await share(bo, 'package.json').waitFor()
  await share(anna, 'package.json').getByText('Stop deling').click()
  await until('Anna can take a file back', async () => (await share(bo, 'package.json').textContent()).includes('Deles ikke længere'))
  assert.ok((await stat(film)).size > 0 && (await stat(notes)).size > 0, 'originals are untouched')

  // ---------- On disk ----------
  await anna.page.click('#add-contact')
  await anna.page.click('#adder [data-close]')
  await close(bo)
  for (const text of ['hemmeligbesked', 'hemmeligbesked-æøå', 'sjov.gif']) assert.equal(await onDisk(bo.profile, text), false)
  assert.equal(await onDisk(join(bo.profile, 'files'), png.subarray(200, 240).toString('latin1')), false)
  console.log('ok   messages and pictures are not readable on disk')

  // ---------- Backup ----------
  const copy = join(work, 'OpenCall.ocbackup')
  await saveDialog(anna, copy)
  await anna.page.click('#hint-open')
  await anna.page.waitForSelector('#backup[open]') // the key is made and saved first
  const key = await anna.page.inputValue('#recovery-key')
  await anna.page.click('#save-backup')
  await until('the backup is saved', async () => (await anna.page.textContent('#backup-status')).includes(copy))
  await shot(anna, 'f7-backup')
  await anna.page.click('#backup [data-close]')
  assert.equal((await readFile(copy)).includes('hemmeligbesked'), false)
  await close(anna) // the old computer is gone

  let ny = await launch('Ny', null, {fresh: false})
  await ny.page.click('#welcome-restore')
  await ny.page.setInputFiles('#restore-file', copy)
  await ny.page.fill('#restore-key', key.replace(/^./, c => (c === 'a' ? 'b' : 'a')))
  await ny.page.click('#restore-start')
  await until('a wrong key is refused', async () => (await ny.page.textContent('#restore-error')).includes('passer ikke'))
  await ny.page.fill('#restore-key', key)
  await shot(ny, 'f8-restore')
  await ny.page.click('#restore-start')
  await ny.page.waitForSelector('#app:not([hidden])')
  assert.equal(await ny.page.textContent('#me b'), 'Anna')
  await row(ny, 'Bo').click()
  await until('the conversation is back on another computer', () => ny.page.locator('.message', {hasText: 'hemmeligbesked'}).isVisible())
  bo = await launch('Bo', bo.profile)
  await ny.page.fill('#text', 'Jeg er tilbage')
  await ny.page.press('#text', 'Enter')
  await until('Bo still knows her', () => row(bo, 'Anna').locator('small', {hasText: 'Jeg er tilbage'}).first().isVisible())

  // ---------- Old pictures ----------
  await row(bo, 'Anna').click()
  await until('the pictures are still here', async () => (await loaded(bo)) === 3)
  await bo.page.clock.install({time: Date.now() + 31 * 86_400_000})
  await bo.page.reload()
  await row(bo, 'Anna').click()
  await until('pictures are gone after 30 days, but not messages', async () =>
    (await loaded(bo)) === 0 && (await bo.page.locator('.photo', {hasText: 'findes ikke længere'}).count()) === 3 && bo.page.locator('.message', {hasText: 'hemmeligbesked'}).isVisible())
  assert.deepEqual(await readdir(join(bo.profile, 'files')), [])
  assert.ok((await stat(join(work, 'gemt.png'))).size > 0 && (await stat(join(bo.downloads, 'film.mkv'))).size > 0)
  console.log('ok   what Bo saved is still there')
  for (const p of open) console.log(`     ${p.name}'s warnings:`, [...new Set(p.problems)].slice(0, 8))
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
