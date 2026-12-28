// Builds the release folder: the bundled server, its Lua queries, and the built dashboard.
//   node scripts/package.ts            writes dist/factorio-companion
//   node scripts/package.ts --install  also copies it to %LOCALAPPDATA%\Programs\factorio-companion
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'

import { build } from 'vite'

const { values } = parseArgs({ options: { install: { type: 'boolean' } } })
const root = path.resolve(import.meta.dirname, '..')
const output = path.join(root, 'dist', 'factorio-companion')

fs.rmSync(output, { recursive: true, force: true })

// The server keeps its place next to web/ and package.json, the same as src/ in the repo.
await build({
  configFile: false,
  root,
  logLevel: 'warn',
  build: {
    ssr: 'src/index.ts',
    outDir: path.join(output, 'server'),
    target: 'node26',
    license: { fileName: 'THIRD_PARTY_LICENSES.md' },
    rolldownOptions: { output: { entryFileNames: 'index.js', codeSplitting: false } },
  },
  // Vite is only used from the repo (--dev and rebuilding the dashboard).
  ssr: { noExternal: true, external: ['vite'] },
})
await build({
  configFile: path.join(root, 'vite.config.ts'),
  logLevel: 'warn',
  build: {
    outDir: path.join(output, 'web', 'dist'),
    emptyOutDir: true,
    license: { fileName: 'THIRD_PARTY_LICENSES.md' },
  },
})

// Vite only lists bundled JavaScript, so the fonts' licenses are added here.
for (const font of [
  '@fontsource-variable/geist',
  '@fontsource-variable/jetbrains-mono',
  '@fontsource/titillium-web',
])
  fs.appendFileSync(
    path.join(output, 'web', 'dist', 'THIRD_PARTY_LICENSES.md'),
    `\n## ${font}\n\n${fs.readFileSync(path.join(root, 'node_modules', font, 'LICENSE'), 'utf8')}`
  )

fs.cpSync(path.join(root, 'src', 'lua'), path.join(output, 'server', 'lua'), { recursive: true })
for (const file of ['LICENSE', 'README.md', 'CHANGELOG.md'])
  fs.copyFileSync(path.join(root, file), path.join(output, file))
fs.copyFileSync(
  path.join(root, 'scripts', 'factorio-companion.cmd'),
  path.join(output, 'factorio-companion.cmd')
)

const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const { name, version, description, license, author, homepage, repository, type, engines } =
  manifest
fs.writeFileSync(
  path.join(output, 'package.json'),
  `${JSON.stringify({ name, version, description, license, author, homepage, repository, type, engines }, null, 2)}\n`
)
console.log(`Built ${name} ${version} in ${output}`)

if (values.install) {
  const programs = path.join(
    process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'),
    'Programs'
  )
  const target = path.join(programs, name)
  // Emptied instead of removed: Windows locks the folder itself while the app runs from it.
  for (const folder of ['server', 'web'])
    fs.rmSync(path.join(target, folder), { recursive: true, force: true })
  fs.cpSync(output, target, { recursive: true })
  console.log(`Installed to ${target}. Restart the app if it's running.`)
}
