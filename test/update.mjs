// Installs nothing itself: takes the installed program, points it at a local folder holding a newer version,
// and checks that it downloads, installs and restarts as that version.
// Usage: node test/update.mjs <OpenCall.exe> <folder with latest.yml and setup> <expected version>
import {createReadStream} from 'node:fs'
import {mkdtemp, stat, writeFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {basename, dirname, join} from 'node:path'
import {_electron} from 'playwright-core'
import {createProfile} from './helpers.mjs'

const [exe, folder, expected] = process.argv.slice(2)
const server = createServer(async (req, res) => {
  const file = join(folder, basename(new URL(req.url, 'http://x').pathname))
  const info = await stat(file).catch(() => null)
  console.log('     asked for', basename(file), info ? '' : '(missing)')
  if (!info) return res.writeHead(404).end()
  res.writeHead(200, {'content-length': info.size})
  createReadStream(file).pipe(res)
}).listen(0, '127.0.0.1')
await new Promise(r => server.on('listening', r))
await writeFile(join(dirname(exe), 'resources', 'app-update.yml'),
  `provider: generic\nurl: http://127.0.0.1:${server.address().port}\nupdaterCacheDirName: opencall-updater\n`)

const start = async () => {
  const app = await _electron.launch({executablePath: exe, args: [`--user-data-dir=${await mkdtemp(join(tmpdir(), 'opencall-'))}`]})
  const page = await app.firstWindow()
  await createProfile(page, 'Anna')
  return {app, page}
}
const first = await start()
console.log('Installed:', await first.page.textContent('#version'))
await first.page.waitForSelector('#update:not([hidden])', {timeout: 90000})
console.log('Offered:', await first.page.textContent('#update'))
const closed = first.app.waitForEvent('close')
await first.page.click('#update').catch(() => {})
await closed

const deadline = Date.now() + 90000
let version = ''
while (Date.now() < deadline && version !== `Version ${expected}`) {
  await new Promise(r => setTimeout(r, 5000))
  try {
    const next = await start()
    version = await next.page.textContent('#version')
    await next.app.close()
  } catch (err) {
    console.log('     not ready yet:', err.message.split('\n')[0])
  }
}
console.log('After the update:', version)
server.close()
if (version !== `Version ${expected}`) process.exit(1)
console.log('PASS')
process.exit(0)
