// Checks for .github/workflows/udgiv.yml. Publishes nothing itself.
// node scripts/release.mjs version          is this main, and is the version in package.json newer than the released one?
// node scripts/release.mjs files <folder>   are the three files there, and does latest.yml describe the installer?
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {appendFileSync, readFileSync, readdirSync} from 'node:fs'
import {join} from 'node:path'

const [command, folder] = process.argv.slice(2)
const {version} = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)))

const stop = message => {
  console.log(`::error::${message}`)
  process.exit(1)
}

const isNewer = (a, b) => {
  const [x, y] = [a, b].map(v => v.split('.').map(Number))
  const i = x.findIndex((n, k) => n !== y[k])
  return i >= 0 && x[i] > y[i]
}

const checkVersion = () => {
  const {GITHUB_REF, GITHUB_REPOSITORY, GITHUB_OUTPUT} = process.env
  if (GITHUB_REF !== 'refs/heads/main') stop('Vælg "main" under "Run workflow". Der udgives kun fra main.')
  if (!/^\d+\.\d+\.\d+$/.test(version)) stop(`Versionen i package.json skal være tre tal som 1.2.3, men er ${version}.`)
  const api = path => execFileSync('gh', ['api', `repos/${GITHUB_REPOSITORY}/${path}`], {encoding: 'utf8'})
  // The same release that the installed programs look at: the newest one that isn't a pre-release.
  const latest = JSON.parse(api('releases/latest')).tag_name.replace(/^v/, '')
  if (!isNewer(version, latest)) {
    stop(`Der er ikke noget nyt at udgive: main er version ${version}, og ${latest} er allerede udgivet. Hæv "version" i package.json først.`)
  }
  if (JSON.parse(api(`git/matching-refs/tags/v${version}`)).some(({ref}) => ref === `refs/tags/v${version}`)) {
    stop(`Mærket v${version} findes allerede på GitHub. Slet det, eller hæv "version" i package.json.`)
  }
  if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `version=${version}\n`)
  console.log(`Klar: ${version} afløser ${latest}`)
}

const checkFiles = () => {
  const setup = `OpenCall-Setup-${version}.exe`
  const expected = [setup, `${setup}.blockmap`, 'latest.yml'].sort()
  const found = readdirSync(folder).sort()
  if (found.join() !== expected.join()) stop(`Forventede ${expected.join(', ')}, men fandt ${found.join(', ')}.`)
  const latest = readFileSync(join(folder, 'latest.yml'), 'utf8')
  const field = name => latest.match(new RegExp(`^${name}: ['"]?([^'"\\r\\n]+)`, 'm'))?.[1]
  const sha512 = createHash('sha512').update(readFileSync(join(folder, setup))).digest('base64')
  if (field('version') !== version) stop(`latest.yml er for version ${field('version')}, ikke ${version}.`)
  if (field('path') !== setup) stop(`latest.yml peger på ${field('path')}, ikke ${setup}.`)
  if (field('sha512') !== sha512) stop(`Kontrolsummen i latest.yml passer ikke til ${setup}.`)
  console.log(`De tre filer til ${version} er i orden`)
}

if (command === 'version') checkVersion()
else if (command === 'files' && folder) checkFiles()
else stop('Brug: release.mjs version | files <mappe>')
