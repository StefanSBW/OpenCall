import {build} from 'esbuild'
import {cp, mkdir, rm} from 'node:fs/promises'

const root = new URL('..', import.meta.url)
const path = p => new URL(p, root).pathname.replace(/^\/([A-Za-z]:)/, '$1')

await rm(path('dist'), {recursive: true, force: true})
await mkdir(path('dist'), {recursive: true})
await build({
  entryPoints: [path('src/renderer/app.js')],
  bundle: true,
  format: 'esm',
  target: 'chrome140',
  outfile: path('dist/app.js'),
  legalComments: 'linked'
})
for (const f of ['index.html', 'style.css']) await cp(path(`src/renderer/${f}`), path(`dist/${f}`))
await cp(path('build/icon.png'), path('dist/icon.png'))
