import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'

import {
  buildCommand,
  copyIfChanged,
  GameError,
  listSaves,
  parseResponse,
  primeLua,
  SnapshotBackend,
} from '../src/backend.ts'
import { loadSettings } from '../src/config.ts'

function tempDir() {
  return fs.mkdtempDisposableSync(path.join(os.tmpdir(), 'fc-backend-'))
}

describe('backend', () => {
  it("embeds args in a Lua long string that can't be closed by the payload", () => {
    const args = { tag: 'weird ]] text ]=] here' }
    const cmd = buildCommand('out(args)', args)
    assert.ok(cmd.startsWith('/sc local args'))
    assert.ok(cmd.includes('[==['))
    assert.ok(cmd.includes(JSON.stringify(args)))
  })

  it('strips Lua chunk-name noise from errors', () => {
    const raw =
      'Cannot execute command. Error: [string "local args = helpers.json_to_table([[{"window..."]:40: Unknown surface \'x\'.\n'
    assert.throws(
      () => parseResponse(raw),
      (err: unknown) => err instanceof GameError && err.message === "Unknown surface 'x'."
    )
    assert.deepEqual(parseResponse('{"a": 1}\n'), { a: 1 })
  })

  it('refuses an app folder inside the Factorio data folder', () => {
    const user = path.join(os.tmpdir(), 'Factorio')
    assert.throws(
      () =>
        new SnapshotBackend(loadSettings({ userDataDir: user, appHome: path.join(user, 'app') })),
      GameError
    )
  })
})

describe('listSaves', () => {
  it('skips a save that disappears while listing', (context) => {
    using dir = tempDir()
    fs.writeFileSync(path.join(dir.path, 'MyGame.zip'), 'zip')
    context.mock.method(fs, 'readdirSync', () => ['MyGame.zip', '_autosave1.bak.zip'])
    assert.deepEqual(
      listSaves(dir.path).map((save) => save.name),
      ['MyGame']
    )
  })
})

describe('copyIfChanged', () => {
  it('copies a new file, skips an unchanged one, and recopies a changed one', async () => {
    using dir = tempDir()
    const src = path.join(dir.path, 'mod.zip')
    const dst = path.join(dir.path, 'copy.zip')
    fs.writeFileSync(src, 'one')
    assert.equal(await copyIfChanged(src, dst), true)
    assert.equal(fs.readFileSync(dst, 'utf8'), 'one')
    assert.equal(await copyIfChanged(src, dst), false)
    fs.writeFileSync(src, 'longer')
    assert.equal(await copyIfChanged(src, dst), true)
    assert.equal(fs.readFileSync(dst, 'utf8'), 'longer')
  })
})

describe('source state', () => {
  function backendFor(root: string, onState?: () => void) {
    const settings = loadSettings({
      factorioExe: null,
      userDataDir: path.join(root, 'user'),
      appHome: path.join(root, 'app'),
    })
    return new SnapshotBackend(settings, onState)
  }

  it('starts out loading', () => {
    using dir = tempDir()
    const source = backendFor(dir.path).describe()
    assert.equal(source.state, 'loading')
    assert.equal(source.app_folder, path.join(dir.path, 'app'))
  })

  it('reports an error when there are no saves', async () => {
    using dir = tempDir()
    const backend = backendFor(dir.path)
    await assert.rejects(backend.ensureReady(), GameError)
    const source = backend.describe()
    assert.equal(source.state, 'error')
    assert.match(source.error ?? '', /No saves found/)
  })

  it('reports an error and notifies when the load fails', async () => {
    using dir = tempDir()
    fs.mkdirSync(path.join(dir.path, 'user', 'saves'), { recursive: true })
    fs.writeFileSync(path.join(dir.path, 'user', 'saves', 'MyGame.zip'), 'zip')
    const states: string[] = []
    const backend = backendFor(dir.path, () => states.push(backend.describe().state))
    await assert.rejects(backend.ensureReady(), /factorio\.exe/)
    assert.deepEqual(states, ['loading', 'error'])
    assert.equal(backend.describe().save, undefined)
  })

  it("doesn't retry a failed save until it changes", async () => {
    using dir = tempDir()
    const save = path.join(dir.path, 'user', 'saves', 'MyGame.zip')
    fs.mkdirSync(path.dirname(save), { recursive: true })
    fs.writeFileSync(save, 'zip')
    const states: string[] = []
    const backend = backendFor(dir.path, () => states.push(backend.describe().state))
    const first = await backend.ensureReady().catch((err: unknown) => err)
    assert.ok(first instanceof GameError)
    await assert.rejects(backend.ensureReady(), (err: unknown) => err === first)
    assert.deepEqual(states, ['loading', 'error'])
    const later = new Date(Date.now() + 60_000)
    fs.utimesSync(save, later, later)
    await assert.rejects(backend.ensureReady(), /factorio\.exe/)
    assert.deepEqual(states, ['loading', 'error', 'loading', 'error'])
  })

  it('refuses to load after close', async () => {
    using dir = tempDir()
    fs.mkdirSync(path.join(dir.path, 'user', 'saves'), { recursive: true })
    fs.writeFileSync(path.join(dir.path, 'user', 'saves', 'MyGame.zip'), 'zip')
    const states: string[] = []
    const backend = backendFor(dir.path, () => states.push(backend.describe().state))
    backend.close()
    await assert.rejects(
      backend.ensureReady(),
      (err: unknown) => err instanceof GameError && err.message === 'The app is shutting down.'
    )
    assert.ok(!states.includes('loading'))
  })
})

describe('primeLua', () => {
  const client = (...responses: string[]) => ({
    execute: async () => responses.shift() ?? '',
  })

  it('reports commands already used when the first command runs', async () => {
    assert.equal(await primeLua(client('factorio-companion-ready\n')), true)
  })

  it('reports commands not used when Factorio asks to repeat the first command', async () => {
    assert.equal(await primeLua(client('', 'factorio-companion-ready\n')), false)
  })

  it('fails when Lua never runs', async () => {
    await assert.rejects(primeLua(client('', '', '')), GameError)
  })
})
