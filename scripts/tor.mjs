// Fetches Tor for Windows from the Tor Project, to be packed with the program. To use a newer one, take the version from
// https://www.torproject.org/download/tor/ and the checksum from sha256sums-signed-build.txt in the same folder as the file.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {cp, mkdir, readFile, rm, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const VERSION = '16.0.4' // of Tor Browser, which the package follows. Tor itself is 0.4.9.18.
const SHA256 = 'a604c095282582fb7a466a47c945715f0ea148cbe8bbfe71a070970c702dbbd9'
const NAME = `tor-expert-bundle-windows-x86_64-${VERSION}.tar.gz`
// Old versions stay in the archive, but new ones may take a while to get there.
const FROM = ['https://dist.torproject.org/torbrowser', 'https://archive.torproject.org/tor-package-archive/torbrowser']

const vendor = fileURLToPath(new URL('../vendor', import.meta.url))
const file = join(vendor, NAME)
const isRight = data => createHash('sha256').update(data).digest('hex') === SHA256

const fetchTor = async () => {
  const problems = []
  for (const base of FROM) {
    try {
      const res = await fetch(`${base}/${VERSION}/${NAME}`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data = Buffer.from(await res.arrayBuffer())
      if (!isRight(data)) throw new Error('wrong checksum')
      return data
    } catch (err) {
      problems.push(`${base}: ${err.message}`)
    }
  }
  throw new Error(`Tor could not be fetched.\n${problems.join('\n')}`)
}

await mkdir(vendor, {recursive: true})
const had = await readFile(file).catch(() => null)
if (!had || !isRight(had)) await writeFile(file, await fetchTor())
const unpacked = join(vendor, 'unpacked')
await rm(unpacked, {recursive: true, force: true})
await mkdir(unpacked)
execFileSync('tar', ['-xzf', `../${NAME}`], {cwd: unpacked, stdio: 'inherit'})
// Only Tor itself and its licences: not the lists of countries, and not the helpers for getting around censorship.
await rm(join(vendor, 'tor'), {recursive: true, force: true})
await mkdir(join(vendor, 'tor'))
await cp(join(unpacked, 'tor', 'tor.exe'), join(vendor, 'tor', 'tor.exe'))
await cp(join(unpacked, 'docs'), join(vendor, 'tor', 'docs'), {recursive: true})
await rm(unpacked, {recursive: true})
console.log('Tor', VERSION, 'is ready')
