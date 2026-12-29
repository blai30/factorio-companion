/*
Game backend.

SnapshotBackend copies your newest (or chosen) save into a private working folder and loads that *copy* in a hidden,
headless Factorio server that only listens on localhost. Nothing in your Factorio user-data folder (saves,
mods, settings, blueprints) is ever written to.
*/
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import crypto from 'node:crypto'
import dgram from 'node:dgram'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { factorioDataDir, modsDir, savesDir, type Settings } from './config.ts'
import { playthroughId } from './playthrough.ts'
import { RconClient, RconError } from './rcon.ts'
import type { SourceInfo } from './shared/types.ts'

const LUA_ERROR_PREFIX = 'Cannot execute command. Error:'
const LUA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'lua')
const luaCache = new Map<string, string>()

export class GameError extends Error {}

const shuttingDown = () => new GameError('The app is shutting down.')

export function loadLua(name: string): string {
  let text = luaCache.get(name)
  if (text === undefined) {
    text = fs.readFileSync(path.join(LUA_DIR, `${name}.lua`), 'utf8')
    luaCache.set(name, text)
  }
  return text
}

export function luaLongString(text: string): string {
  let level = 0
  while (text.includes(`]${'='.repeat(level)}]`)) level++
  const eq = '='.repeat(level)
  return `[${eq}[${text}]${eq}]`
}

export function buildCommand(body: string, args: Record<string, unknown> = {}): string {
  const prelude = loadLua('prelude').replace('__ARGS__', () => luaLongString(JSON.stringify(args)))
  // Factorio only recognizes the command if the first line has content after "/sc ".
  return '/sc ' + prelude.trimStart() + '\n' + body
}

export function parseResponse(raw: string): unknown {
  const text = raw.trim()
  if (text.startsWith(LUA_ERROR_PREFIX)) {
    // Strip the chunk-name noise ('[string "local args = ..."]:40: ') from Lua errors.
    const message = text
      .slice(LUA_ERROR_PREFIX.length)
      .trim()
      .replace(/^\[string ".*?"\]:\d+:\s*/s, '')
    throw new GameError(message)
  }
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

/**
 * Runs a no-op until Lua works. Returns whether the first command ran, which means the save already had console
 * commands used: on a save that still has achievements enabled, Factorio refuses the first `/sc` and asks to repeat it.
 */
export async function primeLua(client: Pick<RconClient, 'execute'>): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    if (
      (await client.execute("/sc rcon.print('factorio-companion-ready')")).trim() ===
      'factorio-companion-ready'
    )
      return i === 0
  }
  throw new GameError('The game did not execute Lua commands over RCON.')
}

export type SaveInfo = {
  path: string
  name: string
  mtimeMs: number
  size: number
}

export function listSaves(dir: string): SaveInfo[] {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.zip'))
    .flatMap((f) => {
      const full = path.join(dir, f)
      // Factorio renames and deletes autosaves while rotating them, so a listed file can already be gone.
      const st = fs.statSync(full, { throwIfNoEntry: false })
      return st?.isFile()
        ? [{ path: full, name: f.slice(0, -4), mtimeMs: st.mtimeMs, size: st.size }]
        : []
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs)
}

async function freePort(kind: 'tcp' | 'udp'): Promise<number> {
  if (kind === 'tcp') {
    return new Promise((resolve, reject) => {
      const server = net.createServer()
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const port = (server.address() as net.AddressInfo).port
        server.close(() => resolve(port))
      })
    })
  }
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4')
    socket.once('error', reject)
    socket.bind(0, '127.0.0.1', () => {
      const port = socket.address().port
      socket.close(() => resolve(port))
    })
  })
}

export async function copyIfChanged(src: string, dst: string): Promise<boolean> {
  const source = await fsp.stat(src)
  const target = await fsp.stat(dst).catch(() => null)
  if (
    target &&
    source.size === target.size &&
    Math.trunc(source.mtimeMs / 1000) === Math.trunc(target.mtimeMs / 1000)
  )
    return false
  await fsp.copyFile(src, dst)
  await fsp.utimes(dst, source.atime, source.mtime)
  return true
}

/** The newest of the chosen save and, with autosaves included, the autosaves from the same playthrough. */
export function newestOfPlaythrough(
  saves: SaveInfo[],
  chosen: SaveInfo,
  includeAutosaves: boolean
): SaveInfo {
  const id = includeAutosaves ? playthroughId(chosen.path) : null
  if (id === null) return chosen
  return (
    saves.find(
      (save) =>
        save.mtimeMs > chosen.mtimeMs &&
        save.name.startsWith('_autosave') &&
        playthroughId(save.path) === id
    ) ?? chosen
  )
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function isInside(child: string, parent: string): boolean {
  const rel = path.relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

export class SnapshotBackend {
  private settings: Settings
  private home: string
  private proc: ChildProcess | null = null
  private client: RconClient | null = null
  loaded: SaveInfo | null = null
  /** With reloading on save turned off, the save that load_save without a name would load, when it's newer than the loaded one. */
  private newerSave: SaveInfo | null = null
  /** Goes up every time a fresh copy starts, including restarts of the same save after a crash. */
  loadCount = 0
  /** Save picked with load_save. Overrides the watched save until it's cleared or the app restarts. */
  pinnedSave: string | null = null
  /** Whether the loaded save had console commands used before this app ran any. Null until a save loads. */
  commandsUsedBefore: boolean | null = null
  /** game.ticks_played minus game.tick, measured at load before pausing. Constant while the game runs; ticks_played keeps counting while paused. Null until a save loads. */
  ticksPlayedOffset: number | null = null
  // Serializes start/stop/queries so concurrent callers (MCP + dashboard) never race a reload.
  private chain: Promise<unknown> = Promise.resolve()
  private state: SourceInfo['state'] = 'loading'
  private error: string | null = null
  private loadMs: number | null = null
  // The last save that failed to load, so queries don't relaunch Factorio until it changes.
  private failed: { key: string; error: Error } | null = null
  private closed = false
  private readonly onState: () => void

  constructor(settings: Settings, onState: () => void = () => {}) {
    this.settings = settings
    this.onState = onState
    this.home = path.resolve(settings.appHome)
    this.assertHomeOutside(settings.userDataDir)
  }

  /** Safety: the working folder must never be (or be inside) the real Factorio user-data folder. */
  assertHomeOutside(userDataDir: string): void {
    if (isInside(this.home, path.resolve(userDataDir))) {
      throw new GameError(
        `Refusing to use ${this.home} as the app folder because it is inside your Factorio data folder.`
      )
    }
  }

  private setState(state: SourceInfo['state'], error: string | null = null): void {
    this.state = state
    this.error = error
    this.onState()
  }

  private locked<T>(fn: () => Promise<T>): Promise<T> {
    const guarded = () => (this.closed ? Promise.reject(shuttingDown()) : fn())
    const result = this.chain.then(guarded, guarded)
    this.chain = result.catch(() => undefined)
    return result
  }

  private get pidFile() {
    return path.join(this.home, 'server.pid')
  }

  private killStale(): void {
    if (!fs.existsSync(this.pidFile)) return
    const pid = Number(fs.readFileSync(this.pidFile, 'utf8').trim())
    if (pid) {
      try {
        if (process.platform === 'win32') {
          const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], {
            encoding: 'utf8',
          }).toLowerCase()
          if (out.includes('factorio'))
            execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
        } else {
          const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8')
          if (cmdline.includes('factorio')) process.kill(pid, 'SIGKILL')
        }
      } catch {
        // Process already gone.
      }
    }
    fs.rmSync(this.pidFile, { force: true })
  }

  private get snapshotFile() {
    return path.join(this.home, 'saves', 'snapshot.zip')
  }

  private pickSave(pinned = this.pinnedSave): SaveInfo {
    const saves = listSaves(savesDir(this.settings))
    if (saves.length === 0) throw new GameError(`No saves found in ${savesDir(this.settings)}.`)
    const { watchedSave, includeAutosaves } = this.settings
    const name = pinned ?? watchedSave
    if (name) {
      const match = saves.find((s) => s.name === name)
      if (!match)
        throw new GameError(
          `Save '${name}' not found. Available: ${saves
            .slice(0, 15)
            .map((s) => s.name)
            .join(', ')}`
        )
      return pinned ? match : newestOfPlaythrough(saves, match, includeAutosaves)
    }
    return saves[0]!
  }

  private updateNewerSave(loaded: SaveInfo): void {
    let newer: SaveInfo | null = null
    try {
      const latest = this.pickSave(null)
      if (latest.mtimeMs > loaded.mtimeMs) newer = latest
    } catch {
      // The watched save is gone. The loaded copy still works.
    }
    if (newer?.path === this.newerSave?.path && newer?.mtimeMs === this.newerSave?.mtimeMs) return
    this.newerSave = newer
    this.onState()
  }

  private async prepareRuntime(save: SaveInfo): Promise<string> {
    const exe = this.settings.factorioExe
    if (!exe || !fs.existsSync(exe))
      throw new GameError('Could not find factorio.exe. Set its full path in Settings.')
    fs.mkdirSync(path.join(this.home, 'saves'), { recursive: true })
    const mods = path.join(this.home, 'mods')
    fs.mkdirSync(mods, { recursive: true })

    // Copy (never link) mod configuration and any third-party mod zips so the snapshot matches your game.
    const userMods = modsDir(this.settings)
    if (fs.existsSync(userMods)) {
      for (const entry of await fsp.readdir(userMods, { withFileTypes: true })) {
        const name = entry.name
        if (
          entry.isFile() &&
          (name.endsWith('.zip') || name === 'mod-list.json' || name === 'mod-settings.dat')
        ) {
          await copyIfChanged(path.join(userMods, name), path.join(mods, name))
        }
      }
    }

    const dataDir = factorioDataDir(exe)
    fs.writeFileSync(
      path.join(this.home, 'config.ini'),
      `[path]\nread-data=${dataDir.replaceAll('\\', '/')}\nwrite-data=${this.home.replaceAll('\\', '/')}\n`
    )
    const template = JSON.parse(
      fs.readFileSync(path.join(dataDir, 'server-settings.example.json'), 'utf8')
    )
    Object.assign(template, {
      name: 'factorio-companion snapshot',
      description: 'Private read-only analysis copy',
      visibility: { public: false, lan: false },
      require_user_verification: false,
      max_players: 1,
      game_password: crypto.randomBytes(16).toString('hex'),
      auto_pause: false,
      autosave_interval: 0,
      autosave_slots: 0,
      only_admins_can_pause_the_game: true,
    })
    fs.writeFileSync(
      path.join(this.home, 'server-settings.json'),
      JSON.stringify(template, null, 2)
    )

    // Don't copy a save Factorio is still writing: wait until its size/mtime stop changing.
    for (let i = 0; i < 30; i++) {
      const first = await fsp.stat(save.path)
      await sleep(500)
      const second = await fsp.stat(save.path)
      if (
        first.size === second.size &&
        first.mtimeMs === second.mtimeMs &&
        Date.now() - second.mtimeMs > 1000
      )
        break
    }
    const snapshot = this.snapshotFile
    const tmp = snapshot + '.tmp'
    await fsp.copyFile(save.path, tmp)
    await fsp.rename(tmp, snapshot)
    return snapshot
  }

  private async start(save: SaveInfo, reuseSnapshot: boolean): Promise<void> {
    this.setState('loading')
    const started = performance.now()
    await this.launch(save, reuseSnapshot)
    this.loadMs = Math.round(performance.now() - started)
    this.newerSave = null
    this.setState('ready')
  }

  private async launch(save: SaveInfo, reuseSnapshot: boolean): Promise<void> {
    this.stop()
    this.commandsUsedBefore = null
    this.ticksPlayedOffset = null
    this.killStale()
    const snapshot = reuseSnapshot ? this.snapshotFile : await this.prepareRuntime(save)
    const gamePort = await freePort('udp')
    const rconPort = await freePort('tcp')
    // Last await before spawning: the app may have closed while preparing.
    if (this.closed) throw shuttingDown()
    const password = crypto.randomBytes(24).toString('base64url')
    const logPath = path.join(this.home, 'server.log')
    const logFd = fs.openSync(logPath, 'w')
    console.error(
      `[factorio-companion] Starting headless snapshot server for ${path.basename(save.path)}`
    )
    const proc = spawn(
      this.settings.factorioExe!,
      [
        '--config',
        path.join(this.home, 'config.ini'),
        '--mod-directory',
        path.join(this.home, 'mods'),
        '--start-server',
        snapshot,
        '--server-settings',
        path.join(this.home, 'server-settings.json'),
        '--bind',
        `127.0.0.1:${gamePort}`,
        '--rcon-bind',
        `127.0.0.1:${rconPort}`,
        '--rcon-password',
        password,
        '--disable-audio',
      ],
      { cwd: this.home, stdio: ['ignore', logFd, logFd], windowsHide: true }
    )
    fs.closeSync(logFd)
    this.proc = proc
    try {
      // Keep the analysis server from competing with the game the user is playing.
      if (proc.pid) os.setPriority(proc.pid, os.constants.priority.PRIORITY_BELOW_NORMAL)
    } catch {
      // Non-fatal.
    }
    fs.writeFileSync(this.pidFile, String(proc.pid))

    const deadline = Date.now() + this.settings.startupTimeoutMs
    const client = new RconClient('127.0.0.1', rconPort, password)
    for (;;) {
      if (proc.exitCode !== null) {
        const tail = fs.readFileSync(logPath, 'utf8').slice(-2500)
        throw new GameError(
          `The headless Factorio server exited while loading the save. Log tail:\n${tail}`
        )
      }
      try {
        await client.connect()
        break
      } catch {
        if (Date.now() > deadline) {
          this.stop()
          throw new GameError(
            'Timed out waiting for the headless Factorio server to load the save.'
          )
        }
        await sleep(500)
      }
    }
    this.client = client
    this.commandsUsedBefore = await primeLua(client)
    // Measured before pausing: ticks_played keeps counting while paused, so the offset to game.tick is only stable now.
    const offset = parseResponse(
      await client.execute('/sc rcon.print(game.ticks_played - game.tick)')
    )
    this.ticksPlayedOffset = typeof offset === 'number' && Number.isFinite(offset) ? offset : null
    // Freeze the simulation so every query sees the save exactly as it was written.
    await client.execute('/sc game.tick_paused = true')
    if (
      parseResponse(await client.execute('/sc rcon.print(tostring(game.tick_paused))')) !== true
    ) {
      this.stop()
      throw new GameError('Could not pause the snapshot server.')
    }
    this.loaded = save
    this.loadCount++
  }

  private stop(): void {
    this.client?.close()
    this.client = null
    if (this.proc && this.proc.exitCode === null) this.proc.kill('SIGKILL')
    this.proc = null
    fs.rmSync(this.pidFile, { force: true })
  }

  /** With `hold`, a loaded copy stays on its save, and a restart reuses its snapshot instead of picking up a newer save. */
  private async ensureReadyUnlocked(
    forceReload = false,
    hold = !this.settings.reloadOnSave
  ): Promise<void> {
    let key: string | null = null
    try {
      const held = hold ? this.loaded : null
      const target = held ?? this.pickSave()
      key = `${target.path}:${target.mtimeMs}`
      if (!forceReload && this.failed?.key === key) throw this.failed.error
      const running = this.proc !== null && this.proc.exitCode === null
      const stale =
        this.loaded === null ||
        target.path !== this.loaded.path ||
        target.mtimeMs > this.loaded.mtimeMs
      if (forceReload || !running || stale) {
        await this.start(target, held !== null)
        this.failed = null
      }
      if (!this.settings.reloadOnSave && this.loaded) this.updateNewerSave(this.loaded)
    } catch (err) {
      // A remembered failure is already reported.
      if (err === this.failed?.error) throw err
      if (key !== null) this.failed = { key, error: err as Error }
      // Never keep answering from an old copy after a failed reload.
      this.stop()
      this.loaded = null
      this.setState('error', (err as Error).message)
      throw err
    }
  }

  ensureReady(forceReload = false): Promise<void> {
    return this.locked(() => this.ensureReadyUnlocked(forceReload))
  }

  /** Loads what the settings point to now, dropping a save picked with load_save. A held copy stays unless the save to watch changed. */
  applySettings(forceReload: boolean, watchChanged: boolean): Promise<void> {
    return this.locked(() => {
      const hold = !this.settings.reloadOnSave && !watchChanged && this.pinnedSave === null
      this.pinnedSave = null
      return this.ensureReadyUnlocked(forceReload, hold)
    })
  }

  load(saveName: string | null): Promise<SourceInfo> {
    return this.locked(async () => {
      this.pinnedSave = saveName || null
      await this.ensureReadyUnlocked(true, false)
      return this.describe()
    })
  }

  run(script: string, args?: Record<string, unknown>) {
    return this.runBody(loadLua(script), args)
  }

  runBody(body: string, args?: Record<string, unknown>): Promise<unknown> {
    return this.locked(async () => {
      await this.ensureReadyUnlocked()
      const command = buildCommand(body, args)
      try {
        return parseResponse(await this.client!.execute(command))
      } catch (err) {
        if (!(err instanceof RconError) && !(err as NodeJS.ErrnoException).code) throw err
        await this.ensureReadyUnlocked(true)
        return parseResponse(await this.client!.execute(command))
      }
    })
  }

  describe(): SourceInfo {
    const { reloadOnSave } = this.settings
    const info: SourceInfo = {
      state: this.state,
      app_folder: this.home,
      reload_on_save: reloadOnSave,
    }
    if (!reloadOnSave && this.newerSave)
      info.newer_save = { name: this.newerSave.name, saved_at: this.newerSave.mtimeMs }
    if (this.error) info.error = this.error
    if (this.loaded) {
      info.save = this.loaded.name
      info.save_written = new Date(this.loaded.mtimeMs).toLocaleString()
      info.saved_at = this.loaded.mtimeMs
      info.save_age_minutes = Math.round((Date.now() - this.loaded.mtimeMs) / 6000) / 10
      info.pinned = this.pinnedSave !== null
      if (this.loadMs !== null) info.load_ms = this.loadMs
    }
    return info
  }

  stateKey(): string {
    return this.loaded ? `${this.loaded.path}:${this.loaded.mtimeMs}` : 'none'
  }

  close(): void {
    this.closed = true
    this.stop()
  }
}
