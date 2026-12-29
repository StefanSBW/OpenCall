import {build} from 'esbuild'
import {cp, mkdir, readFile, rm, writeFile} from 'node:fs/promises'

const root = new URL('..', import.meta.url)
const path = p => new URL(p, root).pathname.replace(/^\/([A-Za-z]:)/, '$1')

await rm(path('dist'), {recursive: true, force: true})
await mkdir(path('dist'), {recursive: true})
await build({
  entryPoints: [path('src/renderer/app.js'), path('src/renderer/voice-worklet.js'), path('src/renderer/refill-worker.js')],
  bundle: true,
  format: 'esm',
  target: 'chrome140',
  outdir: path('dist'),
  legalComments: 'linked'
})

// The noise remover comes as JavaScript with WebAssembly inside, made for a page. We run it where the sound is, and only
// need the WebAssembly itself.
const rnnoise = await readFile(path('node_modules/@shiguredo/rnnoise-wasm/dist/rnnoise.js'), 'utf8')
const [wasm] = rnnoise.match(/AGFzbQ[A-Za-z0-9+/=]{100000,}/) ?? []
if (!wasm) throw new Error('No WebAssembly in rnnoise-wasm')
await writeFile(path('dist/rnnoise.wasm'), Buffer.from(wasm, 'base64'))
await cp(path('node_modules/@shiguredo/rnnoise-wasm/LICENSE'), path('dist/rnnoise.LICENSE.txt'))

// Emojis with their Danish names, in groups. Windows shows flags as letters, so they are left out.
const emojis = JSON.parse(await readFile(path('node_modules/emojibase-data/da/compact.json'), 'utf8'))
const FLAGS = 9
const groups = {}
// Windows gets new ones late, and shows an empty box until then.
const NEWEST = 14
const known = new Set(JSON.parse(await readFile(path('node_modules/emojibase-data/da/data.json'), 'utf8')).filter(e => e.version <= NEWEST).map(e => e.hexcode))
for (const {unicode, label, tags = [], group, order} of emojis.filter(e => known.has(e.hexcode)).sort((a, b) => a.order - b.order)) {
  if (group === undefined || group === 2 || group === FLAGS || order === undefined) continue
  ;(groups[group] ??= []).push([unicode, [label, ...tags].join(' ').toLowerCase()])
}
await writeFile(path('dist/emoji.json'), JSON.stringify(groups))

// Fonts for people's names. They come with the program, so a name looks the same to everyone.
await mkdir(path('dist/fonts'))
const fonts = Object.entries(JSON.parse(await readFile(path('package.json'), 'utf8')).devDependencies).map(([name]) => name).filter(name => name.startsWith('@fontsource'))
for (const name of fonts) {
  const short = name.split('/')[1]
  const file = `${short}-latin-${name.startsWith('@fontsource-variable') ? 'wght' : '400'}-normal.woff2`
  await cp(path(`node_modules/${name}/files/${file}`), path(`dist/fonts/${short}.woff2`))
  await cp(path(`node_modules/${name}/LICENSE`), path(`dist/fonts/${short}.LICENSE.txt`))
}

for (const f of ['index.html', 'style.css']) await cp(path(`src/renderer/${f}`), path(`dist/${f}`))
await cp(path('build/icon.png'), path('dist/icon.png'))
