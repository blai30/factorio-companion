import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, it } from 'node:test'

import { loadSettings, readUserSettings } from '../src/config.ts'
import { GameService, UserError } from '../src/service.ts'

const VARIABLES = ['FACTORIO_EXE', 'FACTORIO_USER_DATA_DIR'] as const

describe('settings', () => {
  let dir: fs.DisposableTempDir
  let service: GameService
  const inherited = VARIABLES.map((name) => [name, process.env[name]] as const)
  const at = (...parts: string[]) => path.join(dir.path, ...parts)

  beforeEach(() => {
    for (const name of VARIABLES) delete process.env[name]
    dir = fs.mkdtempDisposableSync(path.join(os.tmpdir(), 'fc-settings-'))
    fs.mkdirSync(at('user', 'saves'), { recursive: true })
    fs.writeFileSync(at('user', 'saves', 'Base.zip'), 'zip')
    fs.writeFileSync(at('user', 'saves', '_autosave1.zip'), 'zip')
    fs.writeFileSync(at('factorio.exe'), '')
    service = new GameService(loadSettings({ appHome: at('app') }))
  })

  afterEach(() => {
    service.close()
    dir[Symbol.dispose]()
    for (const [name, value] of inherited) if (value !== undefined) process.env[name] = value
  })

  const choices = () => ({
    // Pasted with Windows' "Copy as path".
    factorio_exe: `"${at('factorio.exe')}"`,
    user_data_dir: at('user'),
    watched_save: 'Base',
    include_autosaves: false,
    reload_on_save: false,
  })

  it('watches the newest save by default', () => {
    assert.equal(service.settings.watchedSave, null)
    assert.equal(service.settings.includeAutosaves, true)
    assert.equal(service.settings.reloadOnSave, true)
  })

  it('applies changes right away and keeps them for the next start', () => {
    const report = service.updateSettings(choices())
    assert.deepEqual(report.saves, ['Base'])
    assert.equal(report.in_use.factorio_exe, at('factorio.exe'))
    assert.equal(service.settings.userDataDir, at('user'))
    assert.deepEqual(loadSettings({ appHome: at('app') }), service.settings)
  })

  it('lets environment variables win', () => {
    process.env.FACTORIO_USER_DATA_DIR = at('elsewhere')
    const report = service.updateSettings(choices())
    assert.equal(report.in_use.user_data_dir, at('elsewhere'))
    assert.deepEqual(report.locked, { factorio_exe: false, user_data_dir: true })
  })

  it("rejects paths that don't exist and an app folder inside the data folder", () => {
    for (const change of [
      { factorio_exe: at('missing.exe') },
      { user_data_dir: at('missing') },
      { user_data_dir: dir.path },
      { include_autosaves: 'yes' },
    ])
      assert.throws(() => service.updateSettings({ ...choices(), ...change }), UserError)
    assert.ok(!fs.existsSync(at('app', 'settings.json')))
  })

  it('falls back to the defaults when the file is damaged', () => {
    fs.mkdirSync(at('app'))
    fs.writeFileSync(at('app', 'settings.json'), '{')
    assert.equal(readUserSettings(at('app')).watched_save, null)
  })
})
