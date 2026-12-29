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
  type SaveInfo,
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

describe('reload on save', () => {
  type Launch = { save: string; reuseSnapshot: boolean }

  // Replaces only the step that starts Factorio.
  function backendFor(root: string, reloadOnSave: boolean) {
    const saves = path.join(root, 'user', 'saves')
    fs.mkdirSync(saves, { recursive: true })
    const write = (name: string, seconds: number) => {
      const file = path.join(saves, `${name}.zip`)
      fs.writeFileSync(file, 'zip')
      fs.utimesSync(file, seconds, seconds)
    }
    write('Base', 100)
    const settings = loadSettings({
      userDataDir: path.join(root, 'user'),
      appHome: path.join(root, 'app'),
      watchedSave: null,
      reloadOnSave,
    })
    const backend = new SnapshotBackend(settings)
    const launches: Launch[] = []
    const internals = backend as unknown as {
      proc: { exitCode: number | null; kill(): void } | null
      launch(save: SaveInfo, reuseSnapshot: boolean): Promise<void>
    }
    internals.launch = async (save, reuseSnapshot) => {
      launches.push({ save: save.name, reuseSnapshot })
      internals.proc = { exitCode: null, kill() {} }
      backend.loaded = save
    }
    const crash = () => {
      internals.proc = { exitCode: 1, kill() {} }
    }
    return { backend, settings, launches, write, crash }
  }

  it('reloads a changed save when on', async () => {
    using dir = tempDir()
    const { backend, launches, write } = backendFor(dir.path, true)
    await backend.ensureReady()
    write('Base', 200)
    await backend.ensureReady()
    assert.equal(launches.length, 2)
    assert.equal(backend.describe().newer_save, undefined)
  })

  it('keeps the copy and reports the newer save when off', async () => {
    using dir = tempDir()
    const { backend, launches, write } = backendFor(dir.path, false)
    await backend.ensureReady()
    assert.equal(backend.describe().newer_save, undefined)
    write('Base', 200)
    write('_autosave1', 300)
    await backend.ensureReady()
    assert.equal(launches.length, 1)
    assert.equal(backend.describe().saved_at, 100_000)
    assert.deepEqual(backend.describe().newer_save, { name: '_autosave1', saved_at: 300_000 })
  })

  it('loads the latest save when asked', async () => {
    using dir = tempDir()
    const { backend, launches, write } = backendFor(dir.path, false)
    await backend.ensureReady()
    write('Base', 200)
    const source = await backend.load(null)
    assert.deepEqual(launches.at(-1), { save: 'Base', reuseSnapshot: false })
    assert.equal(source.saved_at, 200_000)
    assert.equal(source.newer_save, undefined)
  })

  it('restarts a crashed copy from its snapshot when off', async () => {
    using dir = tempDir()
    const { backend, launches, write, crash } = backendFor(dir.path, false)
    await backend.ensureReady()
    write('Base', 200)
    crash()
    await backend.ensureReady()
    assert.deepEqual(launches.at(-1), { save: 'Base', reuseSnapshot: true })
    assert.equal(backend.describe().saved_at, 100_000)
  })

  it('keeps the copy through a settings change unless the save to watch changed', async () => {
    using dir = tempDir()
    const { backend, settings, launches, write } = backendFor(dir.path, true)
    await backend.ensureReady()
    settings.reloadOnSave = false
    write('Other', 200)
    await backend.applySettings(false, false)
    assert.equal(launches.length, 1)
    settings.watchedSave = 'Other'
    await backend.applySettings(false, true)
    assert.deepEqual(launches.at(-1), { save: 'Other', reuseSnapshot: false })
  })

  it('catches up when turned back on', async () => {
    using dir = tempDir()
    const { backend, settings, launches, write } = backendFor(dir.path, false)
    await backend.ensureReady()
    write('Base', 200)
    settings.reloadOnSave = true
    await backend.applySettings(false, false)
    assert.equal(launches.length, 2)
    assert.equal(backend.describe().saved_at, 200_000)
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
